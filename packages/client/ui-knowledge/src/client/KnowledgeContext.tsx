/** Session-backed Markdown tree rendered below the Knowledge destination. */
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { WorkspaceDirectoryEntry, WorkspaceDirectoryListing } from '@deepseek-ai/dsh-api-workspace-files/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TreeDirectoryState, TreeEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { KnowledgeFailure, KnowledgeInjected } from './controller.ts'
import { isMarkdownPath } from './controller.ts'
import css from './KnowledgeContext.module.css'

type DirectoryRecord =
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly listing: WorkspaceDirectoryListing }
  | { readonly phase: 'failed'; readonly failure: KnowledgeFailure }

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
    if (sessionId === undefined || cwd === undefined) return
    const controller = new AbortController()
    load('', sessionId, controller.signal)
    return () => { controller.abort() }
  }, [cwd, load, sessionId])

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
    <header className={css.header}>{t('treeTitle')}</header>
    <div ref={bindScrollerRef} className={css.scroller}>{body}</div>
  </section>
}
