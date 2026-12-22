import type { SessionEventSource } from '../../../api/session-controller/src/client/contract/events.ts'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '../src/local-recall.ts'

interface Conversation {
  code: string
  title: string
  time: string
  missing: boolean
  personal: boolean
}
interface Recall {
  bank: string
  items: Array<{ source: string; excerpt: string; draft: boolean; receipt?: boolean; experience?: boolean; conversation?: Conversation }>
  elapsedMs: number | undefined
  chars: number
}

// Read only messages that actually reached the Session. Never infer a recall from user text.
function decode(data: UserMessage): Recall | undefined {
  if (data.source?.kind !== 'plugin:hindsight' || data.source.form !== 'recall') return
  const text = data.content.find(block => block.type === 'text')?.text
  if (!text) return
  const [heading = '', ...lines] = text.split('\n')
  const bank = heading.match(/库 ([\w-]{1,64})$/)?.[1]
  if (!bank) return
  const items: Recall['items'] = []
  for (const line of lines) {
    try {
      const row = JSON.parse(line) as Record<string, unknown>
      const { source, excerpt, draft, receipt, experience, title, code, time, missing, personal } = row
      if (bank === 'maiko-memory' && typeof receipt === 'string') {
        items.push({ source: '', receipt: true, excerpt: receipt, draft: false })
        continue
      }
      if (bank === 'maiko-memory' && typeof experience === 'string') {
        items.push({ source: '', experience: true, excerpt: experience, draft: false })
        continue
      }
      if (bank === 'session-history' && typeof code === 'string' && /^(?:MK|CX|CL|CC)-[0-9A-F]{10}$/.test(code)
        && typeof source === 'string' && typeof title === 'string' && typeof time === 'string' && Number.isFinite(Date.parse(time))) {
        items.push({ source, draft: false, excerpt: typeof excerpt === 'string' ? excerpt : '',
          conversation: { title, code, time, missing: missing === true, personal: personal === true } })
        continue
      }
      if (typeof source !== 'string' || !/^(工作|生活)\/.+\.md$/.test(source)
        || /[\\\r\n\0]|\/\.|\/\//.test(source) || typeof excerpt !== 'string' || !excerpt.trim()) continue
      items.push({ source, excerpt, draft: draft === true })
    } catch { /* Skip a damaged record without discarding the others. */ }
  }
  if (!items.length && bank !== 'session-history') return
  const ms = data.source.elapsedMs
  const elapsedMs = ms !== undefined && Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined
  return { bank, items, chars: Array.from(text).length, elapsedMs }
}

// One shared snapshot per connected Session. Process the append delta only, so a
// streaming response does not scan history for every chunk or every footer.
/**
 * Derive the per-answer memory view from the current Session's event window.
 * @param source - live history for a single bound Session.
 * @returns a read-only observable for the assistant action slot.
 */
export function turnMemories(source: SessionEventSource) {
  let revision = -2
  let records = new Map<string, Recall>()
  let turn: number | undefined
  let memory: Recall | undefined
  let human: string | undefined
  let answer: string | undefined
  let last: { human: string; answer: string } | undefined
  function getSnapshot() {
    const view = source.getSnapshot()
    if (revision === view.revision) return records
    const change = view.change
    const reset = revision + 1 !== view.revision || change.kind === 'replace' || change.kind === 'prepend'
    if (reset) {
      records = new Map()
      last = human = answer = undefined
      turn = undefined
      memory = undefined
    }
    const entries = reset ? view.entries : change.kind === 'append' ? change.entries : change.entry ? [change.entry] : []
    let updated = records
    for (const { event: { type, data } } of entries) {
      if (type === 'turn/start' || type === 'turn/end') {
        last = type === 'turn/end' && human && answer ? { human, answer } : undefined
        human = answer = undefined
        turn = type === 'turn/start' ? data.turn : undefined
        memory = undefined
      } else if (type === 'user/message' && turn !== undefined) {
        if (data.source?.kind === 'user') human = data.id
        const next = decode(data)
        if (next) {
          if (memory) {
            next.items = memory.items.concat(next.items)
            next.chars += memory.chars
            next.elapsedMs = memory.elapsedMs === undefined || next.elapsedMs === undefined
              ? undefined : memory.elapsedMs + next.elapsedMs
          }
          memory = next
        }
      } else if (type === 'assistant/message' && data.turn === turn) {
        answer = data.message.id
        if (!memory) continue
        if (records === updated && !reset) updated = new Map(records)
        updated.set(data.message.id, memory)
      }
    }
    revision = view.revision
    records = updated
    return records
  }
  const subscribe = (callback: () => void) => source.subscribe(callback)
  return { getSnapshot, subscribe, latest: { subscribe, getSnapshot() { getSnapshot(); return last } } }
}
