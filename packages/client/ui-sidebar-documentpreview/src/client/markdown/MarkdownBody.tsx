/** One retained Markdown renderer over the document owner's accumulated text. */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { FenceCodeBlock, FenceMathBlock, ImageLightbox, MarkdownDelegateProvider, MarkdownText, type FileDragActions, type MarkdownLabels, useMarkdownDelegate } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DocumentPreviewProps } from '../document/contract.ts'
import { absoluteFileAddress, fileAddressFor, parseFileAddress, pathPartsOf, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { TableCells, TableCellPreviews } from './TableCellPreviews.tsx'
import { separateReadingTables } from './live-tables.ts'
import { splitFrontmatter } from './frontmatter.ts'
import type { FrontmatterFieldsProps } from './frontmatter-fields.tsx'
import { markdownImageUrl } from './path-images.ts'
import type {} from './locales.ts'
import type { MarkdownStore } from './store.ts'
import { readingLinks, useWiki } from './use-wiki.tsx'
import type { WikiFiles } from './wiki-files.ts'
import { mountDiagram } from './mermaid.ts'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import css from './MarkdownBody.module.css'

function ReadingDiagram({ code, t }: Pick<MarkdownBodyProps, 't'> & { code: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [image, open] = useState<{ src: string; alt: string }>()
  const close = useCallback(() => { open(undefined) }, [])
  useEffect(() => {
    if (host.current) return mountDiagram(host.current, code, t, open)
    return undefined
  }, [code, t])
  return <>
    <div ref={host} />
    {image && <ImageLightbox {...image} labels={{ dialog: t('image.dialog'), close: t('image.close') }} onClose={close} />}
  </>
}

/** Show the verbatim frontmatter when the field-list chunk cannot load. */
function FrontmatterFallback({ fallback }: FrontmatterFieldsProps): ReactNode {
  return fallback
}

const FrontmatterFields = lazy(() => import('./frontmatter-fields.tsx').then(
  module => ({ default: module.FrontmatterFields }),
  // The failed chunk only removes the field layout; the body and verbatim metadata stay usable.
  () => ({ default: FrontmatterFallback }),
))

/** Standard document inputs and this implementation's locale. */
export type MarkdownBodyProps = DocumentPreviewProps & PropsLocale<'documentMarkdown'> & PropsStore<MarkdownStore>
  & { readonly fileDrag: FileDragActions; readonly wiki: WikiFiles }

/**
 * Render one accumulated document; EOF completes the primitive's full parse.
 * A leading YAML frontmatter block renders as a field list instead of Markdown; its
 * verbatim source stands in while the field-list chunk loads or when it fails.
 * @param props - owner-loaded contents and localized primitive labels.
 * @returns Markdown content, or nothing for a non-text delivery.
 */
export function MarkdownBody({
  content, editor, fileDrag, resourceAddress, scrollportRef, useResource, useStore, useTabInfo, wiki, t,
}: MarkdownBodyProps): ReactNode {
  useEffect(() => {
    if (content.kind === 'text' && editor?.phase === 'idle') editor.begin()
  }, [content.kind, editor])
  const [cells] = useState(() => new TableCells())
  const layout = useStore(state => state.layout)
  const absolutePath = useResource<'file'>(resourceAddress).value?.absolutePath
  const pathImages = useMemo(() => ({
    resolve: (value: string) => markdownImageUrl(document.baseURI, absolutePath, value),
  }), [absolutePath])
  const delegate = useMarkdownDelegate()
  const fileImages = useMemo(() => ({
    fileDrag,
    // The delegate receives a decoded path. Re-encode before resolving it relative to this document.
    resolve: (path: string) => pathImages.resolve(encodeURIComponent(path)),
    labels: {
      open: t('image.open'), loading: t('image.loading'), failed: t('image.failed'),
      dialog: t('image.dialog'), close: t('image.close'),
    },
  }), [fileDrag, pathImages, t])
  const copyLabel = t('code.copy')
  const copiedLabel = t('code.copied')
  const footnotes = t('footnotes')
  const codeLabel = t('codeBlock.title')
  const wrapLabel = t('codeBlock.wrap')
  const unwrapLabel = t('codeBlock.unwrap')
  const labels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel, copiedLabel, toolbarLabels: { codeLabel, wrapLabel, unwrapLabel } }, footnotes,
  }), [copyLabel, copiedLabel, footnotes, codeLabel, wrapLabel, unwrapLabel])
  const text = editor?.phase === 'ready' ? editor.text : content.kind === 'text' ? content.text : ''
  const split = useMemo(() => splitFrontmatter(text), [text])
  const ready = editor?.phase === 'ready'
  const editing = ready && editor.mode !== 'read'
  const { tab } = useTabInfo()
  const openFile = useCallback((path: string, location?: { line?: number }) => {
    const file = parseFileAddress(resourceAddress)
    if (!file) return
    const directory = pathPartsOf(absolutePath ?? file.path).directory
    const address = file.scope === 'session' ? fileAddressFor(file.sessionId, directory, path)
      : absoluteFileAddress(resolveWorkspacePath(directory, path))
    tab.actions.openResource(address, { revealIfOpened: true, params: location })
  }, [absolutePath, resourceAddress, tab.actions])
  const navigation = { ...delegate, openFile: delegate.openFile ?? openFile, fileImages }
  const links = useWiki(wiki, tab, resourceAddress, text, ready, editing, t)
  const openLiveLink = (event: MouseEvent) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-live-href]')
    if (!link || event.button !== 0) return
    event.preventDefault()
    if (event.altKey || event.shiftKey || !window.getSelection()?.isCollapsed) return
    if (delegate.openExternalLink && !event.metaKey && !event.ctrlKey) delegate.openExternalLink(link.href)
    else window.open(link.href, '_blank', 'noopener,noreferrer')
  }
  const readingText = useMemo(() => editing ? '' : separateReadingTables(split?.body ?? text), [editing, split, text])
  if (content.kind !== 'text') return null
  return (
    <>
      {links.overlay}
      {ready && (
        <div {...links.handlers} onClick={openLiveLink} className={css.editor}
          data-document-markdown-editor data-markdown-layout={layout} hidden={!editing}>
          <MarkdownDelegateProvider {...navigation}>
            <TableCellPreviews cells={cells} labels={labels} pathImages={pathImages} />
          </MarkdownDelegateProvider>
          <MarkdownEditor
            cells={cells}
            wikiView={links.view}
            wikiUpdate={links.update}
            value={editor.text}
            label={t('edit.editorLabel')}
            active={editing}
            source={editor.mode === 'source'}
            t={t}
            scrollportRef={scrollportRef}
            onChange={editor.update}
            resolveImageSrc={pathImages.resolve}
          />
        </div>
      )}
      {!editing && (
        <div {...links.handlers} ref={links.reader} className={css.document} data-document-markdown data-markdown-layout={layout}>
          {split === undefined ? null : <FrontmatterBox source={split.source} />}
          <MarkdownDelegateProvider {...navigation} renderCode={(fence) => {
            if (!fence.streaming && fence.lang === 'mermaid') return <ReadingDiagram code={fence.code} t={t} />
            if (delegate.renderCode) return delegate.renderCode(fence)
            if (!fence.streaming && fence.lang === 'math') return <FenceMathBlock code={fence.code} />
            return <FenceCodeBlock {...fence} labels={labels.code} />
          }}>
            <MarkdownText renderText={readingLinks} text={readingText} streaming={!content.eof} labels={labels} pathImages={pathImages} />
          </MarkdownDelegateProvider>
        </div>
      )}
    </>
  )
}

/**
 * Frame one frontmatter block and choose its field list or verbatim source.
 * @param props - YAML between the frontmatter delimiters.
 * @returns the metadata box; it collapses when the document has no content.
 */
function FrontmatterBox({ source }: { source: string }): ReactNode {
  const verbatim = <pre className={css.frontmatterSource}>{source}</pre>
  return (
    <div className={css.frontmatter} data-document-frontmatter>
      <Suspense fallback={verbatim}><FrontmatterFields source={source} fallback={verbatim} /></Suspense>
    </div>
  )
}
