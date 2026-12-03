import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ImSessionRecord } from '@deepseek-ai/dsh-im'
import { ImChatKey } from '@deepseek-ai/dsh-im/src/api.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import ImWorkbenchService, { workbenchSession } from '../src/index.ts'

const sessionId = (value: string): SessionId => value as SessionId

function record(patch: Partial<ImSessionRecord> = {}): ImSessionRecord {
  return {
    key: 'private-key', owner: 'private-owner', sessionId: sessionId('im-private'), generation: 0,
    createdAt: 1, lastActiveAt: 1,
    composition: {
      agentPreset: 'standard', cwd: '/private/company-vault', provider: 'secret-provider', model: 'secret-model',
    },
    bindings: [], output: 'none', meta: { tenant: 'secret-tenant' }, ...patch,
  }
}

let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
})

describe('workbenchSession', () => {
  it('keeps only coarse platform families, distinct and sorted', () => {
    expect(workbenchSession(record({ bindings: [
      { chat: ImChatKey('qq:secret-app', 'secret-group'), writable: false },
      { chat: ImChatKey('lark:cli_secret', 'oc_secret'), writable: true },
      { chat: ImChatKey('lark:other-secret', 'oc_other'), writable: true },
      { chat: ImChatKey('matrix:secret', 'private-room'), writable: false },
      { chat: 'unkeyed' as never, writable: false },
    ] }))).toEqual({
      sessionId: 'im-private', platforms: ['feishu', 'other', 'qq'], chatCount: 5,
    })
  })
})

describe('ImWorkbenchService', () => {
  it('streams only browser-safe facts and follows complete catalog replacements', async () => {
    ctx = new Context()
    let records: ImSessionRecord[] = []
    const list = vi.fn(() => records)
    ctx.provide('im', { sessions: { list } } as never)
    await ctx.plugin(ImWorkbenchService)
    const controller = new AbortController()
    const frames = ctx.imWorkbench.watchWorkbench(controller.signal)[Symbol.asyncIterator]()
    await expect(frames.next()).resolves.toEqual({
      done: false, value: { type: 'snapshot', sessions: [] },
    })

    records = [
      record({ bindings: [
        { chat: ImChatKey('lark:cli_secret', 'oc_secret'), writable: true },
        { chat: ImChatKey('qq:secret-app', 'secret-group'), writable: false },
      ] }),
      record({ sessionId: sessionId('a-public'), bindings: [] }),
    ]
    ctx.emit('im/session/catalog-changed')
    const changed = await frames.next()
    expect(changed).toEqual({ done: false, value: { type: 'snapshot', sessions: [
      { sessionId: 'a-public', platforms: [], chatCount: 0 },
      { sessionId: 'im-private', platforms: ['feishu', 'qq'], chatCount: 2 },
    ] } })
    expect(JSON.stringify(changed)).not.toMatch(/secret|private-owner|company-vault/)

    controller.abort()
    await expect(frames.next()).resolves.toEqual({ done: true, value: undefined })
    expect(list).toHaveBeenCalledTimes(2)
  })
})
