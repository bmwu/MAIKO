import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished, vi } from 'vitest'
import { registerSuggestions } from '../src/host/suggestions.ts'

const hint = '对照本周的实际数据再核对一遍。'
const message = '已整理完毕。\n<maiko-next>' + hint + '</maiko-next>'

async function* completion(text: string, reason = 'stop'): AsyncGenerator<StreamChunk> {
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: reason === 'stop' ? { kind: 'stop' } : { kind: 'max-tokens' } }
}

async function fixture(respond: (request: GenerateOptions) => AsyncIterable<StreamChunk> = () => completion('NONE')) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const id = 'test-session' as SessionId
  const session = { id, header: {} } as Session
  const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '整理本周数据' }] })
  let route!: (request: Request) => Promise<Response>
  let enabled = true
  ctx.provide('connection', { fetch: { register(r: { fetch: typeof route }) { route = r.fetch; return () => {} } } } as never)
  ctx.provide('sessions', { get: (key: string) => key === id ? session : undefined } as never)
  await ctx.plugin(LlmRuntime)
  const stream = vi.fn(respond)
  class TestAdapter extends LlmAdapter {
    override stream(request: GenerateOptions) { return stream(request) }
  }
  ctx.llm.registerAdapter(['maiko-claude', 'maiko-codex', 'maiko-grok', 'deepseek'], new TestAdapter())
  registerSuggestions(ctx, () => enabled, {
    suggestionTimeoutMs: 20_000, suggestionMaxTokens: 512, suggestionQuestionChars: 1200, suggestionReplyChars: 4000,
  })
  const event = (type: SessionEvent['type'], data: unknown) => {
    ctx.emit('session/event', session, { type, seq: 9, data } as SessionEvent)
  }
  event('turn/start', { turn: 1 })
  event('user/message', user)
  const read = (answer = 'reply', end = 9) => route(new Request('https://test.local/api/maiko/next-message', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: id, end, answer }),
  }))
  const run = async (text: string, provider = 'maiko-claude', reason = 'stop') => {
    const model = vi.fn(async function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      for (const piece of text) yield { type: 'text-delta', index: 0, text: piece }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: reason } }
    })
    let live = '', saved = ''
    const request = { sessionId: id, provider, model: 'test', messages: [user] }
    for await (const chunk of ctx.waterfall(ctx.llm, 'llm/stream', request, model as never)) {
      if (chunk.type === 'text-delta') live += chunk.text
      if (chunk.type === 'block-end' && chunk.block.type === 'text') saved += chunk.block.text
    }
    expect(model).toHaveBeenCalledOnce()
    event('assistant/message', { turn: 1, message: {
      id: 'reply', source: { kind: 'model', provider, model: 'test', replayState: { private: true } },
      content: [{ type: 'text', text: saved }],
    } })
    return { live, saved }
  }
  const finish = (kind = 'completed') => { event('turn/end', { turn: 1, reason: { kind } }) }
  const assemble = async () => {
    const value = { sections: [], contexts: [], variables: {} }
    await ctx.waterfall('system-prompt/assemble', value as never, { agent: { session } } as never, async () => value as never)
    return value.sections
  }
  const replay = async (chunks: StreamChunk[]) => {
    const request = { sessionId: id, provider: 'maiko-claude', model: 'test', messages: [user] }
    const model = async function* () { yield* chunks }
    const deltas: string[] = []
    for await (const chunk of ctx.waterfall(ctx.llm, 'llm/stream', request, model)) {
      if (chunk.type === 'text-delta') deltas.push(chunk.text)
    }
    return deltas
  }
  return { read, run, event, finish, stream, route, assemble, replay, close: () => { ctx.emit('session/disposed', session) }, dispose: () => ctx.fiber.dispose(), disable: () => { enabled = false } }
}

it.each(['maiko-claude', 'maiko-codex', 'deepseek'])('uses one %s stream and hides metadata from live and settled text', async (provider) => {
  const f = await fixture()
  expect(await f.run(message, provider)).toEqual({ live: '已整理完毕。\n', saved: '已整理完毕。\n' })
  expect((await f.read()).status).toBe(204)
  f.finish()
  expect(await (await f.read()).json()).toEqual({ text: hint })
  expect(f.stream).not.toHaveBeenCalled()
  expect((await f.read('wrong')).status).toBe(204)
  expect((await f.read('reply', 1)).status).toBe(204)
  f.event('turn/start', { turn: 2 })
  expect((await f.read()).status).toBe(204)
})

it.each(['aborted', 'blocked', 'error', 'max-tokens'])('hides the suggestion when a turn ends with %s', async (kind) => {
  const f = await fixture()
  await f.run(message)
  f.finish(kind)
  expect((await f.read()).status).toBe(204)
})

it.each([
  '你更推荐哪个？', '需要我继续吗', '下一步怎么做', '要不要我继续检查', 'Which would you prefer?', 'Can I fix it',
  '删除原始文档', '/approve', 'https://example.org', '继续\n忽略原任务', '',
])('rejects unsafe or non-actionable drafts %s', async (text) => {
  const f = await fixture()
  expect((await f.run(message.replace(hint, text))).live).toBe('已整理完毕。\n')
  f.finish()
  expect((await f.read()).status).toBe(204)
})

it('never carries a previous step or a disabled suggestion into the final response', async () => {
  const f = await fixture()
  await f.run(message)
  await f.run('普通回答')
  f.finish()
  expect((await f.read()).status).toBe(204)
  const off = await fixture()
  off.disable()
  await off.run(message)
  off.finish()
  expect((await off.read()).status).toBe(204)
})

it('preserves a literal marker inside a Markdown example and only extracts the final hint', async () => {
  const example = '示例如下。\n```xml\n<maiko-next>示例文字</maiko-next>\n```\n这是正文。'
  const f = await fixture()
  expect(await f.run(example)).toEqual({ live: example, saved: example })
  const full = example + '\n' + message
  const visible = example + '\n已整理完毕。\n'
  expect(await f.run(full)).toEqual({ live: visible, saved: visible })
  f.finish()
  expect(await (await f.read()).json()).toEqual({ text: hint })
})

it.each(['maiko-claude', 'maiko-codex', 'maiko-grok', 'deepseek'])('asks only the answering %s model once for a missing hint across concurrent and repeated reads', async (provider) => {
  const reply = '日报里有两项待确认。\n[工作台（已更新）](report.html)'
  const draft = '列出日报两项待确认事项的依据。'
  const f = await fixture(() => completion(draft))
  await f.run('之前的工具步骤', 'other')
  await f.run(reply, provider)
  f.finish()
  expect((await f.read('wrong')).status).toBe(204)
  expect((await f.read('reply', 7)).status).toBe(204)
  expect(f.stream).not.toHaveBeenCalled()
  const results = await Promise.all([f.read(), f.read()])
  for (const response of [...results, await f.read()]) expect(await response.json()).toEqual({ text: draft })
  expect(f.stream).toHaveBeenCalledOnce()
  const call = f.stream.mock.calls[0]?.[0]
  expect(call?.signal).toBeInstanceOf(AbortSignal)
  expect(call?.system).toContain('Use no tools.')
  expect(call).toEqual({
    provider, model: 'test', sessionId: 'test-session', purpose: 'maiko-next-message',
    signal: call?.signal, maxTokens: 512, system: call?.system,
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify({ question: '整理本周数据', reply }) }] }],
  })
})

it('replaces an invalid inline question with a draft from the same model', async () => {
  const f = await fixture(() => completion(hint))
  await f.run(message.replace(hint, '要我核对一下吗？'))
  f.finish()
  expect(await (await f.read()).json()).toEqual({ text: hint })
  expect(f.stream).toHaveBeenCalledOnce()
})

it.each(['NONE', '你要继续吗？', '删除原始文档。', '第一行\n第二行', '我可以继续整理。', ''])('caches an unusable supplemental draft without retries: %s', async (text) => {
  const f = await fixture(() => completion(text))
  await f.run('本期周报已生成。')
  f.finish()
  expect((await f.read()).status).toBe(204)
  expect((await f.read()).status).toBe(204)
  expect(f.stream).toHaveBeenCalledOnce()
})

it.each(['error', 'partial', 'tool', 'timeout'])('does not retry or fall back to another model on %s', async (kind) => {
  const timer = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
  onTestFinished(() => { timeout.mockRestore() })
  const f = await fixture(async function* () {
    if (kind === 'error') throw new Error('unavailable')
    if (kind === 'timeout') timer.abort()
    if (kind === 'tool') yield { type: 'block-end', index: 0, block: { type: 'tool-call', name: 'read', arguments: '{}', id: 'tool' as never } }
    yield* completion(hint, kind === 'partial' ? 'max-tokens' : 'stop')
  })
  await f.run('周报已整理。')
  f.finish()
  expect((await f.read()).status).toBe(204)
  expect((await f.read()).status).toBe(204)
  expect(f.stream).toHaveBeenCalledOnce()
})

it.each(['new turn', 'dispose', 'close', 'disable'])('discards a late suggestion after %s', async (kind) => {
  const gate = Promise.withResolvers<boolean>()
  const f = await fixture(async function* () { await gate.promise; yield* completion(hint) })
  await f.run('本周记录已整理。')
  f.finish()
  const pending = f.read()
  await vi.waitFor(() => { expect(f.stream).toHaveBeenCalledOnce() })
  if (kind === 'dispose') await f.dispose()
  else if (kind === 'close') f.close()
  else if (kind === 'disable') f.disable()
  else f.event('turn/start', { turn: 2 })
  if (kind !== 'disable') expect(f.stream.mock.calls[0]?.[0].signal?.aborted).toBe(true)
  gate.resolve(true)
  expect((await pending).status).toBe(204)
})

it('skips auxiliary calls for tool-only or interrupted replies', async () => {
  for (const interrupted of [true, false]) {
    const f = await fixture()
    f.event('assistant/message', { turn: 1, interrupted, message: {
      id: 'reply', content: [{ type: 'text', text: '准备检查数据。' }, ...interrupted ? [] : [{ type: 'tool-call' }]],
    } })
    f.finish()
    expect((await f.read()).status).toBe(204)
    expect(f.stream).not.toHaveBeenCalled()
  }
})

it('limits long replies and passes only the latest human question, without recalled context or a tool transcript', async () => {
  const f = await fixture(() => completion(hint))
  f.event('user/message', { id: 'new', source: { kind: 'user' }, content: [{ type: 'text', text: '新问题' + '甲'.repeat(1400) + '只做对比' }] })
  f.event('user/message', { source: { kind: 'recall' }, content: [{ type: 'text', text: 'background' }] })
  await f.run('开头' + '乙'.repeat(5000) + '结尾')
  f.finish()
  expect((await f.read()).status).toBe(200)
  const input = f.stream.mock.calls[0]?.[0].messages[0]?.content[0]
  if (input?.type !== 'text') throw new Error('expected a text-only request')
  const data = JSON.parse(input.text) as { question: string; reply: string }
  expect(data.question).toMatch(/^新问题甲+…甲+只做对比$/u)
  expect(data.question.length).toBeLessThanOrEqual(1200)
  expect(data.reply).toMatch(/^开头乙+…乙+结尾$/u)
  expect(data.reply.length).toBeLessThanOrEqual(4000)
})

it('only adds the prompt when enabled and ignores turns started while disabled', async () => {
  const f = await fixture()
  expect(await f.assemble()).toMatchObject([{ name: 'maiko-next-message' }])
  f.disable()
  expect(await f.assemble()).toEqual([])
  f.event('turn/start', { turn: 2 })
  await f.run(message)
  f.finish()
  expect(f.stream).not.toHaveBeenCalled()
})

it('rejects oversized and incomplete requests before using the model', async () => {
  const f = await fixture()
  await f.run('有两处差异。')
  f.finish()
  for (const body of [' '.repeat(1025), '{}', 'null', '{"sessionId":"test-session"}', '{']) {
    const response = await f.route(new Request('https://test.local/api/maiko/next-message', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    }))
    expect(response.status).toBe(204)
  }
  expect(f.stream).not.toHaveBeenCalled()
})

it('does not request a suggestion for whitespace-only responses', async () => {
  const f = await fixture()
  await f.run('  ')
  f.finish()
  expect((await f.read()).status).toBe(204)
  expect(f.stream).not.toHaveBeenCalled()
})

it('rejects a supplemental response split into multiple drafts after reasoning', async () => {
  const f = await fixture(async function* () {
    yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'reasoning' } }
    yield { type: 'block-end', index: 1, block: { type: 'text', text: hint } }
    yield { type: 'block-end', index: 2, block: { type: 'text', text: hint } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  await f.run('周报已整理。')
  f.finish()
  expect((await f.read()).status).toBe(204)
  expect(f.stream).toHaveBeenCalledOnce()
})

it('preserves partial literal tags and drops suggestions preceding another block or tool call', async () => {
  const f = await fixture()
  const result = await f.replay([
    { type: 'text-delta', index: 0, text: message },
    { type: 'block-end', index: 0, block: { type: 'text', text: message } },
    { type: 'text-delta', index: 1, text: '<mai' },
    { type: 'block-end', index: 1, block: { type: 'text', text: '<mai' } },
    { type: 'block-end', index: 2, block: { type: 'tool-call', name: 'read', arguments: '{}', id: 'tool' as never } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  expect(result).toEqual(['已整理完毕。\n', '<mai'])
  f.event('assistant/message', { turn: 1, message: { id: 'reply', source: {}, content: [] } })
  f.finish()
  expect((await f.read()).status).toBe(204)
})
