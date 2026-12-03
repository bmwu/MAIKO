/** Current-Session Changes entry and its floating summary. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { IconFilesDiffOutlineRegular, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { changesSummaryUrl, type ChangesReviewCoordinates } from '../changes.ts'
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

/** Latest Host-recorded workspace changes for the current Session. */
export function ChangesCatalogAction({
  sessionId, useChangesCatalog, useChangesSummary, useChangesDiff,
  loadChangesSummary, loadChangesDiff, openChangesReview, t,
}: ChangesCatalogActionProps) {
  const announcements = useChangesCatalog(value => value)
  const latest = announcements?.at(-1)
  const summary = useChangesSummary(value => latest === undefined
    ? undefined
    : value[changesSummaryUrl(sessionId, latest.seq)])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const anchorName = `--dsh-changes-catalog-${useId().replace(/[^\w-]/g, '')}`

  useDismissOnOutsidePointer(rootRef, open, setOpen, popoverRef)

  useEffect(() => {
    if (latest !== undefined && summary === undefined) void loadChangesSummary(sessionId, latest.seq)
  }, [latest, summary, sessionId, loadChangesSummary])

  const unavailable = latest === undefined || summary === 'missing'
    || (typeof summary === 'object' && summary.files.length === 0)
  useEffect(() => {
    if (unavailable && open) setOpen(false)
  }, [unavailable, open])

  if (unavailable) return null

  const ready = typeof summary === 'object'
  const triggerLabel = ready ? t('changes.title', { count: String(summary.total) }) : t('changes.catalog')
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || !open) return
    event.preventDefault()
    setOpen(false)
    triggerRef.current?.focus()
  }

  return <div ref={rootRef} className={css.root}>
    <button ref={triggerRef} type="button" className={css.trigger}
      style={{ anchorName }} aria-expanded={open} aria-label={triggerLabel}
      data-changes-catalog-trigger=""
      onClick={() => { setOpen(value => !value) }}>
      <IconFilesDiffOutlineRegular size={16} />
      <span>{t('changes.catalog')}</span>
      {ready && <span className={css.count} aria-hidden="true">{summary.total}</span>}
    </button>
    {open && createPortal(<div ref={popoverRef} role="dialog" aria-label={t('changes.catalog')}
      className={css.popover} style={{ positionAnchor: anchorName }} onKeyDown={onKeyDown}>
      {ready
        ? <ChangedFiles changes={{ seq: latest.seq, ...summary }} t={t} sessionId={sessionId}
          useChangesDiff={useChangesDiff} loadChangesDiff={loadChangesDiff} openReview={(index) => {
            setOpen(false)
            openChangesReview({ sessionId, seq: latest.seq, turn: summary.turn }, index)
          }} />
        : <div className={css.status} role="status">{t('diff.loading')}</div>}
    </div>, document.body)}
  </div>
}
