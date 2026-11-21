/**
 * The editor a card shows in place of a code block.
 *
 * The Host's block is only hidden, never rewritten: this element is a sibling
 * that takes the same width and font, so switching modes changes what the reader
 * types into and nothing else. A textarea is the whole widget on purpose — the
 * block is short SQL, and a real editor runtime would be a second dependency for
 * highlighting a few dozen lines.
 *
 * @module dsh-sqlboy/client/editor
 */

import { sliceSelection } from '../domain/sql-draft.js'
import type { CopyKey } from './i18n.js'

/** Copy table the widget reads its labels from. */
type Dictionary = Record<CopyKey, string>

/** What the card does when the reader types or leaves the editor. */
export interface EditorCallbacks {
  /** Text, caret, or selection changed. */
  readonly onInput: () => void
  /** The reader asked to go back to the original block. */
  readonly onExit: () => void
  /** The reader asked to discard the draft. */
  readonly onRevert: () => void
}

/** Tallest the editor grows before it scrolls, as a share of the viewport. */
const MAX_HEIGHT_RATIO = 0.6

/** A single editable surface, owned by one card. */
export class SqlEditor {
  /** Element the card places above its action bar. */
  readonly element: HTMLElement
  private readonly input: HTMLTextAreaElement
  private readonly lang: HTMLElement
  private readonly badge: HTMLElement
  private readonly revertButton: HTMLButtonElement
  private readonly surface: HTMLElement

  /**
   * @param dictionary - copy for the header and the tooltips.
   * @param callbacks - card reactions to typing and to the header actions.
   */
  constructor(private readonly dictionary: Dictionary, private readonly callbacks: EditorCallbacks) {
    this.element = document.createElement('div')
    this.element.className = 'dsb-editwrap'
    const surface = document.createElement('div')
    surface.className = 'dsb-editor'
    surface.hidden = true

    const head = document.createElement('div')
    head.className = 'dsb-editor-head'

    this.lang = document.createElement('span')
    this.lang.className = 'dsb-editor-lang'

    this.badge = document.createElement('span')
    this.badge.className = 'dsb-editor-badge'
    this.badge.textContent = dictionary.editing

    const spacer = document.createElement('span')
    spacer.className = 'dsb-spacer'

    const hint = document.createElement('span')
    hint.className = 'dsb-metatext'
    hint.textContent = dictionary.runHint

    this.revertButton = document.createElement('button')
    this.revertButton.type = 'button'
    this.revertButton.className = 'dsb-action'
    this.revertButton.textContent = dictionary.revert
    this.revertButton.title = dictionary.revertHint
    this.revertButton.addEventListener('click', () => { this.callbacks.onRevert() })

    head.append(this.lang, this.badge, spacer, hint, this.revertButton)

    this.input = document.createElement('textarea')
    this.input.className = 'dsb-editor-input'
    this.input.spellcheck = false
    this.input.setAttribute('autocapitalize', 'off')
    this.input.setAttribute('autocorrect', 'off')
    this.input.setAttribute('wrap', 'off')
    this.input.setAttribute('aria-label', dictionary.editorLabel)
    this.input.rows = 1
    this.input.addEventListener('input', () => {
      this.autosize()
      this.callbacks.onInput()
    })
    // A selection inside the editor narrows the run, the same way a selection in
    // the block does; the mount's selection watcher asks for a refresh.
    this.input.addEventListener('keyup', () => { this.callbacks.onInput() })
    this.input.addEventListener('click', () => { this.callbacks.onInput() })
    this.input.addEventListener('select', () => { this.callbacks.onInput() })
    this.input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      this.callbacks.onExit()
    })

    surface.append(head, this.input)
    this.element.append(surface)
    this.surface = surface
  }

  /** Whether the editor is on screen. */
  get isOpen(): boolean {
    return !this.surface.hidden
  }

  /** The text being edited. */
  get text(): string {
    return this.input.value
  }

  /**
   * Put text into the editor. The caller decides what the seed is.
   * @param text - the source to edit.
   */
  set text(text: string) {
    this.input.value = text
    this.autosize()
  }

  /**
   * The statement selected inside the editor, when there is one.
   * @returns the selected source, or null.
   */
  selectedText(): string | null {
    return sliceSelection(this.input.value, this.input.selectionStart, this.input.selectionEnd)
  }

  /**
   * Show the editor and put the caret at the end of the source.
   * @param label - fence label to print in the header, when the block had one.
   */
  open(label: string | null): void {
    this.lang.textContent = label ?? 'sql'
    this.surface.hidden = false
    this.autosize()
    this.input.focus({ preventScroll: true })
    const end = this.input.value.length
    this.input.setSelectionRange(end, end)
  }

  /** Hide the editor; the draft stays in the textarea. */
  close(): void {
    this.surface.hidden = true
  }

  /**
   * Reflect whether the draft differs from the block.
   * @param modified - true when running the draft would send other SQL.
   */
  setModified(modified: boolean): void {
    this.badge.textContent = modified ? this.dictionary.modified : this.dictionary.editing
    if (modified) this.badge.dataset.modified = 'true'
    else delete this.badge.dataset.modified
  }

  /** Grow the textarea to its content, up to a share of the viewport. */
  private autosize(): void {
    const limit = Math.round(window.innerHeight * MAX_HEIGHT_RATIO)
    this.input.style.height = 'auto'
    this.input.style.height = String(Math.min(this.input.scrollHeight + 2, limit)) + 'px'
  }
}
