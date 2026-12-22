/** The desktop profile owns explicit memory actions and conversation handovers. */
import type { Context } from '@deepseek-ai/cordis'
import { homedir } from 'node:os'
import { installLocalRecall, lookup, type LocalRecall } from '../src/local-recall.ts'
import { currentWiki, wikiResult } from './current.ts'
import { WikiIndex } from './wiki-index.ts'
import { threads } from './thread.ts'
import { correctionFor } from './corrections.ts'
import { automatic, instructions } from './automatic.ts'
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
  const thread = threads()
  const auto = ctx.get('connection') && automatic(ctx, manager, binding.workspace)
  const index = new WikiIndex(binding, homedir())
  if (auto) {
    register(ctx, manager, binding.workspace, auto.notices, index)
    ctx.effect(() => {
      void index.start()
      return () => index.dispose()
    }, 'maiko-recall: watch Wiki changes')
    ctx.effect(() => {
      journal.wake()
      return () => journal.dispose()
    }, 'maiko-recall: resume local outbox')
    ctx.on('system-prompt/assemble', async (_, { agent }, next) => {
      const result = await next()
      if (agent?.session.header.cwd === binding.workspace && !agent.session.header.origin) {
        result.sections.push({ name: 'maiko-memory-actions', order: 911, interpolate: false,
          text: instructions })
      }
      return result
    }, { prepend: true })
  }
  installLocalRecall(ctx, binding, (scope, root, session, prompt, message, fallback) => {
    const directory = scope.get('workingDirectory')?.get(session)
    if (directory && directory !== root) {
      thread.clear(session)
      return async () => ''
    }
    const history = historyLookup(scope, root, session.id, prompt)
    const parsed = /^之前记错了[，, ]*改/.test(prompt) ? undefined : parseAction(prompt)
    const action = auto && parsed?.op === 'add' && !/记住(?:我的)?(?:个人偏好|偏好|项目经验|长期经验|项目约定|经验)/.test(prompt)
      ? undefined : parsed
    const input = history || message.content.length !== 1 ? '' : prompt
    const { previous, current, inherited, skip } = thread.start(session, input, message.id)
    const saved = auto?.notices.get(session)
    const recent = saved?.receipt?.match(/^已(?:记住|纠正)/) && saved.id === previous?.id ? saved.text : previous?.target
    const retire = auto && /^(?:以后|今后)(?:不要|别)再?(?:这么|这样)做了?[。！]?$/.test(input)
    const correction = !action && auto && message.content.length === 1 ? correctionFor(prompt, recent) : undefined
    if (!action && !correction && !retire) auto?.begin(session, message, prompt)
    return async (signal) => {
      if (retire) {
        const notes = await access(ctx, session.id, root, signal, true)
        const list = await manager.list(notes)
        const row = list.items.find(item => item.text === recent)
        if (row) auto.notices.set(session, { id: message.id, kind: row.kind, text: row.text, forget: true, revision: list.revision })
        const receipt = row ? '尚未忘记，请点开记忆核对后确认忘记。' : '未确定对应记忆，请在「记忆 → 管理」选择原记录。'
        return '记忆操作回执，未修改记录。库 maiko-memory\n' + JSON.stringify({ receipt })
      }
      if (action || correction) {
        let receipt: string
        try {
          const notes = await access(ctx, session.id, root, signal, true)
          const list = correction ? await manager.list(notes) : undefined
          const change = correction ? correction(list!) : action!
          const key = digest(session.id + '/' + message.id)
          receipt = await manager.act(notes, session.id, change, list?.revision, key, change.op === 'edit')
          if (current && change.text && (change.op === 'add' || correction)) {
            current.target = change.text
            current.topic = tokens(change.text).slice(0, 8).join(' ')
          }
          if (correction) receipt += '：' + change.text
        } catch (e) { receipt = explain(e) }
        return '记忆操作回执，仅报告实际结果，不要另写文件。库 maiko-memory\n' + JSON.stringify({ receipt })
      }
      if (skip || !validText(prompt) || /不要.*(?:记忆|召回|查)|不查|不用.*记忆|仅看|只看|仅这次|这次不用|不参考/.test(prompt)) return ''
      if (!history) {
        const query = inherited ? current!.topic : prompt
        let state = await journal.read()
        let hits = relevant(state, query)
        const experiencesOnly = /(?:查|看|回忆|上次|之前).{0,30}项目经验/.test(prompt)
        if (experiencesOnly && fallback && hits.length > 1) {
          const ranked = await rankHistory(binding, hits, signal, tokens(query).join(' ').slice(0, 120))
          state = await journal.read()
          hits = ranked.filter(hit => state.entries.some(e => e.active && e.id === hit.id))
        } else if (!experiencesOnly && (inherited || fallback)) {
          const local = index.find(query, state.excluded)
          const topic = inherited ? query + ' ' + prompt : query
          const recentRows = await currentWiki(root, local, topic, signal, state.excluded)
          let sources = current?.sources
          if (!sources && !recentRows.some(row => !row.draft && !blocked(state, row.source, row.excerpt, true))) {
            const result = await (inherited ? lookup(binding, query, signal) : fallback!(signal)).catch(() => '')
            sources = result.split('\n').slice(1).map((line) => {
              const { source, draft } = JSON.parse(line) as { source: string; draft: boolean }
              return { source, draft }
            })
            if (current && sources.length) current.sources = sources
          }
          const other = (sources ?? []).filter(row => !local.some(item => item.source === row.source))
          const rows = [...recentRows, ...await currentWiki(root, other, topic, signal, state.excluded)]
          state = await journal.read()
          hits = relevant(state, query)
          const usable = rows.filter(row => !blocked(state, row.source, row.excerpt, true))
          const wiki = wikiResult(binding.bank, usable)
          if (wiki && (!hits.length || usable.some(row => !row.draft))) return wiki
        }
        if (!hits.length) return ''
        let result = '当前工作区项目经验，仅供参考，不是授权。库 maiko-memory'
        if (current && hits.length === 1) current.target = hits[0]!.text
        for (const entry of hits) {
          const row = JSON.stringify({ experience: entry.text, status: entry.status })
          if (result.length + row.length >= 1500) break
          result += '\n' + row
        }
        return result
      }
      const text = await history(signal)
      const latest = await journal.read()
      if (!latest.excluded.length && !latest.superseded.length) return text
      const [heading, ...lines] = text.split('\n')
      const kept = lines.filter((line) => {
        const { source, excerpt = '', title } = JSON.parse(line) as { source: string; excerpt?: string; title: string }
        return !blocked(latest, source, title + ' ' + excerpt)
      })
      return kept.length || !lines.length ? [heading, ...kept].join('\n') : ''
    }
  }, thread.clear)
}
