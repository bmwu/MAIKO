/** Default and CLI preferences share the existing versioned settings document. */
import { useState } from 'react'
import type { ModelCatalog, SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelsOperations } from './operations.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

interface Props {
  catalog: ModelCatalog
  namespaces: ReadonlyMap<string, SettingsNamespaceView>
  writable: boolean
  operations: ModelsOperations
  t: (key: keyof typeof en) => string
  reload: () => Promise<void>
}

const local = [
  { id: 'maiko-claude', name: 'Claude Code', key: 'claude' },
  { id: 'maiko-codex', name: 'Codex', key: 'codex' },
  { id: 'maiko-grok', name: 'Grok Build', key: 'grok' },
]
const toolOf = (id: string) => local.find(tool => tool.id === id)?.id ?? 'dsh'
const selectInput = [styles['input'], styles['selectInput']].join(' ')

function Preferences({ view, operations, writable, t, catalog, reload }: Props & { view: SettingsNamespaceView }) {
  const values = view.value as Record<string, unknown>
  const defaults = view.ns === 'agent-default-model'
  const [provider, setProvider] = useState(catalog.default.provider)
  const [model, setModel] = useState(catalog.default.model)
  const [effort, setEffort] = useState(catalog.default.reasoningEffort ?? '')
  const [follow, setFollow] = useState(values.followLast === true)
  const [tools, setTools] = useState(() => local.map(tool => ({
    ...tool, enabled: values[tool.key + 'Enabled'] !== false, models: (values[tool.key + 'Models'] as string | undefined) ?? '',
  })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const groups = catalog.groups
  const group = groups.find(item => item.id === provider)
  const tool = toolOf(provider)
  const available = group?.models.find(entry => entry.id === model)
  const levels = available?.reasoning?.efforts
  const selectedEffort = levels?.some(level => level.id === effort) ? effort : ''
  const invalid = !defaults && tools.some(item => item.models.split(/[,，\s]+/).some(id =>
    id && !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+\[\]-]{0,159}$/.test(id)))
  const choose = (id: string) => {
    setEffort('')
    setProvider(id)
    setModel(groups.find(entry => entry.id === id)?.models[0]?.id ?? '')
  }
  async function save() {
    setBusy(true)
    setError('')
    const ops: SettingsPathOpView[] = []
    function set(key: string, value: string | boolean) { ops.push({ op: 'set', path: [key], value }) }
    if (defaults) {
      set('provider', provider)
      set('model', model)
      set('followLast', follow)
      if (selectedEffort) set('reasoningEffort', selectedEffort)
      else if (values.reasoningEffort !== undefined) {
        ops.push({ op: 'unset', path: ['reasoningEffort'] })
      }
    } else {
      for (const entry of tools) {
        set(entry.key + 'Enabled', entry.enabled)
        set(entry.key + 'Models', entry.models.trim())
      }
    }
    try {
      const result = await operations.writeSettings(view.ns, ops, view.revision)
      if (result.kind !== 'written') { setError(result.message); return }
      setSaved(true)
      await reload()
    } catch { setError(t('loadFailed')) }
    finally { setBusy(false) }
  }
  return <section className={styles['rowCard']} onChange={() => { setSaved(false); setError('') }}>
    <div className={styles['rowHead']}>
      <strong className={styles['rowName']}>{t(defaults ? 'defaults' : 'localTools')}</strong>
      {!defaults && <button type="button" className={styles['secondaryButton']} onClick={() => { void reload() }}>{t('refreshTools')}</button>}
    </div>
    <fieldset className={styles['chatFields']} disabled={!writable || busy}>
      {defaults ? <>
        <div className={styles['chatGrid']}>
          <label>{t('defaultTool')}
            <select className={selectInput} value={tool} onChange={(event) => {
              const first = groups.find(item => toolOf(item.id) === event.target.value)
              if (first) choose(first.id)
            }}>
              {[{ id: 'dsh', name: 'DSH' }, ...local].map(item =>
                <option key={item.id} value={item.id} disabled={!groups.some(entry => toolOf(entry.id) === item.id)}>{item.name}</option>)}
            </select>
          </label>
          {tool === 'dsh' && <label>{t('provider')}
            <select className={selectInput} value={provider} onChange={(event) => { choose(event.target.value) }}>
              {!group && <option disabled value={provider}>{provider} · {t('unavailable')}</option>}
              {groups.filter(entry => toolOf(entry.id) === tool).map(entry =>
                <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>}
          <label>{t('defaultModel')}
            <select className={selectInput} value={model} onChange={(event) => { setEffort(''); setModel(event.target.value) }}>
              {!available && <option disabled value={model}>{model} · {t('unavailable')}</option>}
              {group?.models.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>
          {levels && <label>{t('defaultEffort')}
            <select className={selectInput} value={selectedEffort} onChange={(event) => { setEffort(event.target.value) }}>
              <option value="">{t('useToolDefault')}</option>
              {levels.map(level => <option key={level.id} value={level.id}>{level.name}</option>)}
            </select>
          </label>}
        </div>
        <label><input type="checkbox" checked={follow} onChange={(event) => { setFollow(event.target.checked) }} /> {t('followLast')}</label>
      </> : <>
        <p className={styles['intro']}>{t('cliHint')}</p>
        {tools.map((entry) => {
          const update = (patch: { enabled?: boolean; models?: string }) => {
            setTools(current => current.map(item => item.key === entry.key ? { ...item, ...patch } : item))
          }
          return <div key={entry.id} className={styles['chatGrid']}>
            <label><input type="checkbox" checked={entry.enabled} onChange={(event) => { update({ enabled: event.target.checked }) }} /> {entry.name}
              <span className={styles['intro']}> · {t(!entry.enabled ? 'disabled' : groups.some(item => item.id === entry.id) ? 'available' : 'missing')}</span>
            </label>
            <input className={styles['input']} aria-label={entry.name + ' · ' + t('extraModels')} placeholder={t('extraModels')}
              value={entry.models} onChange={(event) => { update({ models: event.target.value }) }} />
          </div>
        })}
      </>}
      <div className={styles['rowHead']}>
        <button type="button" className={styles['secondaryButton']} disabled={defaults ? !available : invalid} onClick={() => { void save() }}>{t(busy ? 'applying' : 'apply')}</button>
        {(invalid || error) && <span role="alert" className={styles['notice']}>{invalid ? t('invalidModel') : error}</span>}
        {saved && <span role="status" className={styles['savedNotice']}>{t('saved')}</span>}
      </div>
    </fieldset>
  </section>
}

/**
 * Present only settings that the current Host actually exposes.
 * @param props - Loaded catalog and versioned settings operations.
 * @returns Independent cards so saving one preserves drafts in the other.
 */
export function ChatDefaults(props: Props) {
  return <>{['agent-default-model', 'ui-settings-models'].map((ns) => {
    const view = props.namespaces.get(ns)
    return view && <Preferences key={ns + String(view.revision)} view={view} {...props} />
  })}</>
}
