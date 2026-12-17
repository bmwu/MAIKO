/** Account quota beside the model selector, independent of chat token accounting. */
import { useEffect, useState } from 'react'
import { IconClockOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelQuotaWindow } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelSelectInjected } from './slots.ts'
import css from './ModelSelect.module.css'

type Props = PropsLocale<'model'> & {
  provider: string
  model: string
  readQuota: NonNullable<ModelSelectInjected['readQuota']>
}

const interval = 5 * 60_000

function countdown(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return String(Math.floor(hours / 24)) + 'd' + String(hours % 24) + 'h'
  return (hours ? String(hours) + 'h' : '') + String(minutes % 60) + 'm'
}

/** Mount one poller for the active route. Switching models unmounts the previous keyed ring. */
export function ModelQuotaRing({ provider, model, readQuota, t }: Props) {
  const [now, setNow] = useState(Date.now)
  const [windows, setWindows] = useState<ModelQuotaWindow[] | null>()
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let deadline: ReturnType<typeof setTimeout>
    const poll = async () => {
      const timeout = new Promise<null>((resolve) => { deadline = setTimeout(() => { resolve(null) }, 10_000) })
      const result = await Promise.race([readQuota(provider, model).catch(() => null), timeout])
      clearTimeout(deadline)
      if (disposed) return
      setWindows(result)
      timer = setTimeout(() => { void poll() }, interval)
    }
    void poll()
    const tick = setInterval(() => { setNow(Date.now()) }, 60_000)
    return () => {
      clearInterval(tick)
      disposed = true
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [provider, model, readQuota])

  if (windows?.length === 0) return null
  const used = windows?.[0]?.usedPercent
  const rows = windows?.map((item) => {
    const name = item.minutes === 300 ? t('quota.fiveHours') : item.minutes === 10080 ? t('quota.weekly')
      : item.minutes === null ? '' : String(item.minutes) + ' min'
    const amount = t('quota.remaining', { value: 100 - Math.round(item.usedPercent) })
    return { text: [name, amount].filter(Boolean).join(' · '), time: item.resetsAt === null ? '' : countdown(item.resetsAt - now) }
  })
  const detail = rows?.map(({ text, time }) => time ? text + ' · ' + t('quota.reset', { time }) : text).join('\n')
    ?? (windows === undefined ? t('quota.loading') : t('quota.unavailable'))
  const label = t('quota.title') + '\n' + detail
  return (
    <Tooltip label={label} side="top" align="end" portal openOnClick labelContent={<>
      {rows?.map(({ text, time }, index) => (
        <span className={css.quotaRow} key={index}>
          {text}{time && <> · <IconClockOutlineRegular aria-hidden="true" />{time}</>}
        </span>
      )) ?? detail}
    </>}>
      <button type="button" className={css.quota} aria-label={label} data-model-quota=""
        data-level={used === undefined ? 'idle' : used >= 90 ? 'high' : used >= 70 ? 'medium' : 'low'}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none">
          <circle cx="12" cy="12" r="10.5" strokeWidth="1.8" className={css.quotaTrack} />
          {used !== undefined && used < 100 && <circle cx="12" cy="12" r="10.5" strokeWidth="1.8" stroke="currentColor"
            pathLength="100" strokeDasharray={String(100 - used) + ' 100'} strokeLinecap="butt" transform="rotate(-90 12 12)" />}
          <path d="M12 7.5 16.5 12 12 16.5 7.5 12Z" className={css.quotaMark} />
        </svg>
      </button>
    </Tooltip>
  )
}
