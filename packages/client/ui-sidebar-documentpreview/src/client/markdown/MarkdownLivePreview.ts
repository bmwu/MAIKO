/** SoloMD pure editing profile over the workbench Markdown document. */
import type { TableCells } from './TableCellPreviews.tsx'
import type { MarkdownPreviewKey } from './locales.ts'
import { wikiButton } from './wiki.ts'
import { diagramFences, type DiagramToggle } from './diagram-fences.ts'
import { liveTables } from './live-tables.ts'
import { syntaxTree } from '@codemirror/language'
import { EditorState, StateField, type Range, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common'

/** Localization and workspace image callbacks for live Markdown. */
export interface MarkdownLivePreviewOptions {
  readonly cells?: TableCells
  readonly t: (key: MarkdownPreviewKey) => string
  /** Preview the original without moving the editor selection. */
  readonly openImage: (image: { src: string; alt: string }) => void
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

class WikiWidget extends WidgetType {
  constructor(private readonly raw: string) { super() }
  override eq(other: WikiWidget): boolean { return other.raw === this.raw }
  override toDOM(): HTMLElement { return wikiButton(this.raw) }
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

const languages = [
  '', 'python', 'javascript', 'typescript', 'json', 'bash', 'shell', 'sql', 'html', 'css', 'yaml', 'xml', 'markdown', 'mermaid',
  'java', 'go', 'rust', 'c', 'cpp', 'csharp', 'kotlin', 'swift', 'ruby', 'php', 'r', 'lua', 'powershell', 'toml', 'diff', 'math',
]

/** Only the fence is replaced. The body remains native editable text. */
class CodeHeader extends WidgetType {
  constructor(private readonly from: number, private readonly info: string, private readonly body: string,
    private readonly label: string, private readonly plain: string,
    private readonly copy: string, private readonly copied: string, private readonly diagram?: DiagramToggle) { super() }

  override eq(other: CodeHeader): boolean {
    return this.from === other.from && this.info === other.info && this.body === other.body
      && this.label === other.label && this.plain === other.plain && this.copy === other.copy
      && this.diagram?.from === other.diagram?.from && this.diagram?.label === other.diagram?.label
  }

  override toDOM(view: EditorView): HTMLElement {
    const header = document.createElement('span')
    header.dataset.markdownLiveWidget = 'code'
    header.className = 'maiko-lp-codeblock'
    const language = this.info.match(/^\S+/)?.[0] ?? ''
    const picker = document.createElement('select')
    picker.setAttribute('aria-label', this.label)
    picker.title = language || this.plain
    picker.className = 'maiko-lp-code-language'
    for (const value of new Set([...languages, language])) {
      picker.add(new Option(value || this.plain, value))
    }
    picker.value = language
    picker.onchange = () => {
      // Keep indentation, opening marker, attributes and the entire body intact.
      // A bare attribute after the marker would become the new language.
      const insert = picker.value || (this.info.slice(language.length).trim() ? 'text' : '')
      if (insert === language || view.state.readOnly) return
      view.dispatch({ changes: { from: this.from, to: this.from + language.length, insert }, userEvent: 'input' })
      view.focus()
    }
    header.append(picker)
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
    const actions = document.createElement('span')
    if (this.diagram) actions.append(this.diagram.button(view))
    actions.append(button)
    header.append(actions)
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

/** SoloMD 55e996f, app/src/lib/md-image-url.ts (#506, MIT). */
function unescapeMarkdownUrl(raw: string): string {
  let out = raw.replace(/&amp;/gi, '&')
  if (/^https?:\/\//i.test(out)) {
    out = out.replace(/\\([!#$%&'()*+,/:;=?@[\]_~-])/g, '$1')
  } else {
    out = out.replace(/\\([()[\]])/g, '$1')
  }
  return out
}

/** Keep the label editable while exposing the same external link as reading mode. */
function markLink(from: number, to: number, raw: string | undefined, title: string, output: Range<Decoration>[]) {
  if (from >= to) return
  const href = raw && unescapeMarkdownUrl(raw.replace(/^<(.*)>$/, '$1'))
  if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) {
    mark(from, to, 'maiko-lp-link', output)
    return
  }
  output.push(Decoration.mark({
    tagName: 'a', class: 'maiko-lp-link',
    attributes: { href, title: title || href, rel: 'noopener noreferrer', target: '_blank', 'data-live-href': '' },
  }).range(from, to))
}

function normalizeRefLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Use the existing GFM tree to skip fenced and inline code, and resolve
 * references after the image as well as before it. First definition wins. */
function linkReferences(state: EditorState) {
  const refs = new Map<string, string>()
  syntaxTree(state).iterate({ enter(node) {
    if (node.name !== 'LinkReference') return
    const label = node.node.getChild('LinkLabel') as SyntaxNode
    const url = node.node.getChild('URL') as SyntaxNode
    const key = normalizeRefLabel(state.sliceDoc(label.from + 1, label.to - 1))
    if (!refs.has(key)) refs.set(key, state.sliceDoc(url.from, url.to))
  } })
  return refs
}

class ImageWidget extends EditableWidget {
  constructor(
    from: number, to: number, private readonly alt: string, private readonly src: string,
    private readonly label: string, private readonly open: MarkdownLivePreviewOptions['openImage'],
  ) { super(from, to) }

  override eq(other: ImageWidget): boolean {
    return other.from === this.from && other.to === this.to && other.alt === this.alt
      && other.src === this.src && other.label === this.label
  }

  override toDOM(view: EditorView): HTMLElement {
    const frame = document.createElement('span')
    frame.className = 'maiko-lp-image'
    frame.dataset.markdownLiveWidget = 'image'
    const button = document.createElement('button')
    button.type = 'button'
    button.title = this.label
    button.setAttribute('aria-label', this.alt ? `${this.label}: ${this.alt}` : this.label)
    button.onmousedown = (event) => { event.stopPropagation() }
    button.onclick = () => { this.open({ src: this.src, alt: this.alt }) }
    const image = document.createElement('img')
    image.referrerPolicy = 'no-referrer'
    image.alt = this.alt
    image.loading = 'lazy'
    image.draggable = false
    image.src = this.src
    image.addEventListener('error', () => {
      frame.textContent = this.alt === '' ? this.src : this.alt
      frame.classList.add('maiko-lp-image-failed')
    }, { once: true })
    button.append(image)
    frame.append(button)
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

function frontmatterRange(doc: Text): { from: number; to: number; source: string } | undefined {
  if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return undefined
  for (let number = 2; number <= doc.lines; number++) {
    const line = doc.line(number)
    if (line.text.trim() === '---' || line.text.trim() === '...') {
      return { from: 0, to: line.to, source: doc.sliceString(0, line.to) }
    }
  }
  return undefined
}

/**
 * Start live editing past frontmatter and any hidden heading prefix.
 * @param doc - CodeMirror document with normalized line endings.
 * @returns The initial caret offset in the editor.
 */
export function initialMarkdownCaret(doc: Text): number {
  const block = frontmatterRange(doc)
  if (block === undefined) return 0
  if (block.to === doc.length) return doc.length
  const body = doc.lineAt(block.to + 1)
  const heading = /^#{1,6}[ \t]/.exec(body.text)
  return body.from + (heading?.[0].length ?? 0)
}

/** A properties-only file may end directly at the closing delimiter. Separate the first
 * body input from it in the same undo step, without writing anything just by opening. */
const startBody = EditorState.transactionFilter.of((tr) => {
  const { doc, selection } = tr.startState
  const end = doc.length
  if (!tr.isUserEvent('input') || !selection.main.empty || selection.main.head !== end
    || tr.newDoc.length <= end || tr.newDoc.sliceString(end, end + 1) === '\n'
    || frontmatterRange(doc)?.to !== end || tr.changes.touchesRange(0, end - 1)) return tr
  return [tr, { changes: { from: end, insert: '\n' }, sequential: true }]
})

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

/**
 * Build a Live Preview extension over the same document and history state.
 * @param options - Localized labels and image handlers.
 * @returns CodeMirror decorations, pointer handling and table navigation.
 */
export function markdownLivePreview(options: MarkdownLivePreviewOptions): Extension {
  const diagrams = diagramFences(options)
  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet
    private tree

    constructor(view: EditorView) {
      this.tree = syntaxTree(view.state)
      this.decorations = this.build(view)
    }

    update(update: ViewUpdate): void {
      const tree = syntaxTree(update.state)
      const rebuild = update.docChanged || update.selectionSet || update.viewportChanged || tree !== this.tree
        || update.state.field(diagrams) !== update.startState.field(diagrams)
      if (rebuild) {
        this.tree = tree
        this.decorations = this.build(update.view)
      }
    }

    private build(view: EditorView): DecorationSet {
      const state = view.state
      const output: Range<Decoration>[] = []
      let references: Map<string, string> | undefined
      const frontmatter = frontmatterRange(state.doc)
      const frontmatterHidden = frontmatter !== undefined
        && !caretTouches(state, frontmatter.from, Math.min(frontmatter.to, state.doc.length - 1))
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
          } else if (node.name === 'WikiLink') {
            if (!caretTouches(state, node.from + 1, node.to - 1)) {
              const widget = new WikiWidget(state.sliceDoc(node.from + 2, node.to - 2))
              output.push(Decoration.replace({ widget }).range(node.from, node.to))
            }
          } else if (node.name === 'Link') {
            const syntax = node.node.getChildren('LinkMark')
            // A parsed inline Link always starts with '[' and closes its label with ']'.
            const open = syntax[0] as SyntaxNode
            const closeLabel = syntax[1] as SyntaxNode
            const url = node.node.getChild('URL')
            const title = node.node.getChild('LinkTitle')
            const label = node.node.getChild('LinkLabel')
            const ref = label ? state.sliceDoc(label.from + 1, label.to - 1) : ''
            const raw = url ? state.sliceDoc(url.from, url.to)
              : (references ??= linkReferences(state)).get(normalizeRefLabel(ref || state.sliceDoc(open.to, closeLabel.from)))
            markLink(open.to, closeLabel.from, raw, title ? state.sliceDoc(title.from + 1, title.to - 1) : '', output)
            const selection = state.selection.main
            if (selection.from <= closeLabel.from || selection.to > node.to) {
              hide(open.from, open.to, output)
              hide(closeLabel.from, node.to, output)
            }
          } else if (node.name === 'URL') {
            const parent = node.node.parent?.name
            if (parent === 'Autolink' || parent === 'Paragraph' || parent === 'Document') {
              markLink(node.from, node.to, state.sliceDoc(node.from, node.to), '', output)
            } else mark(node.from, node.to, 'maiko-lp-link', output)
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
            const diagram = state.field(diagrams).toggles.get(node.from)
            output.push(Decoration.replace({ widget: new CodeHeader(info?.from ?? opening.to, language, body,
              options.t('code.language'), options.t('code.plain'),
              options.t('code.copy'), options.t('code.copied'), diagram) }).range(node.from, opening.to))
            for (let number = opening.number; number <= (diagram && !diagram.expanded ? opening.number : last.number); number++) {
              const line = state.doc.line(number)
              const attributes: Record<string, string> = number === opening.number || (closing && number === last.number)
                ? {} : { 'data-code-line': String(number) }
              output.push(Decoration.line({ class: 'maiko-lp-code-source', attributes }).range(line.from))
            }

            return false
          } else if (node.name === 'Table') {
            return false
          } else if (node.name === 'Image') {
            if (!caretTouches(state, node.from + 1, node.to - 1)) {
              const marks = node.node.getChildren('LinkMark')
              const alt = state.sliceDoc(node.from + 2, (marks[1] as SyntaxNode).from)
              const url = node.node.getChild('URL')
              const label = node.node.getChild('LinkLabel')
              const ref = label ? state.sliceDoc(label.from + 1, label.to - 1) : ''
              const raw = url ? state.sliceDoc(url.from, url.to)
                : (references ??= linkReferences(state)).get(normalizeRefLabel(ref || alt))
              if (raw !== undefined) {
                const authoredSrc = unescapeMarkdownUrl(raw.replace(/^<(.*)>$/, '$1'))
                const src = options.resolveImageSrc(authoredSrc)
                if (src === undefined) return false
                output.push(Decoration.replace({
                  widget: new ImageWidget(node.from, node.to, alt, src, options.t('image.open'), options.openImage),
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
  return [diagrams, fenceField, fenceCaret, startBody, codePointer, plugin, livePreviewTheme, liveTables(options.t, options.cells)]
}

/** MAIKO shell tokens applied to the rendered-in-place Markdown surface. */
const livePreviewTheme = EditorView.theme({
  '.cm-content': { font: 'var(--dsw-font-markdown-base)', color: 'var(--dsw-alias-label-primary)' },
  '.cm-line': { padding: '0' },
  // Keep source separators editable. Their height replaces the reading renderer's collapsed margins.
  '.cm-line:not(.maiko-lp-code-source, .maiko-lp-hidden-source-line):has(> br:only-child)': {
    lineHeight: 'var(--md-paragraph-gap)', fontSize: 'var(--md-paragraph-gap)',
  },
  '.maiko-lp-heading span': { textDecoration: 'none', fontWeight: 'inherit' },
  '.maiko-lp-h1': { font: 'var(--dsw-font-markdown-h1)' },
  '.maiko-lp-h2': { font: 'var(--dsw-font-markdown-h2)' },
  '.maiko-lp-h3': { font: 'var(--dsw-font-markdown-h3)' },
  '.maiko-lp-h4': { font: 'var(--dsw-font-markdown-h4)' },
  '.maiko-lp-h5, .maiko-lp-h6': { font: 'var(--dsw-font-markdown-base-strong)' },
  '.cm-line + :is(.maiko-lp-h1, .maiko-lp-h2, .maiko-lp-h3)': {
    paddingTop: 'var(--md-section-gap)',
  },
  '.cm-line:has(> br:only-child) + :is(.maiko-lp-h1, .maiko-lp-h2, .maiko-lp-h3)': {
    paddingTop: 'calc(var(--md-section-gap) - var(--md-paragraph-gap))',
  },
  '.maiko-lp-heading + .cm-line:not(.maiko-lp-heading, :has(> br:only-child))': {
    paddingTop: 'var(--md-paragraph-gap)',
  },
  '.maiko-lp-strong': { fontWeight: '600' },
  '.maiko-lp-em': { fontStyle: 'italic' },
  '.maiko-lp-strike': { textDecoration: 'line-through', color: 'var(--dsw-alias-label-secondary)' },
  '.maiko-lp-code': {
    fontFamily: 'var(--ds-font-family-code)', fontSize: '0.875em', padding: '0 5px',
    border: '0.5px solid var(--dsw-alias-border-l1)', borderRadius: 'var(--dsw-radius-sm)',
    background: 'var(--dsw-alias-markdown-inline-code)',
  },
  'a.maiko-lp-link': { cursor: 'pointer', textDecoration: 'none' },
  'a.maiko-lp-link:hover': { textDecoration: 'underline' },
  '.maiko-lp-link': { color: 'var(--dsw-alias-link)', fontWeight: '500' },
  '.maiko-lp-quote': { paddingLeft: '14px', borderLeft: '2px solid var(--dsw-alias-label-caption)' },
  '.maiko-lp-list': { paddingLeft: '18px', textIndent: '-18px' },
  '.maiko-lp-list + .maiko-lp-list': { paddingTop: 'var(--md-list-gap)' },
  '.maiko-lp-list[data-markdown-marker="•"]::before': { fontSize: '18px', lineHeight: '0' },
  '.maiko-lp-list::before': {
    content: 'attr(data-markdown-marker)', display: 'inline-block', width: '18px', textIndent: '0',
    color: 'var(--dsw-alias-label-secondary)',
  },
  '.maiko-lp-checkbox': { margin: '0 0.45em 0 0', verticalAlign: '-0.1em' },
  '.cm-line.maiko-lp-widget-line': { padding: '0' },
  '.cm-line.maiko-lp-hidden-source-line': {
    height: '0', minHeight: '0', lineHeight: '0', padding: '0', overflow: 'hidden',
  },
  '.cm-line.maiko-lp-code-source': {
    padding: '0 22px', font: 'var(--dsw-font-markdown-code-block)', background: 'var(--dsw-alias-markdown-code-block)',
  },
  '.cm-line.maiko-lp-code-source:has(.maiko-lp-codeblock)': {
    padding: '9px 22px', background: 'var(--dsw-alias-markdown-code-block-banner)',
    borderRadius: 'var(--dsw-radius-lg) var(--dsw-radius-lg) 0 0',
  },
  '.maiko-lp-codeblock': {
    display: 'inline-flex', verticalAlign: 'top', width: '100%', height: '24px',
    justifyContent: 'space-between', alignItems: 'center',
    fontSize: '11px', color: 'var(--dsw-alias-label-secondary)',
  },
  '.maiko-lp-code-language': {
    background: 'transparent', color: 'inherit', border: 'none', borderRadius: '4px', padding: '2px 4px',
    font: 'inherit', cursor: 'pointer', fieldSizing: 'content', maxWidth: '50%',
  },
  '.maiko-lp-code-language:hover': { background: 'var(--dsw-alias-interactive-bg-hover)' },
  '.maiko-lp-code-source:has(.maiko-lp-codeblock) + .maiko-lp-code-source': { paddingTop: '6px' },
  '.maiko-lp-code-source[data-code-line]:not(:has(+ .maiko-lp-code-source))': {
    paddingBottom: '20px', borderRadius: '0 0 var(--dsw-radius-lg) var(--dsw-radius-lg)',
  },
  '.maiko-lp-rule': { padding: '10px 0' },
  '.maiko-lp-rule hr': { border: '0', borderTop: '1px solid var(--dsw-alias-border-l1)' },
  // Keep the toolbar outside the measured flow, including while a cell has focus.
  '.maiko-lp-table-frame': { position: 'relative', maxWidth: '100%' },
  '.maiko-lp-table-scroll': { overflowX: 'auto', overscrollBehaviorX: 'contain' },
  '.maiko-lp-table-frame table': { width: '100%', borderCollapse: 'collapse' },
  '.maiko-lp-table-frame table:has(th:nth-child(4))': { width: 'max-content' },
  '.maiko-lp-table-frame :is(td, th)': { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  '.maiko-lp-table-frame:focus': { outline: 'none' },
  '.maiko-lp-table-frame [data-selected]': { backgroundColor: 'color-mix(in srgb, var(--dsw-alias-link) 15%, transparent)' },
  '.maiko-lp-table-frame :focus': { outline: '1px solid var(--dsw-alias-link)', outlineOffset: '-1px' },
  '.maiko-lp-tools': {
    maxWidth: '100%', overflowX: 'auto',
    display: 'flex', gap: '3px', padding: '2px', background: 'var(--dsw-alias-bg-base)',
    borderRadius: 'var(--dsw-radius-md)', boxShadow: '0 0 0 1px var(--dsw-alias-border-l2)',
  },
  '.maiko-lp-table-frame > .maiko-lp-tools': { position: 'absolute', bottom: '100%', right: '0', zIndex: '1' },
  '.maiko-lp-tools button, .maiko-lp-codeblock button': {
    flex: 'none', padding: '0 6px', cursor: 'pointer', borderRadius: '4px', font: '13px/20px var(--dsw-font-family)',
    color: 'inherit', background: 'transparent', border: 'none',
  },
  '.maiko-lp-tools button:hover, .maiko-lp-codeblock button:hover': { background: 'var(--dsw-alias-interactive-bg-hover)' },
  '.maiko-lp-tools button:disabled': { opacity: '0.35', cursor: 'default' },
  '.maiko-lp-table-frame:not(:focus-within) .maiko-lp-tools': { visibility: 'hidden' },
  '.maiko-lp-properties': {
    display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '4px 16px',
    margin: '0', padding: '10px 12px', border: '0.5px solid var(--dsw-alias-border-l2)',
    borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-1)', font: 'var(--dsw-font-markdown-small)',
  },
  '.maiko-lp-properties dt': { color: 'var(--dsw-alias-label-secondary)' },
  '.maiko-lp-properties dd': { margin: '0' },
  '.maiko-lp-image': { display: 'inline-block', maxWidth: '100%', verticalAlign: 'middle' },
  '.maiko-lp-image button': {
    display: 'block', maxWidth: '100%', padding: '0', border: 'none', background: 'transparent', cursor: 'zoom-in',
  },
  '.maiko-lp-image img': { display: 'block', maxWidth: 'min(100%, 640px)', maxHeight: '360px', borderRadius: 'var(--dsw-radius-md)' },
  '.maiko-lp-image-failed': { color: 'var(--dsw-alias-label-tertiary)' },
})
