/** Authenticated mutation and real pre-step waterfall with synthetic, disposable workspace files. */
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apply } from '../local-client/host.ts'
import { access } from '../local-client/access.ts'

const sid = 'session-test' as SessionId
const signal = new AbortController().signal
const http = vi.fn<typeof fetch>()
const unregister = vi.fn()
let route: (r: Request) => Promise<Response>
let ctx: Context
let home: string
let root: string
let path: string
let mode: string
let session: Agent['session']
let version: number

beforeEach(async () => {
  ctx = new Context()
  home = await realpath(await mkdtemp(join(tmpdir(), 'desktop-memory-')))
  root = join(home, 'wiki')
  await mkdir(join(root, '_memory'), { recursive: true })
  path = join(root, '_memory/_preferences.md')
  vi.stubEnv('HOME', home)
  vi.stubEnv('HINDSIGHT_DISABLED', undefined)
  vi.stubGlobal('fetch', http.mockReset())
  mode = 'workspace-write'
  session = { id: sid, header: { cwd: root } } as Agent['session']
  version = 0
  const save = async (_scope: unknown, _path: string, req: { text: string; version?: string }) => {
    if (req.version && req.version !== String(version)) throw Error('stale')
    await writeFile(path, req.text)
    return { version: String(++version) }
  }
  ctx.provide('connection', { fetch: { register(r: { fetch: typeof route }) { route = r.fetch; return unregister } } } as never)
  ctx.provide('sessions', { get: (id: string) => id === sid ? session : undefined } as never)
  ctx.provide('sessionPersistence', { stat: () => session } as never)
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode, workspaceRoot: root }) } as never)
  ctx.provide('workspaceRegistry', { archivedSessionIds: [] } as never)
  ctx.provide('workspaceFiles', {
    scopeOf: () => ({ sessionId: sid, workspaceRoot: root }),
    readBytes: async () => ({ data: await readFile(path), version: String(version) }), writeText: save, createText: save,
  } as never)
  apply(ctx, { workspace: root, bank: 'isolated' })
})
afterEach(async () => {
  await ctx.fiber.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await rm(home, { recursive: true, force: true })
})
const request = (payload: object = {}, headers = {}) => route(new Request('http://localhost/api/maiko/recall', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-maiko-memory': '1', ...headers },
  body: JSON.stringify({ sessionId: sid, ...payload }),
}))
const parse = async (r: Response) => await r.json() as { revision: string; items: object[]; receipt: string }
async function send(prompt: string, provider = 'maiko-claude') {
  const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] })]
  const agent = { session } as Agent
  const result = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    turn: 1, step: 1, messages, signal, modelSelection: { provider, model: 'default' },
  }, async () => ({ kind: 'enter' as const, messages }))
  return result.kind === 'enter' ? JSON.stringify(result.messages.slice(1)) : ''
}

it('admits one human command and exposes a shared, versioned list to both providers', async () => {
  expect(await send('记住偏好：默认用中文')).toContain('已记住')
  const first = await parse(await request())
  expect(first.items).toMatchObject([{ text: '默认用中文' }])
  const edit = { action: { op: 'edit', target: '默认用中文', text: '先给结论' }, revision: first.revision }
  expect((await parse(await request(edit))).receipt).toContain('已纠正')
  expect((await request(edit)).status).toBe(400)
  expect(await readFile(path, 'utf8')).toContain('先给结论')
  expect(await send('记住项目经验：运营周报周五发布', 'maiko-codex')).toContain('同步中')
  expect(await send('运营周报几点？')).toContain('周五发布')
  expect(await send('不要召回运营周报')).toBe('[]')
  mode = 'read-only'
  expect(await send('忘记运营周报')).toContain('允许工作区写入')
  expect(await send('运营周报', 'maiko-codex')).toContain('周五发布')
})

it('keeps command instructions scoped to the parent workspace and unregisters on plugin disposal', async () => {
  const assembly = async (agent?: Agent) => {
    const value = { sections: [], contexts: [], variables: {} }
    await ctx.waterfall('system-prompt/assemble', value as never, { agent } as never, async () => value as never)
    return value.sections
  }
  expect(await assembly()).toHaveLength(0)
  expect(await assembly({ session } as Agent)).toHaveLength(1)
  apply(ctx, { workspace: root, bank: 'maiko-rules' })
  unregister.mockClear()
  await ctx.fiber.dispose()
  expect(unregister).toHaveBeenCalledOnce()
  expect(await assembly({ session } as Agent)).toHaveLength(0)
})

it('prevents forged and stale requests, cross-root actions, background session writes and link escapes', async () => {
  for (const r of [await request({}, { 'content-type': 'text/plain' }), await request({}, { 'x-maiko-memory': '0' }),
    await request({}, { 'sec-fetch-site': 'cross-site' }), await request({ large: 'a'.repeat(4096) }),
    await request({ sessionId: 'x' }), await request({ sessionId: 3 }), await request({ action: {} })]) expect(r.status).toBe(400)
  await expect(access(ctx, sid, home, signal, false)).rejects.toThrow('权限')
  const read = await access(ctx, 'session-cold' as SessionId, root, signal, false)
  await expect(read.write('no', '')).rejects.toThrow('权限')
  await symlink(home, path)
  expect((await request()).status).toBe(400)
  await rm(path)
  await writeFile(path, 'x'.repeat(8193))
  expect((await request()).status).toBe(400)
  await link(path, join(home, 'alias'))
  expect((await request()).status).toBe(400)
  await rm(join(root, '_memory'), { recursive: true })
  await symlink(home, join(root, '_memory'))
  expect((await request()).status).toBe(400)
  await rm(join(root, '_memory'))
  await expect(read.read()).resolves.toMatchObject({ raw: '' })
  vi.spyOn(ctx.workspaceFiles, 'scopeOf').mockRejectedValueOnce(Error('do not leak this'))
  expect(await (await request()).text()).not.toContain('do not leak this')
})

it('suppresses excluded Wiki hits and superseded history while unrelated sources keep working', async () => {
  const note = '工作/水印密度.md'
  await mkdir(join(root, '工作'))
  await writeFile(join(root, note), '水印密度')
  const results = [{ metadata: { relpath: note }, text: '水印密度调整', tags: ['vault', 'area:工作'] }]
  http.mockImplementation(async () => Response.json({ results }))
  await send('记住偏好：先给结论')
  expect(await send('上次水印密度怎么定的？')).toContain(note)
  const { revision } = await parse(await request())
  expect((await request({ revision, action: { op: 'exclude', target: note } })).status).toBe(200)
  expect(await send('上次水印密度怎么定的？')).toBe('[]')
  expect(await send('列出 Claudian 会话')).toContain('session-history')
  const dir = join(root, '.claudian/sessions')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'one.meta.json'), JSON.stringify({ title: '单独历史', id: 'one', providerId: 'claude' }))
  expect(await send('列出 Claudian 会话')).toContain('单独历史')
})

it('fails closed on an unresolvable path, clips escaped facts and never injects empty results', async () => {
  const input = await access(ctx, sid, root, signal, false)
  await rm(root, { recursive: true })
  await writeFile(root, 'not a directory')
  await expect(input.read()).rejects.toMatchObject({ code: 'ENOTDIR' })
  await rm(root)
  await mkdir(root)
  for (const tag of ['a', 'b', 'c']) {
    const row = '运营周报' + tag + '"'.repeat(350)
    expect(await send('记住项目经验：' + row)).toContain('同步中')
  }
  expect(await send('聊聊别的')).toBe('[]')
  const recalled = await send('运营周报')
  expect(recalled).toContain('运营周报a')
  expect(recalled).not.toContain('运营周报c')
})

it('ranks only active local entries and ignores a superseded hit returned while the query is running', async () => {
  await send('记住项目经验：水印测试周报每周四发布')
  await send('记住项目经验：水印测试周报每周五复盘')
  http.mockImplementation(async (url) => {
    if (typeof url === 'string' && url.endsWith('/recall')) {
      await send('忘记项目经验：周四发布')
      return Response.json({ results: [{ document_id: 'foreign', text: '旧记录' }] })
    }
    return new Response(null, { status: 503 })
  })
  const output = await send('上次水印测试周报怎么定的？')
  expect(output).toContain('周五复盘')
  expect(output).not.toMatch(/周四发布|旧记录/)
})
