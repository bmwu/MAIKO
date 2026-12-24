import { afterEach, expect, it, vi } from 'vitest'
import { MutableSessionEventSource } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { sessionSuggestions } from '../src/client/input/suggestions.ts'

afterEach(() => { vi.unstubAllGlobals() })

function append(source: MutableSessionEventSource, type: SessionEvent['type'], data: unknown) {
  source.append({ type: 'event', event: { type, data, seq: source.getSnapshot().entries.length } as SessionEvent })
}

function answer(source: MutableSessionEventSource, turn: number) {
  append(source, 'turn/start', { turn })
  append(source, 'assistant/message', { turn, message: { id: 'answer-' + String(turn) } })
  append(source, 'turn/end', { turn, reason: { kind: 'completed' } })
}

it('retains independent suggestions on session switches, forgets dismissed turns and honors the live setting', async () => {
  const enabled = createSnapshotStore(true)
  const http = vi.fn()
    .mockResolvedValueOnce(Response.json({ text: '整理甲项目' }))
    .mockResolvedValueOnce(Response.json({ text: '整理乙项目' }))
    .mockResolvedValueOnce(Response.json({ text: '整理下个阶段' }))
  vi.stubGlobal('fetch', http)
  const a = new MutableSessionEventSource()
  const b = new MutableSessionEventSource()
  const first = sessionSuggestions('a', a, enabled)
  const second = sessionSuggestions('b', b, enabled)
  const leave = first.subscribe(() => {})
  answer(a, 1)
  await vi.waitFor(() => { expect(first.getSnapshot()).toBe('整理甲项目') })
  leave()
  const leaveB = second.subscribe(() => {})
  answer(b, 1)
  await vi.waitFor(() => { expect(second.getSnapshot()).toBe('整理乙项目') })
  leaveB()
  const current = sessionSuggestions('a', a, enabled)
  const back = current.subscribe(() => {})
  expect(current.getSnapshot()).toBe('整理甲项目')
  current.dismiss()
  back()
  const again = first.subscribe(() => {})
  expect(first.getSnapshot()).toBeNull()
  expect(http).toHaveBeenCalledTimes(2)
  answer(a, 2)
  await vi.waitFor(() => { expect(first.getSnapshot()).toBe('整理下个阶段') })
  enabled.set(false)
  expect(first.getSnapshot()).toBeNull()
  answer(a, 3)
  expect(http).toHaveBeenCalledTimes(3)
  again()
})

it('ignores a late response after the next turn starts, even if the transport disregards cancellation', async () => {
  const source = new MutableSessionEventSource()
  const pending = Promise.withResolvers<Response>()
  const http = vi.fn<typeof fetch>().mockReturnValue(pending.promise)
  vi.stubGlobal('fetch', http)
  const store = sessionSuggestions('example', source, createSnapshotStore(true))
  const unsubscribe = store.subscribe(() => {})
  answer(source, 1)
  append(source, 'turn/start', { turn: 2 })
  expect(http.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  pending.resolve(Response.json({ text: '这是上一个任务' }))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(store.getSnapshot()).toBeNull()
  append(source, 'turn/end', { turn: 2, reason: { kind: 'error' } })
  expect(http).toHaveBeenCalledOnce()
  unsubscribe()
})

function offerTurn(text: string, kind = 'user', reason = 'completed') {
  const source = new MutableSessionEventSource()
  append(source, 'turn/start', { turn: 1 })
  append(source, 'user/message', { source: { kind }, content: [{ type: 'text', text: '检查一下' }] })
  append(source, 'user/message', { source: { kind: 'time-context' } })
  append(source, 'assistant/message', {
    turn: 1, message: { id: 'answer-1', content: [{ type: 'text', text }] },
  })
  append(source, 'turn/end', { turn: 1, reason: { kind: reason } })
  return source
}

const offer = '缺少几种格式。\n\n要我把这些补齐并清掉重复吗？补完就够当一份完整的 Markdown 格式样板了。'

it.each([
  [offer, 204, undefined],
  ['已修复编辑器的光标问题。', 204, undefined],
  ['待拍板的事项仍待回填。\n[投资工作台（已更新）](report.html)', 204, undefined],
  ['有两种方案，或者可以先比较。', 200, '你更推荐哪个？'],
  ['检查文档', 200, 'NONE'],
  ['检查文档', 503, undefined],
])('never synthesizes a local draft for %s when the host returns %i', async (reply, status, text) => {
  const http = vi.fn().mockResolvedValue(text ? Response.json({ text }) : new Response(null, { status }))
  vi.stubGlobal('fetch', http)
  const store = sessionSuggestions('example', offerTurn(reply), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(store.getSnapshot()).toBeNull()
  expect(http).toHaveBeenCalledOnce()
  stop()
})

it('shows the returned action verbatim without uploading conversation text', async () => {
  const text = '对照原文列出缺失的格式。'
  const http = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ text }))
  vi.stubGlobal('fetch', http)
  const store = sessionSuggestions('example', offerTurn(offer), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await vi.waitFor(() => { expect(store.getSnapshot()).toBe(text) })
  const body = http.mock.calls[0]?.[1]?.body
  if (typeof body !== 'string') throw new Error('expected a JSON request')
  expect(JSON.parse(body)).toEqual({ sessionId: 'example', answer: 'answer-1', end: 4 })
  stop()
})

it('skips the suggestion endpoint for unsuccessful turns', async () => {
  const http = vi.fn()
  vi.stubGlobal('fetch', http)
  const store = sessionSuggestions('example', offerTurn(offer, 'user', 'error'), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(http).not.toHaveBeenCalled()
  stop()
})
