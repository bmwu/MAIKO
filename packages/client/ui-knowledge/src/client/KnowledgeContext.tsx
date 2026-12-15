/** Session-backed Markdown tree rendered below the Knowledge destination. */
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { WorkspaceDirectoryEntry, WorkspaceDirectoryListing } from '@deepseek-ai/dsh-api-workspace-files/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, ReactNode, SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconCloseOutlineRegular, IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  DirectoryNode,
  type DirectoryLevel, type WatchWorkspaceDirectory,
} from '@deepseek-ai/dsh-api-workspace-files/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TreeDirectoryState, TreeEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import { relativizeToCwd, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import {
  isKnowledgeCatalogSnapshot, knowledgeCatalogUrl, knowledgeImageUrl,
  type KnowledgeCatalogSnapshot, type KnowledgeImageEntry,
} from '../catalog-types.ts'
import type { KnowledgeFailure, KnowledgeInjected } from './controller.ts'
import { isMarkdownPath, normalizeKnowledgeDocumentPath } from './controller.ts'
import css from './KnowledgeContext.module.css'

type DirectoryRecord =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly listing: WorkspaceDirectoryListing }
  | { readonly phase: 'failed'; readonly failure: KnowledgeFailure }

type KnowledgeSection = 'tree' | 'tags' | 'images'

type CatalogRecord =
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'loading' }
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'ready'; readonly value: KnowledgeCatalogSnapshot }
  | { readonly sessionId: SessionId; readonly generation: number; readonly phase: 'failed'; readonly failure: string }

type SearchRecord =
  | { readonly query: string; readonly phase: 'loading' }
  | { readonly query: string; readonly phase: 'ready'; readonly paths: readonly string[]; readonly truncated: boolean; readonly incomplete: boolean }
  | { readonly query: string; readonly phase: 'failed'; readonly failure: string }

/** Remote slice used by the tree. */
export type KnowledgeTreeRemote = Pick<ClientRemote['workspaceFiles'], 'list'>
  & Partial<Pick<ClientRemote['workspaceFiles'], 'search'>>

/** Tree business input injected by the plugin. */
export interface KnowledgeContextInjected extends KnowledgeInjected {
  readonly files: KnowledgeTreeRemote
  readonly watch: WatchWorkspaceDirectory
}

export type KnowledgeContextProps = PropsRuntime<'sidebar.panel.context'> & PropsRenderFactories & InjectFace<KnowledgeContextInjected> & PropsLocale<'knowledge'>

function pathOf(directory: string, entry: WorkspaceDirectoryEntry): string {
  return directory === '' ? entry.name : `${directory}/${entry.name}`
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** Knowledge tree with lazy directory reads and current-tab highlighting. */
export function KnowledgeContext({
  wide, useSessions, useSectionScroller, useKnowledge, files, watch, open, restore, newDraft, create, move, renderFactorySlot, t,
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
  const [searchQuery, setSearchQuery] = useState('')
  const [searchGeneration, setSearchGeneration] = useState(0)
  const [search, setSearch] = useState<SearchRecord>()
  const [searchActive, setSearchActive] = useState(0)
  const [selectedTag, setSelectedTag] = useState<string>()
  const [selectedImagePath, setSelectedImagePath] = useState<string>()
  const [createVisible, setCreateVisible] = useState(false)
  const [createPath, setCreatePath] = useState('')
  const [createFailure, setCreateFailure] = useState<string>()
  const [creating, setCreating] = useState(false)
  const dragSource = useRef<string | undefined>(undefined)
  const [draggingPath, setDraggingPath] = useState<string>()
  const [dropDirectory, setDropDirectory] = useState<string>()
  const [movingPath, setMovingPath] = useState<string>()
  const [moveFailure, setMoveFailure] = useState<string>()
  const mounted = useRef(true)
  const rootNode = useRef<DirectoryNode | undefined>(undefined)
  const { bindScrollerRef } = useSectionScroller()

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    setDirectories({})
    setExpanded([])
    setCatalog(undefined)
    setSearchQuery('')
    setSearch(undefined)
    setSearchActive(0)
    setSelectedTag(undefined)
    setSelectedImagePath(undefined)
    setCreateVisible(false)
    setCreatePath('')
    setCreateFailure(undefined)
    setCreating(false)
    dragSource.current = undefined
    setDraggingPath(undefined)
    setDropDirectory(undefined)
    setMovingPath(undefined)
    setMoveFailure(undefined)
    if (sessionId === undefined || cwd === undefined) return
    restore({ sessionId, cwd })
    const lifetime = new AbortController()
    const directoryOf = (path: string): string => path.replace(/[/\\]+$/u, '') === cwd.replace(/[/\\]+$/u, '')
      ? '' : relativizeToCwd(path, cwd).replaceAll('\\', '/')
    const load = async (path: string, signal: AbortSignal): Promise<DirectoryLevel | undefined> => {
      const directory = directoryOf(path)
      setDirectories(previous => previous[directory]?.phase === 'ready'
        ? previous : { ...previous, [directory]: { phase: 'loading' } })
      let result: Awaited<ReturnType<KnowledgeTreeRemote['list']>>
      try {
        result = await files.list(sessionId, path, signal)
      } catch (error: unknown) {
        if (signal.aborted) return undefined
        setDirectories(previous => ({
          ...previous,
          [directory]: { phase: 'failed', failure: { code: 'unexpected', message: error instanceof Error ? error.message : String(error) } },
        }))
        return undefined
      }
      if (signal.aborted) return undefined
      if (!result.ok) {
        setDirectories(previous => ({ ...previous, [directory]: { phase: 'failed', failure: result.error } }))
        return undefined
      }
      const validChildren = new Set(result.value.entries.filter(entry => entry.type === 'directory')
        .map(entry => pathOf(directory, entry)))
      const ready: DirectoryRecord = { phase: 'ready', listing: result.value }
      setDirectories((previous) => {
        const stale = Object.keys(previous).filter((candidate) => {
          if (candidate === directory) return false
          const cut = candidate.lastIndexOf('/')
          const parent = cut === -1 ? '' : candidate.slice(0, cut)
          return parent === directory && !validChildren.has(candidate)
        })
        if (stale.length === 0) return { ...previous, [directory]: ready }
        return Object.fromEntries(Object.entries({ ...previous, [directory]: ready })
          .filter(([candidate]) => !stale.some(path => candidate === path || candidate.startsWith(`${path}/`))))
      })
      setExpanded((previous) => {
        const missing = previous.filter((candidate) => {
          const cut = candidate.lastIndexOf('/')
          const parent = cut === -1 ? '' : candidate.slice(0, cut)
          return parent === directory && !validChildren.has(candidate)
        })
        return missing.length === 0 ? previous : previous.filter(candidate =>
          !missing.some(path => candidate === path || candidate.startsWith(`${path}/`)))
      })
      return { entries: result.value.entries, truncated: result.value.truncated }
    }
    const failed = (path: string, error: unknown): void => {
      const directory = directoryOf(path)
      setDirectories(previous => ({
        ...previous,
        [directory]: { phase: 'failed', failure: { code: 'unexpected', message: error instanceof Error ? error.message : String(error) } },
      }))
    }
    const root = new DirectoryNode(
      cwd, load, (path, signal) => watch(sessionId, path, signal), failed, lifetime.signal,
    ).open()
    rootNode.current = root
    return () => {
      lifetime.abort()
      rootNode.current = undefined
      void root.close()
    }
  }, [cwd, files, restore, sessionId, watch])

  const normalizedSearchQuery = searchQuery.trim()
  useEffect(() => {
    if (normalizedSearchQuery === '' || sessionId === undefined) { setSearch(undefined); return }
    if (files.search === undefined) {
      setSearch({ query: normalizedSearchQuery, phase: 'failed', failure: t('searchUnavailable') })
      return
    }
    const controller = new AbortController()
    const query = normalizedSearchQuery
    setSearch({ query, phase: 'loading' })
    setSearchActive(0)
    void files.search(sessionId, {
      query,
      excludedPaths: ['node_modules', 'vendor', 'dist', 'build', 'coverage'],
      includeHidden: false,
      respectGitignore: false,
    }, controller.signal).then((answer) => {
      if (controller.signal.aborted) return
      if (!answer.ok) {
        setSearch({ query, phase: 'failed', failure: answer.error.message })
        return
      }
      setSearch({
        query, phase: 'ready',
        paths: answer.value.matches.filter(match => match.type === 'file' && isMarkdownPath(match.path)).map(match => match.path),
        truncated: answer.value.truncated, incomplete: answer.value.incomplete,
      })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setSearch({ query, phase: 'failed', failure: error instanceof Error ? error.message : String(error) })
      }
    })
    return () => { controller.abort() }
  }, [files, normalizedSearchQuery, searchGeneration, sessionId, t])

  useEffect(() => {
    if (section === 'tree' || sessionId === undefined || cwd === undefined) return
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

  const selectedImage = catalog?.phase === 'ready'
    ? catalog.value.images.find(image => image.path === selectedImagePath)
    : undefined
  useEffect(() => {
    if (selectedImage === undefined) return
    const close = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSelectedImagePath(undefined)
    }
    window.addEventListener('keydown', close)
    return () => { window.removeEventListener('keydown', close) }
  }, [selectedImage])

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

  const moveFailureText = (failure: KnowledgeFailure): string => {
    if (failure.code === 'workspace-file/already-exists') return t('moveExists')
    if (failure.code === 'workspace-file/stale-version') return t('stale')
    if (failure.code === 'workspace-file/move-incomplete') return t('moveIncomplete')
    if (failure.code === 'knowledge/move-tab-open') return t('moveTabOpen')
    return t('moveFailed', { message: failure.message })
  }
  const parentDirectory = (path: string): string => {
    const cut = path.lastIndexOf('/')
    return cut === -1 ? '' : path.slice(0, cut)
  }
  const beginDrag = (event: DragEvent<HTMLLIElement>, path: string): void => {
    if (movingPath !== undefined) { event.preventDefault(); return }
    dragSource.current = path
    setDraggingPath(path)
    setMoveFailure(undefined)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', path)
  }
  const finishDrag = (): void => {
    if (movingPath === undefined) setDraggingPath(undefined)
    setDropDirectory(undefined)
    dragSource.current = undefined
  }
  const allowDrop = (event: DragEvent<HTMLElement>, directory: string): void => {
    const source = dragSource.current
    if (source === undefined || parentDirectory(source) === directory) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDropDirectory(directory)
  }
  const drop = (event: DragEvent<HTMLElement>, directory: string): void => {
    event.preventDefault()
    event.stopPropagation()
    const path = dragSource.current
    dragSource.current = undefined
    setDraggingPath(undefined)
    setDropDirectory(undefined)
    if (path === undefined || sessionId === undefined || cwd === undefined || parentDirectory(path) === directory) return
    setMovingPath(path)
    setMoveFailure(undefined)
    void move({ sessionId, cwd, path, directory }).then((failure) => {
      if (!mounted.current) return
      if (failure !== undefined) setMoveFailure(moveFailureText(failure))
      else {
        setCatalogGeneration(value => value + 1)
        void rootNode.current?.refresh()
      }
    }).catch((error: unknown) => {
      if (mounted.current) setMoveFailure(t('moveFailed', { message: error instanceof Error ? error.message : String(error) }))
    }).finally(() => {
      if (mounted.current) setMovingPath(undefined)
    })
  }

  const submitCreate = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (sessionId === undefined || cwd === undefined || creating) return
    const path = normalizeKnowledgeDocumentPath(createPath)
    if (path === undefined) { setCreateFailure(t('createInvalidPath')); return }
    setCreating(true)
    setCreateFailure(undefined)
    void create({ sessionId, cwd, path, text: '' }).then((failure) => {
      if (!mounted.current) return
      setCreating(false)
      if (failure !== undefined) {
        setCreateFailure(failure.code === 'workspace-file/already-exists' ? t('createExists') : t('createFailed', { message: failure.message }))
        return
      }
      setCreateVisible(false)
      setCreatePath('')
      setCatalogGeneration(value => value + 1)
      void rootNode.current?.refresh()
    }).catch((error: unknown) => {
      if (!mounted.current) return
      setCreating(false)
      setCreateFailure(t('createFailed', { message: error instanceof Error ? error.message : String(error) }))
    })
  }

  if (!wide) return null
  let body: ReactNode
  if (sessionId === undefined || cwd === undefined) body = <p className={css.notice}>{t('noWorkspace')}</p>
  else if (normalizedSearchQuery !== '') {
    const settled = search?.query === normalizedSearchQuery ? search : undefined
    if (settled === undefined || settled.phase === 'loading') body = <p className={css.notice}>{t('searching')}</p>
    else if (settled.phase === 'failed') body = <div className={css.failure} role="alert">
      <span>{t('searchFailed', { message: settled.failure })}</span>
      <Button className={css.retry} size="sm" variant="outline"
        onClick={() => { setSearchGeneration(value => value + 1) }}>{t('retry')}</Button>
    </div>
    else body = <ul className={css.searchResults} aria-label={t('searchResults', { count: settled.paths.length })}>
      {(settled.truncated || settled.incomplete) && <p className={css.catalogNotice}>
        {t(settled.incomplete ? 'searchIncomplete' : 'searchTruncated')}
      </p>}
      {settled.paths.length === 0 ? <p className={css.notice}>{t('emptySearch', { query: settled.query })}</p>
        : settled.paths.map((path, index) => <li key={path} className={css.searchResultItem}>
          <button id={`knowledge-search-result-${index}`} type="button" aria-current={index === searchActive ? 'true' : undefined}
            className={`${css.searchResult} ${index === searchActive ? css.searchResultActive : ''}`}
            onMouseEnter={() => { setSearchActive(index) }}
            onClick={() => { open({ sessionId, cwd, path }); setSearchQuery('') }}>
            <span>{path.split('/').at(-1)}</span><small>{path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/'}</small>
          </button>
        </li>)}
    </ul>
  }
  else if (section !== 'tree') {
    if (catalog === undefined || catalog.sessionId !== sessionId || catalog.phase === 'loading') {
      body = <p className={css.notice}>{t(section === 'tags' ? 'loadingTags' : 'loadingImages')}</p>
    } else if (catalog.phase === 'failed') {
      body = <div className={css.failure} role="alert">
        <span>{t('catalogFailed', { message: catalog.failure })}</span>
        <Button className={css.retry} size="sm" variant="outline"
          onClick={() => { setCatalogGeneration(value => value + 1) }}>{t('retry')}</Button>
      </div>
    } else if (section === 'tags') {
      const selected = catalog.value.tags.find(tag => tag.tag === selectedTag)
      body = <div className={css.tagView}>
        <button type="button" className={css.catalogRefresh}
          onClick={() => { setCatalogGeneration(value => value + 1) }}>{t('refreshTags')}</button>
        {catalog.value.skippedFiles > 0 && <p className={css.catalogNotice}>{t('catalogIncomplete', {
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
    } else {
      body = <div className={css.imageView}>
        <div className={css.imageToolbar}>
          <span>{t('imageCount', { count: catalog.value.images.length })}</span>
          <button type="button" className={css.catalogRefresh}
            onClick={() => { setCatalogGeneration(value => value + 1) }}>{t('refreshImages')}</button>
        </div>
        {catalog.value.skippedImages > 0 && <p className={css.catalogNotice}>{t('imageCatalogIncomplete', {
          count: catalog.value.skippedImages,
        })}</p>}
        {catalog.value.images.length === 0
          ? <p className={css.notice}>{t('emptyImages')}</p>
          : <div className={css.imageGrid} aria-label={t('images')}>
            {catalog.value.images.map((image: KnowledgeImageEntry) => <button key={image.path} type="button"
              className={css.imageCard} aria-label={t('openImage', { name: image.name })}
              onClick={() => { setSelectedImagePath(image.path) }}>
              <span className={css.imageThumb}>
                <img src={knowledgeImageUrl(sessionId, image.path, image.version)} alt="" loading="lazy" decoding="async" />
                {image.linkedDocuments.length > 0 && <span className={css.imageLinkBadge}>
                  {image.linkedDocuments.length}
                </span>}
              </span>
              <span className={css.imageName}>{image.name}</span>
              <span className={css.imageSize}>{formatBytes(image.bytes)}</span>
            </button>)}
          </div>}
      </div>
    }
  }
  else if (root === undefined || root.phase === 'loading') body = <p className={css.notice}>{t('loading')}</p>
  else if (root.phase === 'failed') body = <div className={css.failure} role="alert">
    <span>{t('listFailed', { message: root.failure.message })}</span>
    <Button className={css.retry} size="sm" variant="outline" onClick={() => { void rootNode.current?.refresh() }}>{t('retry')}</Button>
  </div>
  else if (entries.length === 0) body = <p className={css.notice}>{t('emptyTree')}</p>
  else body = renderFactorySlot('sidebar.files.tree', {
    root: '', entries, expanded, directories: states,
    ...(active?.sessionId === sessionId ? { current: active.path } : {}),
    canOpen: entry => isMarkdownPath(entry.path),
    rowProps: (entry, kind) => {
      if (kind === 'file' && isMarkdownPath(entry.path)) return {
        draggable: movingPath === undefined,
        onDragStart: (event) => { beginDrag(event, entry.path) },
        onDragEnd: finishDrag,
        className: entry.path === movingPath ? css.movePending : entry.path === draggingPath ? css.dragging : undefined,
      }
      if (kind === 'directory') return {
        onDragEnter: (event) => { event.stopPropagation(); allowDrop(event, entry.path) },
        onDragOver: (event) => { event.stopPropagation(); allowDrop(event, entry.path) },
        onDragLeave: (event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropDirectory(undefined)
        },
        onDrop: (event) => { drop(event, entry.path) },
        className: dropDirectory === entry.path ? css.dropTarget : undefined,
      }
      return {}
    },
    rootProps: {
      onDragEnter: (event) => { allowDrop(event, '') },
      onDragOver: (event) => { allowDrop(event, '') },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropDirectory(undefined)
      },
      onDrop: (event) => { drop(event, '') },
      className: dropDirectory === '' ? css.dropTarget : undefined,
    },
    onOpen: (entry) => { if (isMarkdownPath(entry.path)) open({ sessionId, cwd, path: entry.path }) },
    onToggle: (entry, next) => {
      const updated = next
        ? [...expanded.filter(path => path !== entry.path), entry.path]
        : expanded.filter(path => path !== entry.path && !path.startsWith(`${entry.path}/`))
      setExpanded(updated)
      const node = rootNode.current
      if (node === undefined) return
      const absolute = resolveWorkspacePath(cwd, entry.path)
      node.setExpanded(updated.map(path => resolveWorkspacePath(cwd, path)))
      const cut = entry.path.lastIndexOf('/')
      const parent = node.find(cut === -1 ? cwd : resolveWorkspacePath(cwd, entry.path.slice(0, cut)))
      if (next) parent?.expand(absolute, updated.map(path => resolveWorkspacePath(cwd, path))
        .filter(path => path.startsWith(`${absolute}/`)))
      else void parent?.collapse(absolute)
    },
  })

  return <>
    <section className={css.root} aria-label={t('treeTitle')}>
      {sessionId !== undefined && cwd !== undefined && <label className={css.searchField}>
        <IconSearchOutlineRegular size={14} />
        <input type="search" value={searchQuery} placeholder={t('searchPlaceholder')} aria-label={t('searchPlaceholder')}
          aria-activedescendant={normalizedSearchQuery !== '' && search?.phase === 'ready' && search.paths.length > 0
            ? `knowledge-search-result-${Math.min(searchActive, search.paths.length - 1)}` : undefined}
          onChange={(event) => { setSearchQuery(event.target.value) }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const paths = search?.query === normalizedSearchQuery && search.phase === 'ready' ? search.paths : []
            if (event.key === 'ArrowDown' && paths.length > 0) {
              event.preventDefault(); setSearchActive(index => Math.min(index + 1, paths.length - 1))
            } else if (event.key === 'ArrowUp' && paths.length > 0) {
              event.preventDefault(); setSearchActive(index => Math.max(index - 1, 0))
            } else if (event.key === 'Enter' && paths[searchActive] !== undefined) {
              event.preventDefault(); open({ sessionId, cwd, path: paths[searchActive] }); setSearchQuery('')
            } else if (event.key === 'Escape' && searchQuery !== '') {
              event.preventDefault(); setSearchQuery('')
            }
          }} />
        {searchQuery !== '' && <button type="button" className={css.searchClear} aria-label={t('clearSearch')}
          onClick={() => { setSearchQuery('') }}><IconCloseOutlineRegular size={13} /></button>}
      </label>}
      <header className={css.header}>
        <span className={css.sectionTabs} role="tablist" aria-label={t('knowledgeViews')}>
          {(['tree', 'tags', 'images'] as const).map(view => <button key={view} type="button" role="tab"
            aria-selected={section === view} className={`${css.sectionTab} ${section === view ? css.sectionTabActive : ''}`}
            onClick={() => { setSection(view); setSelectedTag(undefined); setSelectedImagePath(undefined) }}>{t(view)}</button>)}
        </span>
        {section === 'tree' && sessionId !== undefined && cwd !== undefined && <span className={css.createButtons}>
          <button type="button" className={css.createToggle} aria-label={t('newDraft')}
            onClick={() => {
              newDraft({ sessionId, cwd })
              setCreateVisible(false); setCreatePath(''); setCreateFailure(undefined)
            }}>＋</button>
          <button type="button" className={css.createToggle} aria-label={t('createAtPath')} aria-expanded={createVisible}
            onClick={() => { setCreateVisible(value => !value); setCreateFailure(undefined) }}>…</button>
        </span>}
      </header>
      {createVisible && section === 'tree' && <form className={css.createForm} onSubmit={submitCreate}>
        <label className={css.createLabel} htmlFor="knowledge-create-path">{t('newDocumentPath')}</label>
        <input id="knowledge-create-path" autoFocus className={css.createInput} value={createPath}
          placeholder={t('newDocumentPlaceholder')} disabled={creating}
          onChange={(event) => { setCreatePath(event.target.value); setCreateFailure(undefined) }} />
        <span className={css.createActions}>
          <button type="button" className={css.createCancel} disabled={creating}
            onClick={() => { setCreateVisible(false); setCreatePath(''); setCreateFailure(undefined) }}>{t('cancelCreate')}</button>
          <Button type="submit" variant="primary" size="sm" disabled={creating || createPath.trim().length === 0}>
            {creating ? t('creating') : t('createDocument')}
          </Button>
        </span>
        {createFailure !== undefined && <span className={css.createError} role="alert">{createFailure}</span>}
      </form>}
      {moveFailure !== undefined && <div className={css.moveFailure} role="alert">{moveFailure}</div>}
      <div ref={bindScrollerRef} className={css.scroller}>{body}</div>
    </section>
    {selectedImage !== undefined && sessionId !== undefined && cwd !== undefined && createPortal(
      <div className={css.lightboxBackdrop} role="presentation"
        onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedImagePath(undefined) }}>
        <section className={css.lightbox} role="dialog" aria-modal="true" aria-label={t('imageDetails', { name: selectedImage.name })}>
          <header className={css.lightboxHeader}>
            <div><strong>{selectedImage.name}</strong><span>{selectedImage.path}</span></div>
            <button type="button" className={css.lightboxClose} aria-label={t('closeImage')}
              onClick={() => { setSelectedImagePath(undefined) }}>×</button>
          </header>
          <div className={css.lightboxMedia}>
            <img src={knowledgeImageUrl(sessionId, selectedImage.path, selectedImage.version)} alt={selectedImage.name} />
          </div>
          <div className={css.lightboxDetails}>
            <span>{t('imageSize', { size: formatBytes(selectedImage.bytes) })}</span>
            <strong>{t('linkedDocuments', { count: selectedImage.linkedDocuments.length })}</strong>
            {selectedImage.linkedDocuments.length === 0
              ? <p>{t('noLinkedDocuments')}</p>
              : selectedImage.linkedDocuments.map(path => <button key={path} type="button"
                onClick={() => { setSelectedImagePath(undefined); open({ sessionId, cwd, path }) }}>{path}</button>)}
          </div>
        </section>
      </div>, document.body)}
  </>
}
