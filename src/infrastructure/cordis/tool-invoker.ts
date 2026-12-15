/**
 * Adapter over the DSH tool registry: the only place in this plugin that knows a
 * tool call is a cordis service call. Everything above talks to {@link ToolInvoker}.
 *
 * Supports DSH 0.3.0+ composable registry batch execution (`execute({ calls, signal })`
 * detected via `setRoot`/`setHosts`/`include`/`guard`), DSH 0.2.2+ batch execution
 * (`setExecutor`/`executable`), and legacy single-call execution
 * (`execute({ name, arguments, callId, signal })`).
 *
 * Failures carry a code plus text that already came from outside this plugin (a
 * tool name, a driver error), never a composed sentence: the card owns copy.
 *
 * @module dsh-sqlboy/infrastructure/cordis/tool-invoker
 */

import type { ToolCallOutcome, ToolCallRequest, ToolInvoker } from '../../application/ports.js'
import type { HealthPayload } from '../../wire.js'

/** One tool call block passed to DSH 0.2.2+ batch tool execution. */
export interface HostToolCallBlock {
  readonly type: 'tool_call'
  readonly id: string
  readonly name: string
  readonly arguments: string
}

/** Batch execution input for DSH 0.2.2+ ToolsService. */
export interface HostToolBatchInput {
  readonly calls: readonly HostToolCallBlock[]
  readonly signal: AbortSignal
}

/** Legacy single-call input for older DSH ToolsService releases. */
export interface HostToolSingleInput {
  readonly name: string
  readonly arguments: unknown
  readonly callId: string
  readonly signal: AbortSignal
}

/** Batch execution result returned by DSH 0.2.2+ ToolsService. */
export interface HostToolBatchResult {
  readonly results: readonly {
    readonly callId: string
    readonly result: HostToolResult
  }[]
}

/** The slice of the Host tool runtime this adapter uses. */
export interface HostToolRuntime {
  /**
   * Look one tool up by its public name.
   * @param name - public tool name.
   * @returns the tool definition, or undefined when it is not registered.
   */
  get(name: string): unknown
  /** Optional batch-era method indicating DSH 0.3.0+ composable ToolsService. */
  setRoot?(registry: unknown): unknown
  /** Optional batch-era method indicating DSH 0.3.0+ composable ToolsService. */
  setHosts?(registry: unknown): unknown
  /** Optional batch-era method indicating DSH 0.3.0+ composable ToolsService. */
  include?(registry: unknown): unknown
  /** Optional batch-era method indicating DSH 0.3.0+ composable ToolsService. */
  guard?(guard: unknown): unknown
  /** Optional batch-era method indicating DSH 0.2.2+ ToolsService. */
  executable?(name: string): unknown
  /** Optional batch-era method indicating DSH 0.2.2+ ToolsService. */
  setExecutor?(executor: unknown): unknown
  /**
   * Dispatch one call (or a single-element batch) through the Host policy pipeline.
   * @param input - batch input (DSH 0.2.2+ / 0.3.0+) or single-call input (legacy).
   * @returns the Host projection of the result.
   */
  execute(input: HostToolBatchInput | HostToolSingleInput): Promise<HostToolBatchResult | HostToolResult>
}

/** The tool result fields this adapter reads. */
export interface HostToolResult {
  readonly isError: boolean
  readonly content: readonly { readonly type: string; readonly text?: string }[]
  readonly error?: { readonly message?: string }
}

/** How the adapter reaches the Host registry. */
export interface ToolInvokerHost {
  /**
   * Resolve a cordis service by key.
   * @param service - service key, for example 'tools'.
   * @returns the service, or undefined when it is not loaded.
   */
  get(service: string): unknown
}

/** Core DBX MCP tools required for normal browsing and querying. */
const CORE_DBX_TOOLS = [
  'dbx_list_connections',
  'dbx_list_databases',
  'dbx_list_tables',
  'dbx_describe_table',
  'dbx_execute_query',
] as const

/** Optional DBX MCP tools that hand off queries or tables to the DBX desktop UI. */
const DESKTOP_DBX_TOOLS = [
  'dbx_execute_and_show',
  'dbx_open_table',
] as const

/** Monotonic call ids keep concurrent card runs distinguishable in Host diagnostics. */
let callSequence = 0

/**
 * Inspect whether the Host tool service and DBX MCP tools are registered.
 * @param host - cordis context or service resolver.
 * @param serverName - configured MCP server namespace, e.g. 'dbx'.
 * @returns readiness facts for the health endpoint.
 */
export function inspectDbxTools(host: ToolInvokerHost, serverName: string): HealthPayload {
  const runtime = host.get('tools')
  const prefix = 'mcp__' + serverName + '__'
  if (runtime === undefined) {
    return {
      ok: false,
      toolsService: false,
      serverName,
      registeredTools: [],
      missingCoreTools: CORE_DBX_TOOLS.map(name => prefix + name),
      desktopHandoffAvailable: false,
    }
  }
  const tools = runtime as HostToolRuntime
  const registeredTools: string[] = []
  const missingCoreTools: string[] = []
  for (const raw of CORE_DBX_TOOLS) {
    const full = prefix + raw
    if (safeGetTool(tools, full) !== undefined) registeredTools.push(full)
    else missingCoreTools.push(full)
  }
  let desktopCount = 0
  for (const raw of DESKTOP_DBX_TOOLS) {
    const full = prefix + raw
    if (safeGetTool(tools, full) !== undefined) {
      registeredTools.push(full)
      desktopCount += 1
    }
  }
  return {
    ok: missingCoreTools.length === 0,
    toolsService: true,
    serverName,
    registeredTools,
    missingCoreTools,
    desktopHandoffAvailable: desktopCount > 0,
  }
}

/**
 * Build the invoker over a cordis context.
 * @param host - the cordis context (or any service resolver).
 * @returns an invoker that reports a missing tool registry as an unavailable tool.
 */
export function createToolInvoker(host: ToolInvokerHost): ToolInvoker {
  return {
    async call(request: ToolCallRequest): Promise<ToolCallOutcome> {
      const runtime = host.get('tools')
      if (runtime === undefined) return { ok: false, code: 'tool-unavailable', detail: 'tools' }
      const tools = runtime as HostToolRuntime
      if (safeGetTool(tools, request.name) === undefined) {
        return { ok: false, code: 'tool-unavailable', detail: request.name }
      }
      callSequence += 1
      const callId = 'dsh-sqlboy-' + String(callSequence)
      const batchMode =
        typeof tools.setRoot === 'function' ||
        typeof tools.setHosts === 'function' ||
        typeof tools.include === 'function' ||
        typeof tools.guard === 'function' ||
        typeof tools.setExecutor === 'function' ||
        typeof tools.executable === 'function'
      try {
        const raw = batchMode
          ? await tools.execute({
            calls: [{
              type: 'tool_call',
              id: callId,
              name: request.name,
              arguments: JSON.stringify(request.arguments),
            }],
            signal: request.signal,
          })
          : await tools.execute({
            name: request.name,
            arguments: request.arguments,
            callId,
            signal: request.signal,
          })
        const result = unwrapToolResult(raw, callId)
        if (result === null) {
          return { ok: false, code: 'gateway-error', detail: '' }
        }
        const text = result.content
          .filter(block => block.type === 'text' && typeof block.text === 'string')
          .map(block => block.text ?? '')
          .join('\n')
        if (result.isError) {
          return { ok: false, code: 'gateway-error', detail: text.length > 0 ? text : result.error?.message ?? '' }
        }
        return { ok: true, text }
      } catch (error) {
        if (request.signal.aborted) return { ok: false, code: 'cancelled', detail: '' }
        return { ok: false, code: 'gateway-error', detail: unwrapErrorMessage(error) }
      }
    },
  }
}

/** Look up one tool safely when a registry has no selected root yet (DSH 0.3.0+). */
function safeGetTool(tools: HostToolRuntime, name: string): unknown {
  try {
    return tools.get(name)
  } catch {
    return undefined
  }
}

/** Normalize either a batch envelope or a direct single-call result. */
function unwrapToolResult(raw: HostToolBatchResult | HostToolResult, callId: string): HostToolResult | null {
  if ('results' in raw && Array.isArray(raw.results)) {
    const matched = raw.results.find(item => item.callId === callId) ?? raw.results[0]
    return matched === undefined ? null : matched.result
  }
  if ('content' in raw && Array.isArray(raw.content)) {
    return raw
  }
  return null
}

/**
 * Extract the underlying cause message when the Host wraps failures (for
 * example ToolBatchExecutionError wrapping an MCP transport error).
 */
function unwrapErrorMessage(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth += 1) {
    const message = current instanceof Error ? current.message : String(current)
    if (message.length > 0 && !parts.includes(message)) parts.push(message)
    current = current instanceof Error && 'cause' in current ? current.cause : undefined
  }
  if (parts.length <= 1) return parts[0] ?? ''
  // Prefer the root cause over a generic batch wrapper sentence.
  const specific = parts.filter(part => part !== 'Tool batch execution failed')
  return specific.length > 0 ? specific.join(': ') : parts.join(': ')
}
