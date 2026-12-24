import { useEffect, useState, useRef } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { includes, partial, preset, toggle, type Entry, type Rules } from '../scope.ts'
import type { DocumentSyncRow } from '../types.ts'
import layout from './GeneralSection.module.css'
import css from './DocumentSync.module.css'

type Props = PropsLocale<'settings'>
type Choice = 'local' | 'remote'
const failures = ['git', 'io', 'large', 'auth', 'race', 'unsafe', 'changed', 'history', 'timeout', 'exitTimeout'] as const

async function request<T = DocumentSyncRow[]>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/maiko.document-sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw new Error(response.status === 409 ? 'busy' : 'request')
  return await response.json() as T
}

/** The workspace selection owns the form lifetime. Never carry an address or conflict choice across workspaces. */
export function DocumentSync({ t }: Props & PropsRuntime<'settings.section'>) {
  const [rows, setRows] = useState<DocumentSyncRow[]>()
  const [id, select] = useState('')
  const [error, fail] = useState(false)
  const running = rows?.some(row => row.running) ?? false
  useEffect(() => {
    const controller = new AbortController()
    const read = () => {
      void request({ action: 'list' }, controller.signal).then((result) => {
        if (!controller.signal.aborted) { setRows(result); fail(false) }
      }).catch(() => { if (!controller.signal.aborted) fail(true) })
    }
    read()
    const timer = setInterval(read, running ? 1200 : 15000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [running])
  const selected = rows?.find(w => w.id === id) ?? rows?.[0]
  return <div className={layout.section}>
    <h2 className={layout.title}>{t('sync.nav')}</h2>
    {error && <p role="alert">{t('sync.request')}</p>}
    {rows && !selected && <p>{t('sync.empty')}</p>}
    {selected && <>
      <label className={layout.group}>
        <span className={layout.groupTitle}>{t('sync.workspace')}</span>
        <select className={css.input} value={selected.id} onChange={(e) => { select(e.currentTarget.value) }}>
          {rows?.map(w => <option key={w.id} value={w.id}>{w.title} · {w.path}</option>)}
        </select>
      </label>
      <SyncForm key={selected.id + ':' + selected.remote + ':' + String(selected.minutes) + JSON.stringify(selected.rules)} row={selected} t={t} update={setRows} />
    </>}
  </div>
}

function SyncForm({ t, row, update }: Props & { row: DocumentSyncRow; update: (v: DocumentSyncRow[]) => void }) {
  const [remote, setRemote] = useState(row.remote)
  const [minutes, setMinutes] = useState(row.minutes)
  const original = row.rules
  const [rules, setRules] = useState(original)
  const [preview, setPreview] = useState<{ remote: string; files: string[] }>()
  const [reading, setReading] = useState(false)
  const previewController = useRef<AbortController | null>(null)
  useEffect(() => () => { previewController.current?.abort() }, [])
  const [choices, choose] = useState<Record<string, Choice>>({})
  const [pending, setPending] = useState(false)
  const [failure, show] = useState('')
  const busy = pending || reading || row.running
  const dirty = remote.trim() !== row.remote || minutes !== row.minutes || JSON.stringify(original) !== JSON.stringify(rules)
  const error = failures.find(x => x === row.error)
  const readRemote = async () => {
    const controller = new AbortController()
    previewController.current = controller
    setReading(true)
    show('')
    try {
      const files = await request<string[]>({ action: 'preview', id: row.id, remote: remote.trim() }, controller.signal)
      setPreview({ remote: remote.trim(), files })
    } catch { show('request') }
    finally { setReading(false) }
  }
  const apply = async (action: 'save' | 'pause' | 'run' | 'configure') => {
    setPending(true)
    show('')
    try {
      update(await request({ action, id: row.id, remote: action === 'pause' ? row.remote : remote.trim(), minutes,
        rules, choices: action === 'run' ? choices : {} }))
      choose({})
    } catch (e) { show(e instanceof Error ? e.message : 'request') }
    finally { setPending(false) }
  }
  const blocked = row.conflicts.some(c => !choices[c.id])
  return <>
    <section className={layout.group}>
      <h3 className={layout.groupTitle}>{t('sync.remote')}</h3>
      <div className={layout.card}>
        <div className={css.stack}>
          <input aria-label={t('sync.remote')} className={css.input} type="text" autoComplete="off" spellCheck={false}
            value={remote} placeholder="git@host:owner/documents.git" disabled={busy} onChange={(e) => { setRemote(e.currentTarget.value) }} />
          <small>{t('sync.help')}</small>
          <div className={css.row}><label htmlFor="maiko-sync-frequency">{t('sync.interval')}</label>
            <select id="maiko-sync-frequency" disabled={busy} value={minutes} onChange={(e) => { setMinutes(Number(e.currentTarget.value)) }}>
              {[5, 15, 30, 60].map(n => <option value={n} key={n}>{n} {t('sync.minutes')}</option>)}
            </select>
          </div>
          <div className={css.row}>
            <strong>{t('sync.range')}</strong>
            <button disabled={busy || !remote.trim()} onClick={() => void readRemote()}>
              {reading ? t('sync.reading') : t('sync.preview')}
            </button>
          </div>
          <div className={css.presets}>
            <button disabled={busy} aria-pressed={JSON.stringify(rules) === JSON.stringify(preset())} onClick={() => { setRules(preset()) }}>{t('sync.docs')}</button>
            <button disabled={busy} aria-pressed={JSON.stringify(rules) === JSON.stringify(preset(true))} onClick={() => { setRules(preset(true)) }}>{t('sync.habits')}</button>
            <button disabled={busy} onClick={() => { setRules({}) }}>{t('sync.clear')}</button>
          </div>
          <small>{t('sync.aboutHabits')}</small>
          <div className={css.tree} role="group" aria-label={t('sync.range')}>
            <Level t={t} id={row.id} path="" rules={rules} change={setRules} disabled={busy}
              remote={preview?.remote === remote.trim() ? preview.files : []} />
          </div>
          {preview?.remote === remote.trim() && !preview.files.length && <small>{t('sync.emptyRemote')}</small>}
          <small>{t('sync.scope')}</small>
          <div className={css.buttons}>
            {row.enabled && <button disabled={busy} onClick={() => void apply('pause')}>{t('sync.pause')}</button>}
            {!row.enabled && dirty && <button disabled={busy || !remote.trim()} onClick={() => void apply('configure')}>{t('sync.save')}</button>}
            {dirty || !row.enabled
              ? <button className={css.primary} disabled={busy || !remote.trim() || !Object.values(rules).includes(true)} onClick={() => void apply('save')}>{t('sync.enable')}</button>
              : !row.conflicts.length && <button className={css.primary} disabled={busy} onClick={() => void apply('run')}>{t('sync.now')}</button>}
          </div>
          {failure && <span role="alert">{failure === 'busy' ? t('sync.busy') : t('sync.request')}</span>}
        </div>
      </div>
    </section>
    <section className={layout.group}>
      <h3 className={layout.groupTitle}>{t('sync.status')}</h3>
      <div className={layout.card}><div className={css.stack} aria-live="polite">
        <div className={css.row}><strong>{reading ? t('sync.reading') : busy ? t('sync.running') : !row.enabled ? t('sync.off') : row.conflicts.length ? t('sync.conflicts') : error ? t('sync.failed') : t('sync.on')}</strong>
          <small>{row.last ? t('sync.last') + ' ' + new Date(row.last).toLocaleString() : t('sync.never')}</small>
        </div>
        {error && !busy && <span role="alert">{t(`sync.${error}`)}</span>}
        {row.last > 0 && !row.conflicts.length && <small>{t('sync.up')} {row.uploaded}　{t('sync.down')} {row.downloaded}</small>}
        {row.conflicts.length > 0 && <>
          <small>{t('sync.keep')} {row.backup}</small>
          {row.conflicts.map(c => <div className={css.stack} key={c.id}>
            <strong>{c.path}</strong>
            <small title={c.id}>{c.id.slice(0, 8)}…</small>
            <div className={css.buttons}>{(['local', 'remote'] as const).map(side =>
              <button disabled={busy || dirty || !row.enabled} key={side} aria-pressed={choices[c.id] === side}
                onClick={() => { choose(previous => ({ ...previous, [c.id]: side })) }}>
                {side === 'local' ? t('sync.local') : t('sync.other')}{!c[side] && t('sync.deleted')}
              </button>)}</div>
          </div>)}
          <button className={css.primary} disabled={busy || dirty || !row.enabled || blocked} onClick={() => void apply('run')}>{t('sync.resolve')}</button>
        </>}
      </div></div>
    </section>
  </>
}

type LevelProps = Props & {
  id: string
  path: string
  remote: string[]
  rules: Rules
  disabled: boolean
  change: (rules: Rules) => void
}

function Level(props: LevelProps) {
  const { t, path, id, remote } = props
  const [local, setLocal] = useState<Entry[] | null>()
  useEffect(() => {
    const controller = new AbortController()
    void request<Entry[]>({ action: 'tree', id, path }, controller.signal)
      .then(setLocal).catch(() => { setLocal(null) })
    return () => { controller.abort() }
  }, [id, path])
  if (local === null) return <span role="alert">{t('sync.io')}</span>
  if (!local) return <small>{t('sync.loading')}</small>
  const prefix = path ? path + '/' : ''
  const nodes = new Map(local.map(item => [item.path, { ...item, onlyRemote: false }]))
  for (const file of remote) {
    if (!file.startsWith(prefix)) continue
    const slash = file.indexOf('/', prefix.length)
    const key = slash < 0 ? file : file.slice(0, slash)
    if (!nodes.has(key)) nodes.set(key, { path: key, folder: slash >= 0, onlyRemote: true })
  }
  if (!nodes.size) return <small>{t('sync.emptyFolder')}</small>
  return <ul>{Array.from(nodes.values(), node => <TreeRow {...props} key={node.path} node={node} />)}</ul>
}

function TreeRow(props: LevelProps & { node: Entry & { onlyRemote: boolean } }) {
  const { t, rules, disabled, change, node: { path, folder, onlyRemote } } = props
  const [open, expand] = useState(false)
  const mixed = folder && partial(rules, path)
  return <li>
    <div className={css.item}>
      {folder
        ? <button type="button" aria-expanded={open} aria-label={path} onClick={() => { expand(!open) }}>{open ? '⌄' : '›'}</button>
        : <span />}
      <label title={path}>
        <input type="checkbox" disabled={disabled} aria-label={path} checked={!mixed && includes(rules, path)}
          ref={(input) => { if (input) input.indeterminate = mixed }}
          onChange={(event) => { change(toggle(rules, path, event.currentTarget.checked)) }} />
        <span>{path.slice(path.lastIndexOf('/') + 1)}</span>
        {onlyRemote && <small>{t('sync.remoteOnly')}</small>}
      </label>
    </div>
    {open && <Level {...props} path={path} />}
  </li>
}
