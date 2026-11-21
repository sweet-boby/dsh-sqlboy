/**
 * One interactive card under one SQL code block: target pickers, the run
 * action, and the result panel.
 *
 * The card owns only its own DOM and one in-flight request; the conversation
 * itself (the Host's code block) is left untouched and stays visible.
 *
 * @module dsh-sqlboy/client/card
 */

import type { ConnectionTarget } from '../domain/result-set.js'
import { classifySql } from '../domain/statement.js'
import type { RunnerConfig } from '../wire.js'
import type { ConnectionsPayload } from '../wire.js'
import { executeSql, listDatabases } from './api.js'
import type { SqlFence } from './detect.js'
import { ResultPanel } from './grid.js'
import type { GridCopy } from './grid.js'
import { failureDetail, failureHeadline, failureHint, translate } from './i18n.js'
import { createDatabasePrefs } from './prefs.js'

/** Everything a card needs from the mount. */
export interface CardDeps {
  /** Copy table and dictionary. */
  readonly copy: GridCopy
  /** Bootstrap facts from the Host half. */
  readonly config: RunnerConfig
  /**
   * Connections, cached per page by the mount.
   * @returns the connections payload.
   */
  readonly connections: () => Promise<ConnectionsPayload>
}

/**
 * localStorage, or undefined when the browser refuses to expose it.
 * @returns the store, or undefined.
 */
function safeStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/** A live card bound to one code block. */
export class SqlCard {
  /** Element inserted after the Host's code card. */
  readonly root: HTMLElement
  private readonly bar: HTMLElement
  private readonly runButton: HTMLButtonElement
  private readonly connectionSelect: HTMLSelectElement
  private readonly databaseSelect: HTMLSelectElement
  private readonly chip: HTMLElement
  private readonly status: HTMLElement
  private readonly panel: ResultPanel
  private sql: string
  private controller: AbortController | null = null
  private disposed = false
  private databasesFor: string | null = null
  private readonly databasePrefs = createDatabasePrefs(safeStorage())

  /**
   * @param fence - the code block this card runs.
   * @param deps - copy, configuration, and the shared connection loader.
   */
  constructor(fence: SqlFence, private readonly deps: CardDeps) {
    const d = deps.copy.dictionary
    this.sql = fence.sql

    this.root = document.createElement('div')
    this.root.className = 'dsb-root'
    this.root.dataset.dshSqlRunner = 'card'

    this.bar = document.createElement('div')
    this.bar.className = 'dsb-bar'

    this.runButton = document.createElement('button')
    this.runButton.type = 'button'
    this.runButton.className = 'dsb-run'
    this.runButton.textContent = d.run
    this.runButton.title = d.runHint
    this.runButton.addEventListener('click', () => {
      void this.run()
    })

    this.connectionSelect = document.createElement('select')
    this.connectionSelect.className = 'dsb-select'
    this.connectionSelect.setAttribute('aria-label', d.connection)
    this.connectionSelect.addEventListener('change', () => {
      void this.refreshDatabases()
    })

    this.databaseSelect = document.createElement('select')
    this.databaseSelect.className = 'dsb-select'
    this.databaseSelect.setAttribute('aria-label', d.database)
    this.databaseSelect.disabled = true
    this.databaseSelect.addEventListener('change', () => {
      const connectionId = this.connectionSelect.value
      if (connectionId.length === 0) return
      const chosen = this.databaseSelect.value
      this.databasePrefs.set(connectionId, chosen.length === 0 ? null : chosen)
    })

    this.chip = document.createElement('span')
    this.chip.className = 'dsb-chip'

    const spacer = document.createElement('span')
    spacer.className = 'dsb-spacer'

    this.status = document.createElement('span')
    this.status.className = 'dsb-status'
    this.status.textContent = d.notRun

    this.bar.append(this.runButton, this.connectionSelect, this.databaseSelect, this.chip, spacer, this.status)

    this.panel = new ResultPanel(deps.copy, (copied) => {
      this.status.textContent = copied ? d.copied : d.notRun
    })

    this.root.append(this.bar, this.panel.element)
    this.root.addEventListener('keydown', (event) => {
      const keyboard = event as KeyboardEvent
      if (keyboard.key !== 'Enter' || !(keyboard.metaKey || keyboard.ctrlKey)) return
      keyboard.preventDefault()
      void this.run()
    })
    this.updateChip()
    void this.fillConnections()
  }

  /**
   * Take a re-read of the code block: a streamed reply keeps growing, and the
   * card must run what is on screen.
   * @param fence - the freshest read of the block.
   */
  update(fence: SqlFence): void {
    if (fence.sql === this.sql) return
    this.sql = fence.sql
    this.updateChip()
  }

  /** Abort the in-flight run, drop the panel, and detach from the DOM. */
  dispose(): void {
    this.disposed = true
    this.controller?.abort()
    this.controller = null
    this.panel.dispose()
    this.root.remove()
  }

  /** Show the statement shape and whether the policy will refuse it. */
  private updateChip(): void {
    const d = this.deps.copy.dictionary
    const info = classifySql(this.sql)
    const parts: string[] = []
    parts.push(info.statements > 1 ? String(info.statements) + ' ' + d.statements : info.keyword || 'SQL')
    const refused = this.deps.config.readOnly && info.kind !== 'read'
    parts.push(refused ? d.readOnly : d.readOnly)
    this.chip.textContent = parts.join(' · ')
    if (refused) {
      this.chip.dataset.tone = 'warn'
      this.chip.title = d.readOnlyBlocked
    } else {
      delete this.chip.dataset.tone
      this.chip.title = this.deps.config.readOnly ? d.readOnly : d.writable
    }
  }

  /** Populate the connection picker once, keeping any previous choice. */
  private async fillConnections(): Promise<void> {
    const d = this.deps.copy.dictionary
    const selected = this.connectionSelect.value
    const payload = await this.deps.connections()
    if (this.disposed) return
    if (!payload.ok) {
      this.setPlaceholder(this.connectionSelect, d.noConnections)
      this.runButton.disabled = true
      return
    }
    const targets = payload.targets
    if (targets.length === 0) {
      this.setPlaceholder(this.connectionSelect, d.noConnections)
      this.runButton.disabled = true
      return
    }
    const options = targets.map(target => this.option(target.id, describeTarget(target)))
    const preferred = selected.length > 0 ? selected : this.deps.config.defaultConnectionId ?? targets[0]?.id ?? ''
    this.connectionSelect.replaceChildren(...options)
    if (preferred.length > 0) this.connectionSelect.value = preferred
    this.runButton.disabled = false
    await this.refreshDatabases()
  }

  /** Load the database list for the selected connection. */
  private async refreshDatabases(): Promise<void> {
    const d = this.deps.copy.dictionary
    const connectionId = this.connectionSelect.value
    if (connectionId.length === 0) {
      this.databaseSelect.disabled = true
      return
    }
    if (this.databasesFor !== connectionId) {
      this.databasesFor = connectionId
      this.setPlaceholder(this.databaseSelect, d.defaultDatabase)
      this.databaseSelect.disabled = true
      const payload = await listDatabases(connectionId)
      if (this.disposed || this.connectionSelect.value !== connectionId) return
      const options = [this.option('', d.defaultDatabase)]
      if (payload.ok) {
        for (const name of payload.databases) options.push(this.option(name, name))
      }
      this.databaseSelect.replaceChildren(...options)
      if (payload.ok) {
        // A DBX connection often carries no default database, so the last choice
        // on this connection wins over configuration, which wins over nothing.
        const remembered = this.databasePrefs.get(connectionId)
        const wanted = remembered ?? this.deps.config.defaultDatabase
        if (wanted !== null && payload.databases.includes(wanted)) this.databaseSelect.value = wanted
        if (wanted !== null && !payload.databases.includes(wanted) && remembered !== null) {
          this.databasePrefs.set(connectionId, null)
        }
      }
    }
    this.databaseSelect.disabled = this.databaseSelect.options.length <= 1
  }

  /** Run, or cancel the run already in flight. */
  private async run(): Promise<void> {
    if (this.controller !== null) {
      this.controller.abort()
      return
    }
    const d = this.deps.copy.dictionary
    const connectionId = this.connectionSelect.value
    if (connectionId.length === 0) {
      this.panel.showFailure(d.toolUnavailable, d.noConnections)
      return
    }
    const controller = new AbortController()
    this.controller = controller
    this.setBusy(true)
    this.panel.showBusy()
    try {
      const payload = await executeSql(
        {
          sql: this.sql,
          connectionId,
          database: this.databaseSelect.value.length === 0 ? null : this.databaseSelect.value,
          maxRows: null,
        },
        controller.signal,
      )
      if (this.disposed) return
      if (payload.ok) {
        this.panel.show(payload.result)
        this.status.textContent = ''
      } else {
        this.panel.showFailure(
          failureHeadline(d, payload.failure.code),
          failureDetail(d, payload.failure.code, payload.failure.detail, this.deps.config.maxStatements),
          failureHint(d, payload.failure.detail),
        )
        this.status.textContent = d.error
      }
    } catch (error) {
      if (this.disposed) return
      if (controller.signal.aborted) {
        this.panel.showFailure(translate(d, 'cancelled'), '')
        this.status.textContent = translate(d, 'cancelled')
      } else {
        this.panel.showFailure(d.gatewayError, error instanceof Error ? error.message : String(error))
        this.status.textContent = d.error
      }
    } finally {
      if (this.controller === controller) this.controller = null
      if (!this.disposed) this.setBusy(false)
    }
  }

  /** Reflect the in-flight state on the run button and pickers. */
  private setBusy(busy: boolean): void {
    const d = this.deps.copy.dictionary
    this.runButton.textContent = busy ? d.cancel : d.run
    this.runButton.dataset.busy = String(busy)
    this.connectionSelect.disabled = busy
    this.databaseSelect.disabled = busy || this.databaseSelect.options.length <= 1
    if (busy) this.status.textContent = d.running
  }

  /** Build one option element. */
  private option(value: string, label: string): HTMLOptionElement {
    const option = document.createElement('option')
    option.value = value
    option.textContent = label
    return option
  }

  /** Replace a picker with a single disabled placeholder. */
  private setPlaceholder(select: HTMLSelectElement, label: string): void {
    select.replaceChildren(this.option('', label))
    select.disabled = true
  }
}

/** One-line description of a connection for the picker. */
function describeTarget(target: ConnectionTarget): string {
  const where = target.host === null ? '' : target.host + (target.port === null ? '' : ':' + target.port)
  return where.length === 0 ? target.name : target.name + ' · ' + where
}
