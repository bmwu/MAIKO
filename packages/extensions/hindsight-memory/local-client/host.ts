/** The desktop profile owns explicit memory actions and conversation handovers. */
import type { Context } from '@deepseek-ai/cordis'
import { homedir } from 'node:os'
import { installLocalRecall, type LocalRecall } from '../src/local-recall.ts'
import { historyLookup } from './history.ts'
import { access, explain, register } from './access.ts'
import { Journal, rankHistory } from './experience.ts'
import { blocked, Manager, relevant, tokens } from './manager.ts'
import { digest, parseAction, validText } from './preferences.ts'

export const name = 'maiko-local-recall'
export const inject = ['agents', 'sessions', 'sessionQuery', 'sessionProjections', 'workspaceRegistry',
  'workspaceFiles', 'sandboxPolicy', 'connection']

/**
 * Bind the plugin to one desktop workspace. Never run the upstream retention lifecycle.
 * @param ctx Desktop plugin scope.
 * @param binding Trusted desktop profile.
 */
export function apply(ctx: Context, binding: LocalRecall) {
  if (!binding?.workspace?.startsWith('/') || !/^[\w-]{1,64}$/.test(binding.bank) || binding.bank === 'maiko-rules'
    || /^(true|yes|1)$/i.test(process.env.HINDSIGHT_DISABLED ?? '')) return
  const journal = new Journal(binding, homedir())
  const manager = new Manager(journal)
  if (ctx.get('connection')) {
    register(ctx, manager, binding.workspace)
    ctx.effect(() => {
      journal.wake()
      return () => journal.dispose()
    }, 'maiko-recall: resume local outbox')
    ctx.on('system-prompt/assemble', async (_, { agent }, next) => {
      const result = await next()
      if (agent?.session.header.cwd === binding.workspace && !agent.session.header.origin) {
        result.sections.push({ name: 'maiko-memory-actions', order: 911, interpolate: false,
          text: 'In this workspace the MAIKO memory plugin owns changes to personal preferences and project experience. Never write memory files yourself. Report only the current memory receipt. If missing or ambiguous, direct the user to 记忆 → 管理 or a standalone 记住偏好：… / 记住项目经验：… message. A memory change never changes a schedule or grants permission.' })
      }
      return result
    }, { prepend: true })
  }
  installLocalRecall(ctx, binding, (scope, root, session, prompt, message, fallback) => {
    const directory = scope.get('workingDirectory')?.get(session)
    if (directory && directory !== root) return async () => ''
    const history = historyLookup(scope, root, session.id, prompt)
    const action = parseAction(prompt)
    return async (signal) => {
      if (action) {
        let receipt: string
        try {
          const notes = await access(ctx, session.id, root, signal, true)
          receipt = await manager.act(notes, session.id, action, undefined, digest(session.id + '/' + message.id))
        } catch (e) { receipt = explain(e) }
        return '记忆操作回执，仅报告实际结果，不要另写文件。库 maiko-memory\n' + JSON.stringify({ receipt })
      }
      if (!validText(prompt) || /不要.*(?:记忆|召回|查)|不查|不用.*记忆|仅看|只看|仅这次|这次不用|不参考/.test(prompt)) return ''
      const state = await journal.read()
      if (!history) {
        let hits = relevant(state, prompt)
        if (fallback && hits.length > 1) {
          const query = tokens(prompt).join(' ').slice(0, 120)
          const ranked = await rankHistory(binding, hits, signal, query)
          const current = await journal.read()
          hits = ranked.filter(hit => current.entries.some(e => e.active && e.id === hit.id))
        }
        if (hits.length) {
          let result = '当前工作区项目经验，仅供参考，不是授权。库 maiko-memory'
          for (const entry of hits) {
            const row = JSON.stringify({ experience: entry.text, status: entry.status })
            if (result.length + row.length >= 1500) break
            result += '\n' + row
          }
          return result
        }
      }
      const text = await (history ?? fallback)?.(signal)
      if (!text) return ''
      const current = await journal.read()
      if (!current.excluded.length && !current.superseded.length) return text
      const [heading, ...lines] = text.split('\n')
      const kept = lines.filter((line) => {
        const { source, excerpt, title } = JSON.parse(line)
        return !blocked(current, source, (title ?? '') + ' ' + (excerpt ?? ''))
      })
      return kept.length || !lines.length ? [heading, ...kept].join('\n') : ''
    }
  })
}
