import type { StatementRange } from '../domain/statement-ranges.js'

/** A focusable run control for one statement; clicking preserves editor selection. */
export function statementButton(doc: Document, label: string, run: () => void): HTMLButtonElement {
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'dsb-statement-run'
  button.textContent = '▷'
  button.title = label
  button.setAttribute('aria-label', label)
  button.addEventListener('mousedown', event => { event.preventDefault() })
  button.addEventListener('click', run)
  return button
}

/** Position plugin-owned controls alongside the host's original text without inserting into code. */
export class OriginalStatementButtons {
  private readonly layer: HTMLDivElement
  private readonly resize: ResizeObserver
  private code: HTMLElement | null = null
  private source = ''
  private entries: { start: number; button: HTMLButtonElement }[] = []
  private frame: number | null = null

  constructor(private readonly card: HTMLElement, private readonly label: string, private readonly run: (sql: string) => void) {
    this.layer = card.ownerDocument.createElement('div')
    this.layer.className = 'dsb-original-runs'
    this.resize = new ResizeObserver(() => { this.schedule() })
    this.resize.observe(card)
  }

  update(code: HTMLElement, source: string, ranges: readonly StatementRange[], disabled: boolean): void {
    if (code !== this.code || source !== this.source) {
      if (this.code !== null) this.resize.unobserve(this.code)
      this.code = code
      this.resize.observe(code)
      this.source = source
      this.entries = ranges.map((range, index) => ({
        start: range.start,
        button: statementButton(code.ownerDocument, this.label.replace('{number}', String(index + 1)), () => {
          if (code.isConnected && code.textContent === source && this.code === code) this.run(source.slice(range.from, range.to))
        }),
      }))
      let columns = 0
      let count = 0
      let previous = -1
      let line = 0
      for (const { start } of this.entries) {
        let newline = source.indexOf('\n', line)
        while (newline >= 0 && newline < start) {
          line = newline + 1
          newline = source.indexOf('\n', line)
        }
        count = previous === line ? count + 1 : 1
        previous = line
        columns = Math.max(columns, count)
      }
      this.card.classList.toggle('dsb-has-runs', columns > 0)
      this.card.style.setProperty('--dsb-run-inset', `${16 + columns * 20}px`)
      for (const { button } of this.entries) button.hidden = true
      this.layer.replaceChildren(...this.entries.map(entry => entry.button))
    }
    for (const { button } of this.entries) button.disabled = disabled
    if (this.entries.length > 0 && this.layer.parentElement !== this.card) this.card.append(this.layer)
    if (this.entries.length === 0 && this.layer.parentElement !== null) this.layer.remove()
    this.schedule()
  }

  private schedule(): void {
    if (this.frame !== null || !this.layer.isConnected) return
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null
      this.place()
    })
  }

  private place(): void {
    const code = this.code
    if (code === null || code.textContent !== this.source || !this.card.getClientRects().length) return
    const doc = code.ownerDocument
    const walker = doc.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    const range = doc.createRange()
    const top = this.card.getBoundingClientRect().top
    let node = walker.nextNode()
    let offset = 0
    let previousTop = Number.NaN
    let column = 0
    for (const { start, button } of this.entries) {
      while (node !== null && start >= offset + (node.textContent?.length ?? 0)) {
        offset += node.textContent?.length ?? 0
        node = walker.nextNode()
      }
      if (node === null) { button.hidden = true; continue }
      range.setStart(node, start - offset)
      range.setEnd(node, start - offset + 1)
      const box = range.getBoundingClientRect()
      const lineTop = Math.round(box.top + box.height / 2 - top)
      column = lineTop === previousTop ? column + 1 : 0
      previousTop = lineTop
      button.hidden = box.height === 0
      button.style.top = `${lineTop}px`
      button.style.left = `${column * 20}px`
    }
  }

  dispose(): void {
    if (this.frame !== null) window.cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.card.classList.remove('dsb-has-runs')
    this.card.style.removeProperty('--dsb-run-inset')
    this.layer.remove()
  }
}
