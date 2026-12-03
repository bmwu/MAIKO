/** MAIKO AI destination, reusing the canonical Agent-preset settings section. */
import type { ReactNode } from 'react'
import { Button, IconDatabaseOutlineMedium, PluginArtworkSubagent } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import css from './AgentPresetPanel.module.css'

const CLI_BUNDLES = [
  { name: 'Claude Code', packageName: '@deepseek-ai/dsh-subagent-claude-code' },
  { name: 'Codex', packageName: '@deepseek-ai/dsh-subagent-codex' },
] as const

const HINDSIGHT_BUNDLE = '@maiko/hindsight-memory'

/** Navigation actions supplied by the MAIKO shell. */
export interface AgentPresetPanelInjected {
  readonly close: () => void
  readonly openBundle: (packageName: string) => void
}

/** Props assembled by the root main panel. */
export type AgentPresetPanelProps = PropsRuntime<'main'>
  & PropsRenderFactories
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<AgentPresetPanelInjected>

/** Render Agent presets and the source-backed native CLI entry points in the global AI destination. */
export function AgentPresetPanel({ close, openBundle, renderFactorySlot, t }: AgentPresetPanelProps): ReactNode {
  return <main className={css.page}>
    {renderFactorySlot('settings.section.view', { id: 'agent-presets', close })}
    <section className={css.cliSection} aria-labelledby="maiko-ai-memory-heading">
      <div className={css.sectionHeader}>
        <h2 id="maiko-ai-memory-heading" className={css.sectionTitle}>{t('memoryHeading')}</h2>
        <p className={css.sectionIntro}>{t('memoryIntro')}</p>
      </div>
      <div className={css.cliCard}>
        <span className={css.cliArtwork} aria-hidden="true"><IconDatabaseOutlineMedium size={26} /></span>
        <span className={css.cliBody}>
          <strong className={css.cliName}>{t('memoryProvider')}</strong>
          <span className={css.cliDescription}>{t('memoryDescription')}</span>
        </span>
        <Button variant="outline" size="sm" className={css.cliAction} onClick={() => { openBundle(HINDSIGHT_BUNDLE) }}>
          {t('memoryManage')}
        </Button>
      </div>
    </section>
    <section className={css.cliSection} aria-labelledby="maiko-ai-cli-heading">
      <div className={css.sectionHeader}>
        <h2 id="maiko-ai-cli-heading" className={css.sectionTitle}>{t('cliHeading')}</h2>
        <p className={css.sectionIntro}>{t('cliIntro')}</p>
      </div>
      <ul className={css.cliCards}>
        {CLI_BUNDLES.map(bundle => <li key={bundle.packageName} className={css.cliCard}>
          <span className={css.cliArtwork} aria-hidden="true"><PluginArtworkSubagent size={36} /></span>
          <span className={css.cliBody}>
            <strong className={css.cliName}>{bundle.name}</strong>
            <span className={css.cliDescription}>{t('cliDescription')}</span>
          </span>
          <Button variant="outline" size="sm" className={css.cliAction} onClick={() => { openBundle(bundle.packageName) }}>
            {t('cliManageNamed', { name: bundle.name })}
          </Button>
        </li>)}
      </ul>
    </section>
  </main>
}
