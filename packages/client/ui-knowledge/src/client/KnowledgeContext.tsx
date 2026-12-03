/** Session-backed Markdown tree rendered below the Knowledge destination. */
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { WorkspaceDirectoryEntry, WorkspaceDirectoryListing } from '@deepseek-ai/dsh-api-workspace-files/types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TreeDirectoryState, TreeEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import {
  isKnowledgeCatalogSnapshot, knowledgeCatalogUrl, type KnowledgeCatalogSnapshot,
} from '../catalog-types.ts'
import type { KnowledgeFailure, KnowledgeInjected } from './controller.ts'
import { isMarkdownPath } from './controller.ts'
import css from './KnowledgeContext.module.css'

type DirectoryRecord =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly listing: WorkspaceDirectoryListing }
  | { readonly phase: 'failed'; readonly failure: KnowledgeFailure }

type KnowledgeSection = 'tree' | 'tags'

type CatalogRecord =
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'loading' }
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'ready'; readonly value: KnowledgeCatalogSnapshot }
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'failed'; readonly failure: string }

/** Remote slice used by the tree. */
export type KnowledgeTreeRemote = Pick<ClientRemote['workspaceFiles'], 'list'>

/** Tree business input injected by the plugin. */
export interface KnowledgeContextInjected extends KnowledgeInjected {
  readonly files: KnowledgeTreeRemote
}

export type KnowledgeContextProps = PropsRuntime<'sidebar.panel.context'> & PropsRenderFactories & InjectFace<KnowledgeContextInjected> & PropsLocale<'knowledge'>

function pathOf(directory: string, entry: WorkspaceDirectoryEntry): string {
  return directory === '' ? entry.name : `${directory}/${entry.name}`
}

/** Knowledge tree with lazy directory reads and current-tab highlighting. */
export function KnowledgeContext({
  wide, useSessions, useSectionScroller, useKnowledge, files, open, renderFactorySlot, t,
}: KnowledgeContextProps): ReactNode {
  const sessionId = useSessions(sessions => Object.values(sessions.byId)
    .find(candidate => (candidate.retainedBy.mainView ?? 0) > 0)?.id)
  const cwd = useSessions(sessions => sessionId === undefined ? undefined : selectSessionDirectory(sessions, sessionId))
  const active = useKnowledge(state => state.tabs.find(tab => tab.id === state.activeId))
  const [directories, setDirectories] = useState<Readonly<Record<string, DirectoryRecord>>>({})
  const [expanded, setExpanded] = useState<readonly string[]>([])
  const [section, setSection] = useState<KnowledgeSection>('tree')
  const [catalog, setCatalog] = useState<CatalogRecord>()
  const catalogRef = useRef<CatalogRecord | null>(null)
  catalogRef.current = catalog ?? null
  const [catalogGeneration, setCatalogGeneration] = useState(0)
  const [selectedTag, setSelectedTag] = useState<string>()
  const { bindScrollerRef } = useSectionScroller()

  const load = useCallback((directory: string, selected: SessionId, signal?: AbortSignal) => {
    const requestSignal = signal ?? new AbortController().signal
    setDirectories(previous => ({ ...previous, [directory]: { phase: 'loading' } }))
    void files.list(selected, directory === '' ? '.' : directory, requestSignal).then((result) => {
      if (requestSignal.aborted) return
      setDirectories(previous => ({
        ...previous,
        [directory]: result.ok ? { phase: 'ready', listing: result.value } : { phase: 'failed', failure: result.error },
      }))
    }).catch((error: unknown) => {
      if (requestSignal.aborted) return
      setDirectories(previous => ({
        ...previous,
        [directory]: { phase: 'failed', failure: { code: 'unexpected', message: error instanceof Error ? error.message : String(error) } },
      }))
    })
  }, [files])

  useEffect(() => {
    setDirectories({})
    setExpanded([])
    setCatalog(undefined)
    setSelectedTag(undefined)
    if (sessionId === undefined || cwd === undefined) return
    const controller = new AbortController()
    load('', sessionId, controller.signal)
    return () => { controller.abort() }
  }, [cwd, load, sessionId])

  useEffect(() => {
    if (section !== 'tags' || sessionId === undefined || cwd === undefined) return
    const currentCatalog = catalogRef.current
    if (currentCatalog !== null && currentCatalog.sessionId === sessionId
      && currentCatalog.generation === catalogGeneration) return
    const controller = new AbortController()
    setCatalog({ sessionId, generation: catalogGeneration, phase: 'loading' })
    void fetch(knowledgeCatalogUrl(sessionId), { signal: controller.signal, headers: { accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`.trim())
        const value: unknown = await response.json()
        if (!isKnowledgeCatalogSnapshot(value)) throw new Error(t('catalogInvalid'))
        if (!controller.signal.aborted) setCatalog({ sessionId, generation: catalogGeneration, phase: 'ready', value })
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return
        setCatalog({
          sessionId, generation: catalogGeneration, phase: 'failed',
          failure: error instanceof Error ? error.message : String(error),
        })
      })
    return () => { controller.abort() }
  }, [catalogGeneration, cwd, section, sessionId, t])

  const entries = useMemo(() => Object.entries(directories).flatMap(([directory, record]) =>
    record.phase === 'ready' ? record.listing.entries.map(entry => ({
      path: pathOf(directory, entry), name: entry.name,
      meta: { kind: entry.type, ...(entry.size === undefined ? {} : { size: entry.size }) },
    } satisfies TreeEntry)) : []), [directories])
  const states = useMemo(() => Object.fromEntries(Object.entries(directories).map(([directory, record]) => [directory, {
    ...(record.phase === 'loading' ? { loading: true as const } : {}),
    ...(record.phase === 'failed' ? { failure: t('listFailed', { message: record.failure.message }) } : {}),
    ...(record.phase === 'ready' && record.listing.truncated ? { truncated: true as const } : {}),
  } satisfies TreeDirectoryState])), [directories, t])
  const root = directories['']

  if (!wide) return null
  let body: ReactNode
  if (sessionId === undefined || cwd === undefined) body = <p className={css.notice}>{t('noWorkspace')}</p>
  else if (section === 'tags') {
    if (catalog === undefined || catalog.sessionId !== sessionId || catalog.phase === 'loading') {
      body = <p className={css.notice}>{t('loadingTags')}</p>
    } else if (catalog.phase === 'failed') {
      body = <div className={css.failure} role="alert">
        <span>{t('catalogFailed', { message: catalog.failure })}</span>
        <Button className={css.retry} size="sm" variant="outline"
          onClick={() => { setCatalogGeneration(value => value + 1) }}>{t('retry')}</Button>
      </div>
    } else {
      const selected = catalog.value.tags.find(tag => tag.tag === selectedTag)
      body = <div className={css.tagView}>
        <button type="button" className={css.catalogRefresh}
          onClick={() => { setCatalogGeneration(value => value + 1) }}>{t('refreshTags')}</button>
        {catalog.value.incomplete && <p className={css.catalogNotice}>{t('catalogIncomplete', {
          files: catalog.value.markdownFiles, skipped: catalog.value.skippedFiles,
        })}</p>}
        {selected === undefined
          ? catalog.value.tags.length === 0 ? <p className={css.notice}>{t('emptyTags')}</p>
            : <div className={css.tagList} aria-label={t('tags')}>
              {catalog.value.tags.map(tag => <button key={tag.tag} type="button" className={css.tagRow}
                onClick={() => { setSelectedTag(tag.tag) }}>
                <span className={css.tagName}>#{tag.tag}</span><span className={css.count}>{tag.count}</span>
              </button>)}
            </div>
          : <div className={css.tagDocuments}>
            <button type="button" className={css.tagBack} onClick={() => { setSelectedTag(undefined) }}>
              <span aria-hidden="true">←</span> {t('allTags')}
            </button>
            <div className={css.selectedTag}>#{selected.tag}<span className={css.count}>{selected.count}</span></div>
            {selected.paths.map(path => <button key={path} type="button" className={css.documentRow}
              aria-current={active?.sessionId === sessionId && active.path === path ? 'page' : undefined}
              onClick={() => { open({ sessionId, cwd, path }) }}>{path}</button>)}
          </div>}
      </div>
    }
  }
  else if (root === undefined || root.phase === 'loading') body = <p className={css.notice}>{t('loading')}</p>
  else if (root.phase === 'failed') body = <div className={css.failure} role="alert">
    <span>{t('listFailed', { message: root.failure.message })}</span>
    <Button className={css.retry} size="sm" variant="outline" onClick={() => { load('', sessionId) }}>{t('retry')}</Button>
  </div>
  else if (entries.length === 0) body = <p className={css.notice}>{t('emptyTree')}</p>
  else body = renderFactorySlot('sidebar.files.tree', {
    root: '', entries, expanded, directories: states,
    ...(active?.sessionId === sessionId ? { current: active.path } : {}),
    canOpen: entry => isMarkdownPath(entry.path),
    onOpen: (entry) => { if (isMarkdownPath(entry.path)) open({ sessionId, cwd, path: entry.path }) },
    onToggle: (entry, next) => {
      setExpanded(previous => next
        ? [...previous.filter(path => path !== entry.path), entry.path]
        : previous.filter(path => path !== entry.path))
      if (next && directories[entry.path] === undefined) load(entry.path, sessionId)
    },
  })

  return <section className={css.root} aria-label={t('treeTitle')}>
    <header className={css.header} role="tablist" aria-label={t('knowledgeViews')}>
      {(['tree', 'tags'] as const).map(view => <button key={view} type="button" role="tab"
        aria-selected={section === view} className={`${css.sectionTab} ${section === view ? css.sectionTabActive : ''}`}
        onClick={() => { setSection(view); setSelectedTag(undefined) }}>{t(view)}</button>)}
    </header>
    <div ref={bindScrollerRef} className={css.scroller}>{body}</div>
  </section>
}
