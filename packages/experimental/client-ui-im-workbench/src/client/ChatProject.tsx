/** Collapsible Workbench project backed only by the browser-safe IM Session roster. */
import { useMemo, useState, type ReactNode } from 'react'
import { IconChevronRightOutlineRegular, IconNewChatOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsHooks, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ImWorkbenchPlatform } from '../workbench-types.ts'
import type { ImWorkbenchState } from './controller.ts'
import type { ImWorkbenchLocaleKey } from './locales.ts'
import css from './ChatProject.module.css'

export interface ChatProjectInjected {
  readonly retry: () => void
  readonly hooks: { readonly imWorkbench: import('@deepseek-ai/dsh-client-store').SnapshotStore<ImWorkbenchState> }
}

export type ChatProjectProps = PropsRuntime<'sidebar.workspaces.project'>
  & InjectFace<Omit<ChatProjectInjected, 'hooks'>>
  & PropsHooks<ChatProjectInjected['hooks']>
  & PropsLocale<'imWorkbench'>

function platformLabel(
  platforms: readonly ImWorkbenchPlatform[],
  t: (key: ImWorkbenchLocaleKey, params?: Record<string, string | number>) => string,
): string {
  if (platforms.length !== 1) return t(platforms.length === 0 ? 'platform.other' : 'platform.mixed')
  const platform = platforms[0]
  return t(platform === undefined ? 'platform.other' : `platform.${platform}`)
}

/** External-only Chat project. It starts folded and opens real Sessions through the Workbench owner. */
export function ChatProject({ openSession, currentSessionId, useSessions, useImWorkbench, retry, t }: ChatProjectProps): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const state = useImWorkbench(value => value)
  const list = useSessions(value => value)
  const sessions = useMemo(() => [...state.sessions].sort((left, right) => {
    const leftUpdated = list.byId[left.sessionId]?.updatedAt ?? 0
    const rightUpdated = list.byId[right.sessionId]?.updatedAt ?? 0
    return rightUpdated - leftUpdated || String(left.sessionId).localeCompare(String(right.sessionId))
  }), [list.byId, state.sessions])

  return (
    <section className={css.root} aria-label={t('title')}>
      <button type="button" className={css.project} aria-label={t('title')} aria-expanded={expanded} onClick={() => { setExpanded(value => !value) }}>
        <span className={`${css.chevron} ${expanded ? css.chevronOpen : ''}`} aria-hidden="true">
          <IconChevronRightOutlineRegular size={12} />
        </span>
        <span className={css.projectIcon} aria-hidden="true"><IconNewChatOutlineRegular size={15} /></span>
        <span className={css.projectTitle}>{t('title')}</span>
        {state.phase === 'ready' && <span className={css.count}>{sessions.length}</span>}
      </button>
      {expanded && (
        <div className={css.sessions} role="group">
          {state.phase === 'loading' && sessions.length === 0 && <div className={css.notice} role="status">{t('loading')}</div>}
          {state.phase === 'error' && sessions.length === 0 && (
            <div className={css.notice} role="alert">
              <span>{t('error')}</span>
              <button type="button" className={css.retry} onClick={retry}>{t('retry')}</button>
            </div>
          )}
          {state.phase === 'ready' && sessions.length === 0 && <div className={css.notice}>{t('empty')}</div>}
          {sessions.map((session) => {
            const summary = list.byId[session.sessionId]
            const platform = platformLabel(session.platforms, t)
            const title = summary?.displayTitle.trim() || summary?.title?.trim() || platform
            return (
              <button
                key={session.sessionId}
                type="button"
                className={`${css.session} ${currentSessionId === session.sessionId ? css.selected : ''}`}
                aria-current={currentSessionId === session.sessionId ? 'page' : undefined}
                aria-label={t('row.open', { title })}
                onClick={() => { openSession(session.sessionId) }}
              >
                <span className={`${css.dot} ${summary?.running === true ? css.running : ''}`} aria-hidden="true" />
                <span className={css.sessionText}>
                  <span className={css.sessionTitle}>{title}</span>
                  <span className={css.meta}>{t('row.chatCount', { platform, n: session.chatCount })}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
