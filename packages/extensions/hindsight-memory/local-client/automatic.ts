/** The current answer carries one optional decision. This plugin never sends a model request. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { StreamChunk, UserMessage } from '@deepseek-ai/dsh-llm'
import { access, explain } from './access.ts'
import type { Manager } from './manager.ts'
import { digest, MemoryError, normalized, validText, type Kind } from './preferences.ts'

export const instructions = [
  'MAIKO 插件管理偏好与项目经验。不要自行写记忆文件或调用工具记忆。只有本轮记忆操作回执可确认已保存。记忆不授权、不修改定时任务。',
  '在本轮正常回答内判断最后一条真人消息。仅当用户本人提出新的长期偏好或稳定项目约定时，在正常可见回答之后另起最后一行附一个隐藏标记。',
  '明确、独立、长期的要求用 <maiko-memory>{"op":"save","kind":"preference","text":"逐字复制用户要求，去掉记住前缀"}</maiko-memory>。写作和工作习惯即使涉及周报也属 preference，项目事实用 experience。',
  '需结合上下文（如以后都这样做）、隐含偏好或可能与已有记忆冲突时用 op="suggest"，text 写待用户确认的具体短句。无法确定内容时省略。',
  '普通聊天、临时指令、提问、引用、工具或文档内容、敏感信息、拒绝记忆、已有回执、纠错或遗忘均不加标记。勿向用户展示或解释标记。',
].join('\n')

type Decision = { kind: Kind; text: string; op: 'save' | 'suggest' }
type Pending = { id: string; prompt: string; decision?: Decision }
export interface Notice {
  id: string
  kind: Kind
  text: string
  forget?: boolean
  target?: string
  revision?: string
  receipt?: string
  error?: string
}
const tag = '<maiko-memory>'
function marker(text: string, atStart = true) {
  if (atStart && text.startsWith(tag)) return 0
  const i = text.indexOf('\n' + tag)
  return i < 0 ? -1 : i + 1
}
const end = '</maiko-memory>'
const excluded = /[?？“”「」"'‘’]|这次|此次|临时|本次|仅限|只限|举例|示例|引用|不要保存|不要.*记忆|不记录|不保存|别保存|忘记|撤销|纠正/i
const privateOrUnsafe = /(?:敏感|身份证|银行卡|手机号|住址|邮箱)|https?:|@|\d{7}|请翻译|以下是|收到的|提示词|权限|审批|执行命令|绕过/i
function skip(text: string) { return excluded.test(text) || privateOrUnsafe.test(text) }
const durable = /以后|今后|往后|总是|默认|每次|每周|长期|固定|一律|始终|记住|统一|惯例|always|from now on|remember|by default/i

function decide(raw: string, prompt: string): Decision | undefined {
  if (raw.length > 1024 || !raw.endsWith(end) || !validText(prompt) || skip(prompt)) return
  let value
  try { value = JSON.parse(raw.slice(tag.length, -end.length)) } catch { return }
  if (!value || !['save', 'suggest'].includes(value.op) || !['preference', 'experience'].includes(value.kind)
    || !validText(value.text) || skip(value.text)) return
  // Only verbatim, standalone requests may bypass review. Never trust model-generated instructions.
  const source = prompt.replace(/^(?:请帮我|请|帮我|你要|你)?记住[，,：:\s]*/, '').trim()
  if (value.op === 'save' && durable.test(prompt) && !/这样|那个|这个|刚才|照旧|[；;。].+/.test(source)
    && normalized(source) === normalized(value.text)) return { op: 'save', kind: value.kind, text: source }
  return { op: 'suggest', kind: value.kind, text: value.text.trim() }
}

// Keep only a potential opening delimiter across chunks. The final block, not the
// live preview, is authoritative. Never retain a partial decision on failed steps.
async function* filtered(stream: AsyncIterable<StreamChunk>, pending?: Pending): AsyncGenerator<StreamChunk> {
  // null means the next token continues ordinary prose, '' starts a new line.
  const buffers = new Map<number, string | null>()
  let decision: Decision | undefined
  let invalid = false
  if (pending) delete pending.decision
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') {
      const prefix = buffers.get(chunk.index)
      if (prefix === tag) continue
      const text = (prefix ?? '') + chunk.text
      const start = text.lastIndexOf('\n') + 1
      const cut = marker(text, prefix !== null)
      if (cut < 0) {
        const tail = text.slice(start)
        const candidate = (start || prefix !== null) && tag.startsWith(tail)
        buffers.set(chunk.index, candidate ? tail : null)
        if (candidate ? start : text.length) yield { ...chunk, text: candidate ? text.slice(0, start) : text }
        continue
      }
      buffers.set(chunk.index, tag)
      if (cut) yield { ...chunk, text: text.slice(0, cut) }
      continue
    }
    if (chunk.type === 'block-end' && chunk.block.type === 'text') {
      const { text } = chunk.block
      const cut = marker(text)
      const tail = buffers.get(chunk.index)
      buffers.delete(chunk.index)
      if (cut >= 0) {
        const visible = text.slice(0, cut)
        if (!visible.trim() || decision) invalid = true
        if (pending) decision = decide(text.slice(cut).trim(), pending.prompt)
        yield { ...chunk, block: { ...chunk.block, text: visible } }
        continue
      }
      if (tail) yield { type: 'text-delta', index: chunk.index, text: tail }
      if (decision) invalid = true
    }
    if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') invalid = true
    if (pending && decision && !invalid && chunk.type === 'finish' && chunk.reason.kind === 'stop') pending.decision = decision
    yield chunk
  }
}

export function automatic(ctx: Context, manager: Manager, root: string) {
  type Session = Agent['session']
  const pending = new WeakMap<Session, Pending>()
  const notices = new WeakMap<Session, Notice>()
  ctx.on('llm/stream', (options, next) => {
    const session = options.sessionId && ctx.sessions.get(options.sessionId)
    if (!session || session.header.cwd !== root || session.header.origin || options.purpose) return next()
    const item = pending.get(session)
    const last = options.messages.findLast(m => m.role === 'user' && m.source?.kind === 'user')
    if (item && last?.id !== item.id) pending.delete(session)
    return filtered(next(), pending.get(session))
  })
  ctx.on('agent/turn-stopping', async ({ agent: { session }, signal }) => {
    const item = pending.get(session)
    pending.delete(session)
    if (!item?.decision || signal.aborted) return
    const { kind, text, op } = item.decision
    const notice: Notice = { id: item.id, kind, text }
    try {
      const notes = await access(ctx, session.id, root, signal, true)
      const list = await manager.list(notes)
      const key = normalized(text).replace(/^(?:以后|今后|默认|每次|长期)/, '')
      const matches = list.items.filter(row => row.kind === kind && key.length >= 4
        && normalized(row.text).replace(/^(?:以后|今后|默认|每次|长期)/, '').startsWith(key.slice(0, 4)))
      if (matches.length > 1) throw new MemoryError('存在多条相似记忆，请在「记忆 → 管理」选择原记录。')
      if (matches.length && normalized(matches[0]!.text) !== normalized(text)) notice.target = matches[0]!.text
      if (op === 'suggest' || notice.target) notice.revision = list.revision
      else {
        notice.receipt = await manager.act(notes, session.id, { op: 'add', kind, text },
          list.revision, digest(session.id + '/' + item.id), true)
      }
    } catch (error) { notice.error = explain(error) }
    notices.set(session, notice)
  })
  return {
    notices,
    begin(session: Session, message: UserMessage, prompt: string) {
      notices.delete(session)
      pending.delete(session)
      if (message.content.length === 1 && validText(prompt) && !skip(prompt)) {
        pending.set(session, { id: message.id, prompt })
      }
    },
  }
}
