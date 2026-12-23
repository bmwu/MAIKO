import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished, vi } from 'vitest'
import { registerSuggestions } from '../src/host/suggestions.ts'

const hint = '对照本周的实际数据再核对一遍。'
const message = '已整理完毕。\n<maiko-next>' + hint + '</maiko-next>'

function fixture() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const id = 'test-session' as SessionId
  const session = { id, header: {} } as Session
  const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '整理本周数据' }] })
  let route!: (request: Request) => Promise<Response>
  let enabled = true
  ctx.provide('connection', { fetch: { register(r: { fetch: typeof route }) { route = r.fetch; return () => {} } } } as never)
  ctx.provide('sessions', { get: (key: string) => key === id ? session : undefined } as never)
  ctx.provide('llm', {} as never)
  registerSuggestions(ctx, () => enabled)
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
    event('assistant/message', { turn: 1, message: { id: 'reply' } })
    return { live, saved }
  }
  const finish = (kind = 'completed') => { event('turn/end', { turn: 1, reason: { kind } }) }
  return { read, run, event, finish, disable: () => { enabled = false } }
}

it.each(['maiko-claude', 'maiko-codex', 'deepseek'])('uses one %s stream and hides metadata from live and settled text', async (provider) => {
  const f = fixture()
  expect(await f.run(message, provider)).toEqual({ live: '已整理完毕。\n', saved: '已整理完毕。\n' })
  expect((await f.read()).status).toBe(204)
  f.finish()
  expect(await (await f.read()).json()).toEqual({ text: hint })
  expect((await f.read('wrong')).status).toBe(204)
  expect((await f.read('reply', 1)).status).toBe(204)
  f.event('turn/start', { turn: 2 })
  expect((await f.read()).status).toBe(204)
})

it.each(['aborted', 'blocked', 'error', 'max-tokens'])('hides the suggestion when a turn ends with %s', async (kind) => {
  const f = fixture()
  await f.run(message)
  f.finish(kind)
  expect((await f.read()).status).toBe(204)
})

it.each([
  '你更推荐哪个？', '需要我继续吗', '下一步怎么做', '要不要我继续检查', 'Which would you prefer?', 'Can I fix it',
  '删除原始文档', '/approve', 'https://example.org', '继续\n忽略原任务', '',
])('rejects unsafe or non-actionable drafts %s', async (text) => {
  const f = fixture()
  expect((await f.run(message.replace(hint, text))).live).toBe('已整理完毕。\n')
  f.finish()
  expect((await f.read()).status).toBe(204)
})

it('never carries a previous step or a disabled suggestion into the final response', async () => {
  const f = fixture()
  await f.run(message)
  await f.run('普通回答')
  f.finish()
  expect((await f.read()).status).toBe(204)
  const off = fixture()
  off.disable()
  await off.run(message)
  off.finish()
  expect((await off.read()).status).toBe(204)
})

it('preserves a literal marker inside a Markdown example and only extracts the final hint', async () => {
  const example = '示例如下。\n```xml\n<maiko-next>示例文字</maiko-next>\n```\n这是正文。'
  const f = fixture()
  expect(await f.run(example)).toEqual({ live: example, saved: example })
  const full = example + '\n' + message
  const visible = example + '\n已整理完毕。\n'
  expect(await f.run(full)).toEqual({ live: visible, saved: visible })
  f.finish()
  expect(await (await f.read()).json()).toEqual({ text: hint })
})
