/**
 * Result presentation for one run: a table view with sticky headers and a
 * cell inspector, a JSON view, and a text view, plus copy formats.
 *
 * Only the parsed {@link ResultSet} reaches this module; nothing here knows
 * that rows travelled as Markdown.
 *
 * @module dsh-sqlboy/client/grid
 */

import type { ResultSet } from '../domain/result-set.js'
import type { CopyKey } from './i18n.js'

/** View the panel currently shows. */
export type ResultView = 'table' | 'json' | 'text'

/** Copy formats offered by the panel. */
export type CopyFormat = 'tsv' | 'json' | 'markdown' | 'values'

/** Labels the panel needs from the card. */
export interface GridCopy {
  readonly dictionary: Record<CopyKey, string>
}

/** The result panel under one SQL card. */
export class ResultPanel {
  /** Root element the card appends. */
  readonly element: HTMLElement
  private readonly body: HTMLElement
  private readonly headline: HTMLElement
  private readonly meta: HTMLElement
  private readonly tabs: HTMLElement
  private readonly copyButton: HTMLButtonElement
  private readonly copySelect: HTMLSelectElement
  private readonly notice: HTMLElement
  private result: ResultSet | null = null
  private view: ResultView = 'table'
  private detail: HTMLElement | null = null

  /**
   * @param copy - active dictionary.
   * @param onCopyState - reports the transient copied state back to the bar.
   */
  constructor(private readonly copy: GridCopy, private readonly onCopyState: (copied: boolean) => void) {
    const d = copy.dictionary
    this.element = document.createElement('div')
    this.element.className = 'dsb-result'
    this.element.hidden = true

    const head = document.createElement('div')
    head.className = 'dsb-head'
    this.headline = document.createElement('strong')
    this.meta = document.createElement('span')
    this.tabs = document.createElement('div')
    this.tabs.className = 'dsb-tabs'
    this.tabs.setAttribute('role', 'group')
    for (const [view, key] of [['table', 'table'], ['json', 'json'], ['text', 'raw']] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = d[key]
      button.dataset.view = view
      button.setAttribute('aria-pressed', String(view === 'table'))
      button.addEventListener('click', () => {
        this.setView(view)
      })
      this.tabs.append(button)
    }
    const spacer = document.createElement('span')
    spacer.className = 'dsb-spacer'
    this.copySelect = document.createElement('select')
    this.copySelect.className = 'dsb-select'
    this.copySelect.setAttribute('aria-label', d.copy)
    for (const [format, key] of [
      ['tsv', 'copyTsv'], ['json', 'copyJson'], ['markdown', 'copyMarkdown'], ['values', 'copyInsert'],
    ] as const) {
      const option = document.createElement('option')
      option.value = format
      option.textContent = d[key]
      this.copySelect.append(option)
    }
    this.copyButton = document.createElement('button')
    this.copyButton.type = 'button'
    this.copyButton.className = 'dsb-action'
    this.copyButton.textContent = d.copy
    this.copyButton.addEventListener('click', () => {
      void this.copyCurrent()
    })
    head.append(this.headline, this.meta, spacer, this.tabs, this.copySelect, this.copyButton)

    this.body = document.createElement('div')
    this.body.className = 'dsb-scroll'
    this.notice = document.createElement('div')
    this.notice.className = 'dsb-notice'
    this.notice.hidden = true

    this.element.append(head, this.body, this.notice)
  }

  /** Show a successful result. */
  show(result: ResultSet): void {
    this.result = result
    this.element.hidden = false
    this.notice.hidden = true
    const d = this.copy.dictionary
    this.headline.textContent = result.columns.length === 0
      ? d.emptyResult
      : String(result.rowCount) + ' ' + d.rows
    const parts: string[] = []
    if (result.affectedRows !== null) parts.push(String(result.affectedRows) + ' ' + d.affected)
    parts.push(d.elapsed + ' ' + String(result.elapsedMs) + ' ms')
    this.meta.textContent = parts.join(' · ')
    this.element.dataset.state = 'ok'
    this.renderMessages(result)
    this.renderTruncation(result)
    this.renderBody()
  }

  /**
   * Show a failure.
   * @param headline - localized sentence for the failure code.
   * @param detail - verbatim external text, or an empty string when the headline says it all.
   */
  showFailure(headline: string, detail: string): void {
    this.result = null
    this.element.hidden = false
    this.element.dataset.state = 'error'
    this.headline.textContent = this.copy.dictionary.error
    this.meta.textContent = ''
    this.body.replaceChildren()
    this.notice.hidden = false
    this.notice.dataset.tone = 'error'
    const strong = document.createElement('strong')
    strong.textContent = detail.length === 0 ? headline : headline + ': '
    if (detail.length === 0) {
      this.notice.replaceChildren(strong)
      return
    }
    const text = document.createElement('span')
    text.textContent = detail
    this.notice.replaceChildren(strong, text)
  }

  /** Show an in-flight run: keeps the previous body, swaps the headline. */
  showBusy(): void {
    this.element.hidden = false
    this.headline.textContent = this.copy.dictionary.running
    this.meta.textContent = ''
    this.notice.hidden = true
    this.element.dataset.state = 'busy'
  }

  /** Hide everything. */
  reset(): void {
    this.result = null
    this.element.hidden = true
    this.element.dataset.state = 'idle'
  }

  /** Remove the detail popover and detach the element. */
  dispose(): void {
    this.closeDetail()
    this.element.remove()
  }

  /** Say so when the database had more rows than this run asked for. */
  private renderTruncation(result: ResultSet): void {
    if (!result.truncated) return
    this.notice.hidden = false
    this.notice.dataset.tone = 'info'
    const strong = document.createElement('strong')
    strong.textContent = this.copy.dictionary.truncated
    this.notice.replaceChildren(strong)
  }

  /** Whether every non-null cell in a column looks numeric. */
  private static isNumericColumn(result: ResultSet, index: number): boolean {
    let seen = false
    for (const row of result.rows) {
      const cell = row[index]
      if (cell === undefined || cell.isNull) continue
      if (!/^-?\d+(\.\d+)?$/.test(cell.text)) return false
      seen = true
    }
    return seen
  }

  /** Render the server messages below the rows. */
  private renderMessages(result: ResultSet): void {
    if (result.messages.length === 0) {
      this.notice.hidden = true
      return
    }
    this.notice.hidden = false
    this.notice.dataset.tone = 'info'
    const strong = document.createElement('strong')
    strong.textContent = this.copy.dictionary.serverMessages + ': '
    const text = document.createElement('span')
    text.textContent = result.messages.join(' · ')
    this.notice.replaceChildren(strong, text)
  }

  /** Switch view without discarding the result. */
  private setView(view: ResultView): void {
    this.view = view
    for (const button of Array.from(this.tabs.querySelectorAll('button'))) {
      button.setAttribute('aria-pressed', String(button.dataset.view === view))
    }
    this.renderBody()
  }

  /** Draw the active view. */
  private renderBody(): void {
    this.closeDetail()
    this.body.replaceChildren()
    const result = this.result
    if (result === null) return
    if (this.view === 'json') {
      this.body.append(this.pre(formatJson(result)))
      return
    }
    if (this.view === 'text') {
      this.body.append(this.pre(formatTsv(result)))
      return
    }
    if (result.columns.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.emptyResult
      this.body.append(empty)
      return
    }
    this.body.append(this.table(result))
  }

  /** Build the table view. */
  private table(result: ResultSet): HTMLElement {
    const table = document.createElement('table')
    table.className = 'dsb-table'
    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    const indexHead = document.createElement('th')
    indexHead.className = 'dsb-index'
    indexHead.scope = 'col'
    headRow.append(indexHead)
    result.columns.forEach((column, index) => {
      const th = document.createElement('th')
      th.scope = 'col'
      th.textContent = column
      if (ResultPanel.isNumericColumn(result, index)) th.classList.add('dsb-num')
      headRow.append(th)
    })
    thead.append(headRow)
    const tbody = document.createElement('tbody')
    result.rows.forEach((row, rowIndex) => {
      const tr = document.createElement('tr')
      const indexCell = document.createElement('td')
      indexCell.className = 'dsb-index'
      indexCell.textContent = String(rowIndex + 1)
      tr.append(indexCell)
      row.forEach((cell, columnIndex) => {
        const td = document.createElement('td')
        if (cell.isNull) {
          td.className = 'dsb-null'
          td.textContent = 'NULL'
        } else {
          td.textContent = cell.text
          if (cell.text.length > 40) td.title = cell.text
        }
        if (ResultPanel.isNumericColumn(result, columnIndex)) td.classList.add('dsb-num')
        td.addEventListener('click', () => {
          this.openDetail(td, result.columns[columnIndex] ?? '', cell.text, cell.isNull)
        })
        tr.append(td)
      })
      tbody.append(tr)
    })
    table.append(thead, tbody)
    return table
  }

  /** Show the full value of one cell. */
  private openDetail(anchor: HTMLElement, column: string, text: string, isNull: boolean): void {
    this.closeDetail()
    const popover = document.createElement('div')
    popover.className = 'dsb-detail'
    const header = document.createElement('header')
    const title = document.createElement('span')
    title.textContent = this.copy.dictionary.cellDetail + ' · ' + column
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'dsb-action'
    close.textContent = this.copy.dictionary.close
    close.addEventListener('click', () => {
      this.closeDetail()
    })
    header.append(title, close)
    const value = document.createElement('div')
    value.textContent = isNull ? 'NULL' : text
    popover.append(header, value)
    document.body.append(popover)
    const rect = anchor.getBoundingClientRect()
    popover.style.left = String(Math.min(Math.max(8, rect.left), window.innerWidth - 320)) + 'px'
    popover.style.top = String(Math.min(rect.bottom + 6, window.innerHeight - 120)) + 'px'
    this.detail = popover
    const dismiss = (event: Event): void => {
      if (event.type === 'keydown' && (event as KeyboardEvent).key !== 'Escape') return
      this.closeDetail()
    }
    window.setTimeout(() => {
      document.addEventListener('pointerdown', dismiss, { once: true })
    }, 0)
    document.addEventListener('keydown', dismiss)
    popover.dataset.dismiss = 'keydown'
  }

  /** Tear the popover down. */
  private closeDetail(): void {
    if (this.detail === null) return
    this.detail.remove()
    this.detail = null
  }

  /** A scrollable text pane. */
  private pre(text: string): HTMLElement {
    const pre = document.createElement('pre')
    pre.className = 'dsb-pre'
    pre.textContent = text
    return pre
  }

  /** Copy the result in the selected format. */
  private async copyCurrent(): Promise<void> {
    const result = this.result
    if (result === null) return
    const format = this.copySelect.value as CopyFormat
    const text = format === 'json'
      ? formatJson(result)
      : format === 'markdown'
        ? formatMarkdown(result)
        : format === 'values'
          ? formatValues(result)
          : formatTsv(result)
    await copyText(text)
    this.onCopyState(true)
    window.setTimeout(() => { this.onCopyState(false) }, 1400)
  }
}

/** Rows as objects, in column order. */
function toRecords(result: ResultSet): Record<string, string | null>[] {
  return result.rows.map(row => {
    const record: Record<string, string | null> = {}
    result.columns.forEach((column, index) => {
      const cell = row[index]
      record[column] = cell === undefined || cell.isNull ? null : cell.text
    })
    return record
  })
}

/** Pretty JSON of the rows. */
export function formatJson(result: ResultSet): string {
  return JSON.stringify(toRecords(result), null, 2)
}

/** Tab-separated text, header included. */
export function formatTsv(result: ResultSet): string {
  const lines = [result.columns.join('\t')]
  for (const row of result.rows) {
    lines.push(row.map(cell => (cell.isNull ? 'NULL' : cell.text.replace(/\t/g, ' '))).join('\t'))
  }
  return lines.join('\n')
}

/** Markdown table of the rows. */
export function formatMarkdown(result: ResultSet): string {
  const escape = (value: string): string => value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const header = '| ' + result.columns.map(escape).join(' | ') + ' |'
  const separator = '| ' + result.columns.map(() => '---').join(' | ') + ' |'
  const body = result.rows.map(row => '| ' + row.map(cell => escape(cell.isNull ? 'NULL' : cell.text)).join(' | ') + ' |')
  return [header, separator, ...body].join('\n')
}

/** SQL VALUES tuples, one per row, for pasting into a hand-written INSERT. */
export function formatValues(result: ResultSet): string {
  const literal = (value: string): string => "'" + value.replace(/'/g, "''") + "'"
  return result.rows
    .map(row => '(' + row.map(cell => (cell.isNull ? 'NULL' : literal(cell.text))).join(', ') + ')')
    .join(',\n')
}

/** Clipboard write with a legacy fallback for non-secure contexts. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}
