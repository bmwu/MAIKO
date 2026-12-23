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

it('recovers the closing offer from a settled CLI reply without metadata, including on reopening history', async () => {
  const http = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', http)
  const source = offerTurn(offer)
  const store = sessionSuggestions('example', source, createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await vi.waitFor(() => { expect(store.getSnapshot()).toBe('把这些补齐并清掉重复。') })
  store.dismiss()
  stop()
  const back = store.subscribe(() => {})
  expect(store.getSnapshot()).toBeNull()
  expect(http).toHaveBeenCalledOnce()
  back()
})

it('gives an explicit model suggestion precedence over a closing offer', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ text: '先整理一下格式清单。' })))
  const store = sessionSuggestions('example', offerTurn(offer), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await vi.waitFor(() => { expect(store.getSnapshot()).toBe('先整理一下格式清单。') })
  stop()
})

it.each([
  ['格式齐全吗？'], ['> 要我补齐这些格式吗？'], ['要我补齐格式吗？\n\n稍后再处理。'],
  ['需要我删除文件吗？'], ['要我发给客户吗？'], ['要我授权并推送吗？'],
  ['要我删除还是整理目录？'], ['要我更新说明吗？', 'runtime-context'], [offer, 'user', 'error'],
])('does not infer an action from an unsafe, ambiguous or ineligible answer %s', async (text, kind = 'user', reason = 'completed') => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  const store = sessionSuggestions('example', offerTurn(text, kind, reason), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(store.getSnapshot()).toBeNull()
  stop()
})

it.each([
  ['链接在阅读模式下可以点击。\n\n要我做点什么？比如修改链接，或者整理目录。', '对比这几个方案的改动范围和风险，给出推荐方案和实施步骤。'],
  ['Python 可以修改。\n\n要我做点什么？比如修改链接，或者整理目录。', '对比这几个方案的改动范围和风险，给出推荐方案和实施步骤。'],
  ['已修改文档里的两个示例，原来的表格和正文都保留了。', '逐项验证刚才的改动，列出通过项和仍需修复的问题。'],
  ['当前编辑器支持多种格式，链接可以在阅读模式下直接点击。', '按优先级整理下一步的执行清单，标明每一项的验收标准。'],
  ['编辑态的链接只有蓝色样式，点击不会打开。阅读模式下可以直接点击。', '检查链接在编辑态和阅读态的点击行为，修复后逐个验证。'],
  ['There are two options. Do you prefer A or B?', 'Compare the options and outline the steps for the recommended approach.'],
  ['Python 可以修改。', null],
])('offers an actionable instruction after a tool turn without guessing which follow-up was answered: %s', async (reply, expected) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  const source = new MutableSessionEventSource()
  const user = (text: string) => { append(source, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] }) }
  append(source, 'turn/start', { turn: 8 })
  user('这两个链接不能点击吗？')
  append(source, 'assistant/message', { turn: 8, message: { id: 'tool', content: [{ type: 'tool-call' }] } })
  user('然后 python 这个是不能变更类型的吗？')
  append(source, 'user/message', { source: { kind: 'agent-instructions' } })
  append(source, 'assistant/message', { turn: 8, message: { id: 'reply', content: [{ type: 'text', text: reply }] } })
  append(source, 'turn/end', { turn: 8, reason: { kind: 'completed' } })
  const store = sessionSuggestions('example', source, createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(store.getSnapshot()).toBe(expected)
  stop()
})

it('replaces a question from a previous host with a sendable action without a second request', async () => {
  const http = vi.fn().mockResolvedValue(Response.json({ text: '你更推荐哪种方案？' }))
  vi.stubGlobal('fetch', http)
  const store = sessionSuggestions('example', offerTurn(offer), createSnapshotStore(true))
  const stop = store.subscribe(() => {})
  await vi.waitFor(() => { expect(store.getSnapshot()).toBe('把这些补齐并清掉重复。') })
  expect(http).toHaveBeenCalledOnce()
  stop()
})
