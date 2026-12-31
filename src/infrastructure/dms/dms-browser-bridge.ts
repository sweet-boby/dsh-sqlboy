/**
 * Browser-bridge port for executing DMS console requests inside an
 * authenticated Chromium session (Chrome CDP or Ego Lite).
 *
 * @module dsh-sqlboy/infrastructure/dms/dms-browser-bridge
 */

/** Supported browser-bridge backends. */
export type DmsBridgeDriver = 'cdp' | 'ego-browser'

/** Target DMS console origin for an in-page evaluation. */
export type DmsEvalTarget = 'sql-console' | 'order-page'

/** Per-evaluation options passed to {@link DmsBrowserBridge.evaluateOnDms}. */
export interface DmsEvalOptions {
  /** Target DMS origin (`'sql-console'` by default). */
  readonly target?: DmsEvalTarget | undefined
  /** Force a fresh navigation/reload of the target DMS page before evaluating. */
  readonly forceReload?: boolean | undefined
}

/** Minimal browser execution port consumed by {@link DmsSqlGateway}. */
export interface DmsBrowserBridge {
  /** Active bridge backend name. */
  readonly driver: DmsBridgeDriver
  /** True when the configured backend is present on this host (connection may still be lazy). */
  readonly available: boolean
  /**
   * Run an async JavaScript function body inside the DMS SQL console page.
   * The body receives a single JSON-serializable parameter named `arg`.
   * @param fnBody - async function body executed in the DMS page context.
   * @param arg - JSON-serializable input exposed as `arg`.
   * @param signal - caller cancellation.
   * @param options - optional recovery controls such as `forceReload`.
   * @returns the JSON-serializable value returned by `fnBody`.
   */
  evaluateOnDms<T>(fnBody: string, arg: unknown, signal: AbortSignal, options?: DmsEvalOptions): Promise<T>
  /**
   * Release any browser tabs, sockets, or timers owned by this bridge.
   * Never closes tabs opened directly by the user.
   */
  dispose(): Promise<void>
}

/** Canonical DMS SQL console entry URL. */
export const DMS_CONSOLE_ENTRY_URL = 'https://dmsnext.console.aliyun.com/_console/sql-console'

/** Canonical DMS data-change order entry URL. */
export const DMS_ORDER_ENTRY_URL = 'https://dms.aliyun.com/order/page'

/** Hostnames used by Alibaba Cloud interactive sign-in redirects. */
const LOGIN_HOSTNAMES = new Set([
  'account.aliyun.com',
  'signin.aliyun.com',
  'passport.aliyun.com',
  'login.aliyun.com',
])

/**
 * Determine whether a URL points to an Alibaba Cloud login page.
 * @param url - candidate page URL.
 * @returns true when the host belongs to Alibaba Cloud authentication.
 */
export function isAliyunLoginUrl(url: string): boolean {
  if (url.trim().length === 0) return false
  try {
    const parsed = new URL(url)
    return LOGIN_HOSTNAMES.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * Determine whether a URL belongs to the DMS Next console origin.
 * @param url - candidate page URL.
 * @returns true when the host is `dmsnext.console.aliyun.com`.
 */
export function isDmsConsoleUrl(url: string): boolean {
  if (url.trim().length === 0) return false
  try {
    const parsed = new URL(url)
    return parsed.hostname.toLowerCase() === 'dmsnext.console.aliyun.com'
  } catch {
    return false
  }
}

/**
 * Determine whether a URL belongs to the DMS order console origin.
 * @param url - candidate page URL.
 * @returns true when the host is `dms.aliyun.com`.
 */
export function isDmsOrderUrl(url: string): boolean {
  if (url.trim().length === 0) return false
  try {
    const parsed = new URL(url)
    return parsed.hostname.toLowerCase() === 'dms.aliyun.com'
  } catch {
    return false
  }
}

/**
 * Extract the string payload delimited by sentinel markers from noisy stdout.
 * Uses the last start marker so earlier log lines cannot break parsing.
 * @param output - raw stdout text.
 * @param startMarker - unique opening delimiter.
 * @param endMarker - unique closing delimiter.
 * @returns the delimited substring, or null when absent.
 */
export function extractMarkedPayload(output: string, startMarker: string, endMarker: string): string | null {
  const start = output.lastIndexOf(startMarker)
  if (start === -1) return null
  const contentStart = start + startMarker.length
  const end = output.indexOf(endMarker, contentStart)
  if (end === -1) return null
  return output.slice(contentStart, end).trim()
}
