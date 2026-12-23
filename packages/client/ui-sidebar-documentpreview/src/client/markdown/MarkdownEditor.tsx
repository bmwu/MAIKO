/** SoloMD-style Markdown editor backed by one retained CodeMirror state. */
import type { TableCells } from './TableCellPreviews.tsx'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefCallback } from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { javascriptLanguage, typescriptLanguage } from '@codemirror/lang-javascript'
import { htmlLanguage } from '@codemirror/lang-html'
import { cssLanguage } from '@codemirror/lang-css'
import { markdown } from '@codemirror/lang-markdown'
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Annotation, Compartment, EditorState, Text, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { wikiSyntax } from './wiki.ts'
import { GFM } from '@lezer/markdown'
import { initialMarkdownCaret, markdownLivePreview } from './MarkdownLivePreview.ts'
import { editingTools } from './editing-tools.ts'
import type { MarkdownPreviewKey } from './locales.ts'
import css from './MarkdownBody.module.css'

/** Marks prop-driven synchronization so it never enters the automatic-save path. */
const synchronized = Annotation.define<boolean>()

/** Visual defaults shared by the source editor in every page-width layout. */
const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--dsw-alias-label-primary)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--dsw-font-family, system-ui)',
    lineHeight: '1.7',
  },
  '.cm-content': {
    minHeight: '100%',
    caretColor: 'var(--dsw-alias-label-primary)',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--dsw-alias-label-primary)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--dsw-alias-bg-selection, rgba(79, 107, 237, 0.18))',
  },
})

export interface MarkdownEditorProps {
  readonly cells: TableCells
  readonly wikiView: import('react').RefObject<EditorView | null>
  readonly wikiUpdate: (update: import('@codemirror/view').ViewUpdate) => void
  /** Current full Markdown source. */
  readonly value: string
  /** Accessible name applied to CodeMirror's contenteditable surface. */
  readonly label: string
  /** Whether the editing view is visible and should receive focus. */
  readonly active: boolean
  readonly source: boolean
  readonly t: (key: MarkdownPreviewKey) => string
  /** Report CodeMirror's native scroll container to the document owner. */
  readonly scrollportRef: RefCallback<HTMLElement>
  /** Publish user edits; prop-driven synchronization is deliberately excluded. */
  readonly onChange: (value: string) => void
  /** Resolve local images exactly as the reading renderer does. */
  readonly resolveImageSrc: (value: string) => string | undefined
}

/** Find one minimal replacement so selection, history, and scroll survive external synchronization. */
function replacement(current: string, next: string): { from: number; to: number; insert: string } {
  const max = Math.min(current.length, next.length)
  let from = 0
  while (from < max && current.charCodeAt(from) === next.charCodeAt(from)) from++
  let suffix = 0
  while (suffix < max - from
    && current.charCodeAt(current.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)) suffix++
  return { from, to: current.length - suffix, insert: next.slice(from, next.length - suffix) }
}

/** Keep the original line delimiters of untouched lines, including mixed files. */
function applySourceChanges(source: string, update: import('@codemirror/view').ViewUpdate): string {
  const separator = source.match(/\r\n?|\n/)?.[0] ?? '\n'
  const breaks = Array.from(source.matchAll(/\r\n/g), (match, index) => match.index - index)
  function original(pos: number) {
    let extra = 0
    for (const offset of breaks) {
      if (offset >= pos) break
      extra++
    }
    return pos + extra
  }
  let cursor = 0
  let result = ''
  update.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    result += source.slice(cursor, original(from)) + inserted.sliceString(0, inserted.length, separator)
    cursor = original(to)
  })
  return result + source.slice(cursor)
}

/** Retain the same document, selection, history and scroll position across modes. */
export function MarkdownEditor({
  cells, value, label, active, source, t, scrollportRef, onChange, resolveImageSrc, wikiView, wikiUpdate,
}: MarkdownEditorProps): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const initialValue = useRef(value)
  const profile = useRef(new Compartment())
  const sourceMode = useRef(source)
  const [image, openImage] = useState<{ src: string; alt: string }>()
  const closeImage = useCallback(() => { openImage(undefined) }, [])
  const visual = useMemo(() => [
    markdownLivePreview({ cells, resolveImageSrc, t, openImage }), editingTools(t),
  ], [cells, resolveImageSrc, t])
  const completion = useRef(wikiUpdate)
  completion.current = wikiUpdate
  const changeOwner = useRef(onChange)
  const scrollOwner = useRef(scrollportRef)
  changeOwner.current = onChange
  scrollOwner.current = scrollportRef

  useLayoutEffect(() => {
    const parent = host.current
    /* v8 ignore next -- React attaches the rendered host ref before running its layout effect. */
    if (parent === null) return
    const doc = Text.of(initialValue.current.split(/\r\n?|\n/))
    const created = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        selection: { anchor: source ? 0 : initialMarkdownCaret(doc) },
        extensions: [
          markdown({ extensions: [GFM, wikiSyntax], codeLanguages: (info) => {
            switch (info.trim().split(/\s+/)[0]?.toLowerCase()) {
              case 'js': case 'javascript': case 'json': return javascriptLanguage
              case 'ts': case 'typescript': return typescriptLanguage
              case 'html': return htmlLanguage
              case 'css': return cssLanguage
              default: return null
            }
          } }),
          profile.current.of(source ? [] : visual),
          history(),
          bracketMatching(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ spellcheck: 'false' }),
          editorTheme,
          EditorView.updateListener.of((update) => {
            if (update.transactions.some(transaction => transaction.annotation(synchronized) === true)) return
            if (!sourceMode.current) completion.current(update)
            if (!update.docChanged) return
            initialValue.current = applySourceChanges(initialValue.current, update)
            changeOwner.current(initialValue.current)
          }),
        ],
      }),
    })
    view.current = created
    wikiView.current = created
    created.contentDOM.setAttribute('aria-label', label)
    if (active) created.focus()
    return () => {
      scrollOwner.current(null)
      view.current = undefined
      wikiView.current = null
      created.destroy()
    }
  }, [])

  useLayoutEffect(() => {
    const current = view.current
    /* v8 ignore next -- the creation layout effect above runs first for the same mounted component. */
    if (current === undefined) return
    current.contentDOM.setAttribute('aria-label', label)
  }, [label])

  useLayoutEffect(() => {
    const current = view.current
    /* v8 ignore next -- the creation layout effect above runs first for the same mounted component. */
    if (current === undefined) return
    const previous = current.state.doc.toString()
    initialValue.current = value
    const normalized = value.replace(/\r\n?/g, '\n')
    if (previous === normalized) return
    current.dispatch({
      changes: replacement(previous, normalized),
      annotations: [synchronized.of(true), Transaction.addToHistory.of(false)],
    })
  }, [value])

  useLayoutEffect(() => {
    if (!active || (source && sourceMode.current)) return
    sourceMode.current = source
    view.current?.dispatch({ effects: profile.current.reconfigure(source ? [] : visual) })
  }, [active, source, visual])

  useLayoutEffect(() => {
    const current = view.current
    /* v8 ignore next -- the creation layout effect above runs first for the same mounted component. */
    if (current === undefined) return
    scrollOwner.current(active ? current.scrollDOM : null)
    if (!active) return
    current.requestMeasure()
    current.focus()
  }, [active])

  return <>
    <div ref={host} className={css.editorHost} data-markdown-codemirror />
    {image && <ImageLightbox {...image} labels={{ dialog: t('image.dialog'), close: t('image.close') }} onClose={closeImage} />}
  </>
}
