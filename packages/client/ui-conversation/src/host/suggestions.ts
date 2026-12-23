/** Optional continuation of the current answer, never a second inference. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { NEXT_PATH, safeSuggestion } from '../suggestions.ts'

const tag = '<maiko-next>'
const closeTag = '</maiko-next>'
const instructions = [
  'When one useful follow-up is clear, append a separate final line <maiko-next>suggested user message</maiko-next> BEFORE any maiko-memory line.',
  'Write a ready-to-send instruction in the user’s voice and language (10–40 Chinese characters).',
  'Name the action, its target and a concrete result. Never ask a question or offer to help. Do not execute the suggestion.',
  'For a diagnosed bug, suggest fixing and verifying it. After edits, suggest a concrete check.',
  'For alternatives, request a comparison and implementation steps without choosing on the user’s behalf.',
  'Omit for exact-format requests, completed topics, uncertain or deferred actions, secrets, approvals, deletion, publishing or external sends.',
].join(' ')

interface Turn {
  turn: number
  human?: string
  candidate?: string
  answer?: string
  end?: number
}

// Reserve only a line-start marker. Never stream a partial delimiter into the transcript.
function boundary(text: string, start: boolean) {
  if (start && text.startsWith(tag)) return 0
  const index = text.indexOf('\n' + tag)
  return index < 0 ? -1 : index + 1
}

async function* filter(stream: AsyncIterable<StreamChunk>, turn: Turn | undefined): AsyncGenerator<StreamChunk> {
  const parts = new Map<number, string | null>()
  let candidate: string | undefined
  let invalid = false
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') {
      const old = parts.get(chunk.index)
      if (old === tag) continue
      const text = (old ?? '') + chunk.text
      const cut = boundary(text, old !== null)
      if (cut >= 0) {
        parts.set(chunk.index, tag)
        if (cut) yield { ...chunk, text: text.slice(0, cut) }
      } else {
        const line = text.lastIndexOf('\n') + 1
        const tail = text.slice(line)
        const hold = (line > 0 || old !== null) && tag.startsWith(tail)
        parts.set(chunk.index, hold ? tail : null)
        if (!hold || line) yield { ...chunk, text: hold ? text.slice(0, line) : text }
      }
      continue
    }
    if (chunk.type === 'block-end' && chunk.block.type === 'text') {
      const text = chunk.block.text
      const first = boundary(text, true)
      const tail = parts.get(chunk.index)
      parts.delete(chunk.index)
      if (candidate) invalid = true
      if (first >= 0) {
        // A quoted example can contain the delimiter. Restore any buffered prose
        // before the final marker, or all of it if ordinary text follows it.
        const cut = text.lastIndexOf('\n' + tag) + 1
        const end = text.indexOf(closeTag, cut)
        const literal = end >= 0 && text.slice(end + closeTag.length).trim() !== ''
        const visible = literal ? text : text.slice(0, cut)
        if (tail === tag && visible.length > first) {
          yield { type: 'text-delta', index: chunk.index, text: visible.slice(first) }
        }
        if (literal) {
          yield chunk
          continue
        }
        const match = /^<maiko-next>([^<>\r\n]{1,160})<\/maiko-next>$/.exec(text.slice(cut).trim())
        if (!visible.trim() || !match || !safeSuggestion(match[1])) invalid = true
        else candidate = match[1].trim()
        yield { ...chunk, block: { ...chunk.block, text: visible } }
        continue
      }
      if (tail && tail !== tag) yield { type: 'text-delta', index: chunk.index, text: tail }
    }
    if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') invalid = true
    if (turn && !invalid && candidate && chunk.type === 'finish' && chunk.reason.kind === 'stop') turn.candidate = candidate
    yield chunk
  }
}

/** Bind suggestions to the live session, the settled assistant id and the successful turn end. */
export function registerSuggestions(ctx: Context, enabled: () => boolean): void {
  const turns = new WeakMap<Session, Turn>()
  ctx.on('system-prompt/assemble', async (_, { agent }, next) => {
    const result = await next()
    if (enabled() && agent && !agent.session.header.origin) {
      result.sections.push({ name: 'maiko-next-message', order: 912, interpolate: false, text: instructions })
    }
    return result
  }, { prepend: true })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      turns.delete(session)
      if (enabled() && !session.header.origin) turns.set(session, { turn: event.data.turn })
      return
    }
    const turn = turns.get(session)
    if (!turn) return
    if (event.type === 'user/message' && event.data.source.kind === 'user') {
      turn.human = event.data.id
      delete turn.candidate
      delete turn.answer
    } else if (event.type === 'assistant/message' && !event.data.interrupted && turn.candidate) {
      turn.answer = event.data.message.id
    } else if (event.type === 'turn/end') {
      if (turn.turn === event.data.turn && event.data.reason.kind === 'completed' && turn.answer && enabled()) turn.end = event.seq
      else turns.delete(session)
    }
  })
  // Wrap the memory filter: its terminal line is consumed before our penultimate line.
  ctx.on('llm/stream', (options: GenerateOptions<string>, next) => {
    const session = options.sessionId && !options.purpose && ctx.sessions.get(options.sessionId)
    if (!session || session.header.origin) return next()
    const turn = turns.get(session)
    if (turn) {
      delete turn.candidate
      delete turn.answer
    }
    const user = options.messages.findLast(m => m.role === 'user' && m.source?.kind === 'user')
    return filter(next(), enabled() && user && user.id === turn?.human ? turn : undefined)
  }, { prepend: true, global: true })
  ctx.effect(() => ctx.connection.fetch.register({
    path: NEXT_PATH, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'Cache-Control': 'no-store' }
      const empty = () => new Response(null, { status: 204, headers })
      if (!enabled() || request.headers.get('content-type') !== 'application/json'
        || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return empty()
      const body = await request.text()
      if (body.length > 1024) return empty()
      let data: unknown
      try { data = JSON.parse(body) } catch { return empty() }
      if (!data || typeof data !== 'object' || !('sessionId' in data) || typeof data.sessionId !== 'string'
        || !('answer' in data) || !('end' in data)) return empty()
      const session = ctx.sessions.get(data.sessionId as SessionId)
      const turn = session && turns.get(session)
      if (!turn?.candidate || turn.end === undefined || data.end !== turn.end || data.answer !== turn.answer) return empty()
      return Response.json({ text: turn.candidate }, { headers })
    },
  }), 'conversation: latest next-message suggestion')
}
