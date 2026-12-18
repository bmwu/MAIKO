import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconClockOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ScriptChoice,
  ScriptCommand,
  ScriptResponse,
  ScriptRun,
  ScriptSnapshot,
  ScriptTask,
} from '@deepseek-ai/dsh-script-schedule/types'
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
    return () => clearTimeout(timer)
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
    run.end !== undefined && ((run.end - run.start) / 1000).toFixed(1) + ' s',
    run.exitCode !== undefined && run.exitCode !== 0 && t('script.exit') + ' ' + run.exitCode,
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
            <span className={css.metadata}>{t('script.script')}</span>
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

export function ScriptDialog({
  catalog,
  t,
  selected,
  close,
  created,
}: {
  catalog: Catalog
  t: Translate
  selected: string
  close: () => void
  created: (id: string) => void
}) {
  const snapshot = catalog.result?.snapshot
  const task = snapshot?.tasks.find(item => item.id === selected)
  const [draft, setDraft] = useState<ScriptChoice | undefined>(task)
  const [confirm, setConfirm] = useState<'run' | 'delete'>()
  const [error, setError] = useState(false)
  const available = snapshot?.choices.filter(choice => !snapshot.tasks.some(row => row.id === choice.id)) ?? []
  const running = task?.history[0]?.status === 'running'
  const pending = task?.retry !== undefined
  const send = async (choice: ScriptChoice, action: ScriptCommand['action']) => {
    const { id, title, cron, zone } = choice
    const ok = await catalog.request(
      action === 'create' || action === 'edit' ? { id, action, title, cron, zone } : { id, action },
    )
    setConfirm(undefined)
    if (!ok) {
      setError(true)
      return
    }
    setError(false)
    if (action === 'create') created(id)
    if (action === 'delete' || action === 'edit') close()
  }
  const disabled = catalog.busy || running || pending
  return (
    <Modal
      open
      className={css.confirmDialog as string}
      contentClassName={css.confirmContent as string}
      title={task?.title ?? t('script.create')}
      closeLabel={t('clear.close')}
      onClose={close}
    >
      <div className={css.scriptForm}>
        <ScriptNotice snapshot={snapshot} t={t} />
        {snapshot?.state === 'ready' && !draft && (
          <>
            <span>{t(available.length ? 'script.choose' : 'script.empty')}</span>
            {available.map(choice => (
              <Button key={choice.id} variant="outline" onClick={() => setDraft(choice)}>
                {choice.title} · {choice.cron}
              </Button>
            ))}
          </>
        )}
        {draft && (
          <>
            <span className={css.rowSummary}>
              {draft.id} · {t('script.limit')} {draft.timeoutSeconds} s ·{' '}
              {task ? t(task.enabled ? 'status.active' : 'status.paused') : t('script.safe')}
            </span>
            <label>
              {t('script.name')}
              <Input
                value={draft.title}
                disabled={disabled}
                onChange={e => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label>
              {t('script.cron')}
              <Input
                value={draft.cron}
                disabled={disabled}
                onChange={e => setDraft({ ...draft, cron: e.target.value })}
              />
            </label>
            <label>
              {t('script.zone')}
              <Input
                value={draft.zone}
                disabled={disabled}
                onChange={e => setDraft({ ...draft, zone: e.target.value })}
              />
            </label>
            {error && <div role="alert">{t(`script.${catalog.result?.error ?? 'invalid'}`)}</div>}
            {confirm ? (
              <>
                <strong>{t(confirm === 'run' ? 'script.real' : 'script.confirm')}</strong>
                <div className={css.confirmActions}>
                  <Button onClick={() => setConfirm(undefined)}>{t('rule.cancel')}</Button>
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
                      onClick={() => setConfirm('delete')}
                    >
                      {t('delete.action')}
                    </Button>
                    <Button
                      disabled={catalog.busy || running}
                      onClick={() => void send(draft, task.enabled ? 'pause' : 'resume')}
                    >
                      {t(task.enabled ? 'host.pause' : 'host.resume')}
                    </Button>
                    {running ? (
                      <Button disabled={catalog.busy} onClick={() => void send(draft, 'cancel')}>
                        {t('script.cancel')}
                      </Button>
                    ) : (
                      <Button variant="outline" disabled={disabled} onClick={() => setConfirm('run')}>
                        {t('host.run')}
                      </Button>
                    )}
                  </>
                )}
                <Button disabled={disabled} variant="primary" onClick={() => void send(draft, task ? 'edit' : 'create')}>
                  {t(task ? 'rule.save' : 'host.create')}
                </Button>
              </div>
            )}
            {task && (
              <>
                <strong>{t('script.history')}</strong>
                {!task.history.length && <span>{t('script.never')}</span>}
                {task.history.map(run => (
                  <div key={run.id}>
                    {outcome(run, t)}
                    <div className={css.rowSummary}>
                      {time(run.start)} · {t(run.source === 'retry' ? 'script.retryRun' : `script.${run.source}`)} ·{' '}
                      {t('script.attempt')} {run.attempt}
                    </div>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
