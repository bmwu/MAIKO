/** SoloMD pure editing profile over the workbench Markdown document. */
import type { MarkdownPreviewKey } from './locales.ts'
import { liveTables } from './live-tables.ts'
import { syntaxTree } from '@codemirror/language'
import { EditorState, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common'

export interface MarkdownLivePreviewOptions {
  readonly t: (key: MarkdownPreviewKey) => string
  /** Resolve a Markdown image URL under the same authenticated policy as reading view. */
  readonly resolveImageSrc: (value: string) => string | undefined
}

/** A selection reveals only the syntax it is actively editing. */
function caretTouches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some(range => range.empty && range.head >= from && range.head <= to)
}

function hide(from: number, to: number, output: Range<Decoration>[]): void {
  output.push(Decoration.replace({}).range(from, to))
}

function mark(
  from: number, to: number, className: string,
  output: Range<Decoration>[],
): void {
  if (from < to) output.push(Decoration.mark({ class: className }).range(from, to))
}

/** Reveal a replaced block or inline widget at its source position. */
abstract class EditableWidget extends WidgetType {
  constructor(protected readonly from: number, protected readonly to: number) { super() }

  protected bind(dom: HTMLElement, view: EditorView): HTMLElement {
    dom.addEventListener('mousedown', (event) => {
      event.preventDefault()
      view.dispatch({ selection: { anchor: Math.min(this.from + 1, this.to) }, scrollIntoView: true })
      view.focus()
    })
    return dom
  }

  /* v8 ignore next -- CodeMirror calls this browser event boundary outside jsdom's synthetic event path. */
  override ignoreEvent(): boolean { return true }
}

class RuleWidget extends EditableWidget {
  override eq(other: RuleWidget): boolean { return other.from === this.from && other.to === this.to }

  override toDOM(view: EditorView): HTMLElement {
    const frame = document.createElement('div')
    frame.className = 'maiko-lp-rule'
    frame.dataset.markdownLiveWidget = 'rule'
    frame.append(document.createElement('hr'))
    return this.bind(frame, view)
  }
}

/** Only the fence is replaced. The body remains native editable text. */
class CodeHeader extends WidgetType {
  constructor(private readonly language: string, private readonly body: string,
    private readonly copy: string, private readonly copied: string) { super() }

  override eq(other: CodeHeader): boolean {
    return this.language === other.language && this.body === other.body && this.copy === other.copy
  }

  override toDOM(): HTMLElement {
    const header = document.createElement('span')
    header.dataset.markdownLiveWidget = 'code'
    header.className = 'maiko-lp-codeblock'
    header.textContent = this.language
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = this.copy
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(this.body)
        button.textContent = this.copied
        setTimeout(() => { button.textContent = this.copy }, 1200)
      } catch { button.textContent = this.copy }
    }
    header.append(button)
    return header
  }
}

class FrontmatterWidget extends EditableWidget {
  constructor(from: number, to: number, private readonly source: string) { super(from, to) }

  override eq(other: FrontmatterWidget): boolean {
    return other.from === this.from && other.to === this.to && other.source === this.source
  }

  override toDOM(view: EditorView): HTMLElement {
    const frame = document.createElement('dl')
    frame.className = 'maiko-lp-properties'
    frame.dataset.markdownLiveWidget = 'properties'
    for (const line of this.source.split(/\r?\n/).slice(1, -1)) {
      const separator = line.indexOf(':')
      if (separator < 1) continue
      const term = document.createElement('dt')
      term.textContent = line.slice(0, separator).trim()
      const value = document.createElement('dd')
      value.textContent = line.slice(separator + 1).trim()
      frame.append(term, value)
    }
    return this.bind(frame, view)
  }
}

class ImageWidget extends EditableWidget {
  constructor(
    from: number, to: number, private readonly alt: string, private readonly src: string,
  ) { super(from, to) }

  override eq(other: ImageWidget): boolean {
    return other.from === this.from && other.to === this.to && other.alt === this.alt && other.src === this.src
  }

  override toDOM(view: EditorView): HTMLElement {
    const frame = document.createElement('span')
    frame.className = 'maiko-lp-image'
    frame.dataset.markdownLiveWidget = 'image'
    const image = document.createElement('img')
    image.alt = this.alt
    image.src = this.src
    image.addEventListener('error', () => {
      frame.textContent = this.alt === '' ? this.src : this.alt
      frame.classList.add('maiko-lp-image-failed')
    }, { once: true })
    frame.append(image)
    return this.bind(frame, view)
  }
}

class CheckboxWidget extends EditableWidget {
  constructor(from: number, to: number, private readonly checked: boolean) { super(from, to) }

  override eq(other: CheckboxWidget): boolean {
    return other.from === this.from && other.to === this.to && other.checked === this.checked
  }

  override toDOM(view: EditorView): HTMLElement {
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = this.checked
    checkbox.className = 'maiko-lp-checkbox'
    checkbox.tabIndex = -1
    checkbox.addEventListener('mousedown', (event) => {
      event.preventDefault()
      const source = this.checked ? '[ ]' : '[x]'
      view.dispatch({ changes: { from: this.from, to: this.to, insert: source }, selection: { anchor: this.to } })
      view.focus()
    })
    return checkbox
  }
}

function frontmatterRange(state: EditorState): { from: number; to: number; source: string } | undefined {
  if (state.doc.lines < 2 || state.doc.line(1).text.trim() !== '---') return undefined
  for (let number = 2; number <= state.doc.lines; number++) {
    const line = state.doc.line(number)
    if (line.text.trim() === '---' || line.text.trim() === '...') {
      return { from: 0, to: line.to, source: state.doc.sliceString(0, line.to) }
    }
  }
  return undefined
}

/** Replace a multiline source block without plugin-owned decorations crossing line breaks. */
function replaceBlockLines(
  state: EditorState, from: number, to: number, widget: WidgetType, output: Range<Decoration>[],
): void {
  const first = state.doc.lineAt(from)
  const last = state.doc.lineAt(Math.max(from, to - 1))
  output.push(Decoration.line({ class: 'maiko-lp-widget-line' }).range(first.from))
  output.push(Decoration.replace({ widget }).range(first.from, first.to))
  for (let number = first.number + 1; number <= last.number; number++) {
    const line = state.doc.line(number)
    output.push(Decoration.line({ class: 'maiko-lp-hidden-source-line' }).range(line.from))
    hide(line.from, line.to, output)
  }
}

function decorateWrapped(
  node: SyntaxNodeRef, marker: string, className: string,
  output: Range<Decoration>[],
): void {
  const markers = node.node.getChildren(marker)
  // These wrapper nodes are emitted only with their paired delimiter nodes.
  const first = markers[0] as SyntaxNode
  const last = markers.at(-1) as SyntaxNode
  mark(first.to, last.from, className, output)
  hide(first.from, first.to, output)
  hide(last.from, last.to, output)
}

/** Remove the closing fence and its preceding line break as one atomic range.
 * A separate invisible line would still receive End, clicks and Backspace. */
function closingFences(state: EditorState) {
  const ranges: Range<Decoration>[] = []
  syntaxTree(state).iterate({ enter(node) {
    if (node.name !== 'FencedCode') return
    const closing = node.node.getChildren('CodeMark')[1]
    if (closing) {
      const last = state.doc.lineAt(closing.from)
      const empty = state.doc.lineAt(node.from).number + 1 === last.number
      ranges.push(Decoration.replace({}).range(empty ? last.from : last.from - 1, closing.to))
    }
    return false
  } })
  return Decoration.set(ranges)
}
const fenceField = StateField.define<DecorationSet>({
  create: closingFences,
  update(previous, tr) {
    return tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? closingFences(tr.state) : previous
  },
  provide: field => [EditorView.decorations.from(field), EditorView.atomicRanges.of(view => view.state.field(field))],
})

/** Keep the end of a visible code line on the editable side of the collapsed range. */
const fenceCaret = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection?.main.empty || tr.docChanged) return tr
  const pos = tr.selection.main.head
  let anchor = pos
  tr.startState.field(fenceField).between(pos, pos, (from, to) => {
    if (pos > from && pos <= to) anchor = from
  })
  return anchor === pos ? tr : [tr, { selection: { anchor }, sequential: true }]
})

/** Build a Live Preview extension over the same document and history state. */
export function markdownLivePreview(options: MarkdownLivePreviewOptions) {
  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet
    private tree

    constructor(view: EditorView) {
      this.tree = syntaxTree(view.state)
      this.decorations = this.build(view)
    }

    update(update: ViewUpdate): void {
      const tree = syntaxTree(update.state)
      const rebuild = [update.docChanged, update.selectionSet, update.viewportChanged, tree !== this.tree].includes(true)
      if (rebuild) {
        this.tree = tree
        this.decorations = this.build(update.view)
      }
    }

    private build(view: EditorView): DecorationSet {
      const state = view.state
      const output: Range<Decoration>[] = []
      const frontmatter = frontmatterRange(state)
      const frontmatterHidden = frontmatter !== undefined && !caretTouches(state, frontmatter.from, frontmatter.to)
      if (frontmatterHidden) {
        replaceBlockLines(
          state, frontmatter.from, frontmatter.to,
          new FrontmatterWidget(frontmatter.from, frontmatter.to, frontmatter.source), output,
        )
      }

      syntaxTree(state).iterate({
        enter: (node) => {
          if (frontmatter !== undefined && frontmatterHidden
            && node.from >= frontmatter.from && node.to <= frontmatter.to) return false
          if (/^ATXHeading[1-6]$/.test(node.name)) {
            const level = Number(node.name.at(-1))
            const line = state.doc.lineAt(node.from)
            output.push(Decoration.line({ class: `maiko-lp-heading maiko-lp-h${String(level)}` }).range(line.from))
            // ATX headings always have a HeaderMark child.
            const syntax = node.node.getChild('HeaderMark') as SyntaxNode
            const extra = syntax.to < line.to && state.sliceDoc(syntax.to, syntax.to + 1) === ' ' ? 1 : 0
            hide(syntax.from, syntax.to + extra, output)
          } else if (node.name === 'StrongEmphasis') {
            decorateWrapped(node, 'EmphasisMark', 'maiko-lp-strong', output)
          } else if (node.name === 'Emphasis') {
            decorateWrapped(node, 'EmphasisMark', 'maiko-lp-em', output)
          } else if (node.name === 'Strikethrough') {
            decorateWrapped(node, 'StrikethroughMark', 'maiko-lp-strike', output)
          } else if (node.name === 'InlineCode') {
            decorateWrapped(node, 'CodeMark', 'maiko-lp-code', output)
          } else if (node.name === 'Blockquote') {
            const first = state.doc.lineAt(node.from).number
            const last = state.doc.lineAt(Math.max(node.from, node.to - 1)).number
            for (let number = first; number <= last; number++) {
              output.push(Decoration.line({ class: 'maiko-lp-quote' }).range(state.doc.line(number).from))
            }
          } else if (node.name === 'QuoteMark') {
            const line = state.doc.lineAt(node.from)
            const extra = node.to < line.to && state.sliceDoc(node.to, node.to + 1) === ' ' ? 1 : 0
            hide(node.from, node.to + extra, output)
          } else if (node.name === 'Link') {
            const syntax = node.node.getChildren('LinkMark')
            // A parsed inline Link always starts with '[' and closes its label with ']'.
            const open = syntax[0] as SyntaxNode
            const closeLabel = syntax[1] as SyntaxNode
            mark(open.to, closeLabel.from, 'maiko-lp-link', output)
            const selection = state.selection.main
            if (selection.from <= closeLabel.from || selection.to > node.to) {
              hide(open.from, open.to, output)
              hide(closeLabel.from, node.to, output)
            }
          } else if (node.name === 'URL') {
            mark(node.from, node.to, 'maiko-lp-link', output)
          } else if (node.name === 'ListMark') {
            const line = state.doc.lineAt(node.from)
            const extra = node.to < line.to && state.sliceDoc(node.to, node.to + 1) === ' ' ? 1 : 0
            const raw = state.sliceDoc(node.from, node.to)
            const marker = /^[*+-]$/.test(raw) ? '•' : raw
            output.push(Decoration.line({
              class: 'maiko-lp-list', attributes: { 'data-markdown-marker': marker },
            }).range(line.from))
            hide(node.from, node.to + extra, output)
          } else if (node.name === 'TaskMarker') {
            const raw = state.sliceDoc(node.from, node.to)
            output.push(Decoration.replace({
              widget: new CheckboxWidget(node.from, node.to, /x/i.test(raw)),
            }).range(node.from, node.to))
          } else if (node.name === 'HorizontalRule') {
            output.push(Decoration.replace({
              widget: new RuleWidget(node.from, node.to),
            }).range(node.from, node.to))
            return false
          } else if (node.name === 'FencedCode') {
            const opening = state.doc.lineAt(node.from)
            const fences = node.node.getChildren('CodeMark')
            const closing = fences.length > 1 ? fences.at(-1) : undefined
            const last = state.doc.lineAt(closing?.from ?? node.to)
            const info = node.node.getChild('CodeInfo')
            const language = info ? state.sliceDoc(info.from, info.to) : ''
            const body = state.sliceDoc(Math.min(opening.to + 1, node.to),
              closing ? Math.max(opening.to + 1, last.from - 1) : node.to)
            output.push(Decoration.replace({ widget: new CodeHeader(language, body,
              options.t('code.copy'), options.t('code.copied')) }).range(node.from, opening.to))
            for (let number = opening.number; number <= last.number; number++) {
              const line = state.doc.line(number)
              const attributes: Record<string, string> = number === opening.number || (closing && number === last.number)
                ? {} : { 'data-code-line': String(number) }
              output.push(Decoration.line({ class: 'maiko-lp-code-source', attributes }).range(line.from))
            }

            return false
          } else if (node.name === 'Table') {
            return false
          } else if (node.name === 'Image') {
            if (!caretTouches(state, node.from, node.to)) {
              const source = state.sliceDoc(node.from, node.to)
              const matched = /^!\[([^\]]*)\]\((\S+?)(?:\s+["'][^"']*["'])?\)$/.exec(source)
              if (matched !== null) {
                const alt = matched[1] as string
                const authoredSrc = matched[2] as string
                const src = options.resolveImageSrc(authoredSrc)
                if (src === undefined) return false
                output.push(Decoration.replace({
                  widget: new ImageWidget(node.from, node.to, alt, src),
                }).range(node.from, node.to))
                return false
              }
            }
          }
          return undefined
        },
      })
      return Decoration.set(output, true)
    }
  }, { decorations: value => value.decorations })

  const codePointer = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || event.detail > 1 || event.shiftKey || !(event.target instanceof Element)) return false
      const body = event.target.closest<HTMLElement>('[data-code-line]')
      if (!body) return false
      const line = view.state.doc.line(Number(body.dataset.codeLine))
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos !== null && pos >= line.from && pos <= line.to) return false
      // Clicking past the last glyph must never land in a hidden fence or the following paragraph.
      event.preventDefault()
      view.focus()
      view.dispatch({ selection: { anchor: line.to } })
      return true
    },
  })
  return [fenceField, fenceCaret, codePointer, plugin, livePreviewTheme, liveTables(options.t)]
}

/** MAIKO shell tokens applied to the rendered-in-place Markdown surface. */
const livePreviewTheme = EditorView.theme({
  '.cm-content': {
    fontFamily: 'var(--dsw-font-family, system-ui)',
    fontSize: '16px',
    lineHeight: '1.8',
    color: 'var(--dsw-alias-label-primary)',
  },
  '.cm-line:not(.maiko-lp-code-source, .maiko-lp-hidden-source-line, .maiko-lp-heading, :has(> br:only-child))': { paddingBlock: '0.405em' },
  '.maiko-lp-heading span': { textDecoration: 'none' },
  '.maiko-lp-heading': { fontWeight: '600', color: 'var(--dsw-alias-label-primary)' },
  '.maiko-lp-h1': { fontSize: '1.85em', lineHeight: '1.3', paddingTop: '0.5em', paddingBottom: '0.35em' },
  '.maiko-lp-h2': { fontSize: '1.52em', lineHeight: '1.35', paddingTop: '0.65em', paddingBottom: '0.3em' },
  '.maiko-lp-h3': { fontSize: '1.30em', lineHeight: '1.4', paddingTop: '0.55em', paddingBottom: '0.25em' },
  '.maiko-lp-h4': { fontSize: '1.15em', lineHeight: '1.5', paddingTop: '0.45em' },
  '.maiko-lp-h5': { fontSize: '1.04em', lineHeight: '1.6', paddingTop: '0.4em' },
  '.maiko-lp-h6': { fontSize: '0.95em', lineHeight: '1.7', paddingTop: '0.4em', color: 'var(--dsw-alias-label-secondary)' },
  '.maiko-lp-strong': { fontWeight: '650' },
  '.maiko-lp-em': { fontStyle: 'italic' },
  '.maiko-lp-strike': { textDecoration: 'line-through', color: 'var(--dsw-alias-label-secondary)' },
  '.maiko-lp-code': {
    fontFamily: 'var(--dsw-font-mono, monospace)', fontSize: '0.9em',
    padding: '0.12em 0.36em', borderRadius: '4px', background: 'var(--dsw-alias-bg-layer-2)',
  },
  '.maiko-lp-link': { color: 'var(--dsw-alias-link-primary, #315efb)' },
  '.maiko-lp-quote': {
    paddingLeft: '16px', color: 'var(--dsw-alias-label-secondary)',
    borderLeft: '3px solid var(--dsw-alias-border-l1)',
  },
  '.maiko-lp-list': { paddingLeft: '1.4em', textIndent: '-1.4em' },
  '.maiko-lp-list::before': {
    content: 'attr(data-markdown-marker)', display: 'inline-block', width: '1.4em', textIndent: '0',
    color: 'var(--dsw-alias-label-secondary)',
  },
  '.maiko-lp-checkbox': { margin: '0 0.45em 0 0', verticalAlign: '-0.1em' },
  '.maiko-lp-code-source': {
    fontFamily: 'var(--dsw-font-mono, monospace)', background: 'var(--dsw-alias-bg-layer-2)',
  },
  '.cm-line.maiko-lp-widget-line': { padding: '0' },
  '.cm-line.maiko-lp-hidden-source-line': {
    height: '0', minHeight: '0', lineHeight: '0', padding: '0', overflow: 'hidden',
  },
  '.maiko-lp-codeblock': {
    display: 'inline-flex', width: '100%', justifyContent: 'space-between', alignItems: 'center',
    fontSize: '12px', color: 'var(--dsw-alias-label-secondary)',
  },
  '.cm-line.maiko-lp-code-source': { padding: '0 14px', fontSize: '14px' },
  '.maiko-lp-rule': { padding: '10px 0' },
  '.maiko-lp-rule hr': { border: '0', borderTop: '1px solid var(--dsw-alias-border-l1)' },
  // CodeMirror measures block border boxes. Margins accumulate as unmeasured height below each table.
  '.maiko-lp-table-frame': { margin: '0', paddingBlock: '10px', overflowX: 'auto', maxWidth: '100%' },
  '.maiko-lp-table-frame :is(td, th)': { minWidth: '6em', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  '.maiko-lp-table-frame :focus': { outline: '1px solid var(--dsw-alias-link-primary)', outlineOffset: '-1px' },
  '.maiko-lp-tools': { display: 'flex', gap: '3px', padding: '3px', background: 'var(--dsw-alias-bg-layer-2)', borderRadius: '6px' },
  '.maiko-lp-tools button, .maiko-lp-codeblock button': { padding: '3px 6px', cursor: 'pointer', borderRadius: '4px', fontSize: '13px', color: 'inherit', background: 'transparent', border: 'none' },
  '.maiko-lp-tools button:hover, .maiko-lp-codeblock button:hover': { background: 'var(--dsw-alias-interactive-bg-hover)' },
  '.maiko-lp-tools button:disabled': { opacity: '0.35', cursor: 'default' },
  '.maiko-lp-table-frame:not(:focus-within) .maiko-lp-tools': { visibility: 'hidden' },
  '.maiko-lp-table-frame table': { width: '100%', borderCollapse: 'collapse' },
  '.maiko-lp-table-frame th, .maiko-lp-table-frame td': {
    padding: '7px 10px', border: '1px solid var(--dsw-alias-border-l2)', textAlign: 'left',
  },
  '.maiko-lp-table-frame th': { background: 'var(--dsw-alias-bg-layer-2)', fontWeight: '600' },
  '.maiko-lp-properties': {
    display: 'grid', gridTemplateColumns: 'minmax(100px, 0.35fr) 1fr', gap: '6px 14px',
    margin: '6px 0 16px', padding: '10px 12px', border: '1px solid var(--dsw-alias-border-l2)',
    borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)',
  },
  '.maiko-lp-properties dt': { color: 'var(--dsw-alias-label-secondary)' },
  '.maiko-lp-properties dd': { margin: '0' },
  '.maiko-lp-image': { display: 'inline-block', maxWidth: '100%', verticalAlign: 'middle' },
  '.maiko-lp-image img': { display: 'block', maxWidth: '100%', maxHeight: '520px', borderRadius: '6px' },
  '.maiko-lp-image-failed': { color: 'var(--dsw-alias-label-tertiary)' },
})
