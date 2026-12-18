/** Adapted from SoloMD 55e996f (MIT). See LICENSE.SoloMD. */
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
  let result = ''
  let cursor = 0
  markdownParser.parse(text).iterate({ enter(node) {
    if (node.name !== 'Table') return
    const source = text.slice(node.from, node.to)
    for (const part of tableParts(source)) {
      if (part.to === source.length) continue
      const after = node.from + part.to + 1
      result += text.slice(cursor, after) + '\n'
      cursor = after
    }
  } })
  return result + text.slice(cursor)
}
const inlineTags = new Map([
  ['StrongEmphasis', 'strong'], ['Emphasis', 'em'], ['Strikethrough', 's'], ['InlineCode', 'code'],
])

/** Like SoloMD, only the focused cell exposes Markdown. Keep raw HTML as text
 * and let Lezer distinguish real emphasis from escapes and code literals. */
function showCell(cell: HTMLTableCellElement, value: string) {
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

  constructor(private readonly view: EditorView, private widget: GridWidget) {
    this.frame.className = 'maiko-lp-table-frame'
    this.frame.dataset.markdownLiveWidget = 'table'
    this.frame.dataset.tableFrom = String(widget.from)
    this.frame.contentEditable = 'false'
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

  update(next: GridWidget) {
    const old = this.widget
    this.widget = next
    this.frame.dataset.tableFrom = String(next.from)
    if (old.model.rows.length !== next.model.rows.length || old.model.header.length !== next.model.header.length) {
      this.table.replaceChildren()
      this.render()
    } else {
      for (const row of Array.from(this.table.rows)) {
        for (const cell of Array.from(row.cells)) {
          const value = this.value(row.rowIndex - 1, cell.cellIndex)
          if (document.activeElement === cell) {
            if (cell.textContent.trim() !== value) cell.textContent = value
          } else if (value !== this.value(row.rowIndex - 1, cell.cellIndex, old.model)) {
            showCell(cell, value)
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

  private write(value: string) {
    const { from, source } = this.widget
    const doc = this.view.state.doc
    if (doc.sliceString(from, from + source.length) !== source) return
    const line = doc.line(doc.lineAt(from).number + (this.row < 0 ? 0 : this.row + 2))
    const change = cellChange(line.text, this.col, value)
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
        showCell(cell, value)
        cell.style.textAlign = model.aligns[col] ?? 'left'
        // Keep pointer and keyboard selection inside the nested editing host.
        cell.onmousedown = (event) => { event.stopPropagation() }
        cell.onclick = (event) => { event.stopPropagation(); cell.focus() }
        cell.onfocus = () => {
          this.row = index - 1
          this.col = col
          this.baseline = this.value(this.row, col)
          if (cell.childElementCount) cell.textContent = this.baseline
          for (const [button, action] of this.actions) {
            button.disabled = !tableActionEnabled(this.widget.model, action, this.row, col)
          }
        }
        cell.addEventListener('compositionstart', () => { this.composing = true })
        cell.addEventListener('compositionend', () => { this.composing = false; this.write(cell.textContent) })
        cell.oninput = () => { if (!this.composing) this.write(cell.textContent) }
        cell.onblur = () => {
          this.composing = false
          showCell(cell, this.value(index - 1, col))
        }
        cell.onpaste = (event) => {
          event.stopPropagation()
          const plain = event.clipboardData?.getData('text/plain')
          if (plain === undefined) return
          event.preventDefault()
          const selection = document.getSelection()
          if (!selection?.rangeCount || !cell.contains(selection.anchorNode)) return
          const range = selection.getRangeAt(0)
          range.deleteContents()
          const text = document.createTextNode(plain.replace(/[\r\n]+/g, ' '))
          range.insertNode(text)
          selection.collapse(text, text.length)
          this.write(cell.textContent)
        }
        cell.onkeydown = (event) => {
          event.stopPropagation()
          if (event.isComposing || this.composing || event.key === 'Process') return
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
  constructor(readonly from: number, readonly source: string, readonly model: TableModel, readonly t: Label) { super() }
  override eq(other: GridWidget) { return this.from === other.from && this.source === other.source }
  override toDOM(view: EditorView) { return new Grid(view, this).dom }
  override updateDOM(dom: HTMLElement) {
    // CodeMirror supplies the element created by this widget class's toDOM.
    return (controllers.get(dom) as Grid).update(this)
  }
}

/**
 * A direct decoration field allows multiline widgets without folding hidden rows.
 * @param t - Translate editor controls for the current locale.
 * @returns CodeMirror table widgets and arrow-key bindings.
 */
export function liveTables(t: Label): Extension {
  function build(state: EditorState) {
    const ranges: Range<Decoration>[] = []
    syntaxTree(state).iterate({ enter(node) {
      if (node.name === 'FencedCode') return false
      if (node.name !== 'Table') return
      const source = state.doc.sliceString(node.from, node.to)
      for (const part of tableParts(source)) {
        const block = source.slice(part.from, part.to)
        const model = editableTable(block)
        const from = node.from + part.from
        if (model) ranges.push(Decoration.replace({ block: true,
          widget: new GridWidget(from, block, model, t) }).range(from, node.from + part.to))
      }
      return false
    } })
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
