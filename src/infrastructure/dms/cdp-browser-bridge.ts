/**
 * Chrome DevTools Protocol (CDP) browser bridge using Node 22 native `fetch`
 * and global `WebSocket` (zero npm dependencies).
 *
 * Reuses an existing `dmsnext.console.aliyun.com` tab when present, otherwise
 * opens one dedicated tab and closes only tabs it created on idle timeout or
 * disposal.
 *
 * @module dsh-sqlboy/infrastructure/dms/cdp-browser-bridge
 */

import { GatewayError } from '../../application/ports.js'
import {
  DMS_CONSOLE_ENTRY_URL,
  type DmsBrowserBridge,
  type DmsEvalOptions,
  isAliyunLoginUrl,
  isDmsConsoleUrl,
} from './dms-browser-bridge.js'

/** Options for {@link createCdpBrowserBridge}. */
export interface CdpBrowserBridgeOptions {
  /** Base HTTP endpoint exposed by Chrome `--remote-debugging-port`, e.g. `http://127.0.0.1:9222`. */
  readonly cdpUrl: string
  /** Idle period before closing sockets and tabs created by this bridge (ms). */
  readonly idleTimeoutMs: number
  /** Per-evaluation timeout in milliseconds. */
  readonly queryTimeoutMs: number
}

/** Subset of a CDP `/json/list` or `/json/new` target entry. */
interface CdpTarget {
  readonly id?: string
  readonly type?: string
  readonly url?: string
  readonly webSocketDebuggerUrl?: string
}

/** Minimal shape of a CDP JSON-RPC response message. */
interface CdpMessage {
  readonly id?: number
  readonly error?: { readonly code?: number; readonly message?: string }
  readonly result?: Record<string, unknown>
}

/** Shape of a CDP `Runtime.evaluate` payload. */
interface CdpEvalResult {
  readonly result?: { readonly type?: string; readonly value?: unknown; readonly description?: string }
  readonly exceptionDetails?: {
    readonly text?: string
    readonly exception?: { readonly description?: string; readonly value?: unknown }
  }
}

/** Page readiness snapshot probed before running user queries. */
interface PageReadyProbe {
  readonly readyState: string
  readonly href: string
  readonly hasSecToken: boolean
}

/** Delay helper that wakes early when `signal` aborts. */
function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new GatewayError('cancelled', ''))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Format an unknown error into a concise message string. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Normalize CDP base URL by stripping trailing slashes. */
function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, '')
}

/** Format CDP `exceptionDetails` into verbatim error text. */
function formatCdpException(details: NonNullable<CdpEvalResult['exceptionDetails']>): string {
  const exc = details.exception
  if (typeof exc?.description === 'string' && exc.description.trim().length > 0) {
    return exc.description.trim()
  }
  if (exc?.value !== undefined && exc.value !== null) {
    return String(exc.value)
  }
  if (typeof details.text === 'string' && details.text.trim().length > 0) {
    return details.text.trim()
  }
  return 'CDP Runtime.evaluate threw an exception'
}

/**
 * Extract raw message text from a Node 22 WebSocket `message` event payload.
 * Returns null for unrecognized shapes.
 */
function readMessageText(data: unknown): string | null {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
  }
  return null
}

/** Minimal JSON-RPC session over a single CDP target WebSocket. */
class CdpSocketClient {
  private ws: WebSocket | null = null
  private nextId = 1
  private readonly pending = new Map<number, {
    readonly resolve: (value: Record<string, unknown>) => void
    readonly reject: (reason: Error) => void
  }>()

  /** Open the WebSocket connection to a CDP debugger URL. */
  async connect(wsUrl: string, timeoutMs: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new GatewayError('cancelled', '')
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const socket = new WebSocket(wsUrl)
      this.ws = socket

      const cleanup = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        socket.removeEventListener('open', onOpen)
        socket.removeEventListener('error', onError)
        socket.removeEventListener('close', onCloseBeforeOpen)
      }

      const fail = (err: Error): void => {
        if (settled) return
        settled = true
        cleanup()
        try { socket.close() } catch { /* Socket may already be closed. */ }
        if (this.ws === socket) this.ws = null
        reject(err)
      }

      const onOpen = (): void => {
        if (settled) return
        settled = true
        cleanup()
        socket.addEventListener('message', event => { this.handleMessage(event.data) })
        socket.addEventListener('close', () => {
          if (this.ws === socket) this.ws = null
          this.rejectAll(new GatewayError('gateway-error', 'CDP WebSocket closed'))
        })
        socket.addEventListener('error', () => {
          this.rejectAll(new GatewayError('gateway-error', 'CDP WebSocket error'))
        })
        resolve()
      }

      const onError = (): void => {
        fail(new GatewayError('tool-unavailable', 'cdp: ' + wsUrl))
      }

      const onCloseBeforeOpen = (): void => {
        fail(new GatewayError('tool-unavailable', 'cdp: ' + wsUrl))
      }

      const onAbort = (): void => {
        fail(new GatewayError('cancelled', ''))
      }

      const timer = setTimeout(() => {
        fail(new GatewayError('gateway-error', 'CDP WebSocket connect timed out after ' + String(timeoutMs) + 'ms'))
      }, timeoutMs)

      signal.addEventListener('abort', onAbort, { once: true })
      socket.addEventListener('open', onOpen, { once: true })
      socket.addEventListener('error', onError, { once: true })
      socket.addEventListener('close', onCloseBeforeOpen, { once: true })
    })
  }

  /** True when the underlying WebSocket is currently open. */
  get isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  /** Send one CDP command and await its matching response. */
  send(method: string, params: Record<string, unknown>, timeoutMs: number, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
    const socket = this.ws
    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new GatewayError('gateway-error', 'CDP WebSocket is not connected'))
    }
    const id = this.nextId++
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      let settled = false

      const cleanup = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.pending.delete(id)
      }

      const finishReject = (err: Error): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      }

      const finishResolve = (value: Record<string, unknown>): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }

      const onAbort = (): void => {
        finishReject(new GatewayError('cancelled', ''))
      }

      const timer = setTimeout(() => {
        finishReject(new GatewayError('gateway-error', 'CDP command timed out after ' + String(timeoutMs) + 'ms: ' + method))
      }, timeoutMs)

      signal.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, { resolve: finishResolve, reject: finishReject })
      try {
        socket.send(JSON.stringify({ id, method, params }))
      } catch (err) {
        finishReject(new GatewayError('gateway-error', errorMessage(err)))
      }
    })
  }

  /** Close the socket and reject any in-flight commands. */
  close(): void {
    const socket = this.ws
    this.ws = null
    this.rejectAll(new GatewayError('gateway-error', 'CDP session closed'))
    if (socket !== null) {
      try { socket.close() } catch { /* Socket may already be closing or closed. */ }
    }
  }

  private handleMessage(raw: unknown): void {
    const text = readMessageText(raw)
    if (text === null) return
    let parsed: CdpMessage
    try {
      parsed = JSON.parse(text) as CdpMessage
    } catch {
      return
    }
    if (typeof parsed.id !== 'number') return
    const waiter = this.pending.get(parsed.id)
    if (waiter === undefined) return
    if (parsed.error !== undefined) {
      const msg = typeof parsed.error.message === 'string' && parsed.error.message.length > 0
        ? parsed.error.message
        : 'CDP error'
      waiter.reject(new GatewayError('gateway-error', msg))
      return
    }
    waiter.resolve(parsed.result ?? {})
  }

  private rejectAll(error: Error): void {
    for (const waiter of this.pending.values()) {
      waiter.reject(error)
    }
    this.pending.clear()
  }
}

/**
 * Create a Chrome DevTools Protocol {@link DmsBrowserBridge}.
 * @param options - CDP base URL, idle teardown timeout, and per-query timeout.
 * @returns a lazy-connecting CDP bridge.
 */
export function createCdpBrowserBridge(options: CdpBrowserBridgeOptions): DmsBrowserBridge {
  const baseUrl = normalizeBaseUrl(options.cdpUrl)
  const available = baseUrl.length > 0
  const client = new CdpSocketClient()
  let ownedTabId: string | null = null
  let connectedTargetId: string | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let chain: Promise<void> = Promise.resolve()

  /** Serialize async work so one tab WebSocket never interleaves conflicting navigations. */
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

  const closeOwnedTab = async (): Promise<void> => {
    const tabId = ownedTabId
    ownedTabId = null
    connectedTargetId = null
    if (tabId === null || baseUrl.length === 0) return
    try {
      await fetch(baseUrl + '/json/close/' + encodeURIComponent(tabId), {
        signal: AbortSignal.timeout(5000),
      })
    } catch {
      // Browser may have exited before idle cleanup ran.
    }
  }

  const teardownSession = async (): Promise<void> => {
    clearIdleTimer()
    client.close()
    await closeOwnedTab()
  }

  const touchIdleTimer = (): void => {
    clearIdleTimer()
    if (disposed || options.idleTimeoutMs <= 0) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      void runExclusive(async () => {
        if (client.isOpen || ownedTabId !== null) await teardownSession()
      })
    }, options.idleTimeoutMs)
    idleTimer.unref()
  }

  const fetchJson = async <T>(url: string, method: 'GET' | 'PUT', signal: AbortSignal): Promise<T> => {
    let response: Response
    try {
      response = await fetch(url, { method, signal })
    } catch (err) {
      if (signal.aborted) throw new GatewayError('cancelled', '')
      throw new GatewayError('tool-unavailable', 'cdp: ' + baseUrl + ' (' + errorMessage(err) + ')')
    }
    if (!response.ok) {
      throw new GatewayError('gateway-error', 'CDP HTTP ' + String(response.status) + ' ' + response.statusText)
    }
    return await response.json() as T
  }

  const findOrCreateTarget = async (signal: AbortSignal): Promise<CdpTarget> => {
    const targets = await fetchJson<readonly CdpTarget[]>(baseUrl + '/json/list', 'GET', signal)
    const isUsablePage = (t: CdpTarget): boolean =>
      t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string' && t.webSocketDebuggerUrl.length > 0

    // Prefer our previously opened tab (even if redirected to Aliyun login) to avoid spawning duplicates.
    if (ownedTabId !== null) {
      const owned = targets.find(t => t.id === ownedTabId && isUsablePage(t))
      if (owned !== undefined) return owned
      ownedTabId = null
    }

    const existing = targets.find(
      t => isUsablePage(t) && typeof t.url === 'string' && isDmsConsoleUrl(t.url),
    )
    if (existing !== undefined) return existing

    const newUrl = baseUrl + '/json/new?' + encodeURIComponent(DMS_CONSOLE_ENTRY_URL)
    let created: CdpTarget
    try {
      created = await fetchJson<CdpTarget>(newUrl, 'PUT', signal)
    } catch (err) {
      if (err instanceof GatewayError && (err.code === 'cancelled' || err.code === 'tool-unavailable')) {
        throw err
      }
      created = await fetchJson<CdpTarget>(newUrl, 'GET', signal)
    }
    if (typeof created.id === 'string' && created.id.length > 0) {
      ownedTabId = created.id
    }
    return created
  }

  const evalExpression = async <T>(expression: string, timeoutMs: number, signal: AbortSignal): Promise<T> => {
    const raw = await client.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      timeoutMs,
      signal,
    ) as CdpEvalResult
    if (raw.exceptionDetails !== undefined) {
      throw new GatewayError('gateway-error', formatCdpException(raw.exceptionDetails))
    }
    return raw.result?.value as T
  }

  const probePage = async (timeoutMs: number, signal: AbortSignal): Promise<PageReadyProbe | null> => {
    try {
      return await evalExpression<PageReadyProbe>(
        '({ readyState: document.readyState, href: location.href, hasSecToken: Boolean(window.ALIYUN_CONSOLE_CONFIG && window.ALIYUN_CONSOLE_CONFIG.SEC_TOKEN) })',
        timeoutMs,
        signal,
      )
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'cancelled') throw err
      return null
    }
  }

  const clearInPageWsCache = async (signal: AbortSignal): Promise<void> => {
    try {
      await evalExpression(
        '(() => { try { const c = window.__dshSqlboyDmsWs; if (c && typeof c === "object") { for (const k of Object.keys(c)) { try { c[k].close(); } catch {} } } delete window.__dshSqlboyDmsWs; } catch {} })()',
        2000,
        signal,
      )
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'cancelled') throw err
    }
  }

  const navigateToEntry = async (signal: AbortSignal): Promise<void> => {
    try {
      await client.send(
        'Page.navigate',
        { url: DMS_CONSOLE_ENTRY_URL },
        Math.min(10_000, Math.max(1000, options.queryTimeoutMs)),
        signal,
      )
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'cancelled') throw err
      await evalExpression('location.href = ' + JSON.stringify(DMS_CONSOLE_ENTRY_URL), 5000, signal)
    }
  }

  const waitForDmsReady = async (timeoutMs: number, signal: AbortSignal): Promise<void> => {
    const deadline = Date.now() + Math.min(15_000, Math.max(1000, timeoutMs))
    while (true) {
      if (signal.aborted) throw new GatewayError('cancelled', '')
      const remaining = deadline - Date.now()
      const probeTimeout = Math.max(1000, Math.min(5000, remaining > 0 ? remaining : 1000))
      const probe = await probePage(probeTimeout, signal)
      if (probe !== null) {
        if (isAliyunLoginUrl(probe.href)) {
          throw new GatewayError('auth-required', 'DMS login required in Chrome')
        }
        if (probe.readyState === 'complete' && probe.hasSecToken) {
          return
        }
      }
      if (Date.now() >= deadline) {
        throw new GatewayError('auth-required', 'DMS login required in Chrome')
      }
      await waitMs(250, signal)
    }
  }

  const ensureConnected = async (signal: AbortSignal, forceReload: boolean): Promise<void> => {
    if (!available) throw new GatewayError('tool-unavailable', 'cdp: ' + baseUrl)
    if (!client.isOpen || connectedTargetId === null) {
      const target = await findOrCreateTarget(signal)
      const wsUrl = target.webSocketDebuggerUrl
      if (typeof wsUrl !== 'string' || wsUrl.length === 0) {
        throw new GatewayError('gateway-error', 'CDP target did not expose webSocketDebuggerUrl')
      }
      await client.connect(wsUrl, options.queryTimeoutMs, signal)
      connectedTargetId = target.id ?? wsUrl
    }

    // Always re-probe readiness so post-login redirects and expired tokens are detected immediately.
    const probeTimeout = Math.max(1000, Math.min(5000, options.queryTimeoutMs))
    const probe = await probePage(probeTimeout, signal)
    if (forceReload) {
      await clearInPageWsCache(signal)
      await navigateToEntry(signal)
      await waitForDmsReady(options.queryTimeoutMs, signal)
      return
    }
    if (probe !== null && isAliyunLoginUrl(probe.href)) {
      throw new GatewayError('auth-required', 'DMS login required in Chrome')
    }
    if (probe === null || !isDmsConsoleUrl(probe.href)) {
      await navigateToEntry(signal)
      await waitForDmsReady(options.queryTimeoutMs, signal)
      return
    }
    if (probe.readyState !== 'complete' || !probe.hasSecToken) {
      await waitForDmsReady(options.queryTimeoutMs, signal)
    }
  }

  return {
    driver: 'cdp',
    available,
    evaluateOnDms<T>(fnBody: string, arg: unknown, signal: AbortSignal, evalOptions?: DmsEvalOptions): Promise<T> {
      if (disposed) return Promise.reject(new GatewayError('gateway-error', 'CDP bridge has been disposed'))
      if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
      if (!available) return Promise.reject(new GatewayError('tool-unavailable', 'cdp: ' + baseUrl))
      return runExclusive(async () => {
        if (disposed) throw new GatewayError('gateway-error', 'CDP bridge has been disposed')
        if (signal.aborted) throw new GatewayError('cancelled', '')
        clearIdleTimer()
        let authRequired = false
        try {
          await ensureConnected(signal, evalOptions?.forceReload === true)
          const serializedArg = arg === undefined ? 'undefined' : JSON.stringify(arg)
          const expression = '(async (arg) => { ' + fnBody + ' })(' + serializedArg + ')'
          return await evalExpression<T>(expression, options.queryTimeoutMs, signal)
        } catch (err) {
          if (err instanceof GatewayError && err.code === 'auth-required') {
            authRequired = true
          }
          if (err instanceof GatewayError && err.code === 'cancelled') {
            client.close()
          }
          throw err
        } finally {
          // Leave the login tab open while waiting for user sign-in.
          if (!authRequired) touchIdleTimer()
        }
      })
    },
    dispose(): Promise<void> {
      disposed = true
      clearIdleTimer()
      return runExclusive(async () => {
        await teardownSession()
      })
    },
  }
}
