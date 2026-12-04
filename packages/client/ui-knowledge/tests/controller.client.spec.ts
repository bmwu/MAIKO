/** State, byte fidelity, compare-and-swap saves and cancellation of the Knowledge controller. */
import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  KnowledgeController, isMarkdownPath, knowledgeTabId, normalizeKnowledgeDocumentPath, type KnowledgeFilesRemote,
  normalizeKnowledgeDocumentName,
} from '../src/client/controller.ts'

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

function createValue(path: string, version = 'v1') {
  return { absolutePath: `${ROOT}/${path}`, version, bytes: 0, operation: 'create' as const }
}

function createUntitledValue(path = 'Untitled 2026-12-04 09-07-05.md', version = 'v1') {
  return { ...createValue(path, version), relativePath: path }
}

function deleteValue(path = 'guide.md') {
  return { absolutePath: `${ROOT}/${path}`, operation: 'delete' as const }
}

function renameValue(path: string, version = 'v2') {
  return {
    absolutePath: `${ROOT}/${path}`, previousAbsolutePath: `${ROOT}/guide.md`,
    version, bytes: 1, operation: 'rename' as const,
  }
}

function moveValue(path: string, version = 'v2') {
  return {
    absolutePath: `${ROOT}/${path}`, previousAbsolutePath: `${ROOT}/guide.md`,
    version, bytes: 1, operation: 'move' as const,
  }
}

function remote(overrides: Partial<KnowledgeFilesRemote> = {}): KnowledgeFilesRemote {
  return {
    createText: vi.fn(async () => ({ ok: true as const, value: createValue('new.md') })),
    createUntitledText: vi.fn(async () => ({ ok: true as const, value: createUntitledValue() })),
    deleteText: vi.fn(async () => ({ ok: true as const, value: deleteValue() })),
    moveText: vi.fn(async () => ({ ok: true as const, value: moveValue('archive/guide.md') })),
    readBytes: vi.fn(async () => ({ ok: true as const, value: readValue('# Guide\n') })),
    renameText: vi.fn(async () => ({ ok: true as const, value: renameValue('renamed.md') })),
    writeText: vi.fn(async () => ({ ok: true as const, value: writeValue('v2') })),
    ...overrides,
  }
}

async function settle(): Promise<void> { await Promise.resolve(); await Promise.resolve() }

describe('KnowledgeController', () => {
  it('opens independent empty Untitled tabs in memory without creating workspace files', () => {
    const files = remote()
    const controller = new KnowledgeController(files)

    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    controller.newDraft({ sessionId: SESSION, cwd: ROOT })

    expect(files.createUntitledText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot()).toMatchObject({
      tabs: [
        { path: '', title: 'Untitled', mode: 'edit', phase: 'draft', text: '', savedText: '', saving: false },
        { path: '', title: 'Untitled', mode: 'edit', phase: 'draft', text: '', savedText: '', saving: false },
      ],
    })
    expect(new Set(controller.state.getSnapshot().tabs.map(tab => tab.id)).size).toBe(2)
  })

  it('materializes on first nonempty edit and saves text typed while the create request is pending', async () => {
    const materialized = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['createUntitledText']>>>()
    const createUntitledText = vi.fn<KnowledgeFilesRemote['createUntitledText']>(() => materialized.promise)
    const files = remote({ createUntitledText })
    const controller = new KnowledgeController(files)
    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    const draftId = controller.state.getSnapshot().activeId!

    controller.save(draftId)
    controller.setMode(draftId, 'preview')
    expect(createUntitledText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot().tabs[0]?.mode).toBe('edit')
    controller.update(draftId, '# First')
    controller.update(draftId, '# First\n\nMore')
    controller.save(draftId)
    expect(createUntitledText).toHaveBeenCalledExactlyOnceWith(
      SESSION, { directory: '', text: '# First' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ phase: 'draft', saving: true, text: '# First\n\nMore' })

    materialized.resolve({ ok: true, value: createUntitledValue() })
    await settle()
    const actualId = knowledgeTabId(SESSION, `${ROOT}/Untitled 2026-12-04 09-07-05.md`)
    expect(files.writeText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/Untitled 2026-12-04 09-07-05.md`, { text: '# First\n\nMore', version: 'v1' },
    )
    expect(controller.state.getSnapshot()).toMatchObject({
      activeId: actualId,
      tabs: [{
        id: actualId, path: 'Untitled 2026-12-04 09-07-05.md', title: 'Untitled 2026-12-04 09-07-05.md',
        phase: 'ready', text: '# First\n\nMore', savedText: '# First\n\nMore', version: 'v2', saving: false,
      }],
    })
  })

  it('keeps a failed materialization as a retryable draft and cancels draft requests on close or disposal', async () => {
    const closedLate = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['createUntitledText']>>>()
    const createUntitledText = vi.fn<KnowledgeFilesRemote['createUntitledText']>()
      .mockResolvedValueOnce({
        ok: false,
        error: new RemoteError('workspace-file/write-failed', 'disk full', { path: 'Untitled.md' }),
      })
      .mockRejectedValueOnce(new Error('carrier closed'))
      .mockImplementationOnce(() => closedLate.promise)
      .mockImplementation((_session, _request, signal) => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      }))
    const controller = new KnowledgeController(remote({ createUntitledText }))
    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    let id = controller.state.getSnapshot().activeId!
    controller.update(id, 'one')
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      phase: 'draft', saving: false, saveFailure: { code: 'workspace-file/write-failed', message: 'disk full' },
    })
    controller.save(id)
    await settle()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      phase: 'draft', saving: false, saveFailure: { code: 'unexpected', message: 'carrier closed' },
    })

    controller.update(id, 'three')
    const closeSignal = createUntitledText.mock.calls[2]?.[2]
    controller.close(id)
    expect(closeSignal?.aborted).toBe(true)
    expect(controller.state.getSnapshot().tabs).toHaveLength(0)
    closedLate.resolve({ ok: true, value: createUntitledValue() })
    await settle()
    expect(controller.state.getSnapshot().tabs).toHaveLength(0)

    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    id = controller.state.getSnapshot().activeId!
    controller.update(id, 'four')
    const disposeSignal = createUntitledText.mock.calls[3]?.[2]
    controller.dispose()
    expect(disposeSignal?.aborted).toBe(true)
    await settle()
  })

  it('materializes an inactive unchanged draft without stealing focus or issuing a delta save', async () => {
    const files = remote()
    const controller = new KnowledgeController(files)
    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    const first = controller.state.getSnapshot().activeId!
    controller.update(first, 'complete first edit')
    controller.newDraft({ sessionId: SESSION, cwd: ROOT })
    const second = controller.state.getSnapshot().activeId!

    await settle()

    expect(controller.state.getSnapshot().activeId).toBe(second)
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      phase: 'ready', text: 'complete first edit', savedText: 'complete first edit', saving: false,
    })
    expect(files.writeText).not.toHaveBeenCalled()
  })

  it('creates a collision-safe Markdown file as a ready edit tab without reading it back', async () => {
    const files = remote()
    const controller = new KnowledgeController(files)

    await expect(controller.create({ sessionId: SESSION, cwd: ROOT, path: 'notes/new.md', text: '# New\n' }))
      .resolves.toBeUndefined()

    expect(files.createText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/notes/new.md`, { text: '# New\n' }, expect.any(AbortSignal),
    )
    expect(files.readBytes).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot()).toMatchObject({
      tabs: [{
        path: 'notes/new.md', title: 'new.md', mode: 'edit', phase: 'ready', text: '# New\n',
        savedText: '# New\n', version: 'v1', saving: false,
      }],
    })
  })

  it('returns creation refusals, contains transport failures and keeps an already open tab singular', async () => {
    const createText = vi.fn<KnowledgeFilesRemote['createText']>()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('workspace-file/already-exists', 'exists', { path: `${ROOT}/taken.md` }) })
      .mockRejectedValueOnce('carrier closed')
      .mockResolvedValueOnce({ ok: true, value: createValue('guide.md', 'v2') })
    const controller = new KnowledgeController(remote({ createText }))

    await expect(controller.create({ sessionId: SESSION, cwd: ROOT, path: 'taken.md', text: '' }))
      .resolves.toEqual({ code: 'workspace-file/already-exists', message: 'exists' })
    await expect(controller.create({ sessionId: SESSION, cwd: ROOT, path: 'offline.md', text: '' }))
      .resolves.toEqual({ code: 'unexpected', message: 'carrier closed' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    await expect(controller.create({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', text: '' })).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toHaveLength(1)
    expect(controller.state.getSnapshot().activeId).toBe(knowledgeTabId(SESSION, `${ROOT}/guide.md`))
  })

  it('supersedes same-path creation and aborts an outstanding creation on disposal', async () => {
    const first = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['createText']>>>()
    let firstSignal: AbortSignal | undefined
    const createText = vi.fn<KnowledgeFilesRemote['createText']>()
      .mockImplementationOnce((_session, _path, _request, signal) => { firstSignal = signal; return first.promise })
      .mockResolvedValueOnce({ ok: true, value: createValue('same.md', 'v2') })
      .mockImplementationOnce((_session, _path, _request, signal) => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      }))
    const controller = new KnowledgeController(remote({ createText }))
    const superseded = controller.create({ sessionId: SESSION, cwd: ROOT, path: 'same.md', text: 'one' })
    const winner = controller.create({ sessionId: SESSION, cwd: ROOT, path: 'same.md', text: 'two' })
    expect(firstSignal?.aborted).toBe(true)
    first.resolve({ ok: true, value: createValue('same.md') })
    await expect(superseded).resolves.toBeUndefined()
    await expect(winner).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs[0]?.text).toBe('two')

    const disposed = controller.create({ sessionId: SESSION, cwd: ROOT, path: 'later.md', text: '' })
    controller.dispose()
    await expect(disposed).resolves.toBeUndefined()
  })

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

  it('renames a clean document with its observed version and updates tab identity, path and title', async () => {
    const files = remote()
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!

    await expect(controller.rename(id, 'renamed.md')).resolves.toBeUndefined()

    expect(files.renameText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/guide.md`, { name: 'renamed.md', version: 'v1' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot()).toMatchObject({
      activeId: knowledgeTabId(SESSION, `${ROOT}/renamed.md`),
      tabs: [{
        id: knowledgeTabId(SESSION, `${ROOT}/renamed.md`), path: 'renamed.md', absolutePath: `${ROOT}/renamed.md`,
        title: 'renamed.md', version: 'v2', renaming: false, renameFailure: undefined,
      }],
    })
  })

  it('flushes a dirty draft before rename, freezes edits, and sends the saved version to the rename guard', async () => {
    const saved = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const renameText = vi.fn<KnowledgeFilesRemote['renameText']>(async () => ({
      ok: true, value: renameValue('draft-renamed.md', 'v3'),
    }))
    const files = remote({ writeText: vi.fn(() => saved.promise), renameText })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, '# Latest\n')

    const operation = controller.rename(id, 'draft-renamed.md')
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ renaming: true, text: '# Latest\n' })
    controller.update(id, '# Ignored while renaming\n')
    controller.save(id)
    expect(controller.state.getSnapshot().tabs[0]?.text).toBe('# Latest\n')
    saved.resolve({ ok: true, value: writeValue('v2') })
    await expect(operation).resolves.toBeUndefined()

    expect(files.writeText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/guide.md`, { text: '# Latest\n', version: 'v1' }, expect.any(AbortSignal),
    )
    expect(renameText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/guide.md`, { name: 'draft-renamed.md', version: 'v2' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      text: '# Latest\n', savedText: '# Latest\n', version: 'v3', renaming: false,
    })
  })

  it('moves an open clean document to a directory and retains its tab as the same active document', async () => {
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>()
      .mockResolvedValueOnce({ ok: true, value: moveValue('archive/guide.md') })
      .mockResolvedValueOnce({ ok: true, value: moveValue('guide.md', 'v3') })
    const files = remote({ moveText })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toBeUndefined()

    expect(files.moveText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/guide.md`, { directory: 'archive', version: 'v1' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot()).toMatchObject({
      activeId: knowledgeTabId(SESSION, `${ROOT}/archive/guide.md`),
      tabs: [{
        id: knowledgeTabId(SESSION, `${ROOT}/archive/guide.md`), path: 'archive/guide.md',
        absolutePath: `${ROOT}/archive/guide.md`, title: 'guide.md', version: 'v2', moving: false,
      }],
    })

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'archive/guide.md', directory: '' }))
      .resolves.toBeUndefined()
    expect(files.moveText).toHaveBeenLastCalledWith(
      SESSION, `${ROOT}/archive/guide.md`, { directory: '', version: 'v2' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ path: 'guide.md', absolutePath: `${ROOT}/guide.md` })
  })

  it('uses the Host-canonical destination as the moved tab identity', async () => {
    const canonicalPath = `/private${ROOT}/archive/guide.md`
    const controller = new KnowledgeController(remote({
      moveText: vi.fn(async () => ({
        ok: true as const,
        value: { ...moveValue('archive/guide.md'), absolutePath: canonicalPath },
      })),
    }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toBeUndefined()

    expect(controller.state.getSnapshot()).toMatchObject({
      activeId: knowledgeTabId(SESSION, canonicalPath),
      tabs: [{ id: knowledgeTabId(SESSION, canonicalPath), absolutePath: canonicalPath, path: 'archive/guide.md' }],
    })
  })

  it('flushes an open dirty draft before moving and moves a closed tree document without an editor version', async () => {
    const saved = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>()
      .mockResolvedValueOnce({ ok: true, value: moveValue('archive/guide.md', 'v3') })
      .mockResolvedValueOnce({ ok: true, value: {
        ...moveValue('archive/closed.md', 'v4'), previousAbsolutePath: `${ROOT}/closed.md`,
      } })
    const files = remote({ writeText: vi.fn(() => saved.promise), moveText })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, '# Latest\n')

    const operation = controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ moving: true, text: '# Latest\n' })
    controller.update(id, 'ignored')
    controller.save(id)
    controller.setMode(id, 'preview')
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ text: '# Latest\n', mode: 'edit' })
    saved.resolve({ ok: true, value: writeValue('v2') })
    await expect(operation).resolves.toBeUndefined()
    expect(moveText).toHaveBeenNthCalledWith(
      1, SESSION, `${ROOT}/guide.md`, { directory: 'archive', version: 'v2' }, expect.any(AbortSignal),
    )
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ savedText: '# Latest\n', version: 'v3', moving: false })

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'closed.md', directory: 'archive' }))
      .resolves.toBeUndefined()
    expect(moveText).toHaveBeenNthCalledWith(
      2, SESSION, `${ROOT}/closed.md`, { directory: 'archive' }, expect.any(AbortSignal),
    )
  })

  it('keeps an open source tab when move save, collision, partial publication, or transport fails', async () => {
    const writeText = vi.fn<KnowledgeFilesRemote['writeText']>().mockResolvedValueOnce({
      ok: false, error: new RemoteError('workspace-file/stale-version', 'stale', { path: `${ROOT}/guide.md` }),
    }).mockResolvedValueOnce({ ok: true, value: writeValue('v2') })
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>().mockResolvedValueOnce({
      ok: false, error: new RemoteError('workspace-file/move-incomplete', 'source retained', {
        path: `${ROOT}/guide.md`, destination: `${ROOT}/archive/guide.md`,
      }),
    }).mockRejectedValueOnce(new Error('carrier closed'))
    const controller = new KnowledgeController(remote({ writeText, moveText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'archive/guide.md' })
    await settle()
    const [guide, occupied] = controller.state.getSnapshot().tabs
    controller.update(guide!.id, 'draft')

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'knowledge/move-tab-open', message: 'the destination document is already open' })
    expect(moveText).not.toHaveBeenCalled()
    controller.close(occupied!.id)

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'workspace-file/stale-version', message: 'stale' })
    expect(moveText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ moving: false, text: 'draft' })

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'workspace-file/move-incomplete', message: 'source retained' })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id: guide!.id, savedText: 'draft', moving: false,
      moveFailure: { code: 'workspace-file/move-incomplete', message: 'source retained' },
    })

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'unexpected', message: 'carrier closed' })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id: guide!.id, moving: false, moveFailure: { code: 'unexpected', message: 'carrier closed' },
    })
  })

  it('aborts a pending move on close and disposal and ignores late settlement', async () => {
    const deferred = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['moveText']>>>()
    let moveSignal: AbortSignal | undefined
    const controller = new KnowledgeController(remote({
      moveText: vi.fn<KnowledgeFilesRemote['moveText']>((_session, _path, _request, signal) => {
        moveSignal = signal
        return deferred.promise
      }),
    }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    const pending = controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    controller.close(id)
    expect(moveSignal?.aborted).toBe(true)
    deferred.resolve({ ok: true, value: moveValue('archive/guide.md') })
    await expect(pending).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toEqual([])

    const disposed = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['moveText']>>>()
    let disposedSignal: AbortSignal | undefined
    const disposedController = new KnowledgeController(remote({
      moveText: vi.fn<KnowledgeFilesRemote['moveText']>((_session, _path, _request, signal) => {
        disposedSignal = signal
        return disposed.promise
      }),
    }))
    const disposedMove = disposedController.move({ sessionId: SESSION, cwd: ROOT, path: 'closed.md', directory: 'archive' })
    disposedController.dispose()
    expect(disposedSignal?.aborted).toBe(true)
    disposed.reject(new Error('disposed'))
    await expect(disposedMove).resolves.toBeUndefined()

    const save = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>()
    const saving = new KnowledgeController(remote({ writeText: vi.fn(() => save.promise), moveText }))
    saving.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const savingId = saving.state.getSnapshot().activeId!
    saving.update(savingId, 'dirty')
    const savingMove = saving.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    saving.close(savingId)
    save.resolve({ ok: true, value: writeValue('v2') })
    await expect(savingMove).resolves.toBeUndefined()
    expect(moveText).not.toHaveBeenCalled()
  })

  it('freezes every competing tab operation during a pending move and preserves another active tab', async () => {
    const deferred = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['moveText']>>>()
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>(() => deferred.promise)
    const files = remote({ moveText })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'other.md' })
    await settle()
    const [guide, other] = controller.state.getSnapshot().tabs

    const pending = controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    controller.update(guide!.id, 'ignored')
    controller.save(guide!.id)
    controller.setMode(guide!.id, 'preview')
    await expect(controller.rename(guide!.id, 'ignored.md')).resolves.toBeUndefined()
    await expect(controller.deleteDocument(guide!.id)).resolves.toBeUndefined()
    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'other' })).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ text: '# Guide\n', mode: 'edit', moving: true })
    expect(files.writeText).not.toHaveBeenCalled()
    expect(files.renameText).not.toHaveBeenCalled()
    expect(files.deleteText).not.toHaveBeenCalled()
    expect(moveText).toHaveBeenCalledOnce()

    deferred.resolve({ ok: true, value: moveValue('archive/guide.md') })
    await expect(pending).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().activeId).toBe(other!.id)
  })

  it('does not move a ready tab before its observed file version is available', async () => {
    const files = remote()
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    controller.state.update((draft) => { draft.tabs[0]!.version = undefined })

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' }))
      .resolves.toBeUndefined()

    expect(files.moveText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ path: 'guide.md', moving: false })
  })

  it('contains closed-source failures and destination-tab conflicts without mutating open tabs', async () => {
    const moveText = vi.fn<KnowledgeFilesRemote['moveText']>()
      .mockResolvedValueOnce({
        ok: false, error: new RemoteError('workspace-file/already-exists', 'occupied', { path: `${ROOT}/archive/closed.md` }),
      })
      .mockRejectedValueOnce(new Error('offline'))
    const controller = new KnowledgeController(remote({ moveText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'archive/closed.md' })
    await settle()

    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'closed.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'knowledge/move-tab-open', message: 'the destination document is already open' })
    expect(moveText).not.toHaveBeenCalled()
    controller.close(controller.state.getSnapshot().activeId!)
    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'closed.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'workspace-file/already-exists', message: 'occupied' })
    await expect(controller.move({ sessionId: SESSION, cwd: ROOT, path: 'closed.md', directory: 'archive' }))
      .resolves.toEqual({ code: 'unexpected', message: 'offline' })
    expect(controller.state.getSnapshot().tabs).toEqual([])
  })

  it('contains move settlement after tab state is independently removed during save or publication', async () => {
    const saved = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const moved = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['moveText']>>>()
    const controller = new KnowledgeController(remote({ writeText: vi.fn(() => saved.promise), moveText: vi.fn(() => moved.promise) }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, 'dirty')
    const operation = controller.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    controller.state.set({ tabs: [], activeId: undefined })
    saved.resolve({ ok: true, value: writeValue('v2') })
    await settle()
    moved.resolve({ ok: true, value: moveValue('archive/guide.md', 'v3') })
    await expect(operation).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toEqual([])

    const published = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['moveText']>>>()
    const second = new KnowledgeController(remote({ moveText: vi.fn(() => published.promise) }))
    second.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const publication = second.move({ sessionId: SESSION, cwd: ROOT, path: 'guide.md', directory: 'archive' })
    second.state.set({ tabs: [], activeId: undefined })
    published.resolve({ ok: true, value: moveValue('archive/guide.md') })
    await expect(publication).resolves.toBeUndefined()
    expect(second.state.getSnapshot().tabs).toEqual([])
  })

  it('permanently deletes the observed file, discards its local draft and activates the adjacent tab', async () => {
    const files = remote()
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'kept.md' })
    await settle()
    const [guide] = controller.state.getSnapshot().tabs
    controller.select(guide!.id)
    controller.update(guide!.id, '# Unsaved draft\n')

    await expect(controller.deleteDocument(guide!.id)).resolves.toBeUndefined()

    expect(files.deleteText).toHaveBeenCalledWith(
      SESSION, `${ROOT}/guide.md`, { version: 'v1' }, expect.any(AbortSignal),
    )
    expect(files.writeText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot()).toMatchObject({
      activeId: knowledgeTabId(SESSION, `${ROOT}/kept.md`),
      tabs: [{ title: 'kept.md' }],
    })
  })

  it('keeps the tab and draft when permanent deletion is refused or the transport fails', async () => {
    const deleteText = vi.fn<KnowledgeFilesRemote['deleteText']>()
      .mockResolvedValueOnce({
        ok: false, error: new RemoteError('workspace-file/stale-version', 'stale', { path: `${ROOT}/guide.md` }),
      })
      .mockRejectedValueOnce(new Error('carrier closed'))
    const controller = new KnowledgeController(remote({ deleteText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, 'draft')

    await expect(controller.deleteDocument(id)).resolves.toEqual({ code: 'workspace-file/stale-version', message: 'stale' })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id, text: 'draft', savedText: '# Guide\n', deleting: false,
      deleteFailure: { code: 'workspace-file/stale-version', message: 'stale' },
    })
    await expect(controller.deleteDocument(id)).resolves.toEqual({ code: 'unexpected', message: 'carrier closed' })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id, deleting: false, deleteFailure: { code: 'unexpected', message: 'carrier closed' },
    })
    controller.update(id, 'new draft')
    expect(controller.state.getSnapshot().tabs[0]?.deleteFailure).toBeUndefined()
  })

  it('freezes a pending delete, ignores duplicates and contains settlement after close or disposal', async () => {
    const deferred = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['deleteText']>>>()
    let deleteSignal: AbortSignal | undefined
    const deleteText = vi.fn<KnowledgeFilesRemote['deleteText']>((_session, _path, _request, signal) => {
      deleteSignal = signal
      return deferred.promise
    })
    const files = remote({ deleteText })
    const controller = new KnowledgeController(files)
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, 'draft')

    const pending = controller.deleteDocument(id)
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ deleting: true, text: 'draft', mode: 'edit' })
    controller.update(id, 'ignored')
    controller.save(id)
    controller.setMode(id, 'preview')
    await expect(controller.rename(id, 'ignored.md')).resolves.toBeUndefined()
    await expect(controller.deleteDocument(id)).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({ text: 'draft', mode: 'edit' })
    expect(files.writeText).not.toHaveBeenCalled()
    expect(files.renameText).not.toHaveBeenCalled()
    expect(deleteText).toHaveBeenCalledOnce()

    controller.close(id)
    expect(deleteSignal?.aborted).toBe(true)
    deferred.resolve({ ok: true, value: deleteValue() })
    await expect(pending).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toEqual([])

    const orphanResult = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['deleteText']>>>()
    const orphanController = new KnowledgeController(remote({ deleteText: vi.fn(() => orphanResult.promise) }))
    orphanController.open({ sessionId: SESSION, cwd: ROOT, path: 'orphan.md' })
    await settle()
    const orphanDelete = orphanController.deleteDocument(orphanController.state.getSnapshot().activeId!)
    orphanController.state.set({ tabs: [], activeId: undefined })
    orphanResult.resolve({
      ok: false, error: new RemoteError('workspace-file/delete-failed', 'denied', { path: `${ROOT}/orphan.md` }),
    })
    await expect(orphanDelete).resolves.toEqual({ code: 'workspace-file/delete-failed', message: 'denied' })
    expect(orphanController.state.getSnapshot().tabs).toEqual([])

    const disposedResult = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['deleteText']>>>()
    let disposedSignal: AbortSignal | undefined
    const disposedController = new KnowledgeController(remote({
      deleteText: vi.fn<KnowledgeFilesRemote['deleteText']>((_session, _path, _request, signal) => {
        disposedSignal = signal
        return disposedResult.promise
      }),
    }))
    disposedController.open({ sessionId: SESSION, cwd: ROOT, path: 'dispose.md' })
    await settle()
    const disposedDelete = disposedController.deleteDocument(disposedController.state.getSnapshot().activeId!)
    disposedController.dispose()
    expect(disposedSignal?.aborted).toBe(true)
    disposedResult.reject(new Error('disposed transport failure'))
    await expect(disposedDelete).resolves.toBeUndefined()
  })

  it('keeps the source tab and draft when the save or rename is refused', async () => {
    const writeText = vi.fn<KnowledgeFilesRemote['writeText']>()
      .mockResolvedValueOnce({
        ok: false, error: new RemoteError('workspace-file/stale-version', 'stale', { path: `${ROOT}/guide.md` }),
      })
      .mockResolvedValueOnce({ ok: true, value: writeValue('v2') })
    const renameText = vi.fn<KnowledgeFilesRemote['renameText']>().mockResolvedValueOnce({
      ok: false,
      error: new RemoteError('workspace-file/rename-incomplete', 'source retained', {
        path: `${ROOT}/guide.md`, destination: `${ROOT}/renamed.md`,
      }),
    })
    const controller = new KnowledgeController(remote({ writeText, renameText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, 'draft')

    await expect(controller.rename(id, 'renamed.md')).resolves.toEqual({
      code: 'workspace-file/stale-version', message: 'stale',
    })
    expect(renameText).not.toHaveBeenCalled()
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id, text: 'draft', savedText: '# Guide\n', renaming: false,
      renameFailure: { code: 'workspace-file/stale-version', message: 'stale' },
    })

    await expect(controller.rename(id, 'renamed.md')).resolves.toEqual({
      code: 'workspace-file/rename-incomplete', message: 'source retained',
    })
    expect(controller.state.getSnapshot().tabs[0]).toMatchObject({
      id, savedText: 'draft', version: 'v2', renaming: false,
      renameFailure: { code: 'workspace-file/rename-incomplete', message: 'source retained' },
    })
  })

  it('refuses a destination already represented by another tab and contains close-time transport settlement', async () => {
    const deferred = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['renameText']>>>()
    let renameSignal: AbortSignal | undefined
    const renameText = vi.fn<KnowledgeFilesRemote['renameText']>()
      .mockImplementationOnce((_session, _path, _request, signal) => {
        renameSignal = signal
        return deferred.promise
      })
    const controller = new KnowledgeController(remote({ renameText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'occupied.md' })
    await settle()
    const [guide] = controller.state.getSnapshot().tabs

    await expect(controller.rename(guide!.id, 'occupied.md')).resolves.toEqual({
      code: 'knowledge/rename-tab-open', message: 'the destination document is already open',
    })
    expect(renameText).not.toHaveBeenCalled()
    await expect(controller.rename('missing', 'ignored.md')).resolves.toBeUndefined()
    controller.close(controller.state.getSnapshot().tabs[1]!.id)

    const pending = controller.rename(guide!.id, 'available.md')
    controller.close(guide!.id)
    expect(renameSignal?.aborted).toBe(true)
    deferred.resolve({ ok: true, value: renameValue('available.md') })
    await expect(pending).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toEqual([])

    const disposedResult = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['renameText']>>>()
    let disposedSignal: AbortSignal | undefined
    const disposedController = new KnowledgeController(remote({
      renameText: vi.fn<KnowledgeFilesRemote['renameText']>((_session, _path, _request, signal) => {
        disposedSignal = signal
        return disposedResult.promise
      }),
    }))
    disposedController.open({ sessionId: SESSION, cwd: ROOT, path: 'dispose.md' })
    await settle()
    const disposedRename = disposedController.rename(disposedController.state.getSnapshot().activeId!, 'disposed.md')
    disposedController.dispose()
    expect(disposedSignal?.aborted).toBe(true)
    disposedResult.reject(new Error('disposed transport failure'))
    await expect(disposedRename).resolves.toBeUndefined()
  })

  it('contains dirty-save and rename settlements after tab state is independently removed', async () => {
    const save = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const renamed = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['renameText']>>>()
    const controller = new KnowledgeController(remote({
      writeText: vi.fn(() => save.promise), renameText: vi.fn(() => renamed.promise),
    }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'guide.md' })
    await settle()
    const id = controller.state.getSnapshot().activeId!
    controller.update(id, 'draft')
    const operation = controller.rename(id, 'renamed.md')
    controller.state.set({ tabs: [], activeId: undefined })
    save.resolve({ ok: true, value: writeValue('v2') })
    await settle()
    renamed.resolve({ ok: true, value: renameValue('renamed.md', 'v3') })
    await expect(operation).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().tabs).toEqual([])

    const rejected = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['renameText']>>>()
    const failing = new KnowledgeController(remote({ renameText: vi.fn(() => rejected.promise) }))
    failing.open({ sessionId: SESSION, cwd: ROOT, path: 'failure.md' })
    await settle()
    const failureOperation = failing.rename(failing.state.getSnapshot().activeId!, 'failure-renamed.md')
    failing.state.set({ tabs: [], activeId: undefined })
    rejected.resolve({ ok: false, error: new RemoteError('gateway/internal', 'offline', {}) })
    await expect(failureOperation).resolves.toEqual({ code: 'gateway/internal', message: 'offline' })
    expect(failing.state.getSnapshot().tabs).toEqual([])

    const lateSave = Promise.withResolvers<Awaited<ReturnType<KnowledgeFilesRemote['writeText']>>>()
    const closing = new KnowledgeController(remote({ writeText: vi.fn(() => lateSave.promise) }))
    closing.open({ sessionId: SESSION, cwd: ROOT, path: 'closing.md' })
    await settle()
    const closingId = closing.state.getSnapshot().activeId!
    closing.update(closingId, 'dirty')
    const closingOperation = closing.rename(closingId, 'closed.md')
    closing.close(closingId)
    lateSave.resolve({ ok: true, value: writeValue('v2') })
    await expect(closingOperation).resolves.toBeUndefined()
    expect(closing.state.getSnapshot().tabs).toEqual([])
  })

  it('keeps another active tab selected and reports an active rename transport failure', async () => {
    const renameText = vi.fn<KnowledgeFilesRemote['renameText']>()
      .mockResolvedValueOnce({ ok: true, value: renameValue('first-renamed.md') })
      .mockRejectedValueOnce(new Error('carrier closed'))
    const controller = new KnowledgeController(remote({ renameText }))
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'first.md' })
    controller.open({ sessionId: SESSION, cwd: ROOT, path: 'second.md' })
    await settle()
    const [first, second] = controller.state.getSnapshot().tabs

    await expect(controller.rename(first!.id, 'first-renamed.md')).resolves.toBeUndefined()
    expect(controller.state.getSnapshot().activeId).toBe(second!.id)
    await expect(controller.rename(second!.id, 'second-renamed.md')).resolves.toEqual({
      code: 'unexpected', message: 'carrier closed',
    })
    expect(controller.state.getSnapshot().tabs[1]).toMatchObject({
      id: second!.id, renaming: false, renameFailure: { code: 'unexpected', message: 'carrier closed' },
    })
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
  expect([
    normalizeKnowledgeDocumentPath('  notes/会议记录  '),
    normalizeKnowledgeDocumentPath('notes\\guide.MARKDOWN'),
    normalizeKnowledgeDocumentPath('notes/a.txt'),
    normalizeKnowledgeDocumentPath('/absolute.md'),
    normalizeKnowledgeDocumentPath('../escape.md'),
    normalizeKnowledgeDocumentPath('https://example.com/a.md'),
    normalizeKnowledgeDocumentPath('notes//empty.md'),
    normalizeKnowledgeDocumentPath('~/home.md'),
    normalizeKnowledgeDocumentPath('bad\u0000name'),
    normalizeKnowledgeDocumentPath('   '),
  ]).toEqual(['notes/会议记录.md', 'notes/guide.MARKDOWN', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined])
  expect([
    normalizeKnowledgeDocumentName('  新名称  ', 'old.md'),
    normalizeKnowledgeDocumentName('guide.MARKDOWN', 'old.md'),
    normalizeKnowledgeDocumentName('bad.txt', 'old.md'),
    normalizeKnowledgeDocumentName('folder/name', 'old.md'),
    normalizeKnowledgeDocumentName('folder\\name', 'old.md'),
    normalizeKnowledgeDocumentName('.', 'old.md'),
    normalizeKnowledgeDocumentName('bad\u0000name', 'old.md'),
    normalizeKnowledgeDocumentName('', 'old.md'),
    normalizeKnowledgeDocumentName('no-extension', 'untitled'),
  ]).toEqual(['新名称.md', 'guide.MARKDOWN', undefined, undefined, undefined, undefined, undefined, undefined, undefined])
})
