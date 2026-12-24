import { AdvancedSettings, validPolicy } from './AdvancedSettings.tsx'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconClockOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ScriptPolicy,
  ScriptModel,
  ScriptProgram,
  ScriptChoice,
  ScriptCommand,
  ScriptResponse,
  ScriptRun,
  ScriptSnapshot,
  ScriptTask,
} from '@deepseek-ai/dsh-script-schedule/types'
import { RuleSelectRow, RuleZoneRow } from './RuleSelectRow.tsx'
import css from './TaskManagerPage.module.css'

type Translate = PropsLocale<'schedule.manager'>['t']
export type ScriptApi = (input?: ScriptCommand) => Promise<ScriptResponse>
const unavailable: ScriptResponse = { snapshot: { state: 'unavailable', choices: [], tasks: [] }, error: 'unavailable' }

/** Refresh on focus, at the next deadline, and briefly while a process is running. */
export function useScriptTasks(api: ScriptApi | undefined) {
  const [result, setResult] = useState<ScriptResponse>()
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const mutating = useRef(false)
  const request = useCallback(
    async (input?: ScriptCommand) => {
      if (!api || mutating.current) return false
      const ticket = ++generation.current
      if (input) {
        mutating.current = true
        setBusy(true)
      }
      const response = await api(input).catch(() => unavailable)
      if (input) {
        mutating.current = false
        setBusy(false)
      }
      if (generation.current !== ticket) return false
      setResult(response)
      return !response.error
    },
    [api],
  )
  useEffect(() => {
    if (!api) return
    const load = () => {
      void request()
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      generation.current++
      window.removeEventListener('focus', load)
    }
  }, [api, request])
  useEffect(() => {
    if (!result || result.snapshot.state !== 'ready') return
    const { tasks } = result.snapshot
    const next = Math.min(...tasks.filter(task => task.enabled).map(task => task.retry ?? task.next))
    const delay = tasks.some(task => task.history[0]?.status === 'running')
      ? 1500
      : Math.max(2000, next - Date.now() + 500)
    if (!Number.isFinite(delay)) return
    const timer = setTimeout(
      () => {
        void request()
      },
      Math.min(delay, 2147483647),
    )
    return () => { clearTimeout(timer) }
  }, [result, request])
  return { result, busy, request }
}

type Catalog = ReturnType<typeof useScriptTasks>
function time(epoch: number): string {
  return new Date(epoch).toLocaleString()
}
function outcome(run: ScriptRun, t: Translate): string {
  return [
    t(`script.${run.status}`),
    run.delivery && t(run.delivery === 'sent' ? 'script.delivered' : run.delivery === 'failed' ? 'script.deliveryFailed' : 'script.notSent'),
    run.end !== undefined && ((run.end - run.start) / 1000).toFixed(1) + ' s',
    run.exitCode !== undefined && run.exitCode !== 0 && t('script.exit') + ' ' + String(run.exitCode),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function ScriptRow({ task, t, open }: { task: ScriptTask; t: Translate; open: () => void }) {
  const latest = task.history[0]
  return (
    <li>
      <Button className={css.row} onClick={open}>
        <IconClockOutlineRegular className={css.rowGlyph} />
        <span className={css.rowContent}>
          <span className={css.rowTitle}>{task.title}</span>
          <span className={css.rowSummary}>
            <span className={css.metadata}>{t(task.program?.ai ? 'script.hybrid' : 'script.script')}</span>
            <span className={css.metadata}>
              {task.cron} · {task.zone}
            </span>
            <span className={css.metadata}>
              {task.enabled
                ? (task.retry ? t('script.retry') + ' ' : t('list.nextPrefix')) + time(task.retry ?? task.next)
                : t('status.paused')}
            </span>
            <span className={css.metadata}>{latest ? outcome(latest, t) : t('script.never')}</span>
          </span>
        </span>
      </Button>
    </li>
  )
}
export function ScriptNotice({ snapshot, t }: { snapshot: ScriptSnapshot | undefined; t: Translate }) {
  const state = snapshot?.state
  if (state === 'ready') return null
  return (
    <p role="status" className={css.rowSummary}>
      {!state ? t('list.loading') : state === 'invalid' ? t('script.configuration') : t(`script.${state}`)}
    </p>
  )
}

const conditions = ['changed', 'success', 'failure'] as const
type Condition = typeof conditions[number]
const conditionKey = (when: Condition) =>
  when === 'changed' ? 'script.changed' : when === 'success' ? 'script.onSuccess' : 'script.onFailure'
const presets = [['script.daily', '0 9 * * *'], ['script.weekdays', '0 9 * * 1-5'], ['script.interval', '*/15 * * * *']] as const

type ModelOption = ScriptModel & { label: string }
/** Read local CLI models from the workbench catalog on demand. */
export type TaskModelLoader = () => Promise<ModelOption[]>
const modelKey = (model?: ScriptModel) => model ? model.provider + '/' + model.model : ''
const modelName = (model: ScriptModel) => (model.provider === 'maiko-claude' ? 'Claude Code' : 'Codex') + ' · ' + model.model

function ScriptModels({ load, models, change, t, disabled }: {
  load: TaskModelLoader
  models: ScriptPolicy['models']
  change: (models: ScriptPolicy['models']) => void
  t: Translate
  disabled: boolean
}) {
  const [options, setOptions] = useState<ModelOption[]>()
  useEffect(() => {
    let active = true
    void load().catch(() => []).then((items) => { if (active) setOptions(items) })
    return () => { active = false }
  }, [load])
  const row = (backup: boolean) => {
    const selected = backup ? models?.backup : models?.primary
    const initial = backup ? t('policy.noBackup') : t('policy.inherit')
    const items = [{ id: 'none', label: initial }, ...(options ?? [])
      .filter(item => !backup || modelKey(item) !== modelKey(models?.primary))
      .map(item => ({ id: modelKey(item), label: item.label }))]
    const value = modelKey(selected) || 'none'
    return <RuleSelectRow label={backup ? t('policy.backup') : t('policy.primary')} value={value}
      current={selected ? items.find(item => item.id === value)?.label ?? modelName(selected) : initial}
      items={items} disabled={disabled || !options} onChange={(id) => {
        const item = options?.find(option => modelKey(option) === id)
        const model = item && { provider: item.provider, model: item.model }
        if (backup && models) change({ primary: models.primary, backup: model })
        else change(model && { primary: model, backup: id === modelKey(models?.backup) ? undefined : models?.backup })
      }} />
  }
  return <div className={css.policySection}>
    {row(false)}
    {models && row(true)}
    <span className={css.rowSummary}>{t('policy.scriptModels')}</span>
    {options && !options.length && <span role="status" className={css.saveFailure}>{t('policy.modelsMissing')}</span>}
  </div>
}

type Report = NonNullable<ScriptRun['resultDocument']>
/** Open a single attempt's report in the workspace document pane. */
export type OpenResult = (report: Report) => void

interface FormProps {
  onOpenResult?: OpenResult | undefined
  loadModels?: TaskModelLoader | undefined
  catalog: Catalog
  t: Translate
  close: () => void
}

/** Inspect or update the saved task. Creation always lives in the manual editor. */
export function ScriptDialog({ catalog, t, loadModels, selected, close, onOpenResult }: FormProps & { selected: string }) {
  const task = catalog.result?.snapshot.tasks.find(item => item.id === selected)
  if (task) return <ScriptForm onOpenResult={onOpenResult} loadModels={loadModels} key={selected} catalog={catalog} t={t}
    task={task} hybrid={!!task.program?.ai} close={close} />
  return <Modal open className={css.scriptDialog as string} contentClassName={css.confirmContent as string}
    title={t('detail.label')} closeLabel={t('clear.close')} onClose={close}>
    <p role="status">{t('detail.missing')}</p>
  </Modal>
}

/** The same program, timing and conditional AI settings are editable after creation. */
export function ScriptForm({ catalog, t, loadModels, task, hybrid, close, created, inactive, onOpenResult }: FormProps & {
  task?: ScriptTask
  hybrid: boolean
  inactive?: boolean
  created?: (id: string) => void
}) {
  const snapshot = catalog.result?.snapshot
  const [custom] = useState<ScriptChoice>(() => ({
    id: 'local-' + randomUUID(), title: '', cron: '0 9 * * *',
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone, timeoutSeconds: 300,
  }))
  const [choice, setDraft] = useState<ScriptChoice>(task ?? custom)
  const draft = hybrid && !task && choice.id !== custom.id ? custom : choice
  const inline = task ? !!task.program : draft.id === custom.id
  const [program, setProgram] = useState<ScriptProgram>(() => {
    const { executable, args, cwd, timeoutSeconds } = task?.program ?? {
      executable: '', args: [], cwd: '', timeoutSeconds: custom.timeoutSeconds,
    }
    return { executable, args, cwd, timeoutSeconds }
  })
  const [policy, setPolicy] = useState<ScriptPolicy | undefined>(() => task ? task.policy : { retryMinutes: [1, 5, 15] })
  const [when, setWhen] = useState<Condition>(task?.program?.ai?.when ?? 'changed')
  const [prompt, setPrompt] = useState(task?.program?.ai?.prompt ?? '')
  const settings = hybrid ? { ...program, ai: { when, prompt } } : program
  const dirty = task && (JSON.stringify(policy) !== JSON.stringify(task.policy) || task.title !== draft.title ||
    task.cron !== draft.cron || task.zone !== draft.zone ||
    (inline && (program.executable !== task.program?.executable || program.cwd !== task.program.cwd ||
      program.timeoutSeconds !== task.program.timeoutSeconds || program.args.join('\n') !== task.program.args.join('\n') ||
      (hybrid && (prompt !== task.program.ai?.prompt || when !== task.program.ai.when)))))
  const valid = validPolicy(policy) && !!draft.title.trim() && !!draft.zone.trim() && !!draft.cron.trim() &&
    (!inline || (program.executable.startsWith('/') && program.cwd.startsWith('/') &&
      Number.isInteger(program.timeoutSeconds) && program.timeoutSeconds > 0 && program.timeoutSeconds <= 3600 &&
      (!hybrid || !!prompt.trim())))
  const [confirm, setConfirm] = useState<'run' | 'delete'>()
  const [error, setError] = useState(false)
  const available = snapshot?.choices.filter(item => !snapshot.tasks.some(row => row.id === item.id)) ?? []
  const running = task?.history[0]?.status === 'running'
  const pending = task?.retry !== undefined
  const send = async (value: ScriptChoice, action: ScriptCommand['action']) => {
    const { id, title, cron, zone } = value
    const saved = hybrid && policy?.models ? { ...policy, models: undefined } : policy
    const ok = await catalog.request(action === 'create' || action === 'edit'
      ? { id, action, title, cron, zone, ...(saved ? { policy: saved } : {}), ...(inline ? { program: settings } : {}) } : { id, action })
    setConfirm(undefined)
    setError(!ok)
    if (!ok) return
    if (action === 'create') created?.(id)
    if (action === 'delete' || action === 'edit') close()
  }
  const disabled = catalog.busy || running || pending || !!confirm
  // Preserve the script draft when the user temporarily switches to the AI editor.
  if (inactive) return null
  if (snapshot?.state !== 'ready') return <ScriptNotice snapshot={snapshot} t={t} />
  const actions = confirm ? (
    <>
      <strong>{t(confirm === 'run' ? 'script.real' : 'script.confirm')}</strong>
      <div className={css.confirmActions}>
        <Button onClick={() => { setConfirm(undefined) }}>{t('rule.cancel')}</Button>
        <Button variant="primary" disabled={catalog.busy} onClick={() => void send(draft, confirm)}>
          {t(confirm === 'run' ? 'host.run' : 'delete.confirm')}
        </Button>
      </div>
    </>
  ) : (
    <div className={css.confirmActions}>
      {task && (
        <>
          <Button
            disabled={catalog.busy || running}
            className={css.deleteButton}
            onClick={() => { setConfirm('delete') }}
          >
            {t('delete.action')}
          </Button>
          <Button
            disabled={catalog.busy || running || (!task.enabled && dirty)}
            onClick={() => void send(draft, task.enabled ? 'pause' : 'resume')}
          >
            {t(task.enabled ? 'host.pause' : 'host.resume')}
          </Button>
          {running ? (
            <Button disabled={catalog.busy} onClick={() => void send(draft, 'cancel')}>
              {t('script.cancel')}
            </Button>
          ) : (
            <Button variant="outline" disabled={disabled || dirty} onClick={() => { setConfirm('run') }}>
              {t('host.run')}
            </Button>
          )}
        </>
      )}
      {!task && <Button disabled={catalog.busy} onClick={close}>{t('rule.cancel')}</Button>}
      <Button disabled={disabled || !valid} variant="primary"  onClick={() => void send(draft, task ? 'edit' : 'create')}>
        {t(task ? 'rule.save' : 'host.create')}
      </Button>
    </div>
  )
  const body = (
    <div className={css.scriptForm}>
      {!task && !hybrid && available.length > 0 && <div className={css.scriptPresets}>
        {[custom, ...available].map(item => <Button key={item.id} variant={draft.id === item.id ? 'primary' : 'outline'}
          size="sm" disabled={disabled} onClick={() => { setDraft(item); setPolicy(item === custom ? { retryMinutes: [1, 5, 15] } : undefined) }}>{item.title || t('script.custom')}</Button>)}
      </div>}

      <span className={css.rowSummary}>
        {!inline && <>{draft.id} · {t('script.limit')} {draft.timeoutSeconds} s · </>}
        {task ? t(task.enabled ? 'status.active' : 'status.paused') : t('script.safe')}
      </span>
      <label>
        {t('script.name')}
        <Input
          value={draft.title}
          disabled={disabled}
          onChange={(e) => { setDraft({ ...draft, title: e.target.value }) }}
        />
      </label>
      {inline && <>
        <label>{t('script.program')}
          <Input value={program.executable} disabled={disabled} placeholder="/usr/bin/python3"
            onChange={(e) => { setProgram({ ...program, executable: e.target.value }) }} />
        </label>
        <label>{t('script.args')}
          <textarea className={css.scriptArgs} rows={3} value={program.args.join('\n')} disabled={disabled}
            placeholder={'/path/to/report.py\n--daily'} onChange={(e) => { setProgram({ ...program,
              args: e.target.value === '' ? [] : e.target.value.split('\n') }) }} />
        </label>
        <span className={css.rowSummary}>{t('script.argHint')}</span>
        <label>{t('script.cwd')}
          <Input value={program.cwd} disabled={disabled} placeholder="/path/to/workspace"
            onChange={(e) => { setProgram({ ...program, cwd: e.target.value }) }} />
        </label>
        <label>{t('script.seconds')}
          <Input type="number" min={1} max={3600} disabled={disabled} value={program.timeoutSeconds || ''}
            onChange={(e) => { setProgram({ ...program, timeoutSeconds: Number(e.target.value) }) }} />
        </label>
        {hybrid && <>
          <RuleSelectRow label={t('script.when')} value={when} current={t(conditionKey(when))} disabled={disabled}
            items={conditions.map(id => ({ id, label: t(conditionKey(id)) }))}
            onChange={(value) => { setWhen(value as Condition) }} />
          {when === 'changed' && <span className={css.rowSummary}>{t('script.changeHint')}</span>}
          <label>{t('detail.instruction')}
            <textarea className={css.instruction} value={prompt} maxLength={8000} disabled={disabled}
              placeholder={t('detail.instructionPlaceholder')} onChange={(e) => { setPrompt(e.target.value) }} />
          </label>
          <span className={css.rowSummary}>{t('script.dataHint')}</span>
        </>}
        <div className={css.scriptPresets} role="group" aria-label={t('script.presets')}>
          {presets.map(([label, cron]) => <Button size="sm" key={label} variant="outline"
            disabled={disabled} onClick={() => { setDraft({ ...draft, cron }) }}>{t(label)}</Button>)}
        </div>
      </>}
      <label>
        {t('script.cron')}
        <Input
          value={draft.cron}
          disabled={disabled}
          onChange={(e) => { setDraft({ ...draft, cron: e.target.value }) }}
        />
      </label>
      {inline ? <RuleZoneRow value={draft.zone} disabled={disabled} t={t}
        onChange={(zone) => { setDraft({ ...draft, zone }) }} /> : <label>
        {t('script.zone')}
        <Input
          value={draft.zone}
          disabled={disabled}
          onChange={(e) => { setDraft({ ...draft, zone: e.target.value }) }}
        />
      </label>}
      {!hybrid && loadModels && <ScriptModels t={t} load={loadModels} models={policy?.models} disabled={disabled}
        change={(models) => { setPolicy({ ...policy, models }) }} />}
      <AdvancedSettings script value={policy} onChange={setPolicy} disabled={disabled} t={t} />
      {task?.notificationFailed && <span role="alert" className={css.saveFailure}>{t('policy.failed')}</span>}
      {task && dirty && <span className={css.rowSummary}>{t('script.edited')}</span>}
      {error && <div role="alert">{t(`script.${catalog.result?.error ?? 'invalid'}`)}</div>}
      {task && (
        <>
          <strong>{t('script.history')}</strong>
          {!task.history.length && <span>{t('script.never')}</span>}
          {task.history.map(run => (
            <div key={run.id}>
              <div className={css.runHeader}>
                <span>{outcome(run, t)}</span>
                {run.resultDocument && onOpenResult && (
                  <Button size="sm" disabled={!!dirty}
                    title={dirty ? t('script.saveBeforeView') : run.resultDocument.path} onClick={() => {
                      if (!run.resultDocument) return
                      close()
                      onOpenResult(run.resultDocument)
                    }}>{t('script.viewResult')}</Button>
                )}
              </div>
              {run.aiStatus && <div className={css.rowSummary}>{t(`policy.ai.${run.aiStatus}`)}
                {run.aiModel && ' · ' + modelName(run.aiModel)}</div>}
              {['failed', 'startup', 'transient'].includes(run.status) && (
                <div className={css.saveFailure}>{t(reasonKey(run.reason))}</div>
              )}
              <div className={css.rowSummary}>
                {time(run.start)} · {t(run.source === 'retry' ? 'script.retryRun' : `script.${run.source}`)} ·{' '}
                {t('script.attempt')} {run.attempt}
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  )
  if (!task) return <>{body}{actions}</>
  return <Modal open className={css.scriptDialog as string} contentClassName={css.scriptContent as string}
    title={task.title} closeLabel={t('clear.close')} onClose={close} footer={actions}>
    {body}
  </Modal>
}

const reasons = [
  'missing', 'spawn', 'capacityCounts', 'capacityTotals', 'baseline', 'networkTimeout', 'network', 'incomplete', 'feishu',
  'access', 'source', 'dependency', 'permission', 'syntax', 'disk', 'locked', 'config', 'limit', 'upstream', 'overflow',
  'process', 'unknown', 'legacy', 'login', 'update',
] as const
function reasonKey(reason?: string): `reason.${typeof reasons[number]}` {
  const category = reason === undefined ? 'legacy' : reasons.find(value => value === reason) ?? 'unknown'
  return `reason.${category}`
}
