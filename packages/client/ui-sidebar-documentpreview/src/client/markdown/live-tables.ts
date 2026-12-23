/** Adapted from SoloMD 55e996f (MIT). See LICENSE.SoloMD. */
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TableCells } from './TableCellPreviews.tsx'
import { wikiSyntax, wikiButton } from './wiki.ts'
import type { SyntaxNode } from '@lezer/common'
import { GFM, parser } from '@lezer/markdown'
import { formatSelection } from './format-selection.ts'
import { syntaxTree } from '@codemirror/language'
import { Prec, StateField, type EditorState, type Range, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from '@codemirror/view'
import type { MarkdownPreviewKey } from './locales.ts'
import {
  applyTableAction, colAfterAction, isDelimiterRow, parseTable, rowAfterAction, serializeTable, splitRow,
  stepCell, stepCellVertical, tableActionEnabled, type TableModel,
} from './table-model.ts'

type Label = (key: MarkdownPreviewKey) => string
const tools = [
  ['row-above', '↑+'], ['row-below', '↓+'], ['row-up', '↑'], ['row-down', '↓'], ['row-delete', '↕−'],
  ['col-left', '←+'], ['col-right', '→+'], ['col-move-left', '←'], ['col-move-right', '→'], ['col-delete', '↔−'],
  ['align-left', '⫷'], ['align-center', '≡'], ['align-right', '⫸'],
] as const

/** Locate exact lexical spans. Keep original pipes, indentation and padding. */
function spans(line: string) {
  const bounds = [-1]
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') i++
    else if (line[i] === '|') bounds.push(i)
  }
  bounds.push(line.length)
  if (line.trimStart().startsWith('|')) bounds.shift()
  if (line.trimEnd().endsWith('|') && !line.trimEnd().endsWith('\\|')) bounds.pop()
  return bounds.slice(1).map((end, i) => {
    const start = Number(bounds[i]) + 1
    const raw = line.slice(start, end)
    const from = start + raw.length - raw.trimStart().length
    return { from, to: from + raw.trim().length }
  })
}

/**
 * Unrepresentable or irregular rows remain accessible in source mode.
 * @param source - Markdown source of one grid.
 * @returns Editable table or null for a grid that must remain in source form.
 */
export function editableTable(source: string): TableModel | null {
  const lines = source.split('\n')
  const model = parseTable(source)
  if (!model || lines.some(line => /^\s*>/.test(line) || spans(line).length !== model.header.length
    || splitRow(line).length !== model.header.length)) return null
  return model
}

/**
 * Make a minimal edit and validate it against the original row before dispatch.
 * @param line - Original table row.
 * @param col - Zero-based column index.
 * @param value - Edited cell text.
 * @returns Line-relative replacement, or undefined for an unchanged or invalid edit.
 */
export function cellChange(line: string, col: number, value: string): { from: number; to: number; insert: string } | undefined {
  const span = spans(line)[col]
  if (!span) return
  const insert = value.replace(/[\n\r]+/g, ' ').trim().replaceAll('|', '\\|')
  if (line.slice(span.from, span.to) === insert) return
  const next = line.slice(0, span.from) + insert + line.slice(span.to)
  const before = splitRow(line)
  const after = splitRow(next)
  if (after.length !== before.length || after.some((v, i) => v !== (i === col ? value.trim() : before[i]))) return
  return { ...span, insert }
}

const markdownParser = parser.configure([GFM, wikiSyntax])

/** Adapted from SoloMD cm-live-blocks.ts #500 and markdown.ts T08-9.
 * The GFM parser may group two adjacent tables or trailing prose into one node.
 * Keep offsets in original source units so edits still target the correct grid. */
function tableParts(source: string) {
  const lines = source.split('\n')
  const parts: { from: number; to: number }[] = []
  let offset = 0
  let start = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    if (i >= 2) {
      if (!line.includes('|')) break
      if (!isDelimiterRow(line) && i + 1 < lines.length && isDelimiterRow(lines[i + 1] as string)) {
        parts.push({ from: start, to: offset - 1 })
        start = offset
      }
    }
    offset += line.length + 1
  }
  parts.push({ from: start, to: offset - 1 })
  return parts
}

/**
 * Insert display-only breaks in the reading renderer. Never change the saved document.
 * @param markdown - Unmodified document text.
 * @returns Reading copy with table boundaries separated.
 */
export function separateReadingTables(markdown: string): string {
  if (!markdown.includes('|')) return markdown
  const text = markdown.replace(/\r\n?/g, '\n')
  const edits: { from: number; to: number; insert: string }[] = []
  markdownParser.parse(text).iterate({ enter(node) {
    if (node.name === 'HTMLTag') {
      if (isBreak(text.slice(node.from, node.to))) {
        for (let parent = node.node.parent; parent; parent = parent.parent) {
          if (parent.name !== 'TableCell') continue
          edits.push({ from: node.from, to: node.to, insert: '\u2028' })
          break
        }
      }
    }
    if (node.name !== 'Table') return
    const source = text.slice(node.from, node.to)
    for (const part of tableParts(source)) {
      if (part.to === source.length) continue
      const after = node.from + part.to + 1
      edits.push({ from: after, to: after, insert: '\n' })
    }
  } })
  let result = ''
  let cursor = 0
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    result += text.slice(cursor, edit.from) + edit.insert
    cursor = edit.to
  }
  return result + text.slice(cursor)
}

function isBreak(token: string): boolean {
  return /^<br\s*\/?>$/i.test(token)
}

// As in SoloMD, render links and images through the reading pipeline. Only
// parser-confirmed breaks are converted. Inline code and escapes stay literal.
function inlineCell(value: string, references: string, editing = false): string | undefined {
  if (!/[\[<@]|https?:|www\./i.test(value)) return
  const source = 'x ' + value
  const features = { link: false, reference: false }
  let result = ''
  let offset = 2
  markdownParser.parse(source).iterate({ enter(node) {
    if (node.name === 'Link' || node.name === 'Image') {
      features.link = true
      if (references && !node.node.getChild('URL')) features.reference = true
    } else if (node.name === 'URL' || node.name === 'Autolink') features.link = true
    if (node.name !== 'HTMLTag' || !isBreak(source.slice(node.from, node.to))) return
    result += source.slice(offset, node.from) + (editing ? '\n' : '\u2028')
    offset = node.to
  } })
  if (!features.link && !result) return
  const inline = result + source.slice(offset)
  if (editing) return inline
  const prefix = /^(?:#{1,6}\s|[-*+>]\s|\d+[.)]\s|<)/.test(inline) ? '\u200b' : ''
  return prefix + inline + (features.reference ? '\n\n' + references : '')
}

// Use real line feeds in the plaintext editing host, never physical newlines in the GFM row.
function editorText(value: string): string {
  return value.includes('<') ? inlineCell(value, '', true) ?? value : value
}

const inlineTags = new Map([
  ['StrongEmphasis', 'strong'], ['Emphasis', 'em'], ['Strikethrough', 's'], ['InlineCode', 'code'],
])

/** Like SoloMD, only the focused cell exposes Markdown. Keep raw HTML as text
 * and let Lezer distinguish real emphasis from escapes and code literals. */
function showCell(cell: HTMLTableCellElement, value: string, widget: GridWidget) {
  const rich = widget.cells && inlineCell(value, widget.references)
  if (rich) {
    widget.cells.show(cell, rich)
    return
  }
  widget.cells?.release(cell)
  if (!value.includes('[[') && !/[*_`~]/.test(value)) {
    cell.textContent = value
    return
  }
  // A cell is inline even if its first characters would start a block.
  const source = 'x ' + value
  let offset = 2
  cell.replaceChildren()
  let parent: HTMLElement = cell
  markdownParser.parse(source).iterate({
    enter(node) {
      if (node.name === 'WikiLink') {
        const raw = source.slice(node.from + 2, node.to - 2)
        parent.append(source.slice(offset, node.from), wikiButton(raw))
        offset = node.to
        return false
      }
      const tag = inlineTags.get(node.name)
      if (!tag) return
      parent.append(source.slice(offset, node.from))
      const child = document.createElement(tag)
      parent.append(child)
      parent = child
      // Lezer surrounds each supported inline node with opening and closing marks.
      offset = (node.node.firstChild as SyntaxNode).to
    },
    leave(node) {
      if (!inlineTags.has(node.name)) return
      parent.append(source.slice(offset, (node.node.lastChild as SyntaxNode).from))
      offset = node.to
      parent = parent.parentElement as HTMLElement
    },
  })
  parent.append(source.slice(offset))
}

const controllers = new WeakMap<HTMLElement, Grid>()
class Grid {
  private row = -1
  private col = 0
  private readonly bar = document.createElement('div')
  private readonly table = document.createElement('table')
  private readonly frame = document.createElement('div')
  private readonly actions = new Map<HTMLButtonElement, typeof tools[number][0]>()
  private baseline = ''
  private composing = false
  private anchor: HTMLTableCellElement | undefined
  private range: { top: number; bottom: number; left: number; right: number } | undefined
  private drag?: AbortController

  constructor(private readonly view: EditorView, private widget: GridWidget) {
    this.frame.className = 'maiko-lp-table-frame'
    this.frame.dataset.markdownLiveWidget = 'table'
    this.frame.dataset.tableFrom = String(widget.from)
    this.frame.contentEditable = 'false'
    this.frame.tabIndex = -1
    this.frame.onblur = () => { this.clearRange() }
    this.frame.onkeydown = (event) => {
      if (!this.range) return
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        this.anchor?.focus()
      }
    }
    this.frame.addEventListener('keydown', (event) => {
      if (!event.isComposing && !event.altKey && !event.shiftKey && (event.metaKey || event.ctrlKey)
        && event.key.toLowerCase() === 'c') this.copy(event)
    }, true)
    this.frame.oncopy = (event) => { this.copy(event) }
    this.bar.className = 'maiko-lp-tools'
    // Only the grid scrolls sideways. The floating toolbar never shifts the rows.
    const scroll = document.createElement('div')
    scroll.className = 'maiko-lp-table-scroll'
    scroll.append(this.table)
    this.frame.append(this.bar, scroll)
    controllers.set(this.frame, this)
    const bold = document.createElement('button')
    bold.type = 'button'
    bold.title = widget.t('edit.bold')
    bold.setAttribute('aria-label', bold.title)
    bold.textContent = 'B'
    bold.onmousedown = (event) => { event.preventDefault() }
    bold.onclick = () => { this.toggleBold() }
    this.bar.append(bold)
    for (const [action, glyph] of tools) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.action = action
      button.title = widget.t(`edit.${action}`)
      button.setAttribute('aria-label', button.title)
      button.textContent = glyph
      button.onmousedown = (event) => { event.preventDefault() }
      button.onclick = () => { this.run(action) }
      this.actions.set(button, action)
      this.bar.append(button)
    }
    this.render()
  }

  get dom() { return this.frame }

  destroy() {
    this.drag?.abort()
    this.anchor = undefined
    this.clearRange()
    if (!this.widget.cells) return
    for (const cell of this.table.querySelectorAll('th, td')) {
      if (cell instanceof HTMLTableCellElement) this.widget.cells.release(cell)
    }
  }

  update(next: GridWidget) {
    const old = this.widget
    this.widget = next
    this.frame.dataset.tableFrom = String(next.from)
    if (old.model.rows.length !== next.model.rows.length || old.model.header.length !== next.model.header.length) {
      this.destroy()
      this.table.replaceChildren()
      this.render()
    } else {
      for (const row of Array.from(this.table.rows)) {
        for (const cell of Array.from(row.cells)) {
          const value = this.value(row.rowIndex - 1, cell.cellIndex)
          if (document.activeElement === cell) {
            if (cell.textContent.replaceAll('\n', '<br>').trim() !== value) cell.textContent = editorText(value)
          } else if (old.references !== next.references || value !== this.value(row.rowIndex - 1, cell.cellIndex, old.model)) {
            showCell(cell, value, this.widget)
          }
          cell.style.textAlign = next.model.aligns[cell.cellIndex] ?? 'left'
        }
      }
    }
    return true
  }

  private value(row: number, col: number, model = this.widget.model) {
    return (row < 0 ? model.header : model.rows[row])?.[col] ?? ''
  }

  private run(action: typeof tools[number][0]) {
    const { model, from, source } = this.widget
    // SoloMD's model addresses the first body row when the header is active.
    // Insert before that row so the new cell and rowAfterAction both land at 0.
    const target = this.row < 0 && action === 'row-below' ? 'row-above' : action
    const next = applyTableAction(model, target, this.row, this.col)
    const delimiter = source.split('\n')[1] as string
    const indent = delimiter.slice(0, delimiter.length - delimiter.trimStart().length)
    const insert = serializeTable(next).replaceAll('\n', '\n' + indent)
    const row = rowAfterAction(action, this.row, next)
    const col = colAfterAction(action, this.col, next)
    if (source !== insert) this.view.dispatch({ changes: { from, to: from + source.length, insert }, userEvent: 'input.table' })
    this.focus(row, col)
  }

  /** Enter the visible edge, never the Markdown delimiter row. */
  enter(forward: boolean) {
    this.focus(forward ? -1 : this.widget.model.rows.length - 1, 0, true)
  }

  private leave(forward: boolean) {
    const { from, source } = this.widget
    const doc = this.view.state.doc
    const edge = doc.lineAt(forward ? from + source.length : from)
    const adjacent = edge.number + (forward ? 1 : -1)
    // Arrow navigation never inserts a line or parks the cursor inside a hidden table.
    if (adjacent < 1 || adjacent > doc.lines) return
    const line = doc.line(adjacent)
    this.view.dispatch({ selection: { anchor: forward ? line.from : line.to }, scrollIntoView: true, userEvent: 'select' })
    this.view.focus()
  }

  private focus(row: number, col: number, caretOnly = false) {
    const cell = this.table.rows.item(row + 1)?.cells.item(col)
    if (!cell) return
    cell.focus()
    const selection = cell.ownerDocument.getSelection()
    selection?.selectAllChildren(cell)
    if (caretOnly) selection?.collapseToEnd()
  }

  // SoloMD's rectangular selection takes over only after crossing a cell boundary.
  // Until then, leave native text selection and copying inside the cell alone.
  private clearRange() {
    if (!this.range) return
    this.range = undefined
    for (const cell of this.table.querySelectorAll('[data-selected]')) cell.removeAttribute('data-selected')
  }

  private selectCells(start: HTMLTableCellElement, end: HTMLTableCellElement) {
    const first = (start.parentElement as HTMLTableRowElement).rowIndex
    const last = (end.parentElement as HTMLTableRowElement).rowIndex
    const top = Math.min(first, last), bottom = Math.max(first, last)
    const left = Math.min(start.cellIndex, end.cellIndex), right = Math.max(start.cellIndex, end.cellIndex)
    if (this.range?.top === top && this.range.bottom === bottom && this.range.left === left && this.range.right === right) return
    this.range = { top, bottom, left, right }
    this.frame.ownerDocument.getSelection()?.removeAllRanges()
    for (const row of Array.from(this.table.rows)) {
      for (const cell of Array.from(row.cells)) {
        cell.toggleAttribute('data-selected', row.rowIndex >= top && row.rowIndex <= bottom
          && cell.cellIndex >= left && cell.cellIndex <= right)
      }
    }
  }

  private startSelection(event: MouseEvent, cell: HTMLTableCellElement) {
    if (event.button !== 0) return
    this.drag?.abort()
    if (event.shiftKey && this.anchor && this.anchor !== cell
      && (this.range || document.activeElement === this.anchor)) {
      event.preventDefault()
      this.selectCells(this.anchor, cell)
      this.frame.focus({ preventScroll: true })
      return
    }
    this.clearRange()
    this.anchor = cell
    const doc = cell.ownerDocument
    const caretAt = (point: MouseEvent) => typeof doc.caretPositionFromPoint === 'function'
      ? doc.caretPositionFromPoint(point.clientX, point.clientY) : null
    let anchor: CaretPosition | undefined
    if (cell.childElementCount && document.activeElement !== cell) {
      event.preventDefault()
      cell.focus({ preventScroll: true })
      const caret = caretAt(event)
      if (caret && cell.contains(caret.offsetNode)) {
        anchor = caret
        cell.ownerDocument.getSelection()?.collapse(caret.offsetNode, caret.offset)
      } else this.focus(this.row, this.col, true)
    }
    const drag = new AbortController()
    this.drag = drag
    const stop = () => {
      drag.abort()
      if (this.range) {
        this.frame.ownerDocument.getSelection()?.removeAllRanges()
        this.frame.focus({ preventScroll: true })
      }
    }
    window.addEventListener('mouseup', stop, { signal: drag.signal })
    window.addEventListener('blur', stop, { signal: drag.signal })
    window.addEventListener('mousemove', (move) => {
      if (!(move.buttons & 1)) {
        stop()
        return
      }
      if (!(move.target instanceof Element)) return
      const target = move.target.closest('th, td')
      if (!(target instanceof HTMLTableCellElement) || !this.table.contains(target)) return
      if (cell === target && !this.range) {
        if (!anchor) return
        const end = caretAt(move)
        if (end && cell.contains(end.offsetNode)) {
          doc.getSelection()?.setBaseAndExtent(anchor.offsetNode, anchor.offset, end.offsetNode, end.offset)
        }
        return
      }
      move.preventDefault()
      this.selectCells(cell, target)
    }, { signal: drag.signal })
  }

  private copy(event: ClipboardEvent | KeyboardEvent) {
    const cell = document.activeElement
    const focused = cell instanceof HTMLTableCellElement && this.table.contains(cell)
    if (!focused && !this.range) return
    event.stopPropagation()
    // Let the browser copy highlighted text. A bare copy at a caret copies its row.
    if (this.composing || (!this.range && !document.getSelection()?.isCollapsed)) return
    const { top, bottom, left, right } = this.range ?? {
      top: this.row + 1, bottom: this.row + 1, left: 0, right: this.widget.model.header.length - 1,
    }
    const lines: string[] = []
    for (let row = top; row <= bottom; row++) {
      const values: string[] = []
      for (let col = left; col <= right; col++) values.push(this.value(row - 1, col))
      lines.push(values.join('\t'))
    }
    const text = lines.join('\n')
    if ('clipboardData' in event && event.clipboardData) event.clipboardData.setData('text/plain', text)
    else void writeClipboard(text)
    event.preventDefault()
  }

  private toggleBold() {
    const cell = document.activeElement
    const selection = document.getSelection()
    if (this.composing || !selection?.rangeCount || selection.isCollapsed || !(cell instanceof HTMLTableCellElement)) return
    const range = selection.getRangeAt(0)
    if (!this.table.contains(cell) || !cell.contains(range.commonAncestorContainer)) return
    const before = range.cloneRange()
    before.selectNodeContents(cell)
    before.setEnd(range.startContainer, range.startOffset)
    const from = before.toString().length
    const text = cell.textContent
    const to = from + range.toString().length
    const edit = formatSelection(text, from, to, 'bold')
    const value = text.slice(0, edit.from) + edit.insert + text.slice(edit.to)
    cell.textContent = value
    this.write(value)
    if (cell.firstChild) selection.setBaseAndExtent(cell.firstChild, edit.selFrom, cell.firstChild, edit.selTo)
  }

  private insertText(cell: HTMLTableCellElement, value: string) {
    const selection = cell.ownerDocument.getSelection()
    if (!selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    if (!cell.contains(range.commonAncestorContainer)) return
    range.deleteContents()
    const text = document.createTextNode(value)
    range.insertNode(text)
    if (cell.textContent.endsWith('\n') && !cell.querySelector('br')) cell.append(document.createElement('br'))
    selection.collapse(text, text.length)
    this.write(cell.textContent)
  }

  private write(value: string) {
    const { from, source } = this.widget
    const doc = this.view.state.doc
    if (doc.sliceString(from, from + source.length) !== source) return
    const line = doc.line(doc.lineAt(from).number + (this.row < 0 ? 0 : this.row + 2))
    const change = cellChange(line.text, this.col, value.replace(/\r\n?|\n/g, '<br>'))
    if (!change) return
    this.view.dispatch({ changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert },
      userEvent: 'input.type' })
  }

  private render() {
    const { model } = this.widget
    for (const [index, values] of [model.header, ...model.rows].entries()) {
      const tr = (index === 0 ? this.table.createTHead() : this.table.tBodies[0] ?? this.table.createTBody()).insertRow()
      values.forEach((value, col) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td')
        tr.append(cell)
        cell.contentEditable = 'plaintext-only'
        cell.tabIndex = 0
        showCell(cell, value, this.widget)
        cell.style.textAlign = model.aligns[col] ?? 'left'
        // Keep pointer and keyboard selection inside the nested editing host.
        const interactive = (event: MouseEvent) => event.target instanceof Element && event.target.closest('a, button')
        cell.onmousedown = (event) => {
          event.stopPropagation()
          if (interactive(event) && !event.shiftKey) event.preventDefault()
          else this.startSelection(event, cell)
        }
        cell.onclick = (event) => {
          event.stopPropagation()
          if (this.range) event.preventDefault()
          else if (!interactive(event)) cell.focus()
        }
        cell.onfocus = () => {
          this.anchor = cell
          this.row = index - 1
          this.col = col
          this.widget.cells?.release(cell)
          this.baseline = this.value(this.row, col)
          if (cell.childElementCount) cell.textContent = editorText(this.baseline)
          if (cell.textContent.endsWith('\n')) cell.append(document.createElement('br'))
          for (const [button, action] of this.actions) {
            button.disabled = !tableActionEnabled(this.widget.model, action, this.row, col)
          }
        }
        cell.addEventListener('compositionstart', () => { this.composing = true })
        cell.addEventListener('compositionend', () => { this.composing = false; this.write(cell.textContent) })
        cell.oninput = () => { if (!this.composing) this.write(cell.textContent) }
        cell.onblur = () => {
          this.composing = false
          showCell(cell, this.value(index - 1, col), this.widget)
        }
        cell.onpaste = (event) => {
          event.stopPropagation()
          const plain = event.clipboardData?.getData('text/plain')
          if (plain === undefined) return
          event.preventDefault()
          this.insertText(cell, plain.replace(/\r\n?/g, '\n'))
        }
        cell.onkeydown = (event) => {
          event.stopPropagation()
          if (event.target !== cell || event.isComposing || this.composing || event.key === 'Process') return
          const { key, shiftKey } = event
          if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'a') {
            event.preventDefault()
            document.getSelection()?.selectAllChildren(cell)
            return
          }
          if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'b') {
            event.preventDefault()
            this.toggleBold()
            return
          }
          if (key === 'Enter' && event.altKey && !event.metaKey && !event.ctrlKey) {
            event.preventDefault()
            this.insertText(cell, '\n')
            return
          }
          const vertical = key === 'ArrowUp' || key === 'ArrowDown'
          if (vertical && (shiftKey || event.altKey || event.ctrlKey || event.metaKey)) return
          if (!vertical && !['Tab', 'Enter', 'Escape'].includes(key)) return
          event.preventDefault()
          const { from, source, model } = this.widget
          if (key === 'Escape') {
            this.write(this.baseline)
            this.view.dispatch({ selection: { anchor: from } })
            this.view.focus()
          } else if (key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            const end = from + source.length
            const append = end === this.view.state.doc.length
            this.view.dispatch({ changes: append ? { from: end, insert: '\n\n' } : [],
              selection: { anchor: end + (append ? 2 : 1) }, scrollIntoView: true })
            this.view.focus()
          } else {
            const next = key === 'Tab' ? stepCell(model, this.row, col, shiftKey ? -1 : 1)
              : stepCellVertical(model, this.row, col, key === 'ArrowUp' || (key === 'Enter' && shiftKey) ? -1 : 1)
            if (next) this.focus(next.row, next.col, vertical)
            else if (vertical) this.leave(key === 'ArrowDown')
            else if (key === 'Tab' && !shiftKey) {
              this.run('row-below')
              this.focus(model.rows.length, 0)
            }
          }
        }
      })
    }
  }
}

class GridWidget extends WidgetType {
  constructor(readonly from: number, readonly source: string, readonly model: TableModel, readonly t: Label,
    readonly cells: TableCells | undefined, readonly references: string) { super() }
  override destroy(dom: HTMLElement) { controllers.get(dom)?.destroy() }
  override eq(other: GridWidget) { return this.from === other.from && this.source === other.source && this.references === other.references }
  override toDOM(view: EditorView) { return new Grid(view, this).dom }
  override updateDOM(dom: HTMLElement) {
    // CodeMirror supplies the element created by this widget class's toDOM.
    return (controllers.get(dom) as Grid).update(this)
  }
}

/**
 * A direct decoration field allows multiline widgets without folding hidden rows.
 * @param t - Translate editor controls for the current locale.
 * @param cells - The document-owned hosts for links, images and multiline cells.
 * @returns CodeMirror table widgets and arrow-key bindings.
 */
export function liveTables(t: Label, cells?: TableCells): Extension {
  function build(state: EditorState) {
    const ranges: Range<Decoration>[] = []
    const definitions: string[] = []
    const blocks: SyntaxNode[] = []
    syntaxTree(state).iterate({ enter(node) {
      if (node.name === 'FencedCode') return false
      if (node.name === 'LinkReference') definitions.push(state.sliceDoc(node.from, node.to))
      else if (node.name === 'Table') blocks.push(node.node)
      else return
      return false
    } })
    const references = definitions.join('\n')
    for (const node of blocks) {
      const source = state.doc.sliceString(node.from, node.to)
      for (const part of tableParts(source)) {
        const block = source.slice(part.from, part.to)
        const model = editableTable(block)
        const from = node.from + part.from
        if (model) ranges.push(Decoration.replace({ block: true,
          widget: new GridWidget(from, block, model, t, cells, references) }).range(from, node.from + part.to))
      }
    }
    return Decoration.set(ranges)
  }
  const tables = StateField.define<DecorationSet>({
    create: build,
    update(previous, tr) {
      return tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? build(tr.state) : previous
    },
    provide: field => [EditorView.decorations.from(field), EditorView.atomicRanges.of(view => view.state.field(field))],
  })

  // SoloMD #155. Keep native vertical motion for wrapped lines. Only take
  // focus when the next visual line belongs to a replaced table.
  const enterTable = (forward: boolean) => (view: EditorView): boolean => {
    const { doc, selection } = view.state
    if (view.composing || !selection.main.empty || selection.ranges.length !== 1) return false
    const line = doc.lineAt(selection.main.head)
    const edge = forward ? line.to + 1 : line.from - 1
    if (edge < 0 || edge > doc.length) return false
    const adjacent = doc.lineAt(edge)
    let start: number | undefined
    view.state.field(tables).between(adjacent.from, adjacent.to, (from) => { start = from })
    if (start === undefined) return false
    if (line.length > 0) {
      const target = view.moveVertically(selection.main, forward)
      if (target.head !== selection.main.head && doc.lineAt(target.head).number === line.number) return false
    }
    const selector = `[data-table-from="${String(start)}"]`
    const focusGrid = () => {
      const frame = view.contentDOM.querySelector<HTMLElement>(selector)
      if (!frame) return false
      controllers.get(frame)?.enter(forward)
      return true
    }
    if (!focusGrid()) {
      // CodeMirror virtualizes long documents. Reveal the near edge without
      // changing the source selection, then focus only if the user stayed put.
      view.dispatch({ effects: EditorView.scrollIntoView(edge) })
      view.requestMeasure({
        read: () => view.hasFocus && view.state.selection === selection,
        write: (current) => { if (current) focusGrid() },
      })
    }
    return true
  }
  return [tables, Prec.high(keymap.of([
    { key: 'ArrowDown', run: enterTable(true) },
    { key: 'ArrowUp', run: enterTable(false) },
  ]))]
}
