/** Per-session suggestion cache. A draft only changes visibility, never the cache key. */
import type { SessionEventSource, SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { NEXT_PATH, safeSuggestion } from '../../suggestions.ts'

/** Observable follow-up draft for a single session, or null until one is available. */
export interface SuggestionStore {
  getSnapshot: () => string | null
  subscribe: (listener: () => void) => () => void
  /** Suppress this answer until a newer turn ends. */
  dismiss(): void
}

const bySource = new WeakMap<SessionEventSource, SuggestionStore>()

function isBoundary(entry: SessionEventLikeEntry) {
  return entry.event.type === 'turn/end' || entry.event.type === 'turn/start' || entry.event.type === 'user/message'
}

/**
 * Retain only the current suggestion. Listen while at least one composer is mounted.
 * @param id Session identifier sent to the host.
 * @param source Live events for this session.
 * @param enabled Observable composer preference.
 * @returns Shared suggestion store for this event source.
 */
export function sessionSuggestions(id: string, source: SessionEventSource, enabled: ObservableSnapshot<boolean>): SuggestionStore {
  const cached = bySource.get(source)
  if (cached) return cached
  const value = createSnapshotStore<string | null>(null)
  let request: AbortController | undefined
  let key: string | undefined
  let dismissed: string | undefined
  let stop: (() => void) | undefined
  let count = 0
  const refresh = () => {
    const entries = source.getSnapshot().entries
    const last = entries.findLast(isBoundary)?.event
    const answer = last?.type === 'turn/end' && last.data.reason.kind === 'completed' && enabled.getSnapshot()
      ? entries.findLast(item => item.event.type === 'assistant/message')?.event : undefined
    const current = last && answer?.type === 'assistant/message' && !answer.data.interrupted
      && last.type === 'turn/end' && answer.data.turn === last.data.turn
      ? { end: last.seq, answer: answer.data.message.id } : undefined
    const next = current && JSON.stringify(current)
    if (next === key) return
    request?.abort()
    key = next
    value.set(null)
    if (!current || key === dismissed) return
    const controller = new AbortController()
    request = controller
    void fetch(NEXT_PATH, {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: id, ...current }),
    }).then(async (response) => {
      if (response.status !== 200) return
      const data: unknown = await response.json()
      if (controller.signal.aborted) return
      if (data && typeof data === 'object' && 'text' in data && safeSuggestion(data.text)) {
        value.set(data.text)
      }
    }).catch(() => { /* Older hosts and offline sessions keep the normal placeholder. */ })
      .finally(() => { if (request === controller) request = undefined })
  }
  const store = {
    getSnapshot: () => value.getSnapshot(),
    subscribe(listener: () => void) {
      const unsub = value.subscribe(listener)
      if (++count === 1) {
        const events = source.subscribe(() => {
          const { change } = source.getSnapshot()
          if (change.kind === 'replace' || (change.kind === 'append' && change.entries.some(isBoundary))) refresh()
        })
        const preference = enabled.subscribe(refresh)
        stop = () => { events(); preference() }
        refresh()
      }
      return () => {
        unsub()
        if (--count === 0) {
          stop?.()
          if (request) {
            request.abort()
            key = undefined
          }
        }
      }
    },
    dismiss() {
      dismissed = key
      request?.abort()
      value.set(null)
    },
  }
  bySource.set(source, store)
  return store
}
