/** Shared draft fields for local scripts and native AI delivery. */
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TaskPolicy, AlertEvent } from '@deepseek-ai/dsh-schedule/client'
import css from './TaskManagerPage.module.css'

const defaults = [1, 5, 15]
const chat = /^oc_[A-Za-z0-9]{1,96}$/

/** Check fields before sending the policy to the Host.
 * @param value - Current draft.
 * @returns Whether the policy can be saved.
 */
export function validPolicy(value: TaskPolicy | undefined): boolean {
  if (!value) return true
  const { retryMinutes, alerts, reportChatId } = value
  return (!retryMinutes || (retryMinutes.length <= 10 && retryMinutes.every(n => Number.isInteger(n) && n >= 1 && n <= 1440)))
    && (reportChatId === undefined || chat.test(reportChatId))
    && (!alerts || (chat.test(alerts.chatId) && alerts.events.length > 0))
}

/** Configure only the task being edited. Alert destinations never follow later changes to report destinations.
 * @param props - Draft, execution type and field actions.
 * @returns Collapsed settings disclosure.
 */
export function AdvancedSettings({ value = {}, onChange, disabled, script, t }: {
  value?: TaskPolicy | undefined
  onChange: (policy: TaskPolicy) => void
  disabled: boolean
  script: boolean
  t: PropsLocale<'schedule.manager'>['t']
}) {
  const { retryMinutes, alerts, reportChatId } = value
  const change = (patch: TaskPolicy) => { onChange({ ...value, ...patch }) }
  const events: AlertEvent[] = ['failure', 'timeout', 'recovery']
  if (script) events.push('startup')
  const toggle = (label: string, checked: boolean, update: (enabled: boolean) => void) =>
    <label className={css.policyToggle}><input type="checkbox" checked={checked} disabled={disabled}
      onChange={(e) => { update(e.target.checked) }} />{label}</label>
  return <details className={css.policy}>
    <summary>{t('policy.title')}</summary>
    <div className={css.policyFields}>
      {toggle(t('policy.retry'), !!retryMinutes?.length, (enabled) => { change({ retryMinutes: enabled ? defaults : [] }) })}
      {script && !retryMinutes && <span className={css.rowSummary}>{t('policy.legacy')}</span>}
      {!!retryMinutes?.length && <>
        <div className={css.policyNumbers}>
          <label>{t('policy.count')}
            <select disabled={disabled} value={retryMinutes.length} onChange={(e) => {
              change({ retryMinutes: Array.from({ length: Number(e.target.value) }, (_, i) => retryMinutes[i] ?? defaults[i] ?? 15) })
            }}>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
          </label>
          <div>{t('policy.intervals')}
            <div className={css.policyMinutes}>{retryMinutes.map((n, index) =>
              <Input key={index} type="number" min={1} max={1440} value={n || ''} disabled={disabled}
                aria-label={t('policy.intervals') + ' ' + String(index + 1)}
                onChange={(e) => { change({ retryMinutes: retryMinutes.map((x, i) => i === index ? Number(e.target.value) : x) }) }} />,
            )}</div>
          </div>
        </div>
      </>}
      <span className={css.rowSummary}>{t(script ? 'policy.scriptHint' : 'policy.aiHint')}</span>
      <div className={css.policySection}>
        {toggle(t('policy.report'), reportChatId !== undefined, (enabled) => {
          change({ reportChatId: enabled ? '' : undefined, scriptReports: enabled && script ? true : undefined })
        })}
        {reportChatId !== undefined && <>
          <label>{t('policy.reportId')}<Input placeholder="oc_…" value={reportChatId} disabled={disabled}
            onChange={(e) => { change({ reportChatId: e.target.value.trim() }) }} /></label>
          {script && toggle(t('policy.scriptReports'), !!value.scriptReports, (enabled) => { change({ scriptReports: enabled }) })}
          <span className={css.rowSummary}>{t(script && value.scriptReports ? 'policy.env' : 'policy.status')}</span>
        </>}
      </div>
      <div className={css.policySection}>
        {toggle(t('policy.alert'), !!alerts, (enabled) => {
          change({ alerts: enabled ? { chatId: '', repeat: false, events } : undefined })
        })}
        {alerts && <>
          <label>{t('policy.alertId')}<Input placeholder="oc_…" value={alerts.chatId} disabled={disabled}
            onChange={(e) => { change({ alerts: { ...alerts, chatId: e.target.value.trim() } }) }} /></label>
          <span className={css.rowSummary}>{t('policy.events')}</span>
          <div className={css.policyEvents}>{events.map(event => <div key={event}>
            {toggle(t(`policy.${event}`), alerts.events.includes(event), (enabled) => {
              change({ alerts: { ...alerts, events: enabled ? [...alerts.events, event] : alerts.events.filter(id => id !== event) } })
            })}
          </div>)}</div>
          {toggle(t('policy.repeat'), alerts.repeat, (repeat) => { change({ alerts: { ...alerts, repeat } }) })}
        </>}
      </div>
      {!validPolicy(value) && <span className={css.saveFailure} role="alert">{t('policy.invalid')}</span>}
    </div>
  </details>
}
