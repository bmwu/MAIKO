/** Read account limits via the active CLI route. Only window summaries cross the Host boundary. */
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { claudeSettings, locate } from './cli-chat.ts'
import { readGrokUsage } from './grok-usage.ts'
import { codexRateLimits } from './cli-protocol.ts'
import type { ModelQuotaWindow } from './types.ts'

type Row = Record<string, unknown>
type Windows = ModelQuotaWindow[]
type Snapshot = (model: string) => Windows | null
const row = (value: unknown): Row => typeof value === 'object' && value !== null ? value as Row : {}
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

function windowOf(percent: unknown, minutes: number | null, resetsAt: number | null): Windows {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return []
  return [{ minutes, usedPercent: Math.min(100, Math.max(0, percent)), resetsAt }]
}

// MiniMax reports remaining percentages. A weekly status of 3 means there is no weekly cap.
function miniMaxWindows(body: Row): Windows | null {
  const status = row(body.base_resp).status_code
  if ((status !== undefined && status !== 0) || !Array.isArray(body.model_remains)) return null
  const plan = row(body.model_remains.find(item => row(item).model_name === 'general'))
  const remaining = plan.current_interval_remaining_percent
  const weekly = plan.current_weekly_remaining_percent
  const windows = windowOf(typeof remaining === 'number' ? 100 - remaining : null, 300, positive(plan.end_time))
  if (plan.current_weekly_status === 1 && typeof weekly === 'number') {
    windows.push(...windowOf(100 - weekly, 10080, positive(plan.weekly_end_time)))
  }
  return windows.length ? windows : null
}

function codexSnapshot(data: unknown): Snapshot {
  const response = row(data)
  const buckets = row(response.rateLimitsByLimitId)
  const entries = new Map<string, Windows>()
  const parse = (bucket: Row) => [bucket.primary, bucket.secondary].flatMap((value) => {
    const item = row(value)
    const reset = positive(item.resetsAt)
    return windowOf(item.usedPercent, positive(item.windowDurationMins), reset === null ? null : reset * 1000)
  })
  for (const [id, raw] of Object.entries(buckets)) {
    const bucket = row(raw)
    const windows = parse(bucket)
    entries.set(id, windows)
    if (typeof bucket.normalModelSlug === 'string') entries.set(bucket.normalModelSlug, windows)
  }
  const fallback = entries.get('codex') ?? parse(row(response.rateLimits))
  return (model) => {
    const windows = entries.get(model) ?? fallback
    return windows.length ? windows : null
  }
}

/** One in-flight request per active account, shared by all mounted composers on this Host. */
export class ModelQuotaReader {
  private readonly cache = new Map<string, { key: string; until: number; result: Promise<Snapshot> }>()

  constructor(private readonly ctx: Context) {}

  private async query(provider: string, model: string, signal: AbortSignal): Promise<Windows | null> {
    let key: string
    let load: () => Promise<Snapshot>
    if (provider === 'maiko-claude') {
      const env = row((await claudeSettings()).env)
      const base = env.ANTHROPIC_BASE_URL
      const token = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY
      if (typeof base !== 'string' || typeof token !== 'string' || !token) return []
      const { origin } = new URL(base)
      if (origin !== 'https://api.minimaxi.com' && origin !== 'https://api.minimax.io') return []
      key = createHash('sha256').update(origin).update(token).digest('hex')
      load = async () => {
        const response = await fetch(origin + '/v1/api/openplatform/coding_plan/remains', {
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, signal, redirect: 'error',
        })
        if (!response.ok) throw new Error('MiniMax quota unavailable')
        const windows = miniMaxWindows(row(await response.json()))
        return () => windows
      }
    } else if (provider === 'maiko-grok') {
      const subprocess = this.ctx.get('subprocess')
      const executable = await locate(provider)
      if (!subprocess || !executable) return []
      key = executable
      load = async () => {
        const windows = await readGrokUsage(subprocess, executable, signal)
        return id => /^(?:auto$|(?:cursor-)?grok-|composer-)/i.test(id) ? windows : [...windows].reverse()
      }
    } else if (provider === 'maiko-codex') {
      const subprocess = this.ctx.get('subprocess')
      const executable = await locate(provider)
      if (!subprocess || !executable) return []
      const home = process.env.CODEX_HOME || join(homedir(), '.codex')
      const modified = await stat(join(home, 'auth.json')).then(file => file.mtimeMs, () => 0)
      key = JSON.stringify([home, modified, executable])
      load = async () => codexSnapshot(await codexRateLimits({
        spawn: spec => subprocess.spawn(spec), executable, cwd: homedir(), signal,
      }))
    } else return []
    signal.throwIfAborted()
    const saved = this.cache.get(provider)
    if (saved?.key === key && saved.until > Date.now()) return (await saved.result)(model)
    const result = load()
    const entry = { key, until: Date.now() + 300_000, result }
    this.cache.set(provider, entry)
    try { return (await result)(model) }
    catch {
      if (this.cache.get(provider) === entry) this.cache.delete(provider)
      return null
    }
  }

  /**
   * Grok has two ten-second phases plus terminal cleanup. Concurrent readers share both phases.
   * @param provider - Selected workbench route.
   * @param model - Selected model within the account.
   * @returns Usage windows, an empty list for unsupported routes, or null on failure.
   */
  async read(provider: string, model: string): Promise<Windows | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, provider === 'maiko-grok' ? 21_000 : 10_000)
    try {
      return await Promise.race([
        this.query(provider, model, controller.signal).catch(() => null),
        new Promise<null>((resolve) => {
          controller.signal.addEventListener('abort', () => { resolve(null) }, { once: true })
        }),
      ])
    } finally { clearTimeout(timer) }
  }
}
