/** MAIKO AI destination, reusing the canonical Agent-preset settings section. */
import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SkillEntry } from '@deepseek-ai/dsh-api-remotes/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  Button, IconDatabaseOutlineMedium, IconSkillOutlineMedium, PluginArtworkSubagent,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import css from './AgentPresetPanel.module.css'

const CLI_BUNDLES = [
  { name: 'Claude Code', packageName: '@deepseek-ai/dsh-subagent-claude-code' },
  { name: 'Codex', packageName: '@deepseek-ai/dsh-subagent-codex' },
] as const

const HINDSIGHT_BUNDLE = '@maiko/hindsight-memory'

/** Navigation actions supplied by the MAIKO shell. */
export interface AgentPresetPanelInjected {
  hooks: {
    /** Session list whose main-view retention identifies the selected conversation. */
    sessions: ObservableSnapshot<SessionListState>
    /** Invalidates the visible catalog after preset, plugin, or connection changes. */
    skillCatalogRevision: ObservableSnapshot<number>
  }
  readonly close: () => void
  readonly openBundle: (packageName: string) => void
  readonly listSkills: (sessionId: SessionId, signal: AbortSignal) => Promise<readonly SkillEntry[]>
  readonly openSkill: (sessionId: SessionId, skill: SkillEntry) => void
}

/** Props assembled by the root main panel. */
export type AgentPresetPanelProps = PropsRuntime<'main'>
  & PropsRenderFactories
  & PropsLocale<'settings.agentPreset'>
  & InjectFace<AgentPresetPanelInjected>

type SkillCatalogState =
  | { readonly phase: 'idle' | 'loading'; readonly skills: readonly SkillEntry[]; readonly error: null }
  | { readonly phase: 'ready'; readonly skills: readonly SkillEntry[]; readonly error: null }
  | { readonly phase: 'failed'; readonly skills: readonly SkillEntry[]; readonly error: string }

const EMPTY_SKILLS: SkillCatalogState = { phase: 'idle', skills: [], error: null }

/** Render Agent presets and the source-backed memory, Skills, and native CLI entry points. */
export function AgentPresetPanel({
  close, openBundle, renderFactorySlot, useSessions, useSkillCatalogRevision, listSkills, openSkill, t,
}: AgentPresetPanelProps): ReactNode {
  const sessionId = useSessions(state => Object.values(state.byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id)
  const skillCatalogRevision = useSkillCatalogRevision(value => value)
  const [skillCatalog, setSkillCatalog] = useState<SkillCatalogState>(EMPTY_SKILLS)
  const [skillQuery, setSkillQuery] = useState('')
  const [skillRetry, setSkillRetry] = useState(0)

  useEffect(() => {
    setSkillQuery('')
    if (sessionId === undefined) { setSkillCatalog(EMPTY_SKILLS); return }
    const abort = new AbortController()
    setSkillCatalog({ phase: 'loading', skills: [], error: null })
    void listSkills(sessionId, abort.signal).then((skills) => {
      if (!abort.signal.aborted) setSkillCatalog({ phase: 'ready', skills, error: null })
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) setSkillCatalog({
        phase: 'failed', skills: [], error: error instanceof Error ? error.message : String(error),
      })
    })
    return () => { abort.abort() }
  }, [listSkills, sessionId, skillCatalogRevision, skillRetry])

  const visibleSkills = useMemo(() => {
    const query = skillQuery.trim().toLocaleLowerCase()
    if (query === '') return skillCatalog.skills
    return skillCatalog.skills.filter(skill => `${skill.name}\n${skill.description}\n${skill.whenToUse ?? ''}`
      .toLocaleLowerCase().includes(query))
  }, [skillCatalog.skills, skillQuery])

  let skillBody: ReactNode
  if (sessionId === undefined) skillBody = <p className={css.skillNotice}>{t('skillsNoSession')}</p>
  else if (skillCatalog.phase === 'idle' || skillCatalog.phase === 'loading') {
    skillBody = <p className={css.skillNotice}>{t('skillsLoading')}</p>
  } else if (skillCatalog.phase === 'failed') skillBody = <div className={css.skillFailure} role="alert">
    <span>{t('skillsFailed', { message: skillCatalog.error })}</span>
    <Button variant="outline" size="sm" onClick={() => { setSkillRetry(value => value + 1) }}>{t('skillsRetry')}</Button>
  </div>
  else if (skillCatalog.skills.length === 0) skillBody = <p className={css.skillNotice}>{t('skillsEmpty')}</p>
  else skillBody = <>
    <input className={css.skillSearch} type="search" value={skillQuery}
      aria-label={t('skillsSearchLabel')} placeholder={t('skillsSearchPlaceholder')}
      onChange={(event) => { setSkillQuery(event.currentTarget.value) }} />
    {visibleSkills.length === 0 ? <p className={css.skillNotice}>{t('skillsEmptySearch')}</p> : <ul className={css.skillCards}>
      {visibleSkills.map(skill => <li key={skill.name} className={css.skillCard}>
        <span className={css.skillArtwork} aria-hidden="true"><IconSkillOutlineMedium size={22} /></span>
        <span className={css.skillBody}>
          <span className={css.skillIdentity}>
            <code className={css.skillName}>/{skill.name}</code>
            <span className={css.skillBadge}>{t(skill.modelInvocable ? 'skillsModelAvailable' : 'skillsUserOnly')}</span>
          </span>
          <span className={css.skillDescription}>{skill.description}</span>
        </span>
        {skill.path === undefined ? null : <Button className={css.skillOpen} variant="ghost" size="sm"
          onClick={() => { openSkill(sessionId, skill) }}>{t('skillsOpen')}</Button>}
      </li>)}
    </ul>}
  </>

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
    <section className={css.cliSection} aria-labelledby="maiko-ai-skills-heading">
      <div className={css.sectionHeader}>
        <h2 id="maiko-ai-skills-heading" className={css.sectionTitle}>{t('skillsHeading')}</h2>
        <p className={css.sectionIntro}>{t('skillsIntro')}</p>
      </div>
      {skillBody}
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
