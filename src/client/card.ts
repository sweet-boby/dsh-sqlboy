/**
 * One interactive card under one SQL code block: target pickers, the run
 * action, and the result panel.
 *
 * The card owns only its own DOM and one in-flight request; the conversation
 * itself (the Host's code block) is never rewritten. A mouse selection inside
 * that block narrows the run to the selected statements. Edit mode hides the
 * block behind an editor seeded with its SQL; while it is open the draft is what
 * runs, and switching back shows the reply's original text again with the draft
 * kept for the next edit.
 *
 * @module dsh-sqlboy/client/card
 */

import type { ConnectionTarget } from '../domain/result-set.js'
import { isDraftModified } from '../domain/sql-draft.js'
import { pickRunSql } from '../domain/sql-selection.js'
import { extractTableRefs } from '../domain/sql-table.js'
import { classifySql } from '../domain/statement.js'
import type { RunnerConfig } from '../wire.js'
import type { ConnectionsPayload } from '../wire.js'
import { describeColumns, executeSql, listDatabases } from './api.js'
import type { SqlFence } from './detect.js'
import type { SchemaCatalog } from './catalog.js'
import { SqlEditor } from './editor.js'
import { ResultPanel } from './grid.js'
import type { GridCopy } from './grid.js'
import { failureDetail, failureHeadline, failureHint, translate } from './i18n.js'
import { createDatabasePrefs } from './prefs.js'
import { readSelectionSql } from './selection.js'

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
  /** Page-scoped catalog cache the editor completes from. */
  readonly catalog: SchemaCatalog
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
  private readonly editButton: HTMLButtonElement
  private readonly editor: SqlEditor
  private readonly connectionSelect: HTMLSelectElement
  private readonly databaseSelect: HTMLSelectElement
  private readonly chip: HTMLElement
  private readonly status: HTMLElement
  private readonly panel: ResultPanel
  private sql: string
  private selection: string | null = null
  /** Edited copy of the block; null until the reader first opens the editor. */
  private draft: string | null = null
  private controller: AbortController | null = null
  private catalog: AbortController | null = null
  private disposed = false
  private databaseLoad = 0
  private targets: readonly ConnectionTarget[] = []
  private readonly databasePrefs = createDatabasePrefs(safeStorage())

  /**
   * @param fence - the code block this card runs.
   * @param deps - copy, configuration, and the shared connection loader.
   */
  constructor(private fence: SqlFence, private readonly deps: CardDeps) {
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
    this.runButton.disabled = true
    this.runButton.textContent = d.run
    this.runButton.title = d.runHint
    // Pressing the button must not collapse the selection it is about to run.
    this.runButton.addEventListener('mousedown', event => { event.preventDefault() })
    this.runButton.addEventListener('click', () => {
      void this.run()
    })

    this.editButton = document.createElement('button')
    this.editButton.type = 'button'
    this.editButton.className = 'dsb-action dsb-edit'
    this.editButton.addEventListener('click', () => { this.toggleEdit() })

    this.editor = new SqlEditor(d, {
      onInput: () => { this.onDraftInput() },
      onExit: () => { this.toggleEdit() },
      onRevert: () => { this.revertDraft() },
      onRun: () => { void this.run() },
    }, {
      catalog: deps.catalog,
      target: () => this.completionTarget(),
    })

    this.connectionSelect = document.createElement('select')
    this.connectionSelect.className = 'dsb-select'
    this.connectionSelect.setAttribute('aria-label', d.connection)
    this.connectionSelect.addEventListener('change', () => {
      this.databasePrefs.setConnection(this.connectionSelect.value)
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
      this.databasePrefs.setTarget(connectionId, chosen || null)
      this.refreshEditorTarget()
    })

    this.chip = document.createElement('span')
    this.chip.className = 'dsb-chip'

    const spacer = document.createElement('span')
    spacer.className = 'dsb-spacer'

    this.status = document.createElement('span')
    this.status.className = 'dsb-status'
    this.status.textContent = d.notRun

    this.bar.append(this.runButton, this.editButton, this.connectionSelect, this.databaseSelect, this.chip, spacer, this.status)

    this.panel = new ResultPanel(deps.copy, (copied) => {
      this.status.textContent = copied ? d.copied : d.notRun
    })

    this.root.append(this.editor.element, this.bar, this.panel.element)
    this.root.addEventListener('keydown', (event) => {
      const keyboard = event as KeyboardEvent
      // The editor's own keymap already ran this press.
      if (keyboard.defaultPrevented) return
      if (keyboard.key !== 'Enter' || !(keyboard.metaKey || keyboard.ctrlKey)) return
      keyboard.preventDefault()
      void this.run()
    })
    this.updateEditButton()
    this.updateChip()
    void this.fillConnections()
  }

  /**
   * Take a re-read of the code block: a streamed reply keeps growing, and the
   * card must run what is on screen.
   * @param fence - the freshest read of the block.
   */
  update(fence: SqlFence): void {
    this.fence = fence
    if (fence.sql === this.sql) return
    // An untouched draft follows the reply; an edited one is the reader's work.
    const followsReply = !isDraftModified(this.draft, this.sql)
    this.sql = fence.sql
    if (followsReply && this.draft !== null) {
      this.draft = fence.sql
      this.editor.text = fence.sql
    }
    this.selection = null
    this.updateEditButton()
    this.updateChip()
  }

  /**
   * Re-read the mouse selection inside this block, called by the mount's one
   * selection watcher.
   */
  refreshSelection(): void {
    if (this.disposed) return
    const selected = this.readSelection()
    if (selected === this.selection) return
    this.selection = selected
    this.refreshRunLabel()
    this.updateChip()
  }

  /** Abort the in-flight run, drop the panel, and detach from the DOM. */
  dispose(): void {
    this.disposed = true
    this.controller?.abort()
    this.controller = null
    this.catalog?.abort()
    this.catalog = null
    this.hideBlock(false)
    this.editor.dispose()
    this.panel.dispose()
    this.root.remove()
  }

  /** The source one run sends: the selection when there is one, of the draft while editing. */
  private effectiveSql(): string {
    return pickRunSql(this.selection, this.editor.isOpen ? this.editor.text : this.sql)
  }

  /** The selection that narrows the run, read from whichever surface is showing. */
  private readSelection(): string | null {
    return this.editor.isOpen ? this.editor.selectedText() : readSelectionSql(this.fence.code)
  }

  /** Switch between the reply's block and the editor. */
  private toggleEdit(): void {
    if (this.editor.isOpen) {
      this.draft = this.editor.text
      this.editor.close()
      this.hideBlock(false)
    } else {
      this.draft ??= this.sql
      this.editor.text = this.draft
      this.hideBlock(true)
      this.editor.open(this.fence.label)
      this.refreshEditorTarget()
    }
    this.selection = null
    this.refreshRunLabel()
    this.updateEditButton()
    this.updateChip()
  }

  /** Resolve the catalog database without changing the SQL execution target. */
  private completionTarget() {
    const connectionId = this.connectionSelect.value
    const fallback = this.targets.find(target => target.id === connectionId)?.database
    return { connectionId, database: this.databaseSelect.value || fallback || null }
  }

  /** Invalidate old candidates and prefetch the new target's metadata. */
  private refreshEditorTarget(): void {
    if (!this.editor.isOpen) return
    this.editor.targetChanged()
    if (!this.deps.config.completion) return
    const target = this.completionTarget()
    if (target.database !== null) void this.deps.catalog.tables(target)
    for (const ref of extractTableRefs(this.editor.text, 8)) {
      if (target.database !== null || ref.schema !== null) void this.deps.catalog.columns(target, ref.qualified)
    }
  }

  /** Throw the edits away and edit the reply's SQL again. */
  private revertDraft(): void {
    this.draft = this.sql
    this.editor.text = this.sql
    this.onDraftInput()
  }

  /** Typing, caret, or selection moved inside the editor. */
  private onDraftInput(): void {
    if (this.disposed) return
    this.draft = this.editor.text
    this.selection = this.editor.selectedText()
    this.refreshRunLabel()
    this.updateEditButton()
    this.updateChip()
  }

  /**
   * Hide or reveal the Host's block. Only an attribute is set; the block's
   * content and React ownership are untouched.
   */
  private hideBlock(hidden: boolean): void {
    if (hidden) this.fence.card.dataset.dsbEditing = 'true'
    else delete this.fence.card.dataset.dsbEditing
  }

  /** Label and modified marker of the edit toggle. */
  private updateEditButton(): void {
    const d = this.deps.copy.dictionary
    const open = this.editor.isOpen
    const modified = isDraftModified(this.draft, this.sql)
    this.editButton.textContent = open ? d.showOriginal : d.edit
    this.editButton.title = open ? d.originalHint : d.editHint
    this.editButton.setAttribute('aria-pressed', String(open))
    this.editor.setModified(modified)
    if (modified) this.editButton.dataset.modified = 'true'
    else delete this.editButton.dataset.modified
  }

  /** Run button text for the current selection, unless a run is in flight. */
  private refreshRunLabel(): void {
    if (this.controller !== null) return
    const d = this.deps.copy.dictionary
    this.runButton.textContent = this.selection === null ? d.run : d.runSelection
  }

  /** Show the statement shape and whether the policy will refuse it. */
  private updateChip(): void {
    const d = this.deps.copy.dictionary
    const info = classifySql(this.effectiveSql())
    const whole = classifySql(this.editor.isOpen ? this.editor.text : this.sql)
    const parts: string[] = []
    if (this.editor.isOpen) parts.push(isDraftModified(this.draft, this.sql) ? d.modified : d.editing)
    if (this.selection !== null) parts.push(d.selection)
    parts.push(info.statements > 1 ? String(info.statements) + ' ' + d.statements : info.keyword || 'SQL')
    const refused = this.deps.config.readOnly && info.kind !== 'read'
    parts.push(this.deps.config.readOnly ? d.readOnly : d.writable)
    this.chip.textContent = parts.join(' · ')
    if (refused) {
      this.chip.dataset.tone = 'warn'
      this.chip.title = d.readOnlyBlocked
      return
    }
    delete this.chip.dataset.tone
    // A block that holds several statements is runnable only one at a time.
    this.chip.title = this.selection === null && whole.statements > 1 ? d.multiStatementHint : d.runHint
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
    this.targets = targets
    const options = targets.map(target => this.option(target.id, describeTarget(target)))
    const preferred = [selected, this.databasePrefs.lastConnection(), this.deps.config.defaultConnectionId]
      .find(id => targets.some(target => target.id === id))
    this.connectionSelect.replaceChildren(...options)
    if (preferred !== undefined && preferred !== null) this.connectionSelect.value = preferred
    await this.refreshDatabases()
  }

  /** Load the database list, ignoring responses from superseded selections. */
  private async refreshDatabases(): Promise<void> {
    const load = ++this.databaseLoad
    const d = this.deps.copy.dictionary
    const connectionId = this.connectionSelect.value
    this.setPlaceholder(this.databaseSelect, d.defaultDatabase)
    this.runButton.disabled = true
    if (connectionId.length === 0) return
    const remembered = this.databasePrefs.get(connectionId)
    const wanted = remembered === undefined ? this.deps.config.defaultDatabase : remembered
    this.refreshEditorTarget()
    const payload = await listDatabases(connectionId).catch(() => null)
    if (this.disposed || load !== this.databaseLoad) return
    const options = [this.option('', d.defaultDatabase)]
    if (payload?.ok === true) {
      for (const name of payload.databases) options.push(this.option(name, name))
      if (wanted !== null && !payload.databases.includes(wanted) && remembered !== undefined) {
        this.databasePrefs.set(connectionId, null)
      }
    } else if (wanted !== null) {
      // A failed listing is not evidence that the saved database disappeared.
      options.push(this.option(wanted, wanted))
    }
    this.databaseSelect.replaceChildren(...options)
    if (wanted !== null && options.some(option => option.value === wanted)) this.databaseSelect.value = wanted
    this.databaseSelect.disabled = options.length <= 1
    this.runButton.disabled = false
    this.refreshEditorTarget()
  }

  /** Run, or cancel the run already in flight. */
  private async run(): Promise<void> {
    if (this.controller !== null) {
      this.controller.abort()
      return
    }
    if (this.runButton.disabled) return
    const d = this.deps.copy.dictionary
    const connectionId = this.connectionSelect.value
    if (connectionId.length === 0) {
      this.panel.showFailure(d.toolUnavailable, d.noConnections)
      return
    }
    // The live selection wins over the remembered one: a pointer press on the
    // button never collapses it, but a selection made after the last watcher
    // tick would otherwise be missed.
    const live = this.readSelection()
    if (live !== null) this.selection = live
    const sql = this.effectiveSql()
    const database = this.databaseSelect.value.length === 0 ? null : this.databaseSelect.value
    const controller = new AbortController()
    this.controller = controller
    this.catalog?.abort()
    this.catalog = null
    this.setBusy(true)
    this.panel.showBusy()
    try {
      const payload = await executeSql({ sql, connectionId, database, maxRows: null }, controller.signal)
      if (this.disposed) return
      if (payload.ok) {
        this.panel.show(payload.result)
        this.status.textContent = ''
        // A Host half from before this feature omits the key entirely; that is a
        // stale process, not a deployment choice, and the reader should be told
        // instead of wondering why every header lost its type.
        if (this.deps.config.columnMetadata === undefined) {
          this.panel.setColumnMetaStale()
        } else if (this.deps.config.columnMetadata && payload.result.columns.length > 0) {
          void this.enrich(sql, connectionId, database)
        }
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

  /**
   * Ask the catalog for the column facts of the tables this statement names.
   * The rows are already on screen, so this never blocks or fails the run.
   */
  private async enrich(sql: string, connectionId: string, database: string | null): Promise<void> {
    const controller = new AbortController()
    this.catalog = controller
    try {
      const payload = await describeColumns({ sql, connectionId, database }, controller.signal)
      if (this.disposed || this.catalog !== controller) return
      if (payload.ok) this.panel.setColumnMeta(payload.columns, payload.failures)
      else this.panel.setColumnMetaFailure(payload.failure.detail)
    } catch {
      // A catalog that cannot answer only costs the header its type lines.
    } finally {
      if (this.catalog === controller) this.catalog = null
    }
  }

  /** Reflect the in-flight state on the run button and pickers. */
  private setBusy(busy: boolean): void {
    const d = this.deps.copy.dictionary
    this.runButton.textContent = busy ? d.cancel : this.selection === null ? d.run : d.runSelection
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
