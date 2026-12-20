/**
 * Subprocess runner for the Alibaba Cloud CLI (`aliyun sls`).
 *
 * Isolates binary discovery, GUI-safe PATH enrichment, output caps, timeouts,
 * and AbortSignal cancellation so the SLS gateway can be tested with a fake
 * runner and zero subprocesses.
 *
 * @module dsh-sqlboy/infrastructure/sls/sls-cli-runner
 */

import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import path from 'node:path'
import { GatewayError } from '../../application/ports.js'

/** Maximum combined stdout/stderr bytes buffered from one CLI call (16 MiB). */
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/** Grace period between SIGTERM and SIGKILL when aborting a hung child. */
const KILL_GRACE_MS = 1500

/** Common Homebrew / system binary directories absent from macOS GUI PATHs. */
const FALLBACK_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'] as const

/** Outcome of one completed CLI process. */
export interface CliExecResult {
  /** Exit code, or null when terminated by signal. */
  readonly exitCode: number | null
  /** Full UTF-8 stdout. */
  readonly stdout: string
  /** Full UTF-8 stderr. */
  readonly stderr: string
}

/** Minimal subprocess port used by {@link SlsSqlGateway}. */
export interface SlsCliRunner {
  /** Resolved `aliyun` executable path, or null when not found on this host. */
  readonly binary: string | null
  /**
   * Execute `aliyun` with the given argument vector (never through a shell).
   * @param args - argument list passed directly to `spawn`.
   * @param signal - caller cancellation.
   * @returns exit status and captured streams.
   */
  exec(args: readonly string[], signal: AbortSignal): Promise<CliExecResult>
}

/** Options for {@link createSlsCliRunner}. */
export interface SlsCliRunnerOptions {
  /** Explicit path to the `aliyun` binary, or null to auto-discover. */
  readonly cliPath: string | null
  /** Per-command timeout in milliseconds. */
  readonly timeoutMs: number
}

/**
 * Resolve the executable path of `aliyun`.
 * @param configuredPath - explicit path from config, or null to search PATH and common directories.
 * @returns the executable path, or null when none is accessible.
 */
export function resolveAliyunBinary(configuredPath: string | null): string | null {
  if (configuredPath !== null) return configuredPath
  const dirs = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(dir => dir.length > 0),
    ...FALLBACK_BIN_DIRS,
  ]
  const seen = new Set<string>()
  for (const dir of dirs) {
    if (seen.has(dir)) continue
    seen.add(dir)
    const candidate = path.join(dir, 'aliyun')
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Candidate absent or not executable; keep scanning remaining directories.
    }
  }
  return null
}

/** Build a child environment that keeps common Homebrew/system bin dirs on PATH. */
function buildEnv(): NodeJS.ProcessEnv {
  const existing = (process.env.PATH ?? '').split(path.delimiter).filter(dir => dir.length > 0)
  const parts = [...existing]
  for (const dir of FALLBACK_BIN_DIRS) {
    if (!parts.includes(dir)) parts.push(dir)
  }
  return { ...process.env, PATH: parts.join(path.delimiter) }
}

/**
 * Create a subprocess-backed {@link SlsCliRunner}.
 * @param options - binary override and timeout policy.
 * @returns the runner instance.
 */
export function createSlsCliRunner(options: SlsCliRunnerOptions): SlsCliRunner {
  const binary = resolveAliyunBinary(options.cliPath)
  const env = buildEnv()

  return {
    binary,
    exec(args: readonly string[], signal: AbortSignal): Promise<CliExecResult> {
      if (signal.aborted) return Promise.reject(new GatewayError('cancelled', ''))
      if (binary === null) return Promise.reject(new GatewayError('tool-unavailable', 'aliyun'))

      return new Promise<CliExecResult>((resolve, reject) => {
        const child = spawn(binary, [...args], { stdio: ['ignore', 'pipe', 'pipe'], env })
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

        const finishResolve = (result: CliExecResult): void => {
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
        }, options.timeoutMs)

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
            finishReject(new GatewayError('gateway-error', 'SLS CLI output exceeded 16 MiB limit'))
            return
          }
          if (timedOut) {
            finishReject(new GatewayError('gateway-error', 'SLS CLI timed out after ' + String(options.timeoutMs) + 'ms'))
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
      })
    },
  }
}
