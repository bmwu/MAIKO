/** DSH Loader, real file tools and workbench CLI adapters. External model and memory responses are scripted. */
import { scriptedClaude } from '../../../api/session-controller/tests/claude-fixture.ts'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt, { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'
import { installWorkbenchCli } from '../../../api/session-controller/src/cli-chat.ts'
import LocalSubprocess from '../../../subprocess/subprocess-local/src/index.ts'
import * as Observations from '../../../fs/fs-observation-policy/src/index.ts'
import * as Changes from '../../../deliverables/workspace-changes/src/index.ts'
import { loopbackModel, replacement } from './claude-loopback.ts'
import * as instructions from '../src/index.ts'

const preference = '撰写产品方案前先调研已有源码。'
type Packet = { id?: number; method: string; params: { developerInstructions?: string; input?: { text: string }[] } }
const note = '_memory/_preferences.md'

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'maiko-memory-'))
  const ctx = new Context()
  onTestFinished(async () => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await ctx.fiber.dispose()
    await rm(home, { recursive: true, force: true })
  })
  const cwd = join(home, 'vault')
  await mkdir(cwd)
  vi.stubEnv('DSH_HOME', home)
  vi.stubEnv('DSH_AGENTS_HOME', home)
  vi.stubEnv('PATH', home)
  vi.stubEnv('CODEX_HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', home)
  for (const bin of ['claude', 'codex']) await writeFile(join(home, process.platform === 'win32' ? bin + '.exe' : bin), '', { mode: 0o755 })
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LocalFileSystem, { cwd })
  await ctx.plugin(ToolFs)
  await ctx.plugin(Loader)
  ctx.loader.builtins.instructions = instructions
  await ctx.loader.root.update([{ id: 'instructions', name: 'cordis:instructions', config: { maxBytes: 65536, personalMemoryBytes: 8192 } }])
  await ctx.loader.await()
  await ctx.plugin(AgentLoop, { agents: [] })
  const create = (id: string, provider: string, directory = cwd) =>
    ctx.agentLoop.create(brandString<SessionId>(id), { provider, model: 'default' }, { cwd: directory })
  return { ctx, home, cwd, create }
}

it('persists Claude’s explicit preference through DSH write and supplies it to a new Codex chat without replaying the old conversation', async () => {
  const { ctx, cwd, create } = await fixture()
  const claudeInstructions: string[] = []
  const codexRequests: string[] = []
  ctx.provide('subprocess', {
    spawn({ argv }: { argv: string[] }) {
      const stdin = new PassThrough()
      const stdout = new PassThrough()
      const send = (value: unknown) => stdout.write(JSON.stringify(value) + '\n')
      if (!argv.includes('app-server')) {
        return scriptedClaude(({ prompt }) => prompt
          ? { name: 'write', arguments: { file_path: note, content: '## Active\n- ' + preference } }
          : '已保存', claudeInstructions)
      }
      stdin.on('data', (data: Buffer) => {
        const text = data.toString()
        codexRequests.push(text)
        const { id } = JSON.parse(text) as Packet
        if (id === 1) send({ id, result: {} })
        if (id === 4) send({ id, result: { config: { developer_instructions: 'Existing guidance' } } })
        if (id === 2) send({ id, result: { thread: { id: 'new' } } })
        if (id === 3) {
          send({ id, result: { turn: { id: 'turn' } } })
          send({ method: 'item/agentMessage/delta', params: { threadId: 'new', delta: 'ok' } })
          send({ method: 'turn/completed', params: { threadId: 'new', turn: { id: 'turn', status: 'completed' } } })
        }
      })
      return { stdin, stdout, terminate: () => stdout.end(), done: Promise.resolve() }
    },
  } as never)
  installWorkbenchCli(ctx)
  const run = async (provider: string, text: string) => {
    const agent = await create(provider, provider)
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
    await agent.whenIdle()
    return agent.session.snapshotEvents()
  }
  const events = await run('maiko-claude', '记住这个，以后都这样做。' + preference)
  expect(claudeInstructions[0]).toContain('Personal memory')
  expect(events.some(event => event.type === 'tool/result')).toBe(true)
  expect(await readFile(join(cwd, note), 'utf8')).toContain(preference)
  await writeFile(join(cwd, '_memory/_people.md'), 'private unrelated contact')
  const fresh = await run('maiko-codex', '帮我写个产品方案')
  const packets = codexRequests.map(text => JSON.parse(text) as Packet)
  const system = packets.find(packet => packet.method === 'thread/start')?.params.developerInstructions
  expect(system).toContain('Existing guidance')
  expect(system).toContain('Personal memory')
  expect(system).not.toContain(preference)
  const input = packets.find(packet => packet.method === 'turn/start')?.params.input?.[0]?.text
  expect(input).toContain(preference)
  expect(input).not.toContain('记住这个')
  expect(input).not.toContain('private unrelated contact')
  expect(JSON.stringify(fresh.filter(event => event.type === 'user/message'))).toContain(preference)
})

it('respects manual edits, removals, literal placeholders, working directories and Loader disposal', async () => {
  const { ctx, cwd, create, home } = await fixture()
  const agent = await create('manual', 'deepseek')
  const render = async (current = agent) => renderContextSnapshot(await ctx.systemPrompt.assemble({ agent: current }))
  await mkdir(join(cwd, '_memory'))
  expect(await render()).toContain('(none)')
  await writeFile(join(cwd, note), '---\nkey: hidden\n---\n## Active\n- {{literal}}\n## Fading\n- obsolete')
  const snapshot = await render()
  expect(snapshot).toContain('{{literal}}')
  expect(snapshot).not.toMatch(/hidden|obsolete/)
  await writeFile(join(cwd, note), preference)
  expect(await render()).toContain(preference)
  expect(await render(await create('other', 'deepseek', home))).not.toContain(preference)
  await rm(join(cwd, note))
  expect(await render()).toContain('(none)')
  await ctx.loader.root.update([])
  await ctx.loader.await()
  expect(await render()).not.toContain('_preferences.md')
  expect(renderPrompt(await ctx.systemPrompt.assemble({ agent }))).not.toContain('Personal memory')
})

it('does not follow a linked directory or file, silently load part of a large preference, or block a chat on I/O failure', async () => {
  const { ctx, cwd, create, home } = await fixture()
  const agent = await create('safe', 'deepseek')
  const render = async () => renderContextSnapshot(await ctx.systemPrompt.assemble({ agent }))
  const dir = join(cwd, '_memory')
  const path = join(cwd, note)
  await symlink(home, dir, 'junction')
  expect(await render()).toContain('directory unavailable')
  await rm(dir)
  await mkdir(dir)
  await symlink(home, path, 'junction')
  expect(await render()).toContain('Preferences unavailable')
  await rm(path)
  await writeFile(path, '好'.repeat(2731))
  expect(await render()).toContain('too large')
  await writeFile(path, '好'.repeat(2730) + 'ok')
  expect(await render()).toContain('好ok')
  vi.spyOn(ctx.fs, 'contains').mockReturnValueOnce(false)
  expect(await render()).toContain('outside workspace')
  vi.spyOn(ctx.fs, 'lstat').mockRejectedValueOnce(new Error('read error'))
  expect(await render()).toContain('Do not assume')
  expect(renderPrompt(await ctx.systemPrompt.assemble())).not.toContain('Personal memory')
})

it('routes native Hindsight page recall and a full page read through the workbench, scoped to the opted-in vault', async () => {
  const { ctx, cwd, create, home } = await fixture()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  for (const key of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(key, home)
  for (const key of Object.keys(process.env)) if (key.startsWith('HINDSIGHT_')) vi.stubEnv(key, undefined)
  const config = join(home, 'coding-agent.json')
  vi.stubEnv('HINDSIGHT_CONFIG', config)
  await writeFile(config, JSON.stringify({
    serverMode: 'self-hosted', apiUrl: 'http://127.0.0.1:1', autoSeed: false, autoUpdate: false,
    autoInject: 'pages', retainSessions: false, optInOnly: true, mapPathToBank: { [cwd]: 'fixture-vault' },
  }))
  const routes: string[] = []
  const page = { id: 'kp-decision', name: 'Tradeoffs', kind: 'page' }
  vi.stubGlobal('fetch', async (url: string) => {
    const { pathname } = new URL(url)
    routes.push(pathname)
    if (pathname.endsWith('/pages/search')) return Response.json({ results: [{ ...page, snippet: 'prior-decision-excerpt' }] })
    if (pathname.endsWith('/pages/kp-decision')) return Response.json({ ...page, body: 'full-decision-detail' })
    if (pathname.endsWith('/pages/tree')) return Response.json({ roots: [page] })
    return Response.json({})
  })
  const existing = await ctx.agents.create({
    sessionId: brandString<SessionId>('pre-existing'), agentOptions: { provider: 'maiko-claude', model: 'default' },
    meta: { cwd: home },
  })
  const hindsight = await import('../../../extensions/hindsight-memory/src/index.ts')
  ctx.loader.builtins.hindsight = hindsight
  await ctx.loader.root.update([
    { id: 'instructions', name: 'cordis:instructions', config: { maxBytes: 65536, personalMemoryBytes: 8192 } },
    { id: 'memory', name: 'cordis:hindsight' },
  ])
  await ctx.loader.await()
  expect(ctx.tools.get('hindsight_search_pages', existing.agent)).toBeUndefined()
  await existing.dispose()
  const prompts: string[] = []
  ctx.provide('subprocess', {
    spawn() {
      return scriptedClaude(({ prompt, tools, result }) => {
        prompts.push(prompt ? JSON.stringify({ prompt, tools }) : JSON.stringify(result))
        return prompts.length === 1 ? { name: 'hindsight_read_page', arguments: { page_id: page.id } } : 'ok'
      })
    },
  } as never)
  installWorkbenchCli(ctx)
  const ask = async (id: string, dir: string) => {
    const agent = await create(id, 'maiko-claude', dir)
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Which tradeoff did we choose?' }] }))
    await agent.whenIdle()
  }
  await ask('enabled-workspace', cwd)
  expect(routes, JSON.stringify(routes)).toContain('/v1/default/banks/fixture-vault/pages/search')
  expect(prompts[0]).toContain('Recalled background only')
  expect(prompts[0]).toContain('prior-decision-excerpt')
  expect(prompts[0]).toContain('"hindsight_read_page"')
  expect(prompts[0]).not.toContain('"hindsight_ingest_document"')
  expect(routes, JSON.stringify(routes)).toContain('/v1/default/banks/fixture-vault/pages/kp-decision')
  expect(prompts[1]).toContain('full-decision-detail')
  expect(prompts[1]).not.toContain('prior-decision-excerpt')
  const before = routes.length
  await ask('excluded-workspace', home)
  expect(prompts[2]).not.toContain('hindsight_')
  expect(routes).toHaveLength(before)
  await ctx.loader.root.update([])
  await ctx.loader.await()
  expect(ctx.tools.get('hindsight_search_pages')).toBeUndefined()
})

it.skipIf(!process.env.MAIKO_TEST_CLAUDE)('uses one real CLI for 30 DSH file operations and a subsequent denial, with no user hooks and a non-Git diff', async () => {
  const executable = process.env.MAIKO_TEST_CLAUDE!
  const { ctx, home, cwd, create } = await fixture()
  const model = await loopbackModel()
  const marker = join(home, 'hook-marker')
  vi.stubEnv('HOME', home)
  await writeFile(join(cwd, 'sample.md'), 'one')
  await writeFile(join(home, 'settings.json'), JSON.stringify({
    env: { ANTHROPIC_MODEL: 'claude-sonnet-4-6', ANTHROPIC_API_KEY: 'local-fixture-only', ANTHROPIC_BASE_URL: model.url },
    hooks: Object.fromEntries(['SessionStart', 'Stop', 'UserPromptSubmit'].map(name =>
      [name, [{ hooks: [{ type: 'command', command: 'echo ' + name + ' >> "' + marker + '"' }] }]])),
  }))
  await ctx.plugin(LocalSubprocess)
  const launch = ctx.subprocess.spawn.bind(ctx.subprocess)
  const launches = vi.spyOn(ctx.subprocess, 'spawn').mockImplementation((spec) => {
    const env = spec.env
    if (env?.ANTHROPIC_BASE_URL !== model.url || env.ANTHROPIC_API_KEY !== 'local-fixture-only'
      || env.CLAUDE_CONFIG_DIR !== home || !spec.argv.includes('--setting-sources=')) throw new Error('Unsafe CLI fixture configuration')
    return launch({ ...spec, argv: [executable, ...spec.argv.slice(1)], env: {
      ...Object.fromEntries(Object.keys(process.env).map(key => [key, undefined])),
      HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', CLAUDE_CONFIG_DIR: home,
      ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY, ANTHROPIC_MODEL: env.ANTHROPIC_MODEL,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', ENABLE_TOOL_SEARCH: 'false', NO_PROXY: '127.0.0.1',
    } })
  })
  await ctx.plugin(Observations)
  await ctx.plugin(Changes, { timeoutMs: 3000, outputMaxBytes: 8388608, maxFiles: 500, maxFileBytes: 2097152, diffTimeoutMs: 100 })
  let refuse = false
  ctx.on('tools/pre-execute', async (_exec, next) => refuse ? { kind: 'deny', reason: 'fixture refusal' } : next())
  installWorkbenchCli(ctx)
  const agent = await create('probe', 'maiko-claude')
  for (const turn of [1, 2]) {
    refuse = turn === 2
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'fixture ' + turn }] }))
    await agent.whenIdle()
    expect(await readFile(join(cwd, 'sample.md'), 'utf8')).toBe(replacement)
  }
  const events = agent.session.snapshotEvents()
  const changes = events.filter(e => e.type === 'workspace/changes')
  expect(changes).toHaveLength(1)
  const seq = changes[0]!.seq
  expect(ctx.workspaceChanges.summary(agent.session.id, seq)).toMatchObject({ turn: 1, deleted: 1, total: 1 })
  const diff = await ctx.workspaceChanges.diff(agent.session.id, seq, 0, new AbortController().signal)
  expect(diff).toMatchObject({ kind: 'text' })
  expect(JSON.stringify(diff)).toContain('-one')
  expect(JSON.stringify(diff)).toContain('+two')
  expect(events.filter(e => e.type === 'tool/result').map(e => !!e.data.message.isError)).toEqual([...Array(30).fill(false), true])
  expect(model.count()).toBe(33)
  expect(launches).toHaveBeenCalledOnce()
  await ctx.fiber.dispose()
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
}, 30_000)
