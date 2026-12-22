/** Durable local outbox. Every revision owns exactly one document, never a Wiki document. */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalRecall } from '../src/local-recall.ts'
import { digest, MemoryError, validText, type Kind } from './preferences.ts'

export interface Experience {
  id: string
  text: string
  active: boolean
  status: 'local' | 'queued' | 'pending' | 'saved' | 'failed' | 'retired'
  attempts: number
  next: number
  operation: string
  started?: number
  attempted?: boolean
  verified?: boolean
  submitted: boolean
  reason?: string
}
export interface Change {
  kind: Kind | 'source'
  before: string
  after: string
  at: number
  session: string
  localOnly?: boolean
  version?: string
}
interface State {
  entries: Experience[]
  superseded: string[]
  excluded: string[]
  changes: Change[]
  seen: string[]
}
export function experience(text: string, localOnly = false): Experience {
  return { text, id: randomUUID(), active: true, status: localOnly ? 'local' : 'queued', attempts: 0, next: 0, operation: randomUUID(), submitted: false }
}

interface Unit { id: string; document_id: string; tags: string[]; fact_type: string; state: string }
interface Reply { success?: boolean; operation_id?: string; status?: string; items?: Unit[]; total?: number; state?: string }
async function sync(binding: LocalRecall, item: Experience, signal: AbortSignal) {
  const workspace = 'workspace:' + digest(binding.workspace).slice(0, 24)
  const tag = 'maiko-experience'
  if (!/^[a-f0-9-]{36}$/.test(item.id) || !validText(item.text)) throw new MemoryError('记录无效')
  const doc = 'maiko-experience-' + item.id
  async function request(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<Reply> {
    const result = await fetch('http://127.0.0.1:8888/v1/default/banks/' + binding.bank + path, {
      method, redirect: 'error', signal, headers: { 'Content-Type': 'application/json' },
      ...body && { body: JSON.stringify(body) },
    })
    if (!result.ok) throw new MemoryError('HTTP ' + result.status)
    return await result.json() as Reply
  }
  // A superseded operation with a lost acknowledgement may be polled, never resubmitted.
  if (!item.submitted && item.active) {
    const ack = await request('/memories', { async: true, operation_id: item.operation, items: [{
      content: item.text, document_id: doc, update_mode: 'replace', tags: [tag, workspace],
      metadata: { origin: tag, revision: item.id },
    }] })
    if (!ack.success || ack.operation_id !== item.operation) throw new MemoryError('未确认写入请求')
    return 'pending'
  }
  const status = item.verified ? 'completed' : (await request('/operations/' + encodeURIComponent(item.operation))).status
  if (['pending', 'processing', 'running', 'queued'].includes(status ?? '')) return 'pending'
  if (status !== 'completed') throw new MemoryError('提取失败')
  const units = await request('/memories/list?document_id=' + doc + '&limit=100')
  if (!units.items || units.total !== units.items.length) throw new MemoryError('无法核对事实')
  const facts = units.items.filter(row => row.fact_type === 'world' || row.fact_type === 'experience')
  for (const fact of facts) {
    if (fact.document_id !== doc || !fact.tags.includes(tag) || !fact.tags.includes(workspace)
      || !/^[a-f0-9-]{36}$/.test(fact.id) || fact.state !== 'valid') throw new MemoryError('事实来源不符')
  }
  if (item.active) {
    if (!facts.length) throw new MemoryError('未提取到事实')
    return 'saved'
  }
  for (const fact of facts) {
    const reply = await request('/memories/' + fact.id, { state: 'invalidated', reason: 'maiko: superseded or forgotten' }, 'PATCH')
    if (reply.state !== 'invalidated') throw new MemoryError('失效操作未确认')
  }
  return 'retired'
}

/** One queue per desktop plugin instance. Remote I/O never holds the preference write lock. */
export class Journal {
  private chain: Promise<unknown> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout> | undefined
  private running = false
  private stop = new AbortController()
  private file: string
  private directory: string
  constructor(private binding: LocalRecall, home: string) {
    this.directory = join(home, '.maiko', 'recall')
    this.file = join(this.directory, digest(JSON.stringify([binding.workspace, binding.bank])) + '.json')
  }
  async read(): Promise<State> {
    try {
      if (await realpath(this.file) !== this.file) throw new MemoryError('记忆路径无效')
      return { superseded: [], ...JSON.parse(await readFile(this.file, 'utf8')) } as State
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      return { entries: [], superseded: [], excluded: [], changes: [], seen: [] }
    }
  }
  async update<T>(fn: (state: State) => Promise<T>) {
    const task = this.chain.then(async () => {
      const state = await this.read()
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      if (await realpath(this.directory) !== this.directory) throw new MemoryError('记忆路径无效')
      const result = await fn(state)
      const tmp = this.file + '.' + randomUUID()
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' })
      await rename(tmp, this.file)
      return result
    })
    this.chain = task.catch(() => undefined)
    return task
  }
  async dispose() {
    this.stop.abort()
    clearTimeout(this.timer)
    // An atomic rename may already be in flight while the profile is closing.
    await this.chain
  }
  wake(delay = 0) {
    if (this.running || this.stop.signal.aborted) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.drain().catch(() => this.wake(30000)) }, delay)
    this.timer.unref()
  }
  async drain() {
    if (this.running || this.stop.signal.aborted) return
    this.running = true
    let delay: number | undefined
    try {
      const jobs = (await this.read()).entries.filter(x => x.status === 'queued' || x.status === 'pending').sort((a, b) => a.next - b.next)
      const job = jobs[0]
      if (!job || this.stop.signal.aborted) return
      if (job.next > Date.now()) { delay = job.next - Date.now(); return }
      if (!job.attempted && !job.submitted) {
        const allowed = await this.update(async (state) => {
          const item = state.entries.find(row => row.id === job.id)!
          if (!item.active) { item.status = 'retired'; return false }
          item.attempted = true
          return true
        })
        if (!allowed) { delay = 0; return }
      }
      const signal = AbortSignal.any([this.stop.signal, AbortSignal.timeout(10000)])
      let reason = ''
      const result = await sync(this.binding, job, signal).catch((e: unknown) => {
        reason = e instanceof MemoryError ? e.message : '连接失败或超时'
        return 'failed' as const
      })
      if (this.stop.signal.aborted) return
      await this.update(async (state) => {
        const entry = state.entries.find(row => row.id === job.id)!
        if (result === 'failed') {
          entry.attempts++
          entry.reason = reason
          entry.status = entry.attempts >= 3 ? 'failed' : job.status
          entry.next = Date.now() + (entry.attempts === 1 ? 5000 : 30000)
        } else {
          if (result === 'saved') entry.verified = true
          entry.submitted = true
          entry.attempts = 0
          delete entry.reason
          entry.status = result === 'saved' && !entry.active ? 'pending' : result
          entry.started ??= Date.now()
          const elapsed = Date.now() - entry.started
          if (result === 'pending' && elapsed > 900000) {
            entry.status = 'failed'
            entry.reason = '处理超时'
          }
          entry.next = Date.now() + (elapsed > 30000 ? 30000 : 2000)
        }
      })
      delay = 0
    } finally {
      this.running = false
      if (delay !== undefined) this.wake(delay)
    }
  }
}

/**
 * Rank approved revisions on explicit history queries. Never return server text or derived observations.
 * @param binding Active workspace and bank.
 * @param hits Locally matched, permitted versions.
 * @param signal Current recall deadline.
 * @param topic User's search terms.
 */
export async function rankHistory(binding: LocalRecall, hits: Experience[], signal: AbortSignal, topic: string) {
  const workspace = 'workspace:' + digest(binding.workspace).slice(0, 24)
  try {
    const response = await fetch('http://127.0.0.1:8888/v1/default/banks/' + binding.bank + '/memories/recall', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(1100)]),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: topic, tags: ['maiko-experience', workspace], tags_match: 'all_strict',
        types: ['world', 'experience'], budget: 'low', max_tokens: 600 }),
    })
    if (!response.ok) return hits
    const { results } = await response.json() as { results: Array<{ document_id: string }> }
    const ids = results.map(row => row.document_id)
    const rank = (row: Experience) => {
      const index = ids.indexOf('maiko-experience-' + row.id)
      return index < 0 ? ids.length : index
    }
    return [...hits].sort((a, b) => rank(a) - rank(b))
  } catch { return hits }
}
