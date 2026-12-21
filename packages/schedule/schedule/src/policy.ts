/** Task-specific retry and notification settings. No commands, model input or output enter notifications. */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AlertEvent, TaskPolicy } from './types.ts'

const chatId = z.string().regex(/^oc_[A-Za-z0-9]{1,96}$/)
/** Shared trusted desktop and storage validation. */
export const taskPolicySchema = z.strictObject({
  retryMinutes: z.array(z.int().min(1).max(1440)).max(10).optional(),
  reportChatId: chatId.optional(),
  scriptReports: z.boolean().optional(),
  alerts: z.strictObject({
    chatId,
    events: z.array(z.enum(['failure', 'timeout', 'startup', 'recovery'])).min(1).max(4),
    repeat: z.boolean(),
  }).optional(),
})

/** A successful process can independently fail to send its notification. */
export interface NotificationState {
  incident?: string | undefined
  notificationFailed?: boolean | undefined
}

/** Narrow sender contract shared by the AI and local script schedulers. */
export type Notify = (chat: string, text: string) => Promise<void>

async function api(path: string, body: object | undefined, token?: string): Promise<unknown> {
  const res = await fetch('https://open.feishu.cn/open-apis/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error('Feishu unavailable')
  return res.json()
}

/** Match the existing MAIKO总助 binding. Credentials stay in the Keychain and never enter task storage.
 * @param chat - Explicit destination.
 * @param text - Bounded status, never program output.
 */
export const notifyFeishu: Notify = async (chat, text) => {
  if (process.env.MAIKO_SCRIPT_DESKTOP !== '1') throw new Error('Desktop required')
  chatId.parse(chat)
  const file = await open(join(homedir(), '.config/maiko-automations/feishu.json'), constants.O_RDONLY | constants.O_NOFOLLOW)
  const config = await (async () => {
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077 || stat.size > 16384) throw new Error('Invalid binding')
      return z.object({
        app_id: z.string().regex(/^cli_[A-Za-z0-9]+$/), service: z.literal('maiko-automations.license.feishu'),
      }).parse(JSON.parse(await file.readFile('utf8')))
    } finally {
      await file.close()
    }
  })()
  const { stdout } = await promisify(execFile)('/usr/bin/security',
    ['find-generic-password', '-s', config.service, '-a', config.app_id, '-w'], { timeout: 10000, maxBuffer: 8192 })
  const auth = await api('auth/v3/tenant_access_token/internal', { app_id: config.app_id, app_secret: stdout.trim() })
  const { tenant_access_token: token } = z.object({ code: z.literal(0), tenant_access_token: z.string().min(1) }).parse(auth)
  const bot = await api('bot/v3/info', undefined, token)
  z.object({ code: z.literal(0), bot: z.object({ app_name: z.literal('MAIKO总助') }) }).parse(bot)
  const receipt = await api('im/v1/messages?receive_id_type=chat_id', {
    receive_id: chat, msg_type: 'text', content: JSON.stringify({ text }), uuid: randomUUID(),
  }, token)
  z.object({ code: z.literal(0), data: z.object({ message_id: z.string().min(1) }) }).parse(receipt)
}

const labels = { failure: '执行失败', timeout: '执行超时', startup: '脚本无法启动', recovery: '执行恢复' }

/** Send selected terminal events only. A failed alert is eligible again on the next occurrence.
 * @param task - Stored policy and last incident.
 * @param outcome - Sanitized terminal facts.
 * @param send - Bound notification adapter.
 * @returns The next persistent incident state.
 */
export async function notifyOutcome(
  task: NotificationState & { policy?: TaskPolicy | undefined },
  outcome: { title: string; problem?: Exclude<AlertEvent, 'recovery'>; detail: string; success?: string },
  send: Notify = notifyFeishu,
): Promise<NotificationState> {
  const alerts = task.policy?.alerts
  const event = outcome.problem ?? 'recovery'
  const incident = outcome.problem && alerts ? event + ':' + outcome.detail : undefined
  const result: NotificationState = { incident, notificationFailed: undefined }
  if (alerts && alerts.events.includes(event) && (outcome.problem
    ? alerts.repeat || task.incident !== incident : !!task.incident)) {
    try {
      await send(alerts.chatId, [labels[event], outcome.title, outcome.detail].filter(Boolean).join(' · '))
    } catch {
      result.notificationFailed = true
      result.incident = outcome.problem ? 'unsent' : task.incident
    }
  }
  if (!outcome.problem && outcome.success && task.policy?.reportChatId && !task.policy.scriptReports) {
    try {
      await send(task.policy.reportChatId, outcome.success + ' · ' + outcome.title)
    } catch {
      result.notificationFailed = true
    }
  }
  return result
}
