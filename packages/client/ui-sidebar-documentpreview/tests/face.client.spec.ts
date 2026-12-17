/**
 * The face's contract with the store: a read in flight is visible, its outcome
 * lands as a page or a failure, a read outlived by its tab writes nothing, a
 * reload starts over from the first line and retires the reads still out, and
 * a newer file version arriving past the first line restarts the walk. The read
 * runs under the session the file names, not the one the face was injected for.
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceFileText } from '@deepseek-ai/dsh-api-workspace-files/types'
import { textFace, type DocumentGuards } from '../src/client/face.ts'
import type { DocumentFileBytes, ReadDocumentBytes, ReadWorkspaceFilePage, WriteDocumentText } from '../src/client/rpc.ts'
import { hostFileOf } from '../src/client/rpc.ts'
import { createTextStore } from '../src/client/store.ts'
import { ABSOLUTE_PATH, FILE, PATH, SESSION, createResources, failure, page } from './fixtures.client.ts'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'

const TAB_1 = 'tab-1' as TabId

/** One read awaiting the spec's answer. */
interface PendingRead {
  readonly offset: number
  readonly promise: Promise<RemoteResult<WorkspaceFileText>>
  resolve(result: RemoteResult<WorkspaceFileText>): void
}

function complete(version = 'v1', data = new Uint8Array([0, 1, 255])) {
  return {
    ok: true as const,
    value: { absolutePath: ABSOLUTE_PATH, version, offset: 0, data, eof: true, bytes: data.byteLength },
  }
}

function bytesFailure(): RemoteResult<never> {
  return {
    ok: false,
    error: {
      name: 'RemoteError',
      isDSHRemoteError: true,
      code: 'workspace-file/outside-workspace',
      message: 'The file is outside the caller workspace',
      details: { path: ABSOLUTE_PATH },
    },
  }
}

/** Deferred results keyed by page offset or complete-read sequence number. */
function readQueue<T>() {
  const pending: Array<PromiseWithResolvers<RemoteResult<T>> & { key: number }> = []
  return {
    request(key: number): Promise<RemoteResult<T>> {
      const deferred = Promise.withResolvers<RemoteResult<T>>()
      pending.push({ ...deferred, key })
      return deferred.promise
    },
    settle: async (result: RemoteResult<T>, key?: number): Promise<void> => {
      const at = key === undefined ? 0 : pending.findIndex(call => call.key === key)
      const call = pending[at]
      if (call === undefined) throw new Error('no outstanding read to settle')
      pending.splice(at, 1)
      call.resolve(result)
      // The face registered its synchronous store-writing reaction before this await.
      await call.promise
    },
    outstanding: () => pending.map(call => call.key),
    async close(): Promise<void> {
      const remaining = pending.splice(0)
      for (const call of remaining) call.resolve(bytesFailure())
      await Promise.all(remaining.map(call => call.promise))
    },
  }
}

function bench(sessionId = 'other-session' as SessionId, guards: DocumentGuards = new Map()) {
  const instance = createTextStore().create()
  const pending: PendingRead[] = []
  const read = vi.fn<ReadWorkspaceFilePage>((_session, _path, offset) => {
    const deferred = Promise.withResolvers<RemoteResult<WorkspaceFileText>>()
    pending.push({ offset, ...deferred })
    return deferred.promise
  })
  const whole = readQueue<DocumentFileBytes>()
  let sequence = 0
  const bytes = vi.fn<ReadDocumentBytes>(() => whole.request(++sequence))
  const write = vi.fn<WriteDocumentText>().mockResolvedValue({
    ok: true,
    value: { operation: 'update', absolutePath: ABSOLUTE_PATH, version: 'v2', bytes: 0 },
  })
  const controller = new AbortController()
  onTestFinished(async () => {
    controller.abort()
    const remaining = pending.splice(0)
    for (const call of remaining) call.resolve(failure('workspace-file/outside-workspace', { path: PATH }))
    await Promise.all([...remaining.map(call => call.promise), whole.close()])
  })
  // The store's own `forget`, counted: the record's end must forget a tab exactly once.
  const forget = vi.fn(instance.actions.forget)
  // Injected for another session on purpose: the address's session must win.
  const resources = createResources()
  const flush = () => guards.get(sessionId)?.get(TAB_1)?.()
  const face = textFace(read, bytes, write, resources, guards)(sessionId, { ...instance.actions, forget })
  /** Settle the oldest outstanding read, or the oldest one for `offset`. */
  const settle = async (result: RemoteResult<WorkspaceFileText>, offset?: number): Promise<void> => {
    const at = offset === undefined ? 0 : pending.findIndex(call => call.offset === offset)
    const [call] = pending.splice(at, 1)
    if (call === undefined) throw new Error('no outstanding read to settle')
    call.resolve(result)
    await call.promise
  }
  return {
    instance, read, face, forget, settle, bytes, write, controller, resources, flush,
    settleAll: whole.settle,
    outstandingAll: whole.outstanding,
    outstanding: () => pending.map(call => call.offset),
    tab: () => instance.getSnapshot().byTab[TAB_1],
  }
}

const settlements = [
  { outcome: 'success', order: 'retired-first' },
  { outcome: 'failure', order: 'retired-first' },
  { outcome: 'success', order: 'current-first' },
  { outcome: 'failure', order: 'current-first' },
] as const

describe('textFace', () => {
  it('subscribes to a dependency once and stops accepting members after the tab ends', () => {
    const { face, resources, controller, forget } = bench()
    const source = vi.spyOn(resources, 'source')
    const address = sessionFileAddress(SESSION, 'style.css')
    face.addResource(TAB_1, address, controller.signal)
    face.addResource(TAB_1, address, controller.signal)
    expect(source).toHaveBeenCalledExactlyOnceWith(address)
    controller.abort()
    expect(forget).toHaveBeenCalledExactlyOnceWith(TAB_1)
    face.addResource(TAB_1, sessionFileAddress(SESSION, 'other.css'), controller.signal)
    expect(source).toHaveBeenCalledTimes(1)
  })

  it('marks the read in flight, then keeps the page', async () => {
    const { read, face, settle, tab } = bench()
    const controller = new AbortController()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    expect(read).toHaveBeenCalledWith(SESSION, PATH, 1, controller.signal)
    expect(tab()?.loading).toBe(true)
    await settle(page(1, ['a', 'b'], false))
    expect(tab()).toMatchObject({ loading: false, pages: { 1: { text: 'a\nb', lines: 2 } }, eof: false })
  })

  it('records a failed read', async () => {
    const { face, settle, tab } = bench()
    face.loadPage(TAB_1, FILE, 1, new AbortController().signal)
    await settle(failure('workspace-file/outside-workspace', { path: PATH }))
    expect(tab()?.failure?.code).toBe('workspace-file/outside-workspace')
    expect(tab()?.loading).toBe(false)
  })

  it('forgets the tab when its record ends, once, however many reads armed it, and writes nothing afterwards', async () => {
    const { read, face, forget, settle, tab } = bench()
    const controller = new AbortController()
    const armed = vi.spyOn(controller.signal, 'addEventListener')
    onTestFinished(() => { armed.mockRestore() })
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['a'], false))
    face.loadPage(TAB_1, FILE, 2, controller.signal)
    face.reloadPages(TAB_1, FILE, controller.signal)
    expect(armed.mock.calls.filter(([type]) => type === 'abort')).toHaveLength(1)
    expect(tab()).toBeDefined()
    controller.abort()
    expect(forget).toHaveBeenCalledExactlyOnceWith(TAB_1)
    expect(tab()).toBeUndefined()
    // The reads still out settle into nothing, and no request is made for the ended record.
    await settle(page(1, ['A'], true))
    expect(tab()).toBeUndefined()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    face.reloadPages(TAB_1, FILE, controller.signal)
    expect(read).toHaveBeenCalledTimes(3)
    expect(tab()).toBeUndefined()
  })

  it('reloads from the first line, dropping the pages and keeping the view', async () => {
    const { instance, read, face, settle, tab } = bench()
    const controller = new AbortController()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['a'], false))
    instance.actions.scrolled(TAB_1, 77)
    face.reloadPages(TAB_1, FILE, controller.signal)
    expect(tab()).toMatchObject({ pages: {}, eof: false, version: undefined, loading: true, scrollTop: 77 })
    expect(read).toHaveBeenLastCalledWith(SESSION, PATH, 1, controller.signal)
  })

  it('drops a page that settles after a reload retired it, whichever lands first', async () => {
    const { face, settle, outstanding, tab } = bench()
    const signal = new AbortController().signal
    face.loadPage(TAB_1, FILE, 1, signal)
    await settle(page(1, ['a', 'b', 'c'], false))
    // Load-more is out when the reader reloads: the new first page lands first.
    face.loadPage(TAB_1, FILE, 4, signal)
    face.reloadPages(TAB_1, FILE, signal)
    expect(outstanding()).toEqual([4, 1])
    await settle(page(1, ['A'], false, 'v2'), 1)
    expect(tab()).toMatchObject({ pages: { 1: { text: 'A', lines: 1 } }, version: 'v2', eof: false, loading: false })
    // The retired page lands afterwards and changes nothing, not even the end flag.
    await settle(page(4, ['d'], true), 4)
    expect(tab()).toMatchObject({ pages: { 1: { text: 'A', lines: 1 } }, version: 'v2', eof: false, loading: false })
  })

  it('starts the walk over when a page of a newer version arrives past the first line', async () => {
    const { read, face, settle, outstanding, tab } = bench()
    const signal = new AbortController().signal
    face.loadPage(TAB_1, FILE, 1, signal)
    await settle(page(1, ['a', 'b', 'c'], false))
    face.loadPage(TAB_1, FILE, 4, signal)
    // The file changed between the two reads: the page is not kept beside the older ones.
    await settle(page(4, ['D'], true, 'v2'))
    expect(tab()).toMatchObject({ pages: {}, version: undefined, eof: false, loading: true })
    expect(read).toHaveBeenCalledTimes(3)
    expect(outstanding()).toEqual([1])
    await settle(page(1, ['A', 'B'], true, 'v2'))
    expect(tab()).toMatchObject({ pages: { 1: { text: 'A\nB', lines: 2 } }, version: 'v2', eof: true, loading: false })
  })

  it('keeps a first page of a newer version, since the store drops the older pages for it', async () => {
    const { face, settle, tab } = bench()
    const signal = new AbortController().signal
    face.loadPage(TAB_1, FILE, 1, signal)
    await settle(page(1, ['a'], false))
    // A retry of the first page after the file changed lands as the new version.
    face.loadPage(TAB_1, FILE, 1, signal)
    await settle(page(1, ['A'], true, 'v2'))
    expect(tab()).toMatchObject({ pages: { 1: { text: 'A', lines: 1 } }, version: 'v2', eof: true })
  })
  it('loads native complete bytes with cancellable read lifetime', async () => {
    const { face, read, bytes, settleAll, tab, controller } = bench()
    const result = complete()
    face.loadAll(TAB_1, FILE, controller.signal)
    expect(bytes).toHaveBeenCalledExactlyOnceWith(FILE, expect.any(AbortSignal))
    expect(read).not.toHaveBeenCalled()
    expect(tab()).toMatchObject({ mode: 'bytes-complete', loading: true, pages: {}, failure: undefined })
    expect(tab()?.complete).toBeUndefined()
    await settleAll(result)
    expect(tab()).toMatchObject({ mode: 'bytes-complete', loading: false, complete: result.value, version: 'v1', eof: true, pages: {} })
    expect(tab()?.complete?.data).toBe(result.value.data)
  })

  it('loads the complete UTF-8 file before enabling source editing', async () => {
    const { face, bytes, settleAll, tab, controller } = bench()
    const data = new TextEncoder().encode('# Notes\n\nBody')
    face.beginEdit(TAB_1, FILE, controller.signal)
    expect(bytes).toHaveBeenCalledExactlyOnceWith(FILE, expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({ phase: 'loading', mode: 'edit' })
    await settleAll(complete('v7', data))
    expect(tab()).toMatchObject({
      version: 'v7', eof: true, pages: { 1: { text: '# Notes\n\nBody', lines: 3 } },
      editor: {
        phase: 'ready', mode: 'edit', text: '# Notes\n\nBody', savedText: '# Notes\n\nBody', version: 'v7',
      },
    })
  })

  it('does not start or mutate editing after a tab lifetime has ended', () => {
    const { face, bytes, write } = bench()
    const ended = new AbortController()
    ended.abort()
    face.beginEdit(TAB_1, FILE, ended.signal)
    face.updateEdit(TAB_1, 'ignored')
    face.setEditMode(TAB_1, 'read')
    expect(bytes).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('treats reading mode as a no-op before an editor source exists', async () => {
    const { face, settle, write, controller } = bench()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['before'], true))
    face.setEditMode(TAB_1, 'read')
    expect(write).not.toHaveBeenCalled()
  })

  it('retires a superseded complete editor read', async () => {
    const { face, settleAll, outstandingAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    face.beginEdit(TAB_1, FILE, controller.signal)
    expect(outstandingAll()).toEqual([1, 2])
    await settleAll(complete('retired', new TextEncoder().encode('old')), 1)
    expect(tab()?.editor?.phase).toBe('loading')
    await settleAll(complete('v2', new TextEncoder().encode('current')), 2)
    expect(tab()?.editor).toMatchObject({ phase: 'ready', text: 'current', version: 'v2' })
  })

  it('retains the previous preview when the editor read is not valid UTF-8', async () => {
    const { face, settle, settleAll, tab, controller } = bench()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['previous'], true))
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new Uint8Array([0xff])))
    expect(tab()?.pages).toEqual({ 1: { text: 'previous', lines: 1 } })
    expect(tab()?.editor).toMatchObject({ phase: 'failed', failure: { code: 'gateway/internal' } })
  })

  it('keeps the preview and exposes a refused editor read for retry', async () => {
    const { face, settle, settleAll, tab, controller } = bench()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['previous'], true))
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(bytesFailure())
    expect(tab()?.pages).toEqual({ 1: { text: 'previous', lines: 1 } })
    expect(tab()?.editor).toMatchObject({
      phase: 'failed', failure: { code: 'workspace-file/outside-workspace' },
    })
  })

  it('normalizes an unexpected editor-read rejection without replacing the preview', async () => {
    const { face, bytes, settle, tab, controller } = bench()
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    await settle(page(1, ['previous'], true))
    bytes.mockRejectedValueOnce(new Error('transport closed'))
    face.beginEdit(TAB_1, FILE, controller.signal)
    await Promise.resolve()
    await Promise.resolve()
    expect(tab()?.pages).toEqual({ 1: { text: 'previous', lines: 1 } })
    expect(tab()?.editor).toMatchObject({
      phase: 'failed', failure: { code: 'gateway/internal', message: 'transport closed' },
    })
  })

  it('ignores a rejected editor read after a newer editor read supersedes it', async () => {
    const { face, bytes, settleAll, tab, controller } = bench()
    const retired = Promise.withResolvers<Awaited<ReturnType<ReadDocumentBytes>>>()
    bytes.mockImplementationOnce(() => retired.promise)
    face.beginEdit(TAB_1, FILE, controller.signal)
    face.beginEdit(TAB_1, FILE, controller.signal)
    retired.reject(new Error('retired transport'))
    await retired.promise.catch(() => undefined)
    expect(tab()?.editor?.phase).toBe('loading')
    await settleAll(complete('v2', new TextEncoder().encode('current')))
    expect(tab()?.editor).toMatchObject({ phase: 'ready', text: 'current', version: 'v2' })
  })

  it('automatically saves after Hylo\'s 800 ms idle window and adopts the returned version', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    write.mockResolvedValueOnce({
      ok: true,
      value: { operation: 'update', absolutePath: ABSOLUTE_PATH, version: 'v2', bytes: 5 },
    })
    face.updateEdit(TAB_1, 'after')
    await vi.advanceTimersByTimeAsync(799)
    expect(write).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(write).toHaveBeenCalledExactlyOnceWith(FILE, 'after', 'v1', expect.any(AbortSignal))
    expect(tab()).toMatchObject({
      version: 'v2', pages: { 1: { text: 'after', lines: 1 } },
      editor: { text: 'after', savedText: 'after', version: 'v2', saving: false },
    })
  })

  it('retains the draft after an unexpected write failure and retries only after another edit', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    write.mockRejectedValueOnce(new Error('disk unavailable'))
    face.updateEdit(TAB_1, 'first draft')
    await vi.advanceTimersByTimeAsync(800)
    expect(tab()?.editor).toMatchObject({
      text: 'first draft', savedText: 'before', version: 'v1', saving: false,
      saveFailure: { code: 'gateway/internal', message: 'disk unavailable' },
    })
    await vi.advanceTimersByTimeAsync(1_600)
    expect(write).toHaveBeenCalledOnce()

    face.updateEdit(TAB_1, 'second draft')
    await vi.advanceTimersByTimeAsync(800)
    expect(write).toHaveBeenNthCalledWith(2, FILE, 'second draft', 'v1', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({
      text: 'second draft', savedText: 'second draft', version: 'v2', saving: false, saveFailure: undefined,
    })
  })

  it('retains a draft after a declared non-stale write failure and retries on the next edit', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    write.mockResolvedValueOnce(failure('gateway/internal'))
    face.updateEdit(TAB_1, 'first draft')
    await vi.advanceTimersByTimeAsync(800)
    expect(tab()?.editor).toMatchObject({
      text: 'first draft', savedText: 'before', saveFailure: { code: 'gateway/internal' },
    })
    face.updateEdit(TAB_1, 'second draft')
    await vi.advanceTimersByTimeAsync(800)
    expect(write).toHaveBeenNthCalledWith(2, FILE, 'second draft', 'v1', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({ text: 'second draft', savedText: 'second draft', version: 'v2' })
  })

  it('cancels a queued automatic save when the tab ends', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    face.updateEdit(TAB_1, 'draft')
    controller.abort()
    await vi.advanceTimersByTimeAsync(800)
    expect(write).not.toHaveBeenCalled()
  })

  it('ignores an in-flight save result after the tab ends', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    const pending = Promise.withResolvers<Awaited<ReturnType<WriteDocumentText>>>()
    write.mockImplementationOnce(() => pending.promise)
    face.updateEdit(TAB_1, 'draft')
    await vi.advanceTimersByTimeAsync(800)
    controller.abort()
    pending.resolve({
      ok: true,
      value: { operation: 'update', absolutePath: ABSOLUTE_PATH, version: 'v2', bytes: 5 },
    })
    await pending.promise
    expect(tab()).toBeUndefined()
  })

  it('ignores an in-flight save rejection after the tab ends', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    const pending = Promise.withResolvers<Awaited<ReturnType<WriteDocumentText>>>()
    write.mockImplementationOnce(() => pending.promise)
    face.updateEdit(TAB_1, 'draft')
    await vi.advanceTimersByTimeAsync(800)
    controller.abort()
    pending.reject(new Error('retired write'))
    await pending.promise.catch(() => undefined)
    expect(tab()).toBeUndefined()
  })

  it.each([
    ['intro\nbody\nend', 'mine\nbody\nend', 'intro\nbody\nAI', 'mine\nbody\nAI'],
    ['a\r\nb\r\nc\r\n', 'a\r\nb\r\nmine\r\n', 'AI\r\na\r\nb\r\nc\r\n', 'AI\r\na\r\nb\r\nmine\r\n'],
    ['a\nb\nc', 'a\nc', 'a\nb\nc\nAI', 'a\nc\nAI'],
    ['a\nb', 'a\nmine', 'a\nb', 'a\nmine'],
    ['a\nb', 'a\nmine', 'a\nmine', 'a\nmine'],
  ])('merges separate Markdown lines in edit mode using a fresh guarded version %#', async (base, draft, disk, expected) => {
    const { face, write, bytes, settleAll, controller, tab, flush } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode(base)))
    write.mockResolvedValueOnce(failure('workspace-file/stale-version'))
    bytes.mockResolvedValueOnce(complete('external', new TextEncoder().encode(disk)))
    face.updateEdit(TAB_1, draft)
    await expect(flush()).resolves.toBe(true)
    if (disk === expected) expect(write).toHaveBeenCalledOnce()
    else expect(write).toHaveBeenLastCalledWith(FILE, expected, 'external', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({ mode: 'edit', text: expected, savedText: expected, saving: false })
  })

  it('includes typing during reconciliation and stops if another external edit races the retry', async () => {
    const { face, write, settleAll, controller, tab, flush, outstandingAll } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('a\nb')))
    write.mockResolvedValue(failure('workspace-file/stale-version'))
    face.updateEdit(TAB_1, 'mine\nb')
    const pending = flush()
    await vi.waitFor(() => { expect(outstandingAll()).toEqual([2]) })
    face.updateEdit(TAB_1, 'mine now\nb')
    await settleAll(complete('v2', new TextEncoder().encode('a\nAI')))
    await expect(pending).resolves.toBe(false)
    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenLastCalledWith(FILE, 'mine now\nAI', 'v2', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({
      text: 'mine now\nAI', savedText: 'a\nAI', saving: false, saveFailure: { code: 'workspace-file/stale-version' },
    })
  })

  it.each(['a\nAI\nc', 'AI\nc', null])('keeps my draft when a fresh read overlaps it or fails %#', async (disk) => {
    const { face, write, bytes, settleAll, controller, tab, flush } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('a\nb\nc')))
    write.mockResolvedValueOnce(failure('workspace-file/stale-version'))
    bytes.mockResolvedValueOnce(disk === null ? bytesFailure() : complete('v2', new TextEncoder().encode(disk)))
    face.updateEdit(TAB_1, 'a\nmine\nc')
    await expect(flush()).resolves.toBe(false)
    expect(write).toHaveBeenCalledOnce()
    expect(tab()?.editor).toMatchObject({ mode: 'edit', text: 'a\nmine\nc', saveFailure: { code: 'workspace-file/stale-version' } })
  })

  it('waits for the latest version before closing a dirty tab and refuses stale reloads', async () => {
    const { face, write, settleAll, tab, controller, flush, read } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    expect(flush()).toBeUndefined()
    face.updateEdit(TAB_1, 'one')
    const closing = flush()
    face.updateEdit(TAB_1, 'two')
    await expect(closing).resolves.toBe(true)
    expect(write).toHaveBeenLastCalledWith(FILE, 'two', 'v2', expect.any(AbortSignal))
    expect(write).toHaveBeenCalledTimes(2)
    write.mockResolvedValueOnce(failure('workspace-file/stale-version', { path: PATH }))
    face.updateEdit(TAB_1, 'conflict')
    await expect(flush()).resolves.toBe(false)
    await expect(flush()).resolves.toBe(false)
    face.reloadPages(TAB_1, FILE, controller.signal)
    await Promise.resolve()
    expect(read).not.toHaveBeenCalled()
    expect(tab()?.editor?.text).toBe('conflict')
    controller.abort()
    expect(flush()).toBeUndefined()
  })

  it('keeps the ready editor and scroll offset through external refresh, failure and retry', async () => {
    const { face, settleAll, tab, controller, instance } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    instance.actions.scrolled(TAB_1, 320)
    const before = tab()?.editor
    face.reloadPages(TAB_1, FILE, controller.signal, 'v2')
    expect(tab()?.editor).toBe(before)
    await settleAll(bytesFailure())
    expect(tab()?.editor).toMatchObject({ phase: 'ready', text: 'before', failure: { code: 'workspace-file/outside-workspace' } })
    expect(tab()?.observedVersion).toBe('v2')
    face.reloadPages(TAB_1, FILE, controller.signal, 'v2')
    await settleAll(complete('v3', new TextEncoder().encode('external')))
    expect(tab()).toMatchObject({ version: 'v3', observedVersion: 'v2', scrollTop: 320,
      editor: { phase: 'ready', text: 'external', savedText: 'external', failure: undefined } })
  })

  it('retires a pending external refresh as soon as typing starts and saves against the original version', async () => {
    const { face, settleAll, tab, controller, bytes, write, flush } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    face.reloadPages(TAB_1, FILE, controller.signal, 'v2')
    face.updateEdit(TAB_1, 'local draft')
    expect(bytes.mock.calls[1]![1].aborted).toBe(true)
    face.beginEdit(TAB_1, FILE, controller.signal)
    expect(bytes).toHaveBeenCalledTimes(2)
    await settleAll(complete('v2', new TextEncoder().encode('external')))
    expect(tab()?.editor).toMatchObject({ text: 'local draft', savedText: 'before', version: 'v1' })
    write.mockResolvedValueOnce(failure('workspace-file/stale-version', { path: PATH }))
    await expect(flush()).resolves.toBe(false)
    expect(write).toHaveBeenCalledWith(FILE, 'local draft', 'v1', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({ text: 'local draft', saveFailure: { code: 'workspace-file/stale-version' } })
  })

  it('retries a transient save before reloading, waits for active writes and keeps reading mode', async () => {
    const { face, write, settleAll, tab, controller, flush, outstandingAll } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    face.updateEdit(TAB_1, 'new')
    write.mockResolvedValueOnce(failure('gateway/internal'))
    face.setEditMode(TAB_1, 'read')
    await expect(flush()).resolves.toBe(false)
    expect(tab()?.editor?.text).toBe('new')
    face.reloadPages(TAB_1, FILE, controller.signal)
    await vi.waitFor(() => { expect(outstandingAll()).toEqual([2]) })
    expect(write).toHaveBeenCalledTimes(2)
    await settleAll(complete('v2', new TextEncoder().encode('new')))
    expect(tab()?.editor).toMatchObject({ text: 'new', mode: 'read' })
    face.reloadPages(TAB_1, FILE, controller.signal)
    await settleAll(complete('v3', new TextEncoder().encode('external')))
    expect(tab()?.editor?.text).toBe('external')
  })

  it('retiring the prior occurrence does not unhook the replacement draft in the same session', async () => {
    const guards: DocumentGuards = new Map()
    const old = bench(SESSION, guards)
    const fresh = bench(SESSION, guards)
    old.face.beginEdit(TAB_1, FILE, old.controller.signal)
    fresh.face.beginEdit(TAB_1, FILE, fresh.controller.signal)
    old.controller.abort()
    await fresh.settleAll(complete('v1', new TextEncoder().encode('initial')))
    fresh.face.updateEdit(TAB_1, 'new')
    await expect(fresh.flush()).resolves.toBe(true)
    expect(fresh.write).toHaveBeenCalledOnce()
    expect(old.write).not.toHaveBeenCalled()
  })

  it('rejects incomplete bytes before a partial draft can reach the writer', async () => {
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    const result = complete('v1', new TextEncoder().encode('partial'))
    await settleAll({ ...result, value: { ...result.value, eof: false } })
    expect(tab()?.editor?.phase).toBe('failed')
    expect(write).not.toHaveBeenCalled()
  })

  it('flushes a pending automatic save when switching to reading view', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller, flush } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    face.updateEdit(TAB_1, 'read this')
    face.setEditMode(TAB_1, 'read')
    expect(write).toHaveBeenCalledExactlyOnceWith(FILE, 'read this', 'v1', expect.any(AbortSignal))
    await expect(flush()).resolves.toBe(true)
    expect(tab()?.editor).toMatchObject({ mode: 'read', text: 'read this', savedText: 'read this', version: 'v2' })
    await vi.advanceTimersByTimeAsync(800)
    expect(write).toHaveBeenCalledOnce()
  })

  it('keeps a dirty draft and blocks repeated automatic writes when the guarded save is stale', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    write.mockResolvedValueOnce(failure('workspace-file/stale-version', { path: PATH }))
    face.updateEdit(TAB_1, 'draft')
    await vi.advanceTimersByTimeAsync(800)
    expect(tab()?.editor).toMatchObject({
      text: 'draft', savedText: 'before', version: 'v1', saving: false,
      saveFailure: { code: 'workspace-file/stale-version' },
    })
    face.updateEdit(TAB_1, 'newer draft')
    await vi.advanceTimersByTimeAsync(1_600)
    expect(write).toHaveBeenCalledOnce()
    expect(tab()?.editor).toMatchObject({
      text: 'newer draft', savedText: 'before', version: 'v1',
      saveFailure: { code: 'workspace-file/stale-version' },
    })
  })

  it('queues typing made during a save and writes it against the returned version', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { face, write, settleAll, tab, controller } = bench()
    face.beginEdit(TAB_1, FILE, controller.signal)
    await settleAll(complete('v1', new TextEncoder().encode('before')))
    const first = Promise.withResolvers<Awaited<ReturnType<WriteDocumentText>>>()
    write.mockImplementationOnce(() => first.promise).mockResolvedValueOnce({
      ok: true,
      value: { operation: 'update', absolutePath: ABSOLUTE_PATH, version: 'v3', bytes: 3 },
    })
    face.updateEdit(TAB_1, 'one')
    await vi.advanceTimersByTimeAsync(800)
    face.updateEdit(TAB_1, 'two')
    await vi.advanceTimersByTimeAsync(800)
    expect(write).toHaveBeenCalledOnce()
    first.resolve({
      ok: true,
      value: { operation: 'update', absolutePath: ABSOLUTE_PATH, version: 'v2', bytes: 3 },
    })
    await first.promise
    await vi.runOnlyPendingTimersAsync()
    expect(write).toHaveBeenNthCalledWith(2, FILE, 'two', 'v2', expect.any(AbortSignal))
    expect(tab()?.editor).toMatchObject({ text: 'two', savedText: 'two', version: 'v3', saving: false })
  })

  it('records a complete-read failure and clears it when the read is retried', async () => {
    const { face, settleAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    await settleAll(bytesFailure())
    expect(tab()).toMatchObject({ mode: 'bytes-complete', loading: false, failure: { code: 'workspace-file/outside-workspace' } })
    expect(tab()?.complete).toBeUndefined()
    face.loadAll(TAB_1, FILE, controller.signal)
    expect(tab()).toMatchObject({ loading: true, failure: undefined })
    await settleAll(complete())
    expect(tab()).toMatchObject({ loading: false, failure: undefined, complete: complete().value })
  })

  it('reloads complete bytes, discarding the old result and preserving the view', async () => {
    const { instance, face, bytes, settleAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    await settleAll(complete())
    instance.actions.selected(TAB_1, 'test/whole-file')
    instance.actions.scrolled(TAB_1, 77)
    instance.actions.toggledWrap(TAB_1)
    instance.actions.navigated(TAB_1, 3)
    face.reloadAll(TAB_1, FILE, controller.signal)
    expect(bytes).toHaveBeenCalledTimes(2)
    expect(bytes).toHaveBeenLastCalledWith(FILE, expect.any(AbortSignal))
    expect(tab()).toMatchObject({ mode: 'bytes-complete', loading: true, version: undefined, eof: false, pages: {} })
    expect(tab()?.complete).toBeUndefined()
    const result = complete('v2', new Uint8Array([2, 3, 255]))
    await settleAll(result)
    expect(tab()).toMatchObject({
      complete: result.value, version: 'v2', loading: false, eof: true,
      rendererId: 'test/whole-file', scrollTop: 77, wrap: false, revision: 3,
    })
  })

  it('reports a failed complete reload without restoring the discarded bytes', async () => {
    const { face, settleAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    await settleAll(complete())
    face.reloadAll(TAB_1, FILE, controller.signal)
    await settleAll(bytesFailure())
    expect(tab()).toMatchObject({
      mode: 'bytes-complete', loading: false, version: undefined, eof: false,
      failure: { code: 'workspace-file/outside-workspace' },
    })
    expect(tab()?.complete).toBeUndefined()
  })

  it.each(['loadAll', 'reloadAll'] as const)('%s does not request or create state for an ended tab', (method) => {
    const { face, bytes, forget, tab, controller } = bench()
    controller.abort()
    face[method](TAB_1, FILE, controller.signal)
    expect(bytes).not.toHaveBeenCalled()
    expect(forget).not.toHaveBeenCalled()
    expect(tab()).toBeUndefined()
  })

  it.each(['success', 'failure'] as const)('ignores complete-read %s after tab abort', async (outcome) => {
    const { instance, face, bytes, forget, settleAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    face.reloadAll(TAB_1, FILE, controller.signal)
    controller.abort()
    expect(forget).toHaveBeenCalledExactlyOnceWith(TAB_1)
    expect(tab()).toBeUndefined()
    const snapshot = instance.getSnapshot()
    await settleAll(outcome === 'success' ? complete() : bytesFailure(), 1)
    await settleAll(outcome === 'success' ? complete('v2') : bytesFailure(), 2)
    expect(instance.getSnapshot()).toBe(snapshot)
    face.loadAll(TAB_1, FILE, controller.signal)
    face.reloadAll(TAB_1, FILE, controller.signal)
    expect(bytes).toHaveBeenCalledTimes(2)
    expect(instance.getSnapshot()).toBe(snapshot)
  })

  it.each(settlements)('ignores retired complete-read $outcome after reload ($order)', async ({ outcome, order }) => {
    const { instance, face, settleAll, outstandingAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    face.reloadAll(TAB_1, FILE, controller.signal)
    expect(outstandingAll()).toEqual([1, 2])
    const current = complete('v2', new Uint8Array([2, 3, 255]))
    const settleRetired = async (): Promise<void> => {
      const snapshot = instance.getSnapshot()
      await settleAll(outcome === 'success' ? complete() : bytesFailure(), 1)
      expect(instance.getSnapshot()).toBe(snapshot)
    }
    if (order === 'retired-first') {
      await settleRetired()
      await settleAll(current, 2)
    } else {
      await settleAll(current, 2)
      await settleRetired()
    }
    expect(tab()).toMatchObject({ complete: current.value, version: 'v2', loading: false, failure: undefined })
  })

  describe.each(['text-pages', 'bytes-complete'] as const)('switching away from %s', (mode) => {
    it.each(settlements)('ignores the previous mode\'s $outcome ($order)', async ({ outcome, order }) => {
      const { instance, face, settle, settleAll, outstanding, outstandingAll, tab, controller } = bench()
      const { signal } = controller
      if (mode === 'text-pages') {
        face.loadPage(TAB_1, FILE, 1, signal)
        face.loadAll(TAB_1, FILE, signal)
      } else {
        face.loadAll(TAB_1, FILE, signal)
        face.loadPage(TAB_1, FILE, 1, signal)
      }
      expect(outstanding()).toEqual([1])
      expect(outstandingAll()).toEqual([1])
      const settleRetired = async (): Promise<void> => {
        const snapshot = instance.getSnapshot()
        if (mode === 'text-pages') await settle(outcome === 'success' ? page(1, ['old'], true) : bytesFailure())
        else await settleAll(outcome === 'success' ? complete() : bytesFailure())
        expect(instance.getSnapshot()).toBe(snapshot)
      }
      const settleCurrent = async (): Promise<void> => {
        if (mode === 'text-pages') await settleAll(complete('v2', new Uint8Array([2, 3, 255])))
        else await settle(page(1, ['current'], true, 'v2'))
      }
      if (order === 'retired-first') {
        await settleRetired()
        await settleCurrent()
      } else {
        await settleCurrent()
        await settleRetired()
      }
      expect(tab()).toMatchObject({ version: 'v2', loading: false, failure: undefined, eof: true })
      if (mode === 'text-pages') {
        expect(tab()).toMatchObject({ mode: 'bytes-complete', pages: {}, complete: complete('v2', new Uint8Array([2, 3, 255])).value })
      } else {
        expect(tab()).toMatchObject({ mode: 'text-pages', pages: { 1: { text: 'current', lines: 1 } } })
        expect(tab()?.complete).toBeUndefined()
      }
    })
  })

  it('keeps earlier generations retired after returning to complete-byte mode', async () => {
    const { instance, face, settle, settleAll, tab, controller } = bench()
    face.loadAll(TAB_1, FILE, controller.signal)
    face.loadPage(TAB_1, FILE, 1, controller.signal)
    face.loadAll(TAB_1, FILE, controller.signal)
    await settleAll(complete('v2', new Uint8Array([2, 3, 255])), 2)
    const snapshot = instance.getSnapshot()
    await settleAll(complete(), 1)
    await settle(bytesFailure())
    expect(instance.getSnapshot()).toBe(snapshot)
    expect(tab()).toMatchObject({ mode: 'bytes-complete', complete: complete('v2', new Uint8Array([2, 3, 255])).value, pages: {} })
  })


  it.each([PATH, ABSOLUTE_PATH, 'C:/w/notes.md', '//host/share/notes.md'])('uses the addressed Session for %s in both reading modes', async (path) => {
    const first = bench()
    const secondSession = 'second-caller-session' as SessionId
    const second = bench(secondSession)
    const address = sessionFileAddress(SESSION, path)
    const firstFile = hostFileOf(address)
    const secondFile = hostFileOf(address)
    expect(firstFile).toEqual({ sessionId: SESSION, path })
    expect(secondFile).toEqual(firstFile)
    first.face.loadPage(TAB_1, firstFile, 1, first.controller.signal)
    second.face.reloadPages(TAB_1, secondFile, second.controller.signal)
    expect(first.read).toHaveBeenCalledExactlyOnceWith(firstFile.sessionId, firstFile.path, 1, first.controller.signal)
    expect(second.read).toHaveBeenCalledExactlyOnceWith(secondFile.sessionId, secondFile.path, 1, second.controller.signal)
    await first.settle(page(1, ['first'], true))
    await second.settle(page(1, ['second'], true))
    first.face.loadAll(TAB_1, firstFile, first.controller.signal)
    second.face.reloadAll(TAB_1, secondFile, second.controller.signal)
    expect(first.bytes).toHaveBeenCalledExactlyOnceWith(firstFile, expect.any(AbortSignal))
    expect(second.bytes).toHaveBeenCalledExactlyOnceWith(secondFile, expect.any(AbortSignal))
    await first.settleAll(complete('v1'))
    await second.settleAll(complete('v2'))
    expect(first.tab()?.version).toBe('v1')
    expect(second.tab()?.version).toBe('v2')
  })
})

it.each([new Error('invalid bytes'), 'invalid bytes'])('reports an active complete-read decoding failure: %s', async (failure) => {
  const instance = createTextStore().create()
  const controller = new AbortController()
  const read = vi.fn<ReadDocumentBytes>().mockRejectedValue(failure)
  try {
    textFace(vi.fn(), read, vi.fn(), createResources())(SESSION, instance.actions).loadAll(TAB_1, FILE, controller.signal)
    await Promise.resolve()
    expect(instance.getSnapshot().byTab[TAB_1]?.failure).toMatchObject({ code: 'gateway/internal', message: 'invalid bytes' })
  } finally { controller.abort() }
})

it('ignores a complete-read rejection after renderer-owned loading takes over', async () => {
  const instance = createTextStore().create()
  const controller = new AbortController()
  const pending = Promise.withResolvers<Awaited<ReturnType<ReadDocumentBytes>>>()
  const face = textFace(vi.fn(), () => pending.promise, vi.fn(), createResources())(SESSION, instance.actions)
  try {
    face.loadAll(TAB_1, FILE, controller.signal)
    face.prepareRenderer(TAB_1, controller.signal, 'office')
    pending.reject(new Error('retired'))
    await pending.promise.catch(() => {})
    expect(instance.getSnapshot().byTab[TAB_1]?.failure).toBeUndefined()
  } finally { controller.abort() }
})
