/** MAIKO AI destination, reusing the canonical Agent-preset settings section. */
import type { ReactNode } from 'react'
import type { InjectFace, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import css from './AgentPresetPanel.module.css'

/** The leave action passed through the settings-section Factory. */
export interface AgentPresetPanelInjected { readonly close: () => void }

/** Props assembled by the root main panel. */
export type AgentPresetPanelProps = PropsRuntime<'main'> & PropsRenderFactories & InjectFace<AgentPresetPanelInjected>

/** Render the existing Agent preset manager in the global AI destination. */
export function AgentPresetPanel({ close, renderFactorySlot }: AgentPresetPanelProps): ReactNode {
  return <main className={css.page}>
    {renderFactorySlot('settings.section.view', { id: 'agent-presets', close })}
  </main>
}
