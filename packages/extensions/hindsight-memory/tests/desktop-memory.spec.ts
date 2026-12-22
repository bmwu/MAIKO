/** Authenticated mutation and real pre-step waterfall with synthetic, disposable workspace files. */
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Notice } from '../local-client/automatic.ts'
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
  ctx.provide('llm', {} as never)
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

const mark = (text: string, kind = 'preference', op = 'save') =>
  '<maiko-memory>' + JSON.stringify({ op, kind, text }) + '</maiko-memory>'
async function answer(prompt: string, text: string, flags: {
  mode?: string
  extra?: boolean
  attached?: boolean
  id?: string
  chunks?: string[]
} = {}) {
  const agent = { session } as Agent
  const human = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: prompt },
    ...flags.attached ? [{ type: 'text' as const, text: '' }] : []] })
  const messages = [human]
  await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    turn: 1, step: 1, messages, signal, modelSelection: { provider: 'maiko-codex', model: 'default' },
  }, async () => ({ kind: 'enter' as const, messages }))
  const options = { messages, sessionId: sid, model: 'test', provider: 'test' }
  if (flags.mode === 'aux') Object.assign(options, { purpose: 'title' })
  if (flags.mode === 'mismatch') messages.push(createUserMessage({ source: { kind: 'user' }, content: [] }))
  const model = vi.fn(async function* () {
    yield { type: 'block-start', blockType: 'text', index: 0 }
    for (const piece of flags.chunks ?? Array.from(text)) yield { type: 'text-delta', index: 0, text: piece }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    if (flags.mode === 'tool') yield { type: 'block-end', index: 1, block: { type: 'tool-call' } }
    if (flags.extra) yield { type: 'block-end', index: 1, block: { type: 'text', text: '尾注' } }
    yield { type: 'finish', reason: { kind: flags.mode === 'error' ? 'error' : 'stop' } }
  })
  let live = '', final = ''
  for await (const chunk of ctx.waterfall(ctx.llm, 'llm/stream', options, model as never)) {
    if (chunk.type === 'text-delta') live += chunk.text
    if (chunk.type === 'block-end' && chunk.block.type === 'text') final += chunk.block.text
  }
  expect(model).toHaveBeenCalledOnce()
  await ctx.serial('agent/turn-stopping', { agent, turn: 1, signal: flags.mode === 'abort' ? AbortSignal.abort() : signal })
  const { notice } = await (await request({ autoId: flags.id ?? human.id })).json() as { notice: Notice | null }
  return { live, final, notice }
}

it('uses one model stream and hides the decision from every live delta and the saved message', async () => {
  const text = '以后写周报先给结论。'
  const result = await answer('记住，' + text, '好的。\n' + mark(text))
  expect(result).toMatchObject({ live: '好的。\n', final: '好的。\n', notice: { text, receipt: '已记住工作区偏好' } })
  expect(await readFile(path, 'utf8')).toContain(text)
  const again = await answer(text, '收到\n' + mark(text), { chunks: ['收到\n<maiko-me', mark(text).slice(9)] })
  expect(again.live).toBe('收到\n')
  expect(again.notice?.receipt).toContain('已存在')
  expect((await parse(await request())).items).toHaveLength(1)
  expect(http).not.toHaveBeenCalled()
})

it('recalls, corrects, forgets and restores an automatic local project fact without Hindsight extraction', async () => {
  const text = '蓝莓项目固定周五发布'
  const result = await answer(text, '收到\n' + mark(text, 'experience'))
  expect(result.notice?.receipt).toContain('仅本机')
  expect(await send('蓝莓项目发布时间？')).toContain(text)
  expect(await send('纠正项目经验：蓝莓项目固定周五发布改为蓝莓项目固定周四发布')).toContain('仅本机')
  expect(await send('忘记项目经验：蓝莓项目固定周四发布')).toContain('仅本机')
  expect(await send('撤销上次记忆')).toContain('仅本机')
  expect((await parse(await request())).items).toMatchObject([{ text: '蓝莓项目固定周四发布', status: 'local' }])
  await new Promise(resolve => setTimeout(resolve, 25))
  expect(http).not.toHaveBeenCalled()
})

it('requires confirmation for indirect, paraphrased and inferred preferences and scopes them to one human message', async () => {
  const text = '每次先写摘要'
  for (const [prompt, op] of [['以后都这样做', 'save'], ['我不喜欢长篇铺垫', 'suggest'], ['我喜欢先看摘要', 'save']]) {
    const { notice } = await answer(prompt!, '收到\n' + mark(text, 'preference', op))
    expect(notice?.text).toBe(text)
    expect(notice?.receipt).toBeUndefined()
  }
  expect((await answer('以后这样写', '收到\n' + mark(text), { id: 'another' })).notice).toBeNull()
  expect((await parse(await request())).items).toHaveLength(0)
})

it('ignores opt-outs, temporary, quoted, sensitive, unrelated and untrusted model output', async () => {
  const text = '以后先给结论'
  for (const prompt of ['这次先这样', '不要记住以后先给结论', '示例“以后先给结论”', '以后密码换掉', '以后先给结论吗？']) {
    expect((await answer(prompt, '收到\n' + mark(text))).notice).toBeNull()
  }
  for (const output of ['普通回答', '<maiko-memory>', '<maiko-memory>bad</maiko-memory>', mark('不行', 'source'),
    mark(text, 'preference', 'forget'), mark('密码'), mark('标记？'), mark(text) + mark(text), '<maiko-memory>' + 'x'.repeat(1025)]) {
    expect((await answer(text, '收到\n' + output)).notice).toBeNull()
  }
  expect((await answer(text, mark(text))).notice).toBeNull()
  const literal = '先看 <maiko-memory> 和\n<mai'
  expect((await answer(text, literal)).live).toBe(literal)
  expect((await answer(text, '收到\n' + mark(text), { mode: 'error', chunks: ['收到\n' + mark(text)] })).final).toBe('收到\n')
  expect((await parse(await request())).items).toHaveLength(0)
})

it('skips non-final or interrupted steps, changed prompts, attachments and auxiliary calls, and rechecks write permission', async () => {
  const text = '以后先给结论'
  const out = '收到\n' + mark(text)
  for (const mode of ['tool', 'error', 'abort', 'mismatch', 'aux']) {
    expect((await answer(text, out, { mode })).notice).toBeNull()
  }
  expect((await answer(text, out, { attached: true })).notice).toBeNull()
  expect((await answer(text, out, { extra: true })).notice).toBeNull()
  mode = 'read-only'
  expect((await answer(text, out)).notice?.error).toContain('允许工作区写入')
  expect((await parse(await request())).items).toHaveLength(0)
})

it('accepts only the live suggestion, checks version and permission, and forgets dismissed drafts', async () => {
  const suggest = async () => {
    const { notice } = await answer('以后这样写', '好\n' + mark('蓝莓项目固定周五发布', 'experience', 'suggest'))
    return { autoId: notice!.id, choice: 'accept' }
  }
  const first = await suggest()
  expect((await request({ ...first, choice: 'invalid' })).status).toBe(400)
  await request({ ...first, choice: 'dismiss' })
  expect(await (await request(first)).json()).toEqual({ notice: null })
  const stale = await suggest()
  await request({ action: { op: 'add', text: '输出简洁' }, revision: (await parse(await request())).revision })
  expect((await request(stale)).status).toBe(400)
  const next = await suggest()
  mode = 'read-only'
  expect((await request(next)).status).toBe(400)
  mode = 'workspace-write'
  expect(await (await request(next)).json()).toMatchObject({ notice: { receipt: '已记住项目经验（仅本机）' } })
  expect((await request(next)).status).toBe(400)
  expect((await parse(await request())).items).toHaveLength(2)
  expect(http).not.toHaveBeenCalled()
})

function wiki(source: string, text: string, draft = false) {
  return { metadata: { relpath: source }, text, tags: ['vault', 'area:工作', ...draft ? ['state:draft'] : []] }
}

it('rechecks the same Wiki file on a subject-free follow-up, preferring live text over local and indexed claims', async () => {
  const file = '工作/运营周报.md'
  await mkdir(join(root, '工作'))
  await writeFile(join(root, file), '---\nstatus: current\n---\n# 运营周报\n运营周报当前周二发布')
  const fact = '运营周报固定周一发布'
  await answer(fact, '好\n' + mark(fact, 'experience'))
  http.mockResolvedValue(Response.json({ results: [wiki(file, '运营周报周三发布')] }))
  const first = await send('上次运营周报怎么定的？')
  expect(first).toContain('周二发布')
  expect(first).not.toMatch(/周一发布|周三发布/)
  await writeFile(join(root, file), '运营周报当前周四发布\n运营周报当前周四发布，因为要避免月底冲突')
  const next = await send('那之前为什么这么定？')
  expect(next).toContain('避免月底冲突')
  expect(next).not.toMatch(/周二发布|周三发布/)
  expect(http).toHaveBeenCalledTimes(1)
  await rm(join(root, file))
  expect(await send('后来呢')).not.toContain('周四发布')
  await send('只看当前原文')
  expect(await send('那之前为什么这么定？')).toBe('[]')
  expect(http).toHaveBeenCalledTimes(1)
})

it('carries a subject into the first history question without leaking a transcript or calling a model', async () => {
  const file = '工作/水印密度.md'
  await mkdir(join(root, '工作'))
  await writeFile(join(root, file), '水印密度因为避免遮挡改为低密度')
  http.mockResolvedValue(Response.json({ results: [wiki(file, '旧数据')] }))
  await send('聊聊水印密度')
  expect(http).not.toHaveBeenCalled()
  expect(await send('那之前为什么这么定？')).toContain('低密度')
  expect(http.mock.calls[0]?.[1]?.body).not.toContain('聊聊')
  expect(await send('那后来呢？')).toContain(file)
  expect(await send('依据是什么？')).toContain(file)
  expect(await send('那后来呢？')).toBe('[]')
  await send('上次水印密度怎么定的？')
  await send('密码：保密')
  expect(await send('那之前为什么这么定？')).toBe('[]')
  expect(http).toHaveBeenCalledTimes(2)
})

it('uses the last unambiguous memory, keeps the rest of the sentence and allows undo without extraction', async () => {
  const text = '运营周报固定周四14点发布'
  await answer(text, '好\n' + mark(text, 'experience'))
  expect(await send('之前说错了，改成周五下午三点')).toContain('运营周报固定周五下午三点发布')
  expect(await send('改成16点')).toContain('运营周报固定周五16点发布')
  expect(await send('不是16点，是17点')).toContain('运营周报固定周五17点发布')
  expect(await send('撤销上次记忆')).toContain('已撤销')
  expect(await send('运营周报几点发布？')).toContain('周五16点')
  expect(await send('以前的运营周报时间改成周一')).not.toContain('已纠正')
  expect(await send('以后运营周报时间改成周三')).toContain('周三16点')
  expect(await send('这次改成上午九点')).not.toContain('已纠正')
  expect(await send('之前说错了，改成周五')).toContain('唯一')
  expect(http).not.toHaveBeenCalled()
})

it('requires an explicit versioned choice before replacing a similar preference in the same stream', async () => {
  const initial = '以后写方案先给结论'
  const updated = '以后写方案先给风险'
  await answer(initial, '好\n' + mark(initial))
  const notice = (await answer(updated, '可以\n' + mark(updated))).notice!
  expect(notice).toMatchObject({ target: initial, text: updated })
  expect((await readFile(path, 'utf8'))).not.toContain(updated)
  const result = await request({ autoId: notice.id, choice: 'accept' })
  expect(await result.json()).toMatchObject({ notice: { receipt: '已纠正工作区偏好' } })
  expect((await readFile(path, 'utf8'))).not.toContain(initial)
  expect(await send('之前说错了，改成先给结论')).toContain('已纠正')
  await send('记住偏好：以后写方案先列前提')
  expect((await answer(updated, '好\n' + mark(updated))).notice?.error).toContain('多条')
  expect(http).not.toHaveBeenCalled()
})

it('asks before forgetting an allusive preference and will not reuse an unrelated or removed item', async () => {
  const text = '以后写邮件先列风险'
  await answer(text, '好\n' + mark(text))
  const { notice } = await answer('以后不要再这么做了', '等你确认')
  expect(notice).toMatchObject({ text, forget: true })
  expect(await readFile(path, 'utf8')).toContain(text)
  expect(await (await request({ autoId: notice!.id, choice: 'accept' })).json())
    .toMatchObject({ notice: { receipt: '已忘记工作区偏好' } })
  expect(await readFile(path, 'utf8')).not.toContain(text)
  expect(await send('以后不要再这么做了')).toContain('未确定')
  expect(await send('撤销上次记忆')).toContain('已撤销')
  expect(http).not.toHaveBeenCalled()
})

it('limits implicit changes to a single active and unambiguous field, with no new model call', async () => {
  expect(await send('改成周一')).toBe('[]')
  await send('记住偏好：运营周报每周四 14:00 发布')
  expect(await send('之前说错了，改成周五下午三点')).toContain('运营周报每周五下午三点 发布')
  expect(await send('改成25:90')).toContain('唯一')
  await send('记住偏好：以后报告采用短句')
  expect(await send('之前记错了，改成先写结论')).toContain('唯一')
  await send('记住偏好：以后摘要先写风险')
  expect(await send('把风险改为收益')).toContain('以后摘要先写收益')
  await send('记住偏好：以后报告报告用短句')
  expect(await send('把报告改成摘要')).toContain('唯一')
  expect(await send('之前说错了，改成不确定')).toContain('唯一')
  for (const [text, change] of [
    ['周末提醒原样发送', '改成不确定'],
    ['周报周五14点和18点发送', '之前说错了，改成16点'],
    ['内部周报每周三14点发布', '改成星期四13点'],
    ['每周一写日报', '之前说错了，改成周一'],
    ['每周二和周二', '不是周二，是周五'],
    ['周一。周二', '改成周四'],
    ['会议周一', '以后会议改为周三，改完通知大家'],
    ['蓝色主题', '把报告改成计划'],
  ] as const) {
    await send('记住偏好：' + text)
    expect(await send(change)).toContain('唯一')
    expect(await readFile(path, 'utf8')).toContain(text)
  }
  expect(http).not.toHaveBeenCalled()
})

it('rejects missing, retired, oversized and redirected Wiki evidence, skips fenced secrets and prefers current published material', async () => {
  const file = '工作/水印密度.md'
  const draft = '工作/水印密度草稿.md'
  await mkdir(join(root, '工作'))
  await writeFile(join(root, draft), '---\nstatus: draft\n---\n水印密度初稿')
  http.mockImplementation(async () => Response.json({ results: [wiki(file, '水印密度旧摘要'), wiki(draft, '初稿')] }))
  await writeFile(join(root, file), '---\nstatus: archived\n---\n水印密度历史版本')
  expect(await send('上次水印密度怎么定的')).toContain('初稿')
  for (const value of ['---\n水印密度', '# 水印密度已废弃', '水印密度'.repeat(160000)]) {
    await writeFile(join(root, file), value)
    expect(await send('那之前为什么这么定')).toContain('初稿')
  }
  await writeFile(join(root, file), '无关话题\n水印密度质量门\n~~~\n水印密度机密\n~~~\n水印密度 token=private\n水印密度当前值 20')
  const verified = await send('上次水印密度怎么定的')
  expect(verified).toContain('当前值 20')
  expect(verified).not.toMatch(/初稿|private|机密/)
  await rm(join(root, file))
  await symlink(join(root, draft), join(root, file))
  expect(await send('当时原因呢')).not.toContain('当前值 20')
})

it('keeps unrelated works separate, expires an idle subject and refuses to reuse private topics after an opt-out', async () => {
  const { threads } = await import('../local-client/thread.ts')
  const store = threads()
  const other = { header: session.header, id: 'session-other' } as Agent['session']
  const time = vi.spyOn(Date, 'now').mockReturnValue(2000)
  store.start(session, '我的持仓理财', 'one')
  store.start(other, '周报发布', 'two')
  expect(store.start(session, '当时怎么定的', 'three').current?.topic).toContain('生活区')
  expect(store.start(other, '之前为什么这么定', 'four').current?.topic).not.toContain('生活区')
  store.start(session, '不查历史', 'five')
  expect(store.start(session, '当时怎么定的', 'six').current).toBeUndefined()
  time.mockReturnValue(602001)
  expect(store.start(other, '当时怎么定的', 'seven').current).toBeUndefined()
  expect(store.start(other, '谢谢', 'eight').current?.topic).toBe('')
})

it('keeps corrected text eligible in live Wiki excerpts and enforces the output cap on duplicate and escaped lines', async () => {
  const { wikiResult } = await import('../local-client/current.ts')
  const row = { source: '工作/水印密度.md', excerpt: '密度当前 20', draft: false }
  const result = wikiResult('sample', [row, row, { ...row, excerpt: '"'.repeat(800) }])
  expect(result.split('\n')).toHaveLength(2)
  await mkdir(join(root, '工作'))
  await writeFile(join(root, row.source), '水印密度当前 20')
  await send('记住偏好：水印密度当前 10')
  await send('纠正偏好：10改为20')
  http.mockResolvedValueOnce(Response.json({ results: [wiki(row.source, '旧摘要')] }))
  expect(await send('上次水印密度怎么定的')).toContain('当前 20')
  const dir = join(root, '.claudian/sessions')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'old.meta.json'), JSON.stringify({ title: '水印密度当前 10', id: 'old', providerId: 'claude' }))
  expect(await send('列出 Claudian 会话')).toBe('[]')
})

it('ranks explicit experience-only queries without treating Hindsight responses as current Wiki text', async () => {
  for (const text of ['运营周报固定周一发布', '产品周报固定周二发布']) await answer(text, '好\n' + mark(text, 'experience'))
  http.mockResolvedValue(Response.json({ results: [] }))
  expect(await send('上次周报项目经验怎么定的')).toContain('周一发布')
  expect(await send('上次日报项目经验怎么定的')).toBe('[]')
  expect(await send('查看周报项目经验')).toContain('周二发布')
  expect(http).toHaveBeenCalledTimes(1)
})

it('retains the specific subject when a causal sentence covers only one part of a two-part question', async () => {
  const file = '工作/会话组与扩展隔离.md'
  await mkdir(join(root, '工作'))
  await writeFile(join(root, file), [
    '会话隔离仅影响当前会话分组', '扩展需要显式登记', '扩展因为权限限制需要单独确认',
  ].join('\n'))
  http.mockResolvedValueOnce(Response.json({ results: [wiki(file, '旧摘要')] }))
  const ask = async (question: string) => {
    const response = JSON.parse(await send(question)) as Array<{ content: Array<{ text: string }> }>
    const item = JSON.parse(response[0]!.content[0]!.text.split('\n')[1]!) as { source: string; excerpt: string }
    return item.excerpt
  }
  const initial = await ask('上次会话组隔离与扩展隔离是怎么定的？')
  const follow = await ask('那之前为什么这么定？')
  expect([initial, follow]).toMatchInlineSnapshot(`
    [
      "会话隔离仅影响当前会话分组
    扩展需要显式登记",
      "会话隔离仅影响当前会话分组
    扩展因为权限限制需要单独确认",
    ]
  `)
  expect(http).toHaveBeenCalledTimes(1)
})

it('finds a new Wiki note in both providers without a retention request and rechecks exclusions, edits and deletion', async () => {
  http.mockImplementation(async () => Response.json({ results: [] }))
  const status = async () => (await (await request()).json() as { wiki: { count: number; state: string } }).wiki
  await vi.waitFor(async () => { expect(await status()).toEqual({ state: 'ready', count: 0 }) })
  const dir = join(root, '工作/02-wiki')
  await mkdir(dir, { recursive: true })
  const source = '工作/02-wiki/运营周报.md'
  await writeFile(join(root, source), '每周三发布，由产品组负责。')
  await vi.waitFor(async () => { expect(await status()).toEqual({ state: 'ready', count: 1 }) }, { timeout: 4000 })
  for (const provider of ['maiko-claude', 'maiko-codex']) {
    const hit = await send('上次运营周报怎么定的？', provider)
    expect(hit).toContain(source)
    expect(hit).toContain('周三发布')
  }
  await writeFile(join(dir, '.temp'), '运营周报当前周五发布，因为要避免月底冲突')
  await rename(join(dir, '.temp'), join(root, source))
  expect(await send('当时为什么这么定？')).toContain('周五发布')
  expect(http).not.toHaveBeenCalled()
  await writeFile(join(root, source), '---\nstatus: draft\n---\n运营周报周五发布')
  http.mockImplementation(async () => Response.json({ results: [wiki(source, '运营周报上周发布')] }))
  expect(await send('上次运营周报怎么定的？')).toContain('draft')
  expect(http).toHaveBeenCalledTimes(1)
  http.mockClear()
  const list = await parse(await request())
  expect((await request({ action: { op: 'exclude', target: source }, revision: list.revision })).status).toBe(200)
  expect(await send('上次运营周报怎么定的？')).toBe('[]')
  expect(http).toHaveBeenCalledTimes(1)
  await rm(dir, { recursive: true })
  await vi.waitFor(async () => { expect(await status()).toEqual({ state: 'ready', count: 0 }) }, { timeout: 4000 })
}, 12000)
