/**
 * A document tab's pane-leading workspace controls. The Sidebar owns these
 * positions, so the toggle sits before the document chip and the navigator is
 * a full-height rail beside the strip, path header, and document body.
 */
import { memo, useCallback } from 'react'
import type { ReactNode } from 'react'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'

export type DocumentLeadingProps = PropsRuntime<'sidebar.right.pane.tab.leading'> & PropsRenderFactories

/** Draw either the strip toggle or the full-height workspace tree. */
export const DocumentLeading = memo(function DocumentLeading({
  placement, useTabInfo, renderFactorySlot,
}: DocumentLeadingProps): ReactNode {
  const { tab } = useTabInfo()
  const onOpen = useCallback((address: string): void => {
    tab.actions.openResource(address, { replaceTab: true })
  }, [tab.actions])
  return placement === 'strip'
    ? renderFactorySlot('sidebar.files.navigator.toggle', { useTabInfo })
    : renderFactorySlot('sidebar.files.navigator', { useTabInfo, page: false, shell: true, onOpen })
})
