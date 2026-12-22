/** Exercise the pre-step waterfall with a real vault and isolated HTTP responses. */
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent, type PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apply } from '../src/index.ts'

let root: string
let ctx: Context
const bank = 'history'
const http = vi.fn<typeof fetch>()
const note = '工作/水印密度.md'
const fact = (path = note, text = '水印密度调整', area = '工作') => ({
  metadata: { relpath: path }, text, tags: ['area:' + area, 'vault'],
})
const user = (text: string) => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
const prompt = '上次水印密度怎么定的？'

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'maiko-recall-')))
  await mkdir(join(root, '工作'))
  await writeFile(join(root, note), 'sample')
  ctx = new Context()
  vi.stubEnv('HINDSIGHT_DISABLED', undefined)
  vi.stubGlobal('fetch', http.mockReset())
})

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await ctx.fiber.dispose()
  await rm(root, { recursive: true, force: true })
})

function install() {
  apply(ctx, { localRecall: { workspace: root, bank } })
}

async function step(messages: UserMessage[], header: object = { cwd: root }, signal = new AbortController().signal, reject = false) {
  const agent = { session: { header } } as Agent
  const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    turn: 1, step: 1, messages, signal, modelSelection: { provider: 'maiko-codex', model: 'default' },
  }, async (): Promise<PreStepDecision> => reject ? { kind: 'reject' } : { kind: 'enter', messages, startsRequestSeries: true })
  return decision.kind === 'enter' ? decision.messages : []
}

it('skips routine editing, context-only follow-ups, explicit exclusions, handovers and tool continuations', async () => {
  install()
  for (const input of ['帮我修改文档', '上次水印只看当前原文', '接手上次水印会话', '按照之前的方案继续', '上次水印' + 'a'.repeat(500)]) {
    await step([user(input)])
  }
  await step([])
  await step([user(prompt)], {})
  await step([user(prompt)], { cwd: root + '-other' })
  await step([user(prompt)], { cwd: root, origin: 'subagent' })
  await step([user(prompt)], { cwd: root }, AbortSignal.abort())
  await step([user(prompt)], { cwd: root }, undefined, true)
  const attachment = { attachmentId: 'image' as never, mediaType: 'image/png' as const, width: 1, height: 1, bytes: 10 }
  await step([createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment }] })])
  expect(http).not.toHaveBeenCalled()
})

it('does not mount a writer or use a default bank when an opt-out or invalid local binding is supplied', async () => {
  apply(ctx, { localRecall: { workspace: 'relative', bank } })
  apply(ctx, { localRecall: { workspace: root, bank: '../rules' } })
  apply(ctx, { localRecall: { workspace: root, bank: 'maiko-rules' } })
  vi.stubEnv('HINDSIGHT_DISABLED', 'true')
  install()
  await step([user(prompt)])
  expect(http).not.toHaveBeenCalled()
})

it('keeps only relevant live sources despite missing metadata, stale policy, duplicates and links leaving the vault', async () => {
  install()
  await symlink(join(root, note), join(root, '工作/水印链接.md'))
  await writeFile(join(root, '工作/日志.md'), '')
  http.mockResolvedValueOnce(Response.json({ results: [
    null, { metadata: null }, { metadata: {} }, { ...fact(), tags: null }, { ...fact(), metadata: {} },
    fact('生活/水印.md'), fact('工作/../水印.md'), fact('工作/水印链接.md'), fact('工作/水印缺失.md'),
    fact(note, 'obsidian://open'), fact(note, '旧版', '生活'), { ...fact(), tags: ['area:工作', 'vault', 'rules'] },
    { ...fact(), metadata: { relpath: note, status: '已被取代（superseded）' } },
    fact('工作/日志.md'), fact(note, '  '), { ...fact(), tags: ['area:工作'] },
    { ...fact(), tags: ['vault', 'area:工作', 'state:draft'] }, fact(note, '重复'),
  ] }))
  const messages = await step([user(prompt)])
  expect(messages).toHaveLength(2)
  const source = messages[1]?.source
  expect(source).toMatchObject({ kind: 'plugin:hindsight', form: 'recall' })
  expect(source?.kind === 'plugin:hindsight' && Number.isInteger(source.elapsedMs)).toBe(true)
  const text = JSON.stringify(messages[1]?.content)
  expect(text).toContain(note)
  expect(text).toContain('draft')
  expect(text).not.toMatch(/重复|obsidian|日志|缺失|链接/)
  expect(http).toHaveBeenCalledWith('http://127.0.0.1:8888/v1/default/banks/history/memories/recall',
    expect.objectContaining({ method: 'POST', redirect: 'error' }))
  await step(messages)
  expect(http).toHaveBeenCalledTimes(1)
})

it('limits long results to 1500 characters and short ones to four unique documents with better titles first', async () => {
  install()
  const results = []
  for (let i = 0; i < 6; i++) {
    const path = '工作/水印' + String(i) + '.md'
    await writeFile(join(root, path), '')
    results.push(fact(path, '密度' + String(i)))
  }
  http.mockResolvedValueOnce(Response.json({ results: [...results, fact()] }))
  http.mockResolvedValueOnce(Response.json({ results }))
  http.mockResolvedValueOnce(Response.json({ results: results.map(x => ({ ...x, text: x.text.repeat(300) })) }))
  for (const n of [1, 4, 3]) {
    const block = (await step([user(prompt)]))[1]?.content[0]
    if (block?.type !== 'text') throw Error('missing recall')
    expect(block.text.length).toBeLessThanOrEqual(1500)
    expect(block.text.split('\n')).toHaveLength(n + 1)
    if (n === 1) expect(block.text.split('\n')[1]).toContain(note)
  }
})

it('uses separate work and personal tags on concurrent sessions and drops mismatched sources', async () => {
  install()
  await mkdir(join(root, '生活'))
  await writeFile(join(root, '生活/家庭理财.md'), '')
  http.mockImplementation(async () => Response.json({ results: [fact(), fact('生活/家庭理财.md', '家庭理财', '生活')] }))
  const [work, personal] = await Promise.all([step([user(prompt)]), step([user('上次家庭理财怎么定的')])])
  expect(JSON.stringify(work)).not.toContain('生活')
  expect(JSON.stringify(personal[1])).toContain('生活/家庭理财.md')
  expect(JSON.stringify(personal)).not.toContain('水印')
  expect(http.mock.calls.map(call => (JSON.parse(call[1]?.body as string) as { tags: string[] }).tags)).toEqual([['area:工作', 'vault'], ['area:生活', 'vault']])
})

it('lets the conversation continue after service failure, empty response or a hung request at the two-second deadline', async () => {
  install()
  const timeout = new AbortController()
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
  http.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(new Response('', { status: 500 }))
    .mockResolvedValueOnce(Response.json({ results: [] })).mockImplementationOnce(() => new Promise(() => {}))
  for (let i = 0; i < 3; i++) expect(await step([user(prompt)])).toHaveLength(1)
  const pending = step([user(prompt)])
  await vi.waitFor(() => { expect(http).toHaveBeenCalledTimes(4) })
  timeout.abort()
  expect(await pending).toHaveLength(1)
  expect(timer).toHaveBeenCalledWith(2000)
})
