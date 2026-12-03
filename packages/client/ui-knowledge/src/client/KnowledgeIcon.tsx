/** Knowledge destination icon. */
import { IconDataOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** Decorative glyph; the sidebar owns the accessible navigation label. */
export function KnowledgeIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconDataOutlineRegular size={size} />
}
