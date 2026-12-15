/** Current-Session Changes entry and its floating summary. */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { IconFilesDiffOutlineRegular, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { changesSummaryUrl, type ChangesReviewCoordinates, type ChangesSummary } from '../changes.ts'
import { ChangedFiles } from './ChangedFiles.tsx'
import type { ChangesDiffStore } from './changes-diff.ts'
import type { ChangesSummaryStore } from './changes-summary.ts'
import type { NS } from './locales.ts'
import type { ChangesCatalogSnapshot } from './turn-deliverables.ts'
import css from './ChangesCatalogAction.module.css'

/** Session-scoped data and actions supplied by the deliverables plugin. */
export interface ChangesCatalogInjected {
  readonly hooks: {
    readonly changesCatalog: ObservableSnapshot<ChangesCatalogSnapshot | undefined>
    readonly changesSummary: ObservableSnapshot<ReturnType<ChangesSummaryStore['state']['getSnapshot']>>
    readonly changesDiff: ObservableSnapshot<ReturnType<ChangesDiffStore['state']['getSnapshot']>>
  }
  readonly loadChangesSummary: ChangesSummaryStore['load']
  readonly loadChangesDiff: ChangesDiffStore['load']
  readonly openChangesReview: (coordinates: ChangesReviewCoordinates, index: number) => void
}

/** Full props for the Session-header Changes entry. */
export type ChangesCatalogActionProps = PropsRuntime<'conversation.session.header.utilities'>
  & PropsLocale<typeof NS>
  & InjectFace<ChangesCatalogInjected>

/** Host-recorded workspace changes grouped by turn for the current Session. */
export function ChangesCatalogAction({
  sessionId, useChangesCatalog, useChangesSummary, useChangesDiff,
  loadChangesSummary, loadChangesDiff, openChangesReview, t,
}: ChangesCatalogActionProps) {
  const announcements = useChangesCatalog(value => value)
  const summaries = useChangesSummary(value => value)
  const { groups, count, pending, missing } = useMemo(() => {
    const groups: (ChangesSummary & { seq: number })[] = []
    const paths = new Set<string>()
    const missing: number[] = []
    let pending = false
    for (const { seq } of announcements ?? []) {
      const summary = summaries[changesSummaryUrl(sessionId, seq)]
      if (summary === undefined) missing.push(seq)
      if (summary === undefined || summary === 'loading') pending = true
      if (typeof summary !== 'object' || summary.files.length === 0) continue
      groups.push({ ...summary, seq })
      for (const file of summary.files) paths.add(resolveWorkspacePath(summary.cwd, file.path))
    }
    return { groups: groups.reverse(), count: paths.size, pending, missing }
  }, [announcements, summaries, sessionId])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const anchorName = `--dsh-changes-catalog-${useId().replace(/[^\w-]/g, '')}`

  useDismissOnOutsidePointer(rootRef, open, setOpen, popoverRef)

  useEffect(() => {
    for (const seq of missing) void loadChangesSummary(sessionId, seq)
  }, [missing, sessionId, loadChangesSummary])

  const unavailable = !pending && count === 0
  useEffect(() => { setOpen(false) }, [sessionId])
  useEffect(() => {
    if (unavailable && open) setOpen(false)
  }, [unavailable, open])

  if (unavailable) return null

  const triggerLabel = count > 0 ? t('changes.title', { count: String(count) }) : t('changes.catalog')
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || !open) return
    event.preventDefault()
    setOpen(false)
    triggerRef.current?.focus()
  }

  return <div ref={rootRef} className={css.root} onKeyDown={onKeyDown}>
    <button ref={triggerRef} type="button" className={css.trigger}
      style={{ anchorName }} aria-expanded={open} aria-label={triggerLabel}
      data-changes-catalog-trigger=""
      onClick={() => { setOpen(value => !value) }}>
      <IconFilesDiffOutlineRegular size={16} />
      <span>{t('changes.catalog')}</span>
      {count > 0 && <span className={css.count} aria-hidden="true">{count}</span>}
    </button>
    {open && createPortal(<div ref={popoverRef} role="dialog" aria-label={t('changes.catalog')}
      className={css.popover} style={{ positionAnchor: anchorName }}>
      {groups.map(group => <ChangedFiles key={group.seq} changes={group} catalogTurn={group.turn} t={t} sessionId={sessionId}
        useChangesDiff={useChangesDiff} loadChangesDiff={loadChangesDiff} openReview={(index) => {
          setOpen(false)
          openChangesReview({ sessionId, seq: group.seq, turn: group.turn }, index)
        }} />)}
      {pending && <div className={css.status} role="status">{t('diff.loading')}</div>}
    </div>, document.body)}
  </div>
}
