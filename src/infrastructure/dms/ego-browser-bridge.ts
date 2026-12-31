/**
 * Ego Lite (`ego-browser nodejs`) browser bridge for DMS console evaluation.
 *
 * Manages a dedicated agent-owned `TaskSpace` named `dsh-sqlboy-dms` and never
 * interacts with space `0` or user-owned tabs. Uses sentinel markers around
 * serialized JSON output so `[ego-browser:notice]` lines never corrupt parsing.
 *
 * @module dsh-sqlboy/infrastructure/dms/ego-browser-bridge
 */

import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { GatewayError } from '../../application/ports.js'
import {
  DMS_CONSOLE_ENTRY_URL,
  DMS_ORDER_ENTRY_URL,
  type DmsBrowserBridge,
  type DmsEvalOptions,
  type DmsEvalTarget,
  extractMarkedPayload,
} from './dms-browser-bridge.js'

/** Dedicated Ego Lite TaskSpace name owned by this plugin. */
export const EGO_DMS_TASK_SPACE_NAME = 'dsh-sqlboy-dms'

/** Sentinel opening delimiter wrapping JSON results on stdout. */
export const EGO_JSON_START = '__DSB_DMS_JSON_START__'

/** Sentinel closing delimiter wrapping JSON results on stdout. */
export const EGO_JSON_END = '__DSB_DMS_JSON_END__'

/** Maximum combined stdout/stderr bytes buffered from one `ego-browser` call (16 MiB). */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/** Grace period between SIGTERM and SIGKILL when stopping a hung child. */
const KILL_GRACE_MS = 1500

/** Common binary directories absent from macOS GUI PATHs. */
function fallbackBinDirs(): readonly string[] {
  return [
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
  ]
}

/** Options for {@link createEgoBrowserBridge}. */
export interface EgoBrowserBridgeOptions {
  /** Explicit path to the `ego-browser` binary, or null to auto-discover. */
  readonly cliPath: string | null
  /** Idle period before finishing the dedicated `dsh-sqlboy-dms` TaskSpace (ms). */
  readonly idleTimeoutMs: number
  /** Per-evaluation subprocess timeout in milliseconds. */
  readonly queryTimeoutMs: number
}

/** Envelope emitted by the generated `ego-browser nodejs` script. */
type EgoEnvelope<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: 'auth-required' | 'gateway-error'; readonly message: string }

/**
 * Resolve the executable path of `ego-browser`.
 * @param configuredPath - explicit path from config, or null to search PATH and common directories.
 * @returns the executable path, or null when none is accessible.
 */
export function resolveEgoBrowserBinary(configuredPath: string | null): string | null {
  if (configuredPath !== null) {
    try {
      accessSync(configuredPath, constants.X_OK)
      return configuredPath
    } catch {
      return null
    }
  }
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(dir => dir.length > 0),
    ...fallbackBinDirs(),
  ]
  const seen = new Set<string>()
  for (const dir of dirs) {
    if (seen.has(dir)) continue
    seen.add(dir)
    const candidate = path.join(dir, 'ego-browser')
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Candidate absent or not executable; keep scanning remaining directories.
    }
  }
  return null
}

/** Build a child environment enriched with common CLI directories. */
function buildEnv(): NodeJS.ProcessEnv {
  const existing = (process.env.PATH ?? '').split(path.delimiter).filter(dir => dir.length > 0)
  const parts = [...existing]
  for (const dir of fallbackBinDirs()) {
    if (!parts.includes(dir)) parts.push(dir)
  }
  return { ...process.env, PATH: parts.join(path.delimiter) }
}

/** Execute one `ego-browser nodejs` script via stdin (never through a shell). */
function runEgoScript(
  binary: string,
  script: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['nodejs'], { stdio: ['pipe', 'pipe', 'pipe'], env })
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let totalBytes = 0
    let settled = false
    let timedOut = false
    let overflowed = false
    let killTimer: ReturnType<typeof setTimeout> | null = null

    const terminate = (): void => {
      if (child.exitCode !== null || child.killed) return
      child.kill('SIGTERM')
      killTimer ??= setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL')
      }, KILL_GRACE_MS)
    }

    const cleanup = (): void => {
      clearTimeout(timeoutTimer)
      if (killTimer !== null) {
        clearTimeout(killTimer)
        killTimer = null
      }
      signal.removeEventListener('abort', onAbort)
    }

    const finishReject = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }

    const finishResolve = (result: { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    const onAbort = (): void => {
      terminate()
      finishReject(new GatewayError('cancelled', ''))
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      terminate()
    }, timeoutMs)

    signal.addEventListener('abort', onAbort, { once: true })

    const collect = (target: Buffer[], chunk: Buffer | string): void => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      totalBytes += buf.length
      if (totalBytes > MAX_OUTPUT_BYTES) {
        overflowed = true
        terminate()
        return
      }
      target.push(buf)
    }

    child.stdout.on('data', (chunk: Buffer | string) => { collect(stdoutChunks, chunk) })
    child.stderr.on('data', (chunk: Buffer | string) => { collect(stderrChunks, chunk) })

    child.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        finishReject(new GatewayError('tool-unavailable', binary))
        return
      }
      finishReject(new GatewayError('gateway-error', error.message))
    })

    child.once('close', exitCode => {
      if (overflowed) {
        finishReject(new GatewayError('gateway-error', 'ego-browser output exceeded 16 MiB limit'))
        return
      }
      if (timedOut) {
        finishReject(new GatewayError('gateway-error', 'ego-browser timed out after ' + String(timeoutMs) + 'ms'))
        return
      }
      if (signal.aborted) {
        finishReject(new GatewayError('cancelled', ''))
        return
      }
      finishResolve({
        exitCode,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      })
    })

    child.stdin.on('error', () => {
      // Child may exit before reading stdin; exit/error handlers report the failure.
    })
    child.stdin.end(script, 'utf8')
  })
}

/**
 * Build the `ego-browser nodejs` script that evaluates `fnBody` on the target
 * DMS tab (`p1` for `sql-console`, `p2` for `order-page`).
 * Reclaims delegated spaces via `takeOverTaskSpace` after user sign-in and
 * clears cached `onequery` sockets when `forceReload` targets `sql-console`.
 * @param fnBody - async function body executed in the DMS page context.
 * @param arg - JSON-serializable input exposed as `arg`.
 * @param forceReload - reload the target DMS entry URL before evaluating.
 * @param target - target DMS origin (`'sql-console'` or `'order-page'`).
 * @returns Node.js script source passed to `ego-browser nodejs`.
 */
export function buildEvaluateScript(
  fnBody: string,
  arg: unknown,
  forceReload = false,
  target: DmsEvalTarget = 'sql-console',
): string {
  const serializedArg = arg === undefined ? 'undefined' : JSON.stringify(arg)
  const entryUrl = target === 'order-page' ? DMS_ORDER_ENTRY_URL : DMS_CONSOLE_ENTRY_URL
  return [
    'const SPACE_NAME = ' + JSON.stringify(EGO_DMS_TASK_SPACE_NAME) + ';',
    'const TARGET = ' + JSON.stringify(target) + ';',
    'const IS_ORDER = TARGET === "order-page";',
    'const ENTRY_URL = ' + JSON.stringify(entryUrl) + ';',
    'const JSON_START = ' + JSON.stringify(EGO_JSON_START) + ';',
    'const JSON_END = ' + JSON.stringify(EGO_JSON_END) + ';',
    'const FORCE_RELOAD = ' + String(forceReload) + ';',
    'const LOGIN_HOSTS = new Set(["account.aliyun.com", "signin.aliyun.com", "passport.aliyun.com", "login.aliyun.com"]);',
    'const emit = (payload) => {',
    '  process.stdout.write(JSON_START + JSON.stringify(payload) + JSON_END + "\\n");',
    '};',
    'const isLoginUrl = (url) => {',
    '  try { return LOGIN_HOSTS.has(new URL(url).hostname.toLowerCase()); } catch { return false; }',
    '};',
    'const isDmsUrl = (url) => {',
    '  try { return new URL(url).hostname.toLowerCase() === "dmsnext.console.aliyun.com"; } catch { return false; }',
    '};',
    'const isOrderUrl = (url) => {',
    '  try { return new URL(url).hostname.toLowerCase() === "dms.aliyun.com"; } catch { return false; }',
    '};',
    'const isTargetUrl = (url) => (IS_ORDER ? isOrderUrl(url) : isDmsUrl(url));',
    'const clearWsCache = async (page) => {',
    '  await page.evaluate(() => {',
    '    try {',
    '      const c = window.__dshSqlboyDmsWs;',
    '      if (c && typeof c === "object") {',
    '        for (const k of Object.keys(c)) { try { c[k].close(); } catch {} }',
    '      }',
    '      delete window.__dshSqlboyDmsWs;',
    '    } catch {}',
    '  }).catch(() => {});',
    '};',
    'const pickPage = async (task, delegated) => {',
    '  const pages = await task.pages();',
    '  if (IS_ORDER) {',
    '    const existingOrderPage = pages.find((p) => p.label === "p2");',
    '    if (existingOrderPage) return existingOrderPage;',
    '    if (delegated) {',
    '      const tabs = await task.tabs();',
    '      const orderTab = tabs.find((t) => !t.label && isOrderUrl(t.url ?? ""));',
    '      if (orderTab) return await task.adopt(orderTab.page);',
    '    }',
    '    return await task.newPage();',
    '  }',
    '  const existingSqlPage = pages.find((p) => p.label === "p1") ?? pages[0];',
    '  if (existingSqlPage) return existingSqlPage;',
    '  if (delegated) {',
    '    const tabs = await task.tabs();',
    '    if (tabs[0]) return await task.adopt(tabs[0].page);',
    '  }',
    '  return task.page("p1");',
    '};',
    'try {',
    '  const spaces = await listTaskSpaces();',
    '  const existing = spaces.find((s) => s.name === SPACE_NAME);',
    '  if (existing && existing.ownership !== "agent" && existing.ownership !== "agentDelegatedToUser") {',
    '    emit({ ok: false, code: "gateway-error", message: "Ego Lite TaskSpace " + SPACE_NAME + " is not agent-owned" });',
    '  } else {',
    '    const delegated = Boolean(existing && existing.ownership === "agentDelegatedToUser");',
    '    const task = delegated',
    '      ? await takeOverTaskSpace(existing.id)',
    '      : (existing ? await taskSpace(existing.id) : await taskSpace(SPACE_NAME));',
    '    const page = await pickPage(task, delegated);',
    '    const currentUrl = await page.evaluate(() => location.href).catch(() => "");',
    '    // Re-navigate even from a login URL so cookies refreshed in another tab are picked up.',
    '    if (FORCE_RELOAD || !isTargetUrl(currentUrl)) {',
    '      if (!IS_ORDER && FORCE_RELOAD) await clearWsCache(page);',
    '      await page.goto(ENTRY_URL, { waitUntil: "load", timeout: 30000 });',
    '    }',
    '    const deadline = Date.now() + 15000;',
    '    let ready = false;',
    '    let needsLogin = false;',
    '    while (Date.now() < deadline) {',
    '      const probe = await page.evaluate(() => ({',
    '        readyState: document.readyState,',
    '        href: location.href,',
    '        hasSecToken: Boolean(window.ALIYUN_CONSOLE_CONFIG && window.ALIYUN_CONSOLE_CONFIG.SEC_TOKEN),',
    '      })).catch(() => null);',
    '      if (probe) {',
    '        if (IS_ORDER) {',
    '          if (probe.readyState === "complete" && isLoginUrl(probe.href)) { needsLogin = true; break; }',
    '          if (probe.readyState === "complete" && !isLoginUrl(probe.href) && isOrderUrl(probe.href)) { ready = true; break; }',
    '        } else {',
    '          if (probe.readyState === "complete" && isLoginUrl(probe.href)) { needsLogin = true; break; }',
    '          if (probe.readyState === "complete" && probe.hasSecToken) { ready = true; break; }',
    '        }',
    '      }',
    '      await new Promise((r) => setTimeout(r, 250));',
    '    }',
    '    if (needsLogin || !ready) {',
    '      await task.handOff();',
    '      emit({ ok: false, code: "auth-required", message: "DMS login required in Ego Lite" });',
    '    } else {',
    '      const value = await page.evaluate(async (arg) => {',
    fnBody,
    '      }, ' + serializedArg + ');',
    '      emit({ ok: true, value });',
    '    }',
    '  }',
    '} catch (error) {',
    '  const message = error instanceof Error ? error.message : String(error);',
    '  emit({ ok: false, code: "gateway-error", message });',
    '}',
  ].join('\n')
}

/** Build the `ego-browser nodejs` script that closes only our agent-owned TaskSpace. */
function buildFinishScript(): string {
  return [
    'const SPACE_NAME = ' + JSON.stringify(EGO_DMS_TASK_SPACE_NAME) + ';',
    'const spaces = await listTaskSpaces();',
    'const existing = spaces.find((s) => s.name === SPACE_NAME && s.ownership === "agent");',
    'if (existing) {',
    '  const task = await taskSpace(existing.id);',
    '  await task.finish({ keep: [] });',
    '}',
  ].join('\n')
}

/**
 * Create an Ego Lite (`ego-browser nodejs`) {@link DmsBrowserBridge}.
 * @param options - optional CLI override, idle teardown timeout, and per-query timeout.
 * @returns the Ego Lite bridge instance.
 */
export function createEgoBrowserBridge(options: EgoBrowserBridgeOptions): DmsBrowserBridge {
  const binary = resolveEgoBrowserBinary(options.cliPath)
  const env = buildEnv()
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let chain: Promise<void> = Promise.resolve()

  const runExclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work)
    chain = next.then(() => undefined, () => undefined)
    return next
  }

  const clearIdleTimer = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
  }

  const finishSpace = async (): Promise<void> => {
    if (binary === null) return
    try {
      await runEgoScript(binary, buildFinishScript(), env, Math.min(15_000, options.queryTimeoutMs), AbortSignal.timeout(15_000))
    } catch {
      // Best-effort cleanup; the space may already have been closed by the user.
    }
  }

  const touchIdleTimer = (): void => {
    clearIdleTimer()
    if (disposed || options.idleTimeoutMs <= 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      void runExclusive(finishSpace)
    }, options.idleTimeoutMs)
    idleTimer.unref()
  }

  return {
    driver: 'ego-browser',
    available: binary !== null,
    evaluateOnDms<T>(fnBody: string, arg: unknown, signal: AbortSignal, evalOptions?: DmsEvalOptions): Promise<T> {
      if (disposed) return Promise.reject(new GatewayError('gateway-error', 'Ego Lite bridge has been disposed'))
      if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
      if (binary === null) return Promise.reject(new GatewayError('tool-unavailable', 'ego-browser'))
      return runExclusive(async () => {
        if (disposed) throw new GatewayError('gateway-error', 'Ego Lite bridge has been disposed')
        if (signal.aborted) throw new GatewayError('cancelled', '')
        clearIdleTimer()
        let authRequired = false
        try {
          const target = evalOptions?.target ?? 'sql-console'
          const script = buildEvaluateScript(fnBody, arg, evalOptions?.forceReload === true, target)
          const res = await runEgoScript(binary, script, env, options.queryTimeoutMs, signal)
          const payload = extractMarkedPayload(res.stdout, EGO_JSON_START, EGO_JSON_END)
            ?? extractMarkedPayload(res.stderr, EGO_JSON_START, EGO_JSON_END)
          if (payload === null) {
            const rawDetail = (res.stderr.trim().length > 0 ? res.stderr : res.stdout).trim()
            const detail = rawDetail.length > 500 ? rawDetail.slice(0, 500) + '...' : rawDetail
            throw new GatewayError('gateway-error', detail.length > 0 ? detail : 'ego-browser returned no result')
          }
          let envelope: EgoEnvelope<T>
          try {
            envelope = JSON.parse(payload) as EgoEnvelope<T>
          } catch {
            throw new GatewayError('gateway-error', 'ego-browser returned invalid JSON payload')
          }
          if (!envelope.ok) {
            if (envelope.code === 'auth-required') authRequired = true
            throw new GatewayError(envelope.code, envelope.message)
          }
          return envelope.value
        } finally {
          if (!authRequired) touchIdleTimer()
        }
      })
    },
    dispose(): Promise<void> {
      disposed = true
      clearIdleTimer()
      return runExclusive(finishSpace)
    },
  }
}
