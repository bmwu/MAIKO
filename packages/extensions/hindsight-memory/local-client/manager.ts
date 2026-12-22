import { randomUUID } from 'node:crypto'
/** Checked mutations shared by explicit user messages and authenticated memory controls. */
import { digest, MemoryError, normalized, preferences, validText, type Action, type Kind } from './preferences.ts'
import { experience, Journal, type Change } from './experience.ts'

export interface Notes {
  read(): Promise<{ raw: string; version: string }>
  write(text: string, version: string): Promise<string>
}
type State = Awaited<ReturnType<Journal['read']>>
const stale = '记忆已变化，请刷新后重新选择。'

function snapshot(state: State, note: Awaited<ReturnType<Notes['read']>>) {
  const rows = preferences(note.raw).items.map(({ text }) => ({ text, kind: 'preference' as const }))
  const active = state.entries.filter(e => e.active).map(({ text, status, id, reason }) =>
    ({ text, status, id, reason, kind: 'experience' as const }))
  const changes = state.changes.slice(-10).reverse().map(({ before, after, at, kind }) => ({ before, after, at, kind }))
  const retired = state.entries.filter(x => !x.active && x.status !== 'retired').map(({ id, status, reason }) => ({ id, status, reason }))
  return {
    items: [...rows, ...active], excluded: state.excluded, changes, retired,
    revision: digest(JSON.stringify([note.version, state.excluded, state.changes, active.map(e => e.id)])),
  }
}

function select(items: ReturnType<typeof snapshot>['items'], target: string, kind?: Kind) {
  const query = normalized(target)
  const pool = items.filter(row => !kind || row.kind === kind)
  const exact = pool.filter(row => normalized(row.text) === query)
  const key = query.replace(/(?:规则|偏好|约定)$/, '')
  const matches = exact.length ? exact : pool.filter(row => key.length >= 2 && normalized(row.text).includes(key))
  if (matches.length !== 1) throw new MemoryError(matches.length
    ? '匹配多条记忆，请在记忆面板选择一条。' : '没找到对应记忆，请在记忆面板核对原文。')
  return matches[0]!
}

function kindOfCompoundPreference(row: { text: string; kind: Kind }, key: string) {
  return row.kind === 'preference' && normalized(row.text) !== normalized(key) && /[。！？；].+/.test(row.text)
}

export class Manager {
  constructor(readonly journal: Journal) {}
  async list(notes: Notes) {
    return snapshot(await this.journal.read(), await notes.read())
  }
  async act(notes: Notes, session: string, action: Action, expected?: string, message?: string, localOnly = false) {
    if (action.kind !== undefined && !['preference', 'experience'].includes(action.kind)) throw new MemoryError('类型无效')
    const receipt = await this.journal.update(async (state) => {
      if (message && state.seen.includes(message)) return '这条请求已处理，没有重复写入。'
      const note = await notes.read()
      const current = snapshot(state, note)
      if (expected !== undefined && expected !== current.revision) throw new MemoryError(stale)
      const { op, target = '', text = '' } = action
      if (op === 'retry') {
        const job = state.entries.find(e => e.id === target && e.status === 'failed')
        if (!job) throw new MemoryError(stale)
        if (job.reason === '提取失败' || job.reason === '未提取到事实') {
          Object.assign(job, { operation: randomUUID(), submitted: false })
        }
        delete job.started
        Object.assign(job, { attempts: 0, next: 0, status: 'queued' })
        return '已安排重试'
      }
      const last = state.changes.at(-1)
      const change: Change = { before: '', after: text.trim(), kind: action.kind ?? 'preference', session, at: Date.now() }
      if (op === 'undo') {
        if (!last || (action.restoreForgotten && last.after)
          || (message && last.session !== session) || (last.version && last.version !== note.version)) {
          throw new MemoryError('没有可直接撤销的操作，请查看最近变更。')
        }
        Object.assign(change, { before: last.after, after: last.before, kind: last.kind, localOnly: last.localOnly })
      } else if (op === 'exclude' || op === 'restore') {
        if (!/^(工作|生活)\/[^\\\r\n]+\.md$/.test(target) || target.includes('/.') || target.length > 260) throw new MemoryError('无效来源')
        Object.assign(change, { kind: 'source', before: op === 'restore' ? target : '', after: op === 'exclude' ? target : '' })
      } else if (op === 'edit' || op === 'forget') {
        const row = select(current.items, target, action.kind)
        change.before = row.text
        change.kind = row.kind
        if (op === 'forget') change.after = ''
        else if (message && normalized(row.text) !== normalized(target) && row.text.includes(target)
          && !normalized(text).includes(normalized(target))) {
          if (row.text.split(target).length !== 2) throw new MemoryError('有多个匹配位置，请在记忆面板编辑。')
          change.after = row.text.replace(target, () => text.trim())
        }
        if (message && kindOfCompoundPreference(row, target)) throw new MemoryError('该条包含多项偏好，请在记忆面板编辑。')
      } else if (op !== 'add') throw new MemoryError('操作无效')
      const { kind, before, after } = change
      if (kind !== 'source') {
        if ((after || op === 'add' || op === 'edit') && !validText(after)) {
          throw new MemoryError('请使用单行、不含敏感信息的记忆。')
        }
        if (after && current.items.some(e => normalized(e.text) === normalized(after))) {
          if (before && normalized(before) !== normalized(after)) throw new MemoryError('目标内容已存在，请核对原记忆。')
          return '已存在相同记忆，没有重复保存。'
        }
      }
      if (kind === 'source') {
        if (before) state.excluded = state.excluded.filter(source => source !== before)
        else if (!state.excluded.includes(after)) state.excluded.push(after)
        else return '已排除该来源'
      } else if (kind === 'preference') {
        const raw = preferences(note.raw).change(before, after)
        change.version = await notes.write(raw, note.version)
      } else {
        if (before) {
          const old = state.entries.find(e => e.active && e.text === before)
          if (!old) throw new MemoryError(stale)
          change.localOnly = old.status === 'local'
          old.active = false
          delete old.started
          old.next = 0
          old.attempts = 0
          old.status = change.localOnly || (old.status === 'queued' && !old.attempted && !old.submitted) ? 'retired' : 'pending'
        }
        if (localOnly) change.localOnly = true
        if (after) state.entries.push(experience(after, change.localOnly))
      }
      if (before && kind !== 'source' && !state.superseded.includes(before)) state.superseded.push(before)
      if (after && kind !== 'source') state.superseded = state.superseded.filter(value => value !== after)
      state.changes = [...state.changes.slice(-49), change]
      if (message) state.seen = [...state.seen.slice(-511), message]
      if (kind === 'source') return after ? '已停止召回这篇文档，原文保留。' : '已恢复文档召回。'
      const verb = op === 'undo' ? '已撤销' : before ? after ? '已纠正' : '已忘记' : '已记住'
      if (change.localOnly) return verb + '项目经验（仅本机）'
      return verb + (kind === 'experience' ? '项目经验（本地已生效，Hindsight 同步中）' : '工作区偏好')
    })
    if (!localOnly || action.op === 'edit') this.journal.wake()
    return receipt
  }
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
export function tokens(value: string) {
  const chunks = [...words.segment(value.toLowerCase())]
  const joined = chunks.flatMap((part, i) => {
    const next = chunks[i + 1]
    return part.isWordLike && part.segment.length === 1 && next?.isWordLike && next.segment.length === 1
      ? [part.segment + next.segment] : []
  })
  return [...new Set([...joined, ...chunks.filter(w => w.isWordLike && w.segment.length >= 2
    && !/^(?:什么|这个|怎么|上次|之前|以后|时间|项目|应该|记住|我们|现在|工作|当前|查询|记忆|经验|多少|那个|如何|设置)$/.test(w.segment)).map(w => w.segment)])]
}

// Only approved local revisions can be returned. Never feed a derived summary or an unverified remote hit back.
export function relevant(state: State, prompt: string) {
  const terms = tokens(prompt)
  const personal = /生活区|个人生活|我的投资|我的持仓|家庭理财/.test(prompt)
  return state.entries.filter(e => e.active && validText(e.text) && (personal || !/家庭|持仓|理财|投资|医疗|生活区/.test(e.text)))
    .map(e => ({ e, hits: terms.filter(word => e.text.toLowerCase().includes(word)) }))
    .filter(({ hits }) => hits.length >= 2 || hits.some(t => t.length >= 3 || /周报|日报/.test(t)))
    .sort((a, b) => b.hits.length - a.hits.length).slice(0, 3).map(({ e }) => e)
}

export function blocked(state: State, source: string, text: string, live = false) {
  if (state.excluded.includes(source)) return true
  const content = normalized(text)
  return state.superseded.some((before) => {
    if (content.includes(normalized(before))) return true
    // Shared topic words alone must not suppress the user's corrected value.
    if (live) return false
    const terms = tokens(before)
    return terms.length >= 2 && terms.filter(t => content.includes(t)).length >= Math.max(2, Math.ceil(terms.length * 0.65))
  })
}
