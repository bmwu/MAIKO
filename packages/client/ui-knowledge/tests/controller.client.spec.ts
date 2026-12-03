/** State, byte fidelity, compare-and-swap saves and cancellation of the Knowledge controller. */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { KnowledgeController, isMarkdownPath, knowledgeTabId, type KnowledgeFilesRemote } from '../src/client/controller.ts'

const SESSION = 'knowledge-session' as SessionId
const ROOT = '/work/notes'
const encoder = new TextEncoder()

function readValue(text: string, version = 'v1') {
  const data = encoder.encode(text)
  return { absolutePath: `${ROOT}/guide.md`, version, bytes: data.byteLength, offset: 0, data, eof: true }
}

function writeValue(version: string) {
  return { absolutePath: `${ROOT}/guide.md`, version, bytes: 1, operation: 'update' as const }
}

function remote(overrides: Partial<KnowledgeFilesRemote> = {}): KnowledgeFilesRemote {
  return {
    readBytes: vi.fn(async () => ({ ok: true as const, value: readValue('# Guide\n') })),
    writeText: vi.fn(async () => ({ ok: true as const, value: writeValue('v2') })),
    ...overrides,
  }
}

async function settle(): Promise<void> { await Promise.resolve(); await Promise.resolve() }

describe('KnowledgeController', () => {
  it('opens exact UTF-8 bytes once, edits and saves with the observed version while preserving a newer draft', async () => {
    const save = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const files = remote({ writeText: vi.fn(() => save.promise) })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()

    const [loaded] = controller.state.getSnapshot().tabs
    expect(loaded).toMatchObject({ mode: 'edit', phase: 'ready', text: '# Guide\n', savedText: '# Guide\n', version: 'v1', title: 'guide.md' })
    expect(files.readBytes).toHaveBeenCalledOnce()
    controller.update(loaded!.id, '# Changed\n')
    controller.save(loaded!.id)
    controller.save(loaded!.id)
    controller.update(loaded!.id, '# Changed again\n')
    expect(files.writeText).toHaveBeenCalledWith(SESSION, `${ROOT}/guide.md`, { text: '# Changed\n', version: 'v1' })
    expect(files.writeText).toHaveBeenCalledOnce()

    save.resolve({ ok: true, value: writeValue('v2') })
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      text: '# Changed again\n', savedText: '# Changed\n', version: 'v2', saving: false,
    })
    controller.save(loaded!.id)
    expect(files.writeText).toHaveBeenCalledTimes(2)
  })

  it('selects only existing tabs and closes an active tab onto its nearest neighbour', async () => {
    const controller = new KnowledgeController(remote())
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'a.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'b.markdown' })
    await settle()
    const [a, b] = controller.state.getSnapshot().tabs
    controller.select('missing')
    expect(controller.state.getSnapshot().activeId).toBe(b!.id)
    controller.select(a!.id)
    controller.close(b!.id)
    expect(controller.state.getSnapshot().activeId).toBe(a!.id)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'b.markdown' })
    await settle()
    controller.close(a!.id)
    expect(controller.state.getSnapshot().activeId).toBe(controller.state.getSnapshot().tabs[0]?.id)
    controller.close('missing')
    controller.close(b!.id)
    expect(controller.state.getSnapshot()).toEqual({ tabs: [], activeId: undefined })
  })

  it('retains an independent edit or preview mode while switching tabs', async () => {
    const controller = new KnowledgeController(remote())
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'a.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'b.md' })
    await settle()
    const [a, b] = controller.state.getSnapshot().tabs
    controller.setMode(a!.id, 'preview')
    controller.setMode('missing', 'preview')
    controller.select(b!.id)
    controller.select(a!.id)
    expect(controller.state.getSnapshot().tabs.map(tab => [tab.title, tab.mode])).toEqual([
      ['a.md', 'preview'], ['b.md', 'edit'],
    ])
  })

  it('surfaces read refusal, supports retry, and refuses invalid UTF-8 and NUL text', async () => {
    const readBytes = vi.fn<KnowledgeFilesRemote['readBytes']>()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'offline', {}) })
      .mockResolvedValueOnce({ ok: true, value: readValue('recovered') })
      .mockResolvedValueOnce({ ok: true, value: { ...readValue('x'), data: new Uint8Array([0xff]) } })
      .mockResolvedValueOnce({ ok: true, value: readValue('bad\u0000text') })
      .mockResolvedValueOnce({ ok: true, value: readValue('folder') })
    const controller = new KnowledgeController(remote({ readBytes }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'refused.md' })
    await settle()
    let tab = controller.state.getSnapshot().tabs[0]!
    expect(tab.failure).toEqual({ code: 'gateway/internal', message: 'offline' })
    controller.retry(tab.id)
    controller.retry('missing')
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ phase: 'ready', text: 'recovered' })

    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'binary.md' })
    await settle()
    tab = controller.state.getSnapshot().tabs[1]!
    expect(tab).toMatchObject({ phase: 'failed', failure: { code: 'workspace-file/not-text' } })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'nul.md' })
    await settle()
    expect(controller.state.getSnapshot().tabs[2]).toMatchObject({
      phase: 'failed', failure: { code: 'workspace-file/not-text', message: 'The file contains NUL bytes.' },
    })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'folder/' })
    await settle()
    expect(controller.state.getSnapshot().tabs[3]?.title).toBe('folder/')
  })

  it('contains rejected reads, aborts closed and disposed reads, and ignores their late results', async () => {
    const first = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['readBytes']>>>()
    const second = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['readBytes']>>>()
    const third = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['readBytes']>>>()
    const readBytes = vi.fn<KnowledgeFilesRemote['readBytes']>()
      .mockRejectedValueOnce(new Error('transport broke'))
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)
    const controller = new KnowledgeController(remote({ readBytes }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'rejected.md' })
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      phase: 'failed', failure: { code: 'unexpected', message: 'transport broke' },
    })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'closed.md' })
    const closed = controller.state.getSnapshot().activeId!
    controller.close(closed)
    first.resolve({ ok: true, value: readValue('late') })
    await settle()
    expect(controller.state.getSnapshot().tabs.some(tab => tab.id === closed)).toBe(false)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'disposed.md' })
    controller.dispose()
    second.resolve({ ok: true, value: readValue('later') })
    await settle()
    expect(controller.state.getSnapshot().tabs.at(-1)?.phase).toBe('loading')
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'reject-closed.md' })
    const rejectClosed = controller.state.getSnapshot().activeId!
    controller.close(rejectClosed)
    third.reject(new Error('late read rejection'))
    await settle()
  })

  it('keeps drafts on remote and transport save failures and clears the failure on the next edit', async () => {
    const writeText = vi.fn<KnowledgeFilesRemote['writeText']>()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('workspace-file/stale-version', 'stale', { path: `${ROOT}/guide.md` }) })
      .mockRejectedValueOnce('socket closed')
    const controller = new KnowledgeController(remote({ writeText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.save(id)
    controller.update(id, 'draft')
    controller.save(id)
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      text: 'draft', savedText: '# Guide\n', saveFailure: { code: 'workspace-file/stale-version', message: 'stale' },
    })
    controller.update(id, 'draft two')
    expect(controller.state.getSnapshot().tabs[0]?.saveFailure).toBeUndefined()
    controller.save(id)
    await settle()
    expect(controller.state.getSnapshot().tabs[0]?.saveFailure).toEqual({ code: 'unexpected', message: 'socket closed' })
  })

  it('ignores edits and saves outside a ready versioned tab and contains save settlement after close', async () => {
    const successful = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const rejected = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const writeText = vi.fn<KnowledgeFilesRemote['writeText']>()
      .mockImplementationOnce(() => successful.promise)
      .mockImplementationOnce(() => rejected.promise)
    const controller = new KnowledgeController(remote({ writeText }))
    controller.update('missing', 'ignored')
    controller.save('missing')
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'loading.md' })
    const loading = controller.state.getSnapshot().activeId!
    controller.update(loading, 'ignored')
    controller.save(loading)
    await settle()
    controller.state.update((state) => { state.tabs[0]!.version = undefined })
    controller.update(loading, 'draft')
    controller.save(loading)
    controller.state.update((state) => { state.tabs[0]!.version = 'v1' })
    controller.save(loading)
    controller.close(loading)
    successful.resolve({ ok: true, value: writeValue('v2') })
    await settle()

    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'reject-after-close.md' })
    await settle()
    const closing = controller.state.getSnapshot().activeId!
    controller.update(closing, 'draft')
    controller.save(closing)
    controller.close(closing)
    rejected.reject(new Error('late rejection'))
    await settle()
    expect(controller.state.getSnapshot().tabs).toEqual([])
  })

  it('contains read settlements after the tab state is independently removed', async () => {
    const success = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['readBytes']>>>()
    const refusal = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['readBytes']>>>()
    const readBytes = vi.fn<KnowledgeFilesRemote['readBytes']>()
      .mockImplementationOnce(() => success.promise)
      .mockImplementationOnce(() => refusal.promise)
    const controller = new KnowledgeController(remote({ readBytes }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'orphan-success.md' })
    controller.state.set({ tabs: [], activeId: undefined })
    success.resolve({ ok: true, value: readValue('orphan') })
    await settle()
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'orphan-failure.md' })
    controller.state.set({ tabs: [], activeId: undefined })
    refusal.resolve({ ok: false, error: new RemoteError('gateway/internal', 'late failure', {}) })
    await settle()
    expect(controller.state.getSnapshot().tabs).toEqual([])
  })
})

it('recognizes Markdown paths and creates Session-scoped tab identities', () => {
  expect([isMarkdownPath('a.md'), isMarkdownPath('A.MARKDOWN'), isMarkdownPath('a.txt')]).toEqual([true, true, false])
  expect(knowledgeTabId(SESSION, '/a.md')).toBe(`${SESSION}\u0000/a.md`)
})
