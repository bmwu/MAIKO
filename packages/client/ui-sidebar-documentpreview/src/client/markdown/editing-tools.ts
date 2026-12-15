/** SoloMD inline commands and clipboard conversion bound to a single editor. */
import { syntaxTree } from '@codemirror/language'
import { EditorView, showTooltip } from '@codemirror/view'
import type { EditorState, Extension } from '@codemirror/state'
import { formatSelection, isBubbleSelection } from './format-selection.ts'
import type { MarkdownPreviewKey } from './locales.ts'
import { emptyTable, serializeTable } from './table-model.ts'
import { clipboardTableToMarkdown } from './table-paste.ts'

function inBlock(state: EditorState) {
  const { from, to } = state.selection.main
  let blocked = false
  syntaxTree(state).iterate({ from, to, enter(node) {
    if (['FencedCode', 'CodeBlock', 'Table'].includes(node.name) && node.from <= to && node.to >= from) {
      blocked = true
      return false
    }
    return !blocked
  } })
  return blocked
}

function insertTable(view: EditorView, table: string) {
  const { from, to } = view.state.selection.main
  const prefix = view.state.doc.lineAt(from).from === from ? '' : '\n\n'
  const insert = prefix + table + '\n\n'
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
    scrollIntoView: true, userEvent: 'input.paste' })
  view.focus()
}

/**
 * Attach the selection bar and table insertion to visual editing only.
 * @param t - Translate editor controls for the current locale.
 * @returns CodeMirror commands, tooltips and clipboard handling for visual editing.
 */
export function editingTools(t: (key: MarkdownPreviewKey) => string): Extension {
  const commands = [['bold', 'B'], ['italic', 'I'], ['strike', 'S̶'], ['inline', '<>'], ['link', '↗']] as const
  return [
    EditorView.domEventHandlers({
      paste(event, view) {
        if (!event.clipboardData || view.composing || inBlock(view.state)) return false
        const table = clipboardTableToMarkdown(event.clipboardData.getData('text/html'), event.clipboardData.getData('text/plain'))
        if (!table) return false
        event.preventDefault()
        insertTable(view, table)
        return true
      },
    }),
    showTooltip.compute(['selection', 'doc'], (state) => {
      const { from, to, empty } = state.selection.main
      if (empty ? state.doc.lineAt(from).length !== 0 : !isBubbleSelection(state.doc.sliceString(from, to))) return null
      if (inBlock(state)) return null
      return { pos: from, end: to, above: true, create(view) {
        const dom = document.createElement('div')
        dom.className = 'maiko-lp-tools'
        function button(label: string, text: string, action: () => void) {
          const item = document.createElement('button')
          item.type = 'button'
          item.title = label
          item.setAttribute('aria-label', label)
          item.textContent = text
          item.onmousedown = (event) =>{  event.preventDefault() }
          item.onclick = () => { if (!view.composing) action() }
          dom.append(item)
        }
        if (empty) {
          button(t('edit.insert'), '⊞', () => {
            dom.replaceChildren()
            function size(label: string, max: number, value: string) {
              const input = document.createElement('input')
              input.type = 'number'
              input.min = '1'
              input.max = String(max)
              input.value = value
              input.setAttribute('aria-label', label)
              dom.append(label, input)
              return input
            }
            const rows = size(t('edit.rows'), 100, '2')
            const cols = size(t('edit.cols'), 20, '3')
            button(t('edit.insert'), t('edit.insert'), () => {
              if (!rows.value || !cols.value || !rows.checkValidity() || !cols.checkValidity()) return
              insertTable(view, serializeTable(emptyTable(cols.valueAsNumber, rows.valueAsNumber)))
            })
          })
        } else {
          for (const [command, glyph] of commands) {
            button(t(`edit.${command}`), glyph, () => {
              const edit = formatSelection(state.doc.toString(), from, to, command)
              view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert },
                selection: { anchor: edit.selFrom, head: edit.selTo }, userEvent: 'input.format' })
              view.focus()
            })
          }
        }
        return { dom }
      } }
    }),
    EditorView.theme({
      '.cm-tooltip.maiko-lp-tools': { alignItems: 'center', fontSize: '12px', border: '1px solid var(--dsw-alias-border-l2)' },
      '.maiko-lp-tools input': { width: '4em', background: 'transparent' },
      '&:not(:focus-within) .cm-tooltip.maiko-lp-tools, &.maiko-composing .cm-tooltip.maiko-lp-tools': { display: 'none' },
    }),
    EditorView.domEventObservers({
      compositionstart(_event, view) { view.dom.classList.add('maiko-composing') },
      compositionend(_event, view) { view.dom.classList.remove('maiko-composing') },
    }),
  ]
}
