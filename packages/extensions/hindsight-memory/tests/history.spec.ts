/** Keyless transcript fixtures. No CLI processes, network calls or real user history. */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { historyLookup } from '../local-client/history.ts'
import { apply } from '../local-client/host.ts'

let home: string
let root: string
let project: string
let metadata: string
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'history-')))
  root = join(home, 'wiki')
  metadata = join(root, '.claudian/sessions')
  project = join(home, '.claude/projects', root.replace(/[^a-zA-Z0-9]/g, '-'))
  await mkdir(join(metadata, 'devices/device-01'), { recursive: true })
  await mkdir(project, { recursive: true })
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

function fixture(lines: object[]) {
  return lines.map(line => JSON.stringify(line)).join('\n') + '\n'
}

function claude(id: string, text: string, extra?: object) {
  return { type: 'user', sessionId: id, cwd: root, message: { content: text }, ...extra }
}

async function sidecar(id: string, title: string, sessionId: string, more?: object) {
  await writeFile(join(metadata, id + '.meta.json'), JSON.stringify({
    providerId: 'claude', id, title, sessionId, lastActivityAt: 1000, ...more,
  }))
}

async function run(prompt: string, ctx = {} as Context) {
  const lookup = historyLookup(ctx, root, 'current', prompt, home)
  if (!lookup) throw Error('expected an explicit command')
  const result = await lookup(new AbortController().signal)
  expect(result.length).toBeLessThanOrEqual(1500)
  return result
}

it('lists title, source and time without a body, then takes only the chosen Claudian turn and filters tools and stale siblings', async () => {
  await sidecar('devices/device-01/a', '周报模板', 'old', { id: 'a', providerState: { providerSessionId: 'real' } })
  await sidecar('b', '周报模板', 'absent')
  await sidecar('c', '项目周报', 'bad', { linkedContentPath: '生活/个人.md' })
  await writeFile(join(project, 'real.jsonl'), fixture([
    claude('real', '最早请求'), claude('real', '请校对最后版本'),
    claude('real', '工具噪声', { isMeta: true }), claude('real', '子任务', { isSidechain: true }),
    claude('real', '工作区外', { cwd: home }), claude('foreign', '错误来源'),
    claude('real', '', { type: 'assistant', message: { content: [{ type: 'thinking', text: '不可见' }, { type: 'text', text: '已校对' }] } }),
    claude('real', '', { message: { content: [{ type: 'tool_result', content: '工具输出' }] } }),
  ]))
  const options = await run('接手 Claudian 周报会话')
  expect(options).toContain('仅列出')
  expect(options.split('\n')).toHaveLength(3)
  expect(options).not.toContain('已校对')
  const row = options.split('\n').find(line => line.includes('"missing":false'))
  const code = row?.match(/CL-[A-F0-9]{10}/)?.[0]
  if (!code) throw Error('missing candidate code')
  const selected = await run('接手会话 ' + code)
  expect(selected).toContain('末次要求：请校对最后版本')
  expect(selected).toContain('末次回复：已校对')
  expect(selected).not.toMatch(/工具|不可见|最早请求|子任务|工作区外|错误来源/)
  expect(await run('列出 Claude Code 会话')).not.toContain('请校对')
  const missing = options.split('\n').find(line => line.includes('"missing":true'))?.match(/CL-[A-F0-9]{10}/)?.[0]
  if (!missing) throw Error('missing title-only code')
  expect(await run('接手会话 ' + missing))
    .toContain('未取得可用正文')
})

it('rejects path traversal, symlinks, malformed rows, automation prompts, secrets and mismatched Claude workspaces', async () => {
  await sidecar('a', '外部文件', '../escape')
  await writeFile(join(metadata, 'broken.meta.json'), '{')
  await writeFile(join(home, 'outside'), fixture([claude('link', '外部')]))
  await symlink(join(home, 'outside'), join(project, 'link.jsonl'))
  await writeFile(join(project, 'wrong.jsonl'), fixture([claude('wrong', '其他项目', { cwd: home })]))
  await writeFile(join(project, 'cli.jsonl'), fixture([claude('cli', '检查资料'), claude('cli', 'cookie: hidden')]) + '{')
  await writeFile(join(project, 'mirror.jsonl'), fixture([claude('mirror', 'user: 重复记录')]))
  await writeFile(join(project, 'auto.jsonl'), fixture([claude('auto', '自动', { entrypoint: 'sdk-py' })]))
  expect(await run('接手 Obsidian 外部文件会话')).toContain('未取得可用正文')
  const list = await run('列出 Claude Code 最近的会话')
  expect(list).toContain('检查资料')
  expect(list).not.toMatch(/其他项目|外部|重复记录|自动|hidden/)
  expect(await run('接手 Claude Code 检查资料会话')).not.toContain('hidden')
})

it('uses only the selected Codex workspace, validates its rollout header and excludes hidden messages, tools and progress', async () => {
  const dir = join(home, '.codex/sessions')
  await mkdir(dir, { recursive: true })
  const db = new DatabaseSync(join(home, '.codex/state_5.sqlite'))
  db.exec('create table threads(id, title, updated_at, rollout_path, cwd, archived, agent_role)')
  const add = db.prepare('insert into threads values(?,?,1234,?,?,?,NULL)')
  const file = join(dir, 'rollout-001.jsonl')
  add.run('001', '验收计划', file, root, 0)
  add.run('002', '其他项目', join(dir, '002.jsonl'), home, 0)
  add.run('003', '已归档', join(dir, '003.jsonl'), root, 1)
  add.run('004', '外部', join(home, '004.jsonl'), root, 0)
  db.close()
  const message = (role: string, text: string, phase?: string) => ({
    type: 'response_item', payload: { type: 'message', role, phase, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] },
  })
  const raw = fixture([
    { type: 'session_meta', payload: { id: '001', cwd: root } }, message('user', '核对验收'),
    message('assistant', '已完成核对', 'final_answer'), message('assistant', '进度', 'commentary'),
    message('developer', '隐藏'), message('user', '# AGENTS.md instructions'),
  ])
  await writeFile(file, raw)
  const result = await run('接手 Codex 验收计划的会话')
  expect(result).toContain('核对验收')
  expect(result).toContain('已完成核对')
  expect(result).not.toMatch(/进度"|隐藏|AGENTS/)
  expect((await run('列出 Codex 会话')).split('\n')).toHaveLength(2)
  expect(await readFile(file, 'utf8')).toBe(raw)
  await writeFile(file, raw.replace(root, home))
  expect(await run('接手 Codex 验收计划会话')).toContain('未取得可用正文')
  await writeFile(file, raw + fixture([{ type: 'turn_context', payload: { cwd: home } }]))
  expect(await run('接手 Codex 验收计划会话')).toContain('未取得可用正文')
})

it('isolates MAIKO sessions and hands over through the existing recall message without running a search service or agent', async () => {
  const ctx = new Context()
  const http = vi.fn()
  vi.stubGlobal('fetch', http)
  const headers = ['current', 'child', 'archived', 'changed', 'active', 'other', 'cached', 'blank'].map(id => ({
    header: { id, cwd: id === 'other' ? home : root, origin: id === 'child' ? 'subagent' : undefined, createdAt: 1200 },
  }))
  const readSession = vi.fn(async () => ({ events: [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '最后的问题' }] } },
    { type: 'user/message', data: { source: { kind: 'plugin:hindsight' }, content: '旧召回' } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已经核对' }] } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'tool-call' }, { type: 'text', text: '工具' }] } } },
  ] }))
  ctx.provide('sessionQuery', { listSessions: () => headers, readSession } as never)
  ctx.provide('workspaceRegistry', { archivedSessionIds: ['archived'] } as never)
  ctx.provide('sessions', { get: (id: string) => id === 'active' ? {} : undefined } as never)
  ctx.provide('sessionProjections', { snapshot: () => ({ values: { title: '活跃会话' } }) } as never)
  ctx.provide('sessionProjectionCache', { cachedSnapshot: (header: { id: string }) => ({
    values: { title: header.id === 'blank' ? '' : '资料检查', workingDirectory: header.id === 'changed' ? home : root, sessionListMetadata: { lastPromptAt: 1333 } },
  }) } as never)
  try {
    const list = await run('列出 MAIKO 会话', ctx)
    expect(list.split('\n')).toHaveLength(3)
    expect(readSession).not.toHaveBeenCalled()
    apply(ctx, { workspace: root, bank: 'test' })
    const agent = { session: { id: 'current', header: { cwd: root } } } as Agent
    const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '接手 MAIKO 资料检查会话' }] })]
    const result = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
      turn: 1, step: 1, messages, signal: new AbortController().signal, modelSelection: { provider: 'maiko-codex', model: 'default' },
    }, async () => ({ kind: 'enter' as const, messages, startsRequestSeries: true }))
    expect(JSON.stringify(result)).toContain('已经核对')
    expect(JSON.stringify(result)).not.toMatch(/工具|旧召回/)
    expect(readSession).toHaveBeenCalledOnce()
    expect(readSession).toHaveBeenCalledWith('cached')
    expect(http).not.toHaveBeenCalled()
  } finally { await ctx.fiber.dispose() }
})

it('ignores editing, negative instructions, examples and ambiguous follow-ups and bounds history-only searches', async () => {
  for (const prompt of ['不要接手之前会话', '帮我润色会话记录', '接手', '查找会话示例', '接手 Codex 会话 MK-0123456789']) {
    expect(historyLookup({} as Context, root, 'other', prompt, home)).toBeUndefined()
  }
  for (let index = 0; index < 6; index++) await sidecar(String(index), '规划' + String(index), String(index))
  expect((await run('列出最近会话')).split('\n')).toHaveLength(5)
  const reader = historyLookup({} as Context, root, 'other', '列出 Claudian 会话', home)
  await expect(reader?.(AbortSignal.abort())).rejects.toThrow()
})

it('reads the ends of long transcripts, discards partial lines, interrupted prompts and intermediate tool messages', async () => {
  const file = join(project, 'long.jsonl')
  await writeFile(file, fixture([claude('long', '发布安排' + '文'.repeat(400)), { noise: 'x'.repeat(2200000) },
    claude('long', '最后一轮'), claude('long', '[Request interrupted]'),
    claude('long', '', { type: 'assistant', message: { content: [{ type: 'tool_use' }, { type: 'text', text: '中间态' }] } }),
    claude('long', '', { type: 'assistant', message: { content: '发布成功' } })]) + 'null\n')
  const results = await run('查找 Claude Code 发布安排会话')
  const code = results.match(/CC-[0-9A-F]{10}/)?.[0]
  if (!code) throw Error('missing Claude Code row')
  const later = await run('接手会话 ' + code)
  expect(later).toContain('最后一轮')
  expect(later).toContain('发布成功')
  expect(later).not.toMatch(/中间态|interrupted/)
  expect(await run('接手会话 CC-0000000000')).toContain('未命中')
})

it('handles missing directories, non-files and invalid metadata, and never borrows a personal session on a work query', async () => {
  await rm(join(metadata, 'devices'), { recursive: true })
  await mkdir(join(project, 'folder.jsonl'))
  await writeFile(join(project, 'bad.jsonl'), 'null\n')
  await sidecar('test', '理财', 'p', { lastActivityAt: undefined })
  await sidecar('ignored', '伪造标题', 'x', { providerId: 'unknown' })
  await writeFile(join(project, 'p.jsonl'), fixture([claude('p', '投资回顾')]))
  expect(await run('列出最近会话')).not.toMatch(/理财|伪造标题/)
  expect(await run('接手 Claudian 理财会话')).toContain('投资回顾')
  await rm(metadata, { recursive: true })
  await writeFile(metadata, '')
  expect(await run('列出 Claudian 最近会话')).toContain('未命中')
  await mkdir(join(home, '.codex'))
  await symlink(metadata, join(home, '.codex/state_5.sqlite'))
  expect(await run('列出 Codex 会话')).toContain('未命中')
})

it('offers a shortlist rather than guessing when another provider failed or no topic was supplied', async () => {
  await sidecar('single', '发布安排', 'p')
  await writeFile(join(project, 'p.jsonl'), fixture([claude('p', '本轮正文')]))
  expect(await run('接手发布安排会话')).toContain('部分来源')
  expect(await run('接手发布安排会话')).not.toContain('本轮正文')
  expect(await run('接手 Claudian 上次会话')).toContain('仅列出')
})

it('keeps escaped excerpts within budget, preserves the selected source and skips a session after its working directory changes', async () => {
  await sidecar('record', '长文本', 'note')
  await writeFile(join(project, 'note.jsonl'), fixture([
    claude('note', '请检查' + '"'.repeat(450)), claude('note', '', { type: 'assistant', message: { content: '"'.repeat(2400) } }),
  ]))
  const result = await run('接手 Claudian 长文本会话')
  expect(result).toContain('末次要求')
  expect(result).toContain('…')
  const ctx = new Context()
  ctx.provide('workingDirectory', { get: () => home } as never)
  try {
    apply(ctx, { workspace: root, bank: 'test' })
    const agent = { session: { id: 'current', header: { cwd: root } } } as Agent
    const messages = [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '列出历史会话' }] })]
    const result = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
      turn: 1, step: 1, messages, signal: new AbortController().signal, modelSelection: { provider: 'maiko-claude', model: 'default' },
    }, async () => ({ kind: 'enter' as const, messages, startsRequestSeries: true }))
    expect(result).toMatchObject({ messages })
  } finally { await ctx.fiber.dispose() }
})

it('returns complete JSON rows even when damaged metadata contains Unicode that expands during JSON escaping', async () => {
  for (let i = 0; i < 4; i++) await sidecar('damaged' + String(i), '资料' + '\ud800'.repeat(90), 'missing')
  const rows = (await run('列出 Claudian 会话')).split('\n').slice(1)
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.length).toBeLessThan(4)
  for (const row of rows) expect(JSON.parse(row)).toMatchObject({ missing: true })
})
