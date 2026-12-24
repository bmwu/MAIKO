/** Adapted from SoloMD 55e996f cm-live-blocks.ts (MIT, see LICENSE.SoloMD). */
import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, WidgetType, EditorView, type DecorationSet } from '@codemirror/view'
import type { MarkdownLivePreviewOptions } from './MarkdownLivePreview.ts'
import { mountDiagram } from './mermaid.ts'

const toggle = StateEffect.define<number>()
const disposers = new WeakMap<HTMLElement, () => void>()

class DiagramWidget extends WidgetType {
  constructor(private source: string, private expanded: boolean, private options: MarkdownLivePreviewOptions) { super() }

  override eq(other: DiagramWidget): boolean {
    return this.source === other.source && this.expanded === other.expanded && this.options === other.options
  }

  override toDOM(): HTMLElement {
    const host = document.createElement('div')
    this.updateDOM(host)
    return host
  }

  override updateDOM(host: HTMLElement): boolean {
    disposers.get(host)?.()
    disposers.set(host, mountDiagram(host, this.source, this.options.t, this.options.openImage, this.expanded))
    return true
  }

  override destroy(host: HTMLElement): void {
    disposers.get(host)?.()
    disposers.delete(host)
  }
}

/** Fold commands live in editor state so moving a diagram does not move its fold to another block. */
export class DiagramToggle {
  constructor(readonly from: number, readonly expanded: boolean, readonly label: string) {}

  /**
   * Create the control that toggles the source and restores editor focus.
   * @param view - Editor that owns this diagram.
   * @returns A button reflecting the current expansion state.
   */
  button(view: EditorView): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = this.label
    button.setAttribute('aria-expanded', String(this.expanded))
    button.onclick = () => {
      const first = view.state.doc.lineAt(this.from)
      const anchor = this.expanded ? first.from : first.to + 1
      view.dispatch({ effects: toggle.of(this.from), selection: { anchor } })
      view.focus()
    }
    return button
  }
}

/**
 * Keep a diagram preview below each complete Mermaid fence and fold its source as an atomic range.
 * @param options - Editor integration and labels for the preview and fold controls.
 * @returns A state field tracking fold controls, hidden ranges and diagram previews.
 */
export function diagramFences(options: MarkdownLivePreviewOptions): StateField<{
  toggles: Map<number, DiagramToggle>
  hidden: DecorationSet
  previews: DecorationSet
}> {
  function build(state: EditorState, expanded: Set<number>) {
    const toggles = new Map<number, DiagramToggle>()
    const previews: Range<Decoration>[] = []
    const hidden: Range<Decoration>[] = []
    syntaxTree(state).iterate({ enter(node) {
      if (node.name !== 'FencedCode') return
      const info = node.node.getChild('CodeInfo')
      const closing = node.node.getChildren('CodeMark')[1]
      if (!info || !closing || !/^mermaid(?:\s|$)/i.test(state.sliceDoc(info.from, info.to))) return false
      const first = state.doc.lineAt(node.from)
      const last = state.doc.lineAt(closing.from)
      if (last.number <= first.number + 1) return false
      const source = state.sliceDoc(first.to + 1, last.from - 1)
      const caret = state.selection.main.head
      const show = expanded.has(node.from) || (caret > first.to && caret < last.from)
      toggles.set(node.from, new DiagramToggle(node.from, show, options.t(show ? 'diagram.collapse' : 'diagram.expand')))
      if (!show) hidden.push(Decoration.replace({}).range(first.to, last.from - 1))
      const widget = new DiagramWidget(source, show, options)
      previews.push(Decoration.widget({ widget, block: true, side: 1 }).range(closing.to))
      return false
    } })
    return { toggles, hidden: Decoration.set(hidden), previews: Decoration.set(previews) }
  }
  return StateField.define<ReturnType<typeof build>>({
    create: state => build(state, new Set()),
    update(previous, tr) {
      const change = tr.effects.find(effect => effect.is(toggle))
      if (!change && !tr.docChanged && syntaxTree(tr.state) === syntaxTree(tr.startState)) {
        if (!tr.selection) return previous
        const caret = tr.selection.main.head
        const range = previous.hidden.iter(caret)
        if (!range.value || caret <= range.from) return previous
      }
      const expanded = new Set<number>()
      for (const [pos, item] of previous.toggles) {
        if (item.expanded !== (change?.value === pos)) expanded.add(tr.changes.mapPos(pos, 1))
      }
      return build(tr.state, expanded)
    },
    provide: field => [
      EditorView.decorations.from(field, state => state.hidden),
      EditorView.atomicRanges.of(view => view.state.field(field).hidden),
      EditorView.decorations.from(field, state => state.previews),
    ],
  })
}
