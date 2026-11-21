/**
 * Adapter over the DSH tool registry: the only place in this plugin that knows a
 * tool call is a cordis service call. Everything above talks to {@link ToolInvoker}.
 *
 * Failures carry a code plus text that already came from outside this plugin (a
 * tool name, a driver error), never a composed sentence: the card owns copy.
 *
 * @module dsh-sqlboy/infrastructure/cordis/tool-invoker
 */

import type { ToolCallOutcome, ToolCallRequest, ToolInvoker } from '../../application/ports.js'

/** The slice of the Host tool runtime this adapter uses. */
export interface HostToolRuntime {
  /**
   * Look one tool up by its public name.
   * @param name - public tool name.
   * @returns the tool definition, or undefined when it is not registered.
   */
  get(name: string): unknown
  /**
   * Dispatch one call through the Host policy pipeline.
   * @param input - tool name, arguments, call identity, and cancellation.
   * @returns the Host projection of the result.
   */
  execute(input: {
    readonly name: string
    readonly arguments: unknown
    readonly callId: string
    readonly signal: AbortSignal
  }): Promise<HostToolResult>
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

/** Monotonic call ids keep concurrent card runs distinguishable in Host diagnostics. */
let callSequence = 0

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
      if (tools.get(request.name) === undefined) {
        return { ok: false, code: 'tool-unavailable', detail: request.name }
      }
      callSequence += 1
      try {
        const result = await tools.execute({
          name: request.name,
          arguments: request.arguments,
          callId: 'dsh-sqlboy-' + String(callSequence),
          signal: request.signal,
        })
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
        return { ok: false, code: 'gateway-error', detail: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
