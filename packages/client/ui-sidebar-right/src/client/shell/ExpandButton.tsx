/**
 * The Conversation header's far-right panel control.
 *
 * It lives in the conversation's own header rather than in the frame's right
 * column so that a collapsed Sidebar costs the conversation nothing — no rail,
 * no width, and the transcript's scrollbar stays at the column's edge. The
 * corner seat is its own, past the utilities' edge, so the button never overlaps
 * the More launcher. While the document panel is open it collapses Conversation;
 * while the document panel is closed it reopens that panel. On mobile devices,
 * the disabled button stays mounted and hidden while the panel is shown,
 * preserving the title's width during the overlay slide.
 * It shares the panel's per-session store because both seats are session-scoped.
 *
 * The glyph is the left sidebar's collapse icon mirrored: the same affordance,
 * on the other edge.
 */
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { InjectFace, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { Button, IconPanelLeftOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: the `useMobile` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type { createSidebarRightStore } from '../stores.ts'
import css from './ExpandButton.module.css'

/** The button's props: the header corner seat, the shared store, and copy. */
export type ExpandButtonProps =
  & PropsRuntime<'conversation.session.header.corner'>
  & PropsStore<ReturnType<typeof createSidebarRightStore>>
  & PropsLocale<'sidebarRight'>
  & InjectFace<{ hooks: { shortcuts: HostObservable<readonly ShortcutCatalogEntry[]> } }>

/** Opens a closed document panel or collapses Conversation behind an open one. */
export function ExpandButton({ sessionId, useStore, actions, t, useShortcuts, useMobile }: ExpandButtonProps): ReactNode {
  // A session with no surface yet is collapsed: the panel seat materializes the
  // surface on its own mount, and until then there is nothing expanded.
  const shortcut = useShortcuts(entries => entries.find(entry => entry.id === 'sidebar.right.toggle'))
  const layout = useStore(state => state.bySession[sessionId]?.layout)
  const expanded = layout?.expanded ?? false
  const mobile = useMobile()
  if (expanded && !mobile && layout?.mode === 'fullscreen') return null
  const collapseConversation = expanded && !mobile
  const label = collapseConversation ? t('chrome.collapse') : t('chrome.expand')
  const ariaLabel = collapseConversation ? t('chrome.collapseAria') : t('chrome.expandAria')
  return (
    <Tooltip
      label={label}
      shortcutKeys={collapseConversation ? undefined : shortcut?.keys}
      side="bottom"
      delayMs={500}
      disabled={expanded && mobile}
    >
      <Button
        size="sm"
        className={clsx(css.button, expanded && css.expanded)}
        disabled={expanded && mobile}
        aria-label={ariaLabel}
        aria-keyshortcuts={collapseConversation ? undefined : shortcut?.aria}
        {...collapseConversation
          ? { 'data-conversation-column-toggle': 'collapse' }
          : { 'data-sidebar-right-expand': true }}
        onClick={() => {
          if (collapseConversation) actions.setMode(sessionId, 'fullscreen')
          else actions.setExpanded(sessionId, true)
        }}
      >
        <IconPanelLeftOutlineRegular className={css.icon} />
      </Button>
    </Tooltip>
  )
}
