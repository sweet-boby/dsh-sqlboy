/**
 * Browser half: watches the conversation for SQL code cards and attaches a
 * runner below each one.
 *
 * The Host owns the code block and keeps rendering it; this half only adds a
 * sibling after it, and re-attaches if a re-render replaces that
 * block. Nothing writes back into the message.
 *
 * @module dsh-sqlboy/client
 */

import type { ConnectionsPayload, RunnerConfig } from '../wire.js'
import { invalidateDatabasesCache, invalidateRunnerConfig, listConnections, runnerConfig } from './api.js'
import { SqlCard } from './card.js'
import { CARD_SELECTOR, readFence } from './detect.js'
import { dictionaryFor } from './i18n.js'
import { installStyles } from './styles.js'
import { SchemaCatalog } from './catalog.js'

/** No Host services are required by the browser half. */
export const inject: string[] = []

/** Quiet period before a still-streaming code block gets a runner. */
const SETTLE_MS = 350

/** The locale registry the DSH client publishes. */
interface LocaleRuntime {
  /**
   * Current locale state.
   * @returns the snapshot whose 'active' field names the language.
   */
  getLocale(): { readonly active: string }
  /**
   * Watch for locale switches.
   * @param listener - called on every snapshot change.
   * @returns unsubscribe.
   */
  subscribe(listener: () => void): () => void
}

/** The slice of the client cordis context this plugin uses. */
export interface ClientContext {
  /**
   * Resolve a service.
   * @param service - cordis service key.
   * @returns the service, or undefined.
   */
  get?: (service: string) => unknown
  /**
   * Run a registration once the named services are available.
   * @param services - required service keys.
   * @param register - receives the child context.
   */
  inject?: (services: string[], register: (child: ClientContext) => void) => void
  /**
   * Tie a registration to the plugin fiber's lifetime.
   * @param register - runs once, returns its cleanup.
   * @param label - diagnostic label for the effect.
   */
  effect?: (register: () => (() => void) | undefined, label: string) => void
}

/**
 * Load the browser half.
 * @param ctx - client cordis context.
 */
export function apply(ctx: ClientContext): void {
  if (typeof document === 'undefined') return
  let stop: (() => void) | null = null
  let unsubscribe: (() => void) | null = null

  /** (Re)start the runner for one locale. */
  const start = (locale: LocaleRuntime | null): void => {
    stop?.()
    unsubscribe?.()
    unsubscribe = null
    const language = locale === null ? navigator.language || 'en' : locale.getLocale().active
    stop = mountRunner(language)
    if (locale !== null) {
      // A switch swaps every sentence the card shows, so rebuild the cards.
      unsubscribe = locale.subscribe(() => { start(locale) })
    }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['locale'], child => { start((child.get?.('locale') ?? null) as LocaleRuntime | null) })
  } else {
    start(null)
  }
  ctx.effect?.(() => () => {
    unsubscribe?.()
    stop?.()
  }, 'dsh-sqlboy: conversation cards')
}

/**
 * Attach a runner below every SQL code card, and keep doing so.
 * @param language - BCP 47 locale id the copy follows.
 * @returns the cleanup for this mount.
 */
function mountRunner(language: string): () => void {
  const dictionary = dictionaryFor(language)
  const copy = { dictionary }
  const removeStyles = installStyles()
  const cards = new Map<HTMLElement, SqlCard>()
  const timers = new Map<HTMLElement, number>()
  let configRequest: Promise<RunnerConfig> | null = null
  let connectionsRequest: Promise<ConnectionsPayload> | null = null
  let cachedConnections: { readonly payload: ConnectionsPayload; readonly fetchedAt: number } | null = null
  let lastConnectionsFailed = false
  let disabled = false
  let pending = new Set<HTMLElement>()

  /** How long a successful connection list stays fresh before automatic re-check. */
  const CONNECTIONS_TTL_MS = 30_000

  /** Bootstrap facts, or null when the Host half is not installed. */
  const ensureConfig = async (): Promise<RunnerConfig | null> => {
    configRequest ??= runnerConfig()
    try {
      return await configRequest
    } catch {
      configRequest = null
      return null
    }
  }

  /** Catalog facts for every editor on this page; built with the first card. */
  let catalog: SchemaCatalog | null = null

  /**
   * Fetch connections, sharing one in-flight call across cards.
   * Failed responses are never cached so the next probe or button press retries.
   */
  const connections = async (force = false): Promise<ConnectionsPayload> => {
    if (!force && cachedConnections !== null && Date.now() - cachedConnections.fetchedAt < CONNECTIONS_TTL_MS) {
      return cachedConnections.payload
    }
    if (force) {
      cachedConnections = null
      if (lastConnectionsFailed) {
        invalidateRunnerConfig()
        configRequest = null
      }
    }
    if (connectionsRequest === null || force) {
      const request = listConnections()
        .catch((error: unknown): ConnectionsPayload => ({
          ok: false,
          failure: {
            code: 'tool-unavailable',
            detail: error instanceof Error ? error.message : String(error),
          },
        }))
        .then(payload => {
          if (connectionsRequest === request) connectionsRequest = null
          if (payload.ok && payload.targets.length > 0) {
            cachedConnections = { payload, fetchedAt: Date.now() }
            lastConnectionsFailed = false
          } else {
            cachedConnections = null
            lastConnectionsFailed = !payload.ok
          }
          return payload
        })
      connectionsRequest = request
    }
    return await connectionsRequest
  }

  /** Force-refresh connections and push the latest targets to every mounted card. */
  const refreshConnections = async (): Promise<ConnectionsPayload> => {
    invalidateDatabasesCache()
    const payload = await connections(true)
    for (const instance of cards.values()) {
      void instance.applyConnections(payload)
    }
    return payload
  }

  /** Attach or refresh one card. */
  const consider = (card: HTMLElement): void => {
    if (disabled || !card.isConnected) return
    const fence = readFence(card)
    const existing = cards.get(card)
    if (existing !== undefined) {
      if (fence !== null) {
        existing.attach()
        existing.update(fence)
      }
      return
    }
    if (fence === null) return
    const previous = timers.get(card)
    if (previous !== undefined) window.clearTimeout(previous)
    const timer = window.setTimeout(() => {
      timers.delete(card)
      void attach(card)
    }, SETTLE_MS)
    timers.set(card, timer)
  }

  /** Create the card once the block has settled. */
  const attach = async (card: HTMLElement): Promise<void> => {
    if (disabled || cards.has(card) || !card.isConnected) return
    const config = await ensureConfig()
    if (config === null) {
      disabled = true
      return
    }
    if (disabled || cards.has(card) || !card.isConnected) return
    const fence = readFence(card)
    if (fence === null) return
    catalog ??= new SchemaCatalog(config.completion === true)
    const instance = new SqlCard(fence, { copy, config, connections, refreshConnections, catalog })
    cards.set(card, instance)
  }

  /** Drop runners whose code block was replaced by the Host. */
  const sweep = (): void => {
    for (const [card, instance] of cards) {
      if (card.isConnected) continue
      instance.dispose()
      cards.delete(card)
    }
    for (const [card, timer] of timers) {
      if (card.isConnected) continue
      window.clearTimeout(timer)
      timers.delete(card)
    }
  }

  /** Process the cards touched since the last flush. */
  const flush = (): void => {
    const queued = pending
    pending = new Set()
    for (const card of queued) consider(card)
    sweep()
  }

  /** Collect the card a node belongs to, when it belongs to one. */
  const ownerCard = (node: Node | null): HTMLElement | null => {
    const element = node instanceof Element ? node : node?.parentElement ?? null
    if (element === null) return null
    return element.closest<HTMLElement>(CARD_SELECTOR)
  }

  let frame: number | null = null
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const owner = ownerCard(record.target)
      if (owner !== null) pending.add(owner)
      if (record.type !== 'childList') continue
      for (const removed of record.removedNodes) {
        if (!(removed instanceof Element) || !removed.matches('.dsb-card-body')) continue
        for (const [fence, instance] of cards) {
          if (fence.isConnected && instance.ownsMount(removed)) pending.add(fence)
        }
      }
      for (const node of Array.from(record.addedNodes)) {
        if (!(node instanceof Element)) continue
        const direct = node.closest<HTMLElement>(CARD_SELECTOR)
        if (direct !== null) pending.add(direct)
        for (const inner of Array.from(node.querySelectorAll<HTMLElement>(CARD_SELECTOR))) pending.add(inner)
      }
    }
    if (pending.size > 0 || records.some(record => record.removedNodes.length > 0)) {
      if (frame === null) frame = window.requestAnimationFrame(() => {
        frame = null
        flush()
      })
    }
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })

  // One selection watcher for every card: a reader dragging across a statement
  // changes which source each card would run, and per-card listeners would be
  // one document listener per code block.
  let selectionQueued = false
  const onSelectionChange = (): void => {
    if (selectionQueued) return
    selectionQueued = true
    window.requestAnimationFrame(() => {
      selectionQueued = false
      for (const instance of cards.values()) instance.refreshSelection()
    })
  }
  document.addEventListener('selectionchange', onSelectionChange)

  // Recover automatically when the user returns to this tab or network returns
  // after a sleep/outage where DBX connections previously failed.
  const onRecover = (): void => {
    if (disabled || cards.size === 0) return
    if (document.visibilityState === 'hidden') return
    if (lastConnectionsFailed || cachedConnections === null) {
      void refreshConnections()
    }
  }
  document.addEventListener('visibilitychange', onRecover)
  window.addEventListener('online', onRecover)

  for (const card of Array.from(document.querySelectorAll<HTMLElement>(CARD_SELECTOR))) pending.add(card)
  flush()

  return () => {
    disabled = true
    observer.disconnect()
    if (frame !== null) window.cancelAnimationFrame(frame)
    document.removeEventListener('selectionchange', onSelectionChange)
    document.removeEventListener('visibilitychange', onRecover)
    window.removeEventListener('online', onRecover)
    for (const timer of timers.values()) window.clearTimeout(timer)
    timers.clear()
    for (const instance of cards.values()) instance.dispose()
    cards.clear()
    catalog?.dispose()
    catalog = null
    removeStyles()
  }
}
