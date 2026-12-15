// @vitest-environment jsdom
/** Session selection, lazy real-directory listing and Markdown-only tree opening. */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileTreeInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { WatchWorkspaceDirectory } from '@deepseek-ai/dsh-api-workspace-files/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { KnowledgeContext, type KnowledgeContextProps, type KnowledgeTreeRemote } from '../src/client/KnowledgeContext.tsx'
import type { KnowledgeInjected, KnowledgeState } from '../src/client/controller.ts'
import { zh } from '../src/client/locales.ts'

const SESSION = 'tree-session' as SessionId
const ROOT = '/work/wiki'

interface DragTransferStub {
  effectAllowed: string
  dropEffect: string
  setData: ReturnType<typeof vi.fn>
}

function dragEvent(
  transfer: DragTransferStub = { effectAllowed: 'none', dropEffect: 'none', setData: vi.fn() },
  containsRelatedTarget = false,
): never {
  return {
    preventDefault: vi.fn(), stopPropagation: vi.fn(), dataTransfer: transfer,
    currentTarget: { contains: () => containsRelatedTarget }, relatedTarget: containsRelatedTarget ? {} : null,
  } as never
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function sessions(cwd: string | null = ROOT): SessionListState {
  return {
    ids: cwd === null ? [] : [SESSION], phase: 'ready', projectionsBySession: {},
    byId: cwd === null ? {} : { [SESSION]: {
      id: SESSION, displayTitle: 'Wiki', running: false, retainedBy: { mainView: 1 }, blank: false, updatedAt: 0, cwd,
    } },
  }
}

const readyWatch: WatchWorkspaceDirectory = async function* (_sessionId, _path, signal) {
  if (!signal.aborted) yield 'ready'
}

type WatchEvent = 'ready' | 'change'

function gatedWatch(gates: Readonly<Record<string, readonly PromiseWithResolvers<WatchEvent>[]>>) {
  const signals = new Map<string, AbortSignal>()
  const watch = vi.fn<WatchWorkspaceDirectory>((_sessionId, path, signal) => {
    signals.set(path, signal)
    return (async function* () {
      for (const gate of gates[path] ?? []) {
        const event = await new Promise<WatchEvent | undefined>((resolve) => {
          if (signal.aborted) { resolve(undefined); return }
          const abort = (): void => { resolve(undefined) }
          signal.addEventListener('abort', abort, { once: true })
          void gate.promise.then((value) => { signal.removeEventListener('abort', abort); resolve(value) })
        })
        if (event === undefined) return
        yield event
      }
    })()
  })
  return { watch, signals }
}

function mount(files: KnowledgeTreeRemote, list = sessions(), wide = true, watch: WatchWorkspaceDirectory = readyWatch) {
  const knowledge = createSnapshotStore<KnowledgeState>({ tabs: [], activeId: undefined })
  const open = vi.fn()
  const restore = vi.fn<KnowledgeInjected['restore']>()
  const newDraft = vi.fn<KnowledgeInjected['newDraft']>()
  const create = vi.fn<KnowledgeInjected['create']>().mockResolvedValue(undefined)
  const move = vi.fn<KnowledgeInjected['move']>().mockResolvedValue(undefined)
  let tree: FileTreeInput | undefined
  const useKnowledge: KnowledgeContextProps['useKnowledge'] = selector => selector(useSyncExternalStore(
    listener => knowledge.subscribe(listener), () => knowledge.getSnapshot(),
  ))
  const props = {
    wide, useSessions: <T,>(selector: (state: SessionListState) => T) => selector(list),
    useSectionScroller: () => ({ bindScrollerRef: () => undefined }), useKnowledge, files, watch,
    open, restore, newDraft, create, move,
    renderFactorySlot: (_name: string, input: FileTreeInput) => { tree = input; return <div data-testid="tree" /> },
    t: makeTranslate(zh),
  } as KnowledgeContextProps
  return { open, restore, newDraft, create, move, knowledge, get tree() { return tree }, view: render(<KnowledgeContext {...props} />) }
}

describe('KnowledgeContext', () => {
  it('restores the selected Session workspace once before its watched tree is used', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) }
    const h = mount(files)

    expect(h.restore).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION, cwd: ROOT })
    await waitFor(() => { expect(files.list).toHaveBeenCalledWith(SESSION, ROOT, expect.any(AbortSignal)) })
  })

  it('searches the selected workspace for Markdown names and opens a result in the shared tab editor', async () => {
    const search = vi.fn<NonNullable<KnowledgeTreeRemote['search']>>().mockResolvedValue({
      ok: true,
      value: {
        matches: [
          { path: 'Guide.md', type: 'file' },
          { path: 'notes', type: 'directory' },
          { path: 'notes/guide.markdown', type: 'file' },
          { path: 'notes/guide.txt', type: 'file' },
        ],
        truncated: true,
        incomplete: false,
      },
    })
    const h = mount({
      list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
        ok: true, value: { path: '', entries: [], truncated: false },
      }),
      search,
    })

    const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索 Markdown 文档' })
    fireEvent.change(input, { target: { value: '  guide  ' } })
    expect(screen.getByText('正在搜索…')).toBeTruthy()
    await waitFor(() => { expect(screen.getByRole('list', { name: '2 个搜索结果' })).toBeTruthy() })
    expect(search).toHaveBeenCalledWith(SESSION, {
      query: 'guide', excludedPaths: ['node_modules', 'vendor', 'dist', 'build', 'coverage'],
      includeHidden: false, respectGitignore: false,
    }, expect.any(AbortSignal))
    expect(screen.getByText('匹配结果超过显示上限，请输入更具体的名称。')).toBeTruthy()
    const nested = screen.getByRole('button', { name: 'guide.markdownnotes' })
    fireEvent.mouseEnter(nested)
    expect(nested.getAttribute('aria-current')).toBe('true')
    fireEvent.click(nested)
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'notes/guide.markdown' })
    expect(input.value).toBe('')
  })

  it('aborts a superseded search and supports keyboard result selection, clearing and partial-search notices', async () => {
    const second = Promise.withResolvers<Awaited<ReturnType<NonNullable<KnowledgeTreeRemote['search']>>>>()
    const late = Promise.withResolvers<Awaited<ReturnType<NonNullable<KnowledgeTreeRemote['search']>>>>()
    const search = vi.fn<NonNullable<KnowledgeTreeRemote['search']>>()
      .mockImplementationOnce((_session, _request, signal) => new Promise((_resolve, reject) => {
        if (signal === undefined) throw new Error('search signal missing')
        signal.addEventListener('abort', () => { reject(new Error('superseded')) }, { once: true })
      }))
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => late.promise)
      .mockResolvedValue({ ok: true, value: { matches: [{ path: 'again.md', type: 'file' }], truncated: false, incomplete: false } })
    const h = mount({
      list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
        ok: true, value: { path: '', entries: [], truncated: false },
      }),
      search,
    })
    const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索 Markdown 文档' })

    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.change(input, { target: { value: 'g' } })
    await waitFor(() => { expect(search).toHaveBeenCalledTimes(1) })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    const firstSignal = search.mock.calls[0]![2]
    if (firstSignal === undefined) throw new Error('search signal missing')
    fireEvent.change(input, { target: { value: 'guide' } })
    await waitFor(() => { expect(search).toHaveBeenCalledTimes(2) })
    expect(firstSignal.aborted).toBe(true)
    second.resolve({
      ok: true,
      value: {
        matches: [{ path: 'a.md', type: 'file' }, { path: 'nested/b.md', type: 'file' }],
        truncated: false,
        incomplete: true,
      },
    })
    await waitFor(() => { expect(screen.getByText('只搜索了部分工作区，请输入更具体的名称或稍后重试。')).toBeTruthy() })
    expect(screen.getByRole('button', { name: 'a.md/' }).getAttribute('aria-current')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true })
    expect(screen.getByRole('button', { name: 'a.md/' }).getAttribute('aria-current')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: 'b.mdnested' }).getAttribute('aria-current')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(screen.getByRole('button', { name: 'a.md/' }).getAttribute('aria-current')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'nested/b.md' })

    fireEvent.change(input, { target: { value: 'late' } })
    await waitFor(() => { expect(search).toHaveBeenCalledTimes(3) })
    fireEvent.change(input, { target: { value: 'again' } })
    await waitFor(() => { expect(search).toHaveBeenCalledTimes(4) })
    late.resolve({ ok: true, value: { matches: [{ path: 'stale.md', type: 'file' }], truncated: false, incomplete: false } })
    await waitFor(() => { expect(screen.getByRole('button', { name: 'again.md/' })).toBeTruthy() })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('')
    fireEvent.change(input, { target: { value: 'again' } })
    await waitFor(() => { expect(screen.getByRole('button', { name: '清除搜索' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(input.value).toBe('')
  })

  it('keeps unavailable, refused and unexpected search failures retryable before showing an empty result', async () => {
    const list = vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    })
    const unavailable = mount({ list })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } })
    expect((await screen.findByRole('alert')).textContent).toContain('当前 Host 不提供工作区搜索。')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    unavailable.view.unmount()

    const search = vi.fn<NonNullable<KnowledgeTreeRemote['search']>>()
      .mockResolvedValueOnce({ ok: false, error: new RemoteError('workspace-file/search-failed', 'index offline', {}) })
      .mockRejectedValueOnce(new Error('transport down'))
      .mockRejectedValueOnce('carrier down')
      .mockResolvedValueOnce({ ok: true, value: { matches: [], truncated: false, incomplete: false } })
    mount({ list, search })
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'absent' } })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('index offline') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('transport down') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('carrier down') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByText('没有找到与“absent”匹配的 Markdown 文档。')).toBeTruthy() })
    fireEvent.change(input, { target: { value: '   ' } })
    expect(search).toHaveBeenCalledTimes(4)
  })

  it('opens an in-memory Untitled tab from the primary plus action and keeps path creation secondary', () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) }
    const h = mount(files)

    fireEvent.click(screen.getByRole('button', { name: '新建文档' }))
    expect(h.newDraft).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION, cwd: ROOT })
    expect(h.create).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: '文档路径' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    expect(screen.getByRole('textbox', { name: '文档路径' })).toBeTruthy()
  })

  it('refreshes watched root and expanded directories and releases a removed subtree', async () => {
    const rootReady = Promise.withResolvers<WatchEvent>()
    const rootChanged = Promise.withResolvers<WatchEvent>()
    const rootRemoved = Promise.withResolvers<WatchEvent>()
    const childReady = Promise.withResolvers<WatchEvent>()
    const childChanged = Promise.withResolvers<WatchEvent>()
    const nestedReady = Promise.withResolvers<WatchEvent>()
    const watched = gatedWatch({
      [ROOT]: [rootReady, rootChanged, rootRemoved],
      [`${ROOT}/docs`]: [childReady, childChanged],
      [`${ROOT}/docs/nested`]: [nestedReady],
    })
    const rootListings = [
      { path: '', entries: [{ name: 'docs', type: 'directory' as const }, { name: 'old.md', type: 'file' as const }], truncated: false },
      { path: '', entries: [{ name: 'docs', type: 'directory' as const }, { name: 'new.md', type: 'file' as const }], truncated: false },
      { path: '', entries: [{ name: 'new.md', type: 'file' as const }], truncated: false },
    ]
    const childListings = [
      { path: 'docs', entries: [{ name: 'nested', type: 'directory' as const }, { name: 'a.md', type: 'file' as const }], truncated: false },
      { path: 'docs', entries: [{ name: 'nested', type: 'directory' as const }, { name: 'b.md', type: 'file' as const }], truncated: false },
    ]
    const list = vi.fn<KnowledgeTreeRemote['list']>(async (_sessionId, path) => {
      const value = path === ROOT ? rootListings.shift() : path === `${ROOT}/docs` ? childListings.shift()
        : { path: 'docs/nested', entries: [{ name: 'deep.md', type: 'file' as const }], truncated: false }
      if (value === undefined) throw new Error(`unexpected extra listing for ${path}`)
      return { ok: true, value }
    })
    const h = mount({ list }, sessions(), true, watched.watch)

    rootReady.resolve('ready')
    await waitFor(() => { expect(h.tree?.entries.map(entry => entry.path)).toEqual(['docs', 'old.md']) })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs', meta: { kind: 'directory' } }, true) })
    await waitFor(() => { expect(watched.watch).toHaveBeenCalledWith(SESSION, `${ROOT}/docs`, expect.any(AbortSignal)) })
    childReady.resolve('ready')
    await waitFor(() => { expect(h.tree?.entries.map(entry => entry.path)).toContain('docs/a.md') })
    act(() => { h.tree!.onToggle({ path: 'docs/nested', name: 'nested', meta: { kind: 'directory' } }, true) })
    nestedReady.resolve('ready')
    await waitFor(() => { expect(h.tree?.entries.map(entry => entry.path)).toContain('docs/nested/deep.md') })

    rootChanged.resolve('change')
    childChanged.resolve('change')
    await waitFor(() => {
      expect(h.tree?.entries.map(entry => entry.path)).toEqual([
        'docs', 'new.md', 'docs/nested', 'docs/b.md', 'docs/nested/deep.md',
      ])
    })
    expect(h.tree?.expanded).toEqual(['docs', 'docs/nested'])
    const staleToggle = h.tree!.onToggle

    rootRemoved.resolve('change')
    await waitFor(() => {
      expect(h.tree?.entries.map(entry => entry.path)).toEqual(['new.md'])
      expect(h.tree?.expanded).toEqual([])
    })
    expect(watched.signals.get(`${ROOT}/docs`)?.aborted).toBe(true)
    expect(watched.signals.get(`${ROOT}/docs/nested`)?.aborted).toBe(true)
    act(() => { staleToggle({ path: 'docs', name: 'docs', meta: { kind: 'directory' } }, false) })
    h.view.unmount()
    act(() => { staleToggle({ path: 'docs/nested', name: 'nested', meta: { kind: 'directory' } }, false) })
  })

  it('falls back to an initial list when directory watching is unsupported', async () => {
    const unsupported: WatchWorkspaceDirectory = async function* () {
      throw new RemoteError('workspace-file/watch-unsupported', 'watch unavailable', { path: ROOT })
    }
    const list = vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [{ name: 'fallback.md', type: 'file' }], truncated: false },
    })
    const h = mount({ list }, sessions(), true, unsupported)
    await waitFor(() => { expect(h.tree?.entries.map(entry => entry.path)).toEqual(['fallback.md']) })
    expect(list).toHaveBeenCalledOnce()
  })

  it.each([
    ['Error', new Error('watch transport failed'), 'watch transport failed'],
    ['non-Error', 'watch closed', 'watch closed'],
  ])('surfaces a %s directory watch failure after the fallback read', async (_kind, failure, message) => {
    const broken: WatchWorkspaceDirectory = async function* () { throw failure }
    const list = vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [{ name: 'kept.md', type: 'file' }], truncated: false },
    })
    mount({ list }, sessions(), true, broken)
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain(message) })
    expect(list).toHaveBeenCalledOnce()
  })

  it('creates a normalized Markdown path, refreshes the tree and keeps validation or collision errors in the form', async () => {
    const list = vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [{ name: 'existing.md', type: 'file' }], truncated: false },
    })
    const h = mount({ list })
    await waitFor(() => { expect(h.tree?.entries).toHaveLength(1) })
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    const input = screen.getByRole('textbox', { name: '文档路径' })
    fireEvent.change(input, { target: { value: '../escape.md' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(screen.getByRole('alert').textContent).toContain('不能使用绝对路径或 ..')
    expect(h.create).not.toHaveBeenCalled()

    h.create.mockResolvedValueOnce({ code: 'workspace-file/already-exists', message: 'exists' })
    fireEvent.change(input, { target: { value: 'notes/会议记录' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('这个路径已经存在，请换一个名称。') })
    expect(h.create).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'notes/会议记录.md', text: '' })

    h.create.mockResolvedValueOnce(undefined)
    fireEvent.change(input, { target: { value: 'notes/新文档' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.queryByRole('textbox', { name: '文档路径' })).toBeNull() })
    expect(h.create).toHaveBeenLastCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'notes/新文档.md', text: '' })
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('supports cancelling the form and reports generic remote or thrown creation failures', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) }
    const h = mount(files)
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('textbox', { name: '文档路径' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    expect(screen.queryByRole('textbox', { name: '文档路径' })).toBeNull()

    h.create.mockResolvedValueOnce({ code: 'workspace-file/write-failed', message: 'disk denied' })
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    fireEvent.change(screen.getByRole('textbox', { name: '文档路径' }), { target: { value: 'remote' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('disk denied') })

    h.create.mockRejectedValueOnce(new Error('transport down'))
    fireEvent.change(screen.getByRole('textbox', { name: '文档路径' }), { target: { value: 'error' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('transport down') })
    h.create.mockRejectedValueOnce('carrier down')
    fireEvent.change(screen.getByRole('textbox', { name: '文档路径' }), { target: { value: 'string' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('carrier down') })
  })

  it('disables duplicate submission and drops late creation settlements after unmount', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) }
    const success = Promise.withResolvers<Awaited<ReturnType<KnowledgeInjected['create']>>>()
    const first = mount(files)
    first.create.mockImplementationOnce(() => success.promise)
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    fireEvent.change(screen.getByRole('textbox', { name: '文档路径' }), { target: { value: 'later' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '正在创建…' }).hasAttribute('disabled')).toBe(true) })
    fireEvent.submit(screen.getByRole('button', { name: '正在创建…' }).closest('form')!)
    expect(first.create).toHaveBeenCalledOnce()
    first.view.unmount()
    success.resolve(undefined)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    const failed = Promise.withResolvers<Awaited<ReturnType<KnowledgeInjected['create']>>>()
    const second = mount(files)
    second.create.mockImplementationOnce(() => failed.promise)
    fireEvent.click(screen.getByRole('button', { name: '按路径创建 Markdown 文档' }))
    fireEvent.change(screen.getByRole('textbox', { name: '文档路径' }), { target: { value: 'failed' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    second.view.unmount()
    failed.reject(new Error('late failure'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  })

  it('lists the selected main Session root, lazily expands directories and opens only Markdown files', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>(async (_session, path) => ({ ok: true, value: path === ROOT
      ? { path: '', entries: [{ name: 'docs', type: 'directory' }, { name: 'README.md', type: 'file', size: 12 }, { name: 'logo.png', type: 'file' }], truncated: true }
      : { path: 'docs', entries: [{ name: 'guide.markdown', type: 'file' }], truncated: false } })) }
    const h = mount(files)
    await waitFor(() => { expect(h.tree?.entries).toHaveLength(3) })
    expect(files.list).toHaveBeenCalledWith(SESSION, ROOT, expect.any(AbortSignal))
    expect(h.tree?.directories?.['']?.truncated).toBe(true)
    expect(h.tree?.canOpen?.({ path: 'README.md', name: 'README.md' })).toBe(true)
    expect(h.tree?.canOpen?.({ path: 'logo.png', name: 'logo.png' })).toBe(false)
    act(() => { h.tree!.onOpen({ path: 'README.md', name: 'README.md' }) })
    act(() => { h.tree!.onOpen({ path: 'logo.png', name: 'logo.png' }) })
    expect(h.open).toHaveBeenCalledOnce()
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'README.md' })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs', meta: { kind: 'directory' } }, true) })
    await waitFor(() => { expect(h.tree?.entries.some(entry => entry.path === 'docs/guide.markdown')).toBe(true) })
    expect(files.list).toHaveBeenLastCalledWith(SESSION, `${ROOT}/docs`, expect.any(AbortSignal))
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, false) })
    expect(h.tree?.expanded).toEqual([])
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, true) })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, true) })
    expect(files.list).toHaveBeenCalledTimes(2)
    h.knowledge.update((state) => { state.tabs = [{
      id: 'open', sessionId: SESSION, path: 'README.md', absolutePath: `${ROOT}/README.md`, title: 'README.md',
      mode: 'edit', phase: 'ready', text: '', savedText: '', version: 'v1', failure: undefined, saving: false, saveFailure: undefined,
      renaming: false, renameFailure: undefined, moving: false, moveFailure: undefined,
      deleting: false, deleteFailure: undefined,
    }]; state.activeId = 'open' })
    await waitFor(() => { expect(h.tree?.current).toBe('README.md') })
  })

  it('moves a Markdown tree row onto a directory or the root, prevents same-directory drops, and refreshes after success', async () => {
    const list = vi.fn<KnowledgeTreeRemote['list']>(async (_session, path) => ({ ok: true, value: path === ROOT
      ? { path: '', entries: [{ name: 'docs', type: 'directory' }, { name: 'README.md', type: 'file' }], truncated: false }
      : { path: 'docs', entries: [{ name: 'nested.md', type: 'file' }], truncated: false } }))
    const h = mount({ list })
    await waitFor(() => { expect(h.tree?.entries).toHaveLength(2) })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs', meta: { kind: 'directory' } }, true) })
    await waitFor(() => { expect(h.tree?.entries.some(entry => entry.path === 'docs/nested.md')).toBe(true) })
    const transfer = { effectAllowed: 'none', dropEffect: 'none', setData: vi.fn() }

    const source = { path: 'README.md', name: 'README.md', meta: { kind: 'file' as const } }
    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    expect(transfer.effectAllowed).toBe('move')
    expect(transfer.setData).toHaveBeenCalledWith('text/plain', 'README.md')
    expect(h.tree?.rowProps?.(source, 'file').className).toBeTruthy()
    const over = dragEvent(transfer)
    act(() => {
      h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDragEnter?.(over)
      h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDragOver?.(over)
    })
    expect((over as { preventDefault: ReturnType<typeof vi.fn> }).preventDefault).toHaveBeenCalled()
    expect((over as { stopPropagation: ReturnType<typeof vi.fn> }).stopPropagation).toHaveBeenCalledTimes(2)
    expect(h.tree?.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').className).toBeTruthy()
    const retainedLeave = dragEvent(transfer, true)
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDragLeave?.(retainedLeave) })
    expect(h.tree?.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').className).toBeTruthy()
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDragLeave?.(dragEvent(transfer)) })
    expect(h.tree?.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').className).toBeUndefined()
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDragOver?.(dragEvent(transfer)) })
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent(transfer)) })
    await waitFor(() => { expect(h.move).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'README.md', directory: 'docs' }) })
    await waitFor(() => { expect(list.mock.calls.filter(([, path]) => path === ROOT).length).toBeGreaterThan(1) })

    act(() => { h.tree!.rowProps?.({ path: 'docs/nested.md', name: 'nested.md' }, 'file').onDragStart?.(dragEvent(transfer)) })
    act(() => { h.tree!.rootProps?.onDragEnter?.(dragEvent(transfer)); h.tree!.rootProps?.onDragOver?.(dragEvent(transfer)) })
    expect(h.tree?.rootProps?.className).toBeTruthy()
    const retainedRootLeave = dragEvent(transfer, true)
    act(() => { h.tree!.rootProps?.onDragLeave?.(retainedRootLeave) })
    expect(h.tree?.rootProps?.className).toBeTruthy()
    act(() => { h.tree!.rootProps?.onDragLeave?.(dragEvent(transfer)) })
    expect(h.tree?.rootProps?.className).toBeUndefined()
    act(() => { h.tree!.rootProps?.onDragOver?.(dragEvent(transfer)) })
    act(() => { h.tree!.rootProps?.onDrop?.(dragEvent(transfer)) })
    await waitFor(() => { expect(h.move).toHaveBeenLastCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'docs/nested.md', directory: '' }) })

    const calls = h.move.mock.calls.length
    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    const sameDirectory = dragEvent(transfer)
    act(() => { h.tree!.rootProps?.onDragOver?.(sameDirectory); h.tree!.rootProps?.onDrop?.(sameDirectory) })
    expect(h.move).toHaveBeenCalledTimes(calls)
    expect(h.tree?.rowProps?.({ path: 'plain.bin', name: 'plain.bin' }, 'other')).toEqual({})

    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    act(() => { h.tree!.rowProps?.(source, 'file').onDragEnd?.(dragEvent(transfer)) })
    act(() => { h.tree!.rootProps?.onDrop?.(dragEvent(transfer)) })
    expect(h.move).toHaveBeenCalledTimes(calls)
  })

  it('freezes duplicate drags while moving and keeps a source-backed move refusal visible', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [{ name: 'docs', type: 'directory' }, { name: 'guide.md', type: 'file' }], truncated: false },
    }) }
    const pending = Promise.withResolvers<Awaited<ReturnType<KnowledgeInjected['move']>>>()
    const h = mount(files)
    h.move.mockImplementationOnce(() => pending.promise)
    await waitFor(() => { expect(h.tree?.entries).toHaveLength(2) })
    const transfer = { effectAllowed: 'none', dropEffect: 'none', setData: vi.fn() }
    const source = { path: 'guide.md', name: 'guide.md', meta: { kind: 'file' as const } }

    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent(transfer)) })
    await waitFor(() => { expect(h.tree?.rowProps?.(source, 'file').draggable).toBe(false) })
    act(() => { h.tree!.rowProps?.(source, 'file').onDragEnd?.(dragEvent(transfer)) })
    const blocked = dragEvent(transfer)
    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(blocked) })
    expect((blocked as { preventDefault: ReturnType<typeof vi.fn> }).preventDefault).toHaveBeenCalled()
    pending.resolve({ code: 'workspace-file/already-exists', message: 'occupied' })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('目标目录中已存在同名文档。') })
    expect(h.tree?.rowProps?.(source, 'file').draggable).toBe(true)

    const failures = [
      [{ code: 'workspace-file/stale-version', message: 'stale' }, '文件已在其他位置被修改'],
      [{ code: 'workspace-file/move-incomplete', message: 'partial' }, '目标文件已创建，但原文件未能删除'],
      [{ code: 'knowledge/move-tab-open', message: 'open' }, '目标文档已在另一个标签页中打开'],
      [{ code: 'gateway/internal', message: 'offline' }, '移动失败：offline'],
    ] as const
    for (const [failure, expected] of failures) {
      h.move.mockResolvedValueOnce(failure)
      act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
      act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent(transfer)) })
      await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain(expected) })
    }

    h.move.mockRejectedValueOnce(new Error('transport down'))
    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent(transfer)) })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('transport down') })
    h.move.mockRejectedValueOnce('carrier down')
    act(() => { h.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent(transfer)) })
    act(() => { h.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent(transfer)) })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('carrier down') })
  })

  it('drops late move success or failure after unmount without touching released state', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [{ name: 'docs', type: 'directory' }, { name: 'guide.md', type: 'file' }], truncated: false },
    }) }
    const source = { path: 'guide.md', name: 'guide.md', meta: { kind: 'file' as const } }

    const success = Promise.withResolvers<Awaited<ReturnType<KnowledgeInjected['move']>>>()
    const first = mount(files)
    first.move.mockImplementationOnce(() => success.promise)
    await waitFor(() => { expect(first.tree?.entries).toHaveLength(2) })
    act(() => { first.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent()) })
    act(() => { first.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent()) })
    first.view.unmount()
    success.resolve(undefined)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    const failure = Promise.withResolvers<Awaited<ReturnType<KnowledgeInjected['move']>>>()
    const second = mount(files)
    second.move.mockImplementationOnce(() => failure.promise)
    await waitFor(() => { expect(second.tree?.entries).toHaveLength(2) })
    act(() => { second.tree!.rowProps?.(source, 'file').onDragStart?.(dragEvent()) })
    act(() => { second.tree!.rowProps?.({ path: 'docs', name: 'docs' }, 'directory').onDrop?.(dragEvent()) })
    second.view.unmount()
    failure.reject(new Error('late move failure'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  })

  it('shows no-workspace, empty and failure/retry states without inventing files', async () => {
    const noWorkspace = mount({ list: vi.fn() }, sessions(null))
    expect(screen.getByText('当前会话没有工作区。').textContent).toBe('当前会话没有工作区。')
    noWorkspace.view.unmount()

    const refused = Promise.withResolvers<Awaited<ReturnType<KnowledgeTreeRemote['list']>>>()
    const list = vi.fn<KnowledgeTreeRemote['list']>(() => refused.promise)
    const failed = mount({ list })
    refused.resolve({ ok: false, error: new (await import('@deepseek-ai/dsh-typert-protocol')).RemoteError('gateway/internal', 'offline', {}) })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('offline') })
    list.mockResolvedValueOnce({ ok: true, value: { path: '', entries: [], truncated: false } })
    act(() => { screen.getByRole('button', { name: '重试' }).click() })
    await waitFor(() => { expect(screen.getByText('目录中还没有文件。').textContent).toBe('目录中还没有文件。') })
    failed.view.unmount()
  })

  it('loads the Host-derived tag index, drills into documents and opens the selected Markdown tab', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValue(Response.json({
        tags: [
          { tag: 'agent', count: 2, paths: ['notes/a.md', 'notes/b.md'] },
          { tag: 'memory', count: 1, paths: ['notes/b.md'] },
        ],
        images: [], markdownFiles: 3, skippedFiles: 1, skippedImages: 0, incomplete: true,
      }))
    vi.stubGlobal('fetch', fetcher)
    const h = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) })
    h.knowledge.update((state) => {
      state.tabs = [{
        id: 'open', sessionId: SESSION, path: 'notes/b.md', absolutePath: `${ROOT}/notes/b.md`, title: 'b.md',
        mode: 'edit', phase: 'ready', text: '', savedText: '', version: 'v1', failure: undefined,
        saving: false, saveFailure: undefined, renaming: false, renameFailure: undefined,
        moving: false, moveFailure: undefined,
        deleting: false, deleteFailure: undefined,
      }]
      state.activeId = 'open'
    })
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '#agent2' })).toBeTruthy() })
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/knowledge.catalog?sessionId=tree-session')
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({ accept: 'application/json' })
    expect(screen.getByText('已索引 3 篇文档，另有 1 篇因大小或读取限制未纳入。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '#agent2' }))
    expect(screen.getByText('#agent').textContent).toBe('#agent2')
    fireEvent.click(screen.getByRole('button', { name: 'notes/b.md' }))
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'notes/b.md' })
    fireEvent.click(screen.getByRole('button', { name: /全部标签/u }))
    expect(screen.getByRole('button', { name: '#memory1' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '刷新标签' }))
    await waitFor(() => { expect(fetcher).toHaveBeenCalledTimes(2) })
    fireEvent.click(screen.getByRole('tab', { name: '目录' }))
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('renders the Host-derived image gallery, opens a lightbox and follows linked Markdown documents', async () => {
    const snapshot = {
      tags: [],
      images: [
        { path: 'assets/photo.png', name: 'photo.png', bytes: 1536, version: 'v 1', linkedDocuments: ['notes/a.md'] },
        { path: 'media/cover.svg', name: 'cover.svg', linkedDocuments: [] },
        { path: 'media/small.gif', name: 'small.gif', bytes: 512, linkedDocuments: [] },
        { path: 'media/medium.webp', name: 'medium.webp', bytes: 20 * 1024, linkedDocuments: [] },
        { path: 'media/large.avif', name: 'large.avif', bytes: 2 * 1024 * 1024, linkedDocuments: [] },
        { path: 'media/huge.jpg', name: 'huge.jpg', bytes: 20 * 1024 * 1024, linkedDocuments: [] },
      ],
      markdownFiles: 2, skippedFiles: 0, skippedImages: 1, incomplete: true,
    }
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(snapshot))
    vi.stubGlobal('fetch', fetcher)
    const h = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) })

    fireEvent.click(screen.getByRole('tab', { name: '图片' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看图片 photo.png' })).toBeTruthy() })
    expect(screen.getByText('6 张图片')).toBeTruthy()
    expect(screen.getByText('另有 1 张图片因数量、大小或读取限制未纳入。')).toBeTruthy()
    for (const size of ['—', '512 B', '20 KB', '2.0 MB', '20 MB']) expect(screen.getByText(size)).toBeTruthy()
    const thumb = screen.getByRole('button', { name: '查看图片 photo.png' }).querySelector('img')
    expect(thumb?.getAttribute('src')).toBe('/api/knowledge.image?sessionId=tree-session&path=assets%2Fphoto.png&v=v+1')

    fireEvent.click(screen.getByRole('button', { name: '查看图片 photo.png' }))
    const dialog = screen.getByRole('dialog', { name: '图片详情 photo.png' })
    expect(dialog.textContent).toContain('大小 1.5 KB')
    expect(dialog.textContent).toContain('关联文档（1）')
    fireEvent.click(screen.getByRole('button', { name: 'notes/a.md' }))
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'notes/a.md' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '查看图片 cover.svg' }))
    expect(screen.getByText('还没有 Markdown 文档引用这张图片。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭图片' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看图片 cover.svg' }))
    const backdrop = screen.getByRole('dialog').parentElement
    if (backdrop === null) throw new Error('lightbox portal is missing its backdrop')
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.mouseDown(backdrop)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看图片 cover.svg' }))
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '刷新图片' }))
    await waitFor(() => { expect(fetcher).toHaveBeenCalledTimes(2) })
  })

  it('contains invalid and failed catalogs, retries explicitly and renders a real empty state', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 503, statusText: 'Unavailable' }))
      .mockResolvedValueOnce(Response.json({ tags: 'wrong' }))
      .mockRejectedValueOnce('offline')
      .mockResolvedValueOnce(Response.json({
        tags: [], images: [], markdownFiles: 0, skippedFiles: 0, skippedImages: 0, incomplete: false,
      }))
    vi.stubGlobal('fetch', fetcher)
    const h = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) })
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('503 Unavailable') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('知识索引格式无效') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('offline') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByText('知识库中还没有标签。')).toBeTruthy() })
    fireEvent.click(screen.getByRole('tab', { name: '图片' }))
    expect(screen.getByText('知识库中还没有图片。')).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(4)
    h.view.unmount()
  })

  it('drops catalog settlements after the sidebar unmounts', async () => {
    const success = Promise.withResolvers<Response>()
    const failed = Promise.withResolvers<Response>()
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => success.promise)
      .mockImplementationOnce(() => failed.promise)
    vi.stubGlobal('fetch', fetcher)
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) }
    const first = mount(files)
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    first.view.unmount()
    success.resolve(Response.json({
      tags: [], images: [], markdownFiles: 0, skippedFiles: 0, skippedImages: 0, incomplete: false,
    }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    const second = mount(files)
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    second.view.unmount()
    failed.reject(new Error('late failure'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
  })

  it('contains rejected directory reads and suppresses late abort results in a collapsed layout', async () => {
    const list = vi.fn<KnowledgeTreeRemote['list']>().mockRejectedValueOnce('transport closed')
    const failed = mount({ list })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('transport closed') })
    failed.view.unmount()

    const errored = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockRejectedValueOnce(new Error('broken carrier')) })
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('broken carrier') })
    errored.view.unmount()

    const pending = Promise.withResolvers<Awaited<ReturnType<KnowledgeTreeRemote['list']>>>()
    const hidden = mount({ list: vi.fn(() => pending.promise) }, sessions(), false)
    expect(hidden.view.container.firstChild).toBeNull()
    hidden.view.unmount()
    pending.reject(new Error('late abort'))
    await act(async () => { await Promise.resolve() })

    const lateSuccess = Promise.withResolvers<Awaited<ReturnType<KnowledgeTreeRemote['list']>>>()
    const abandoned = mount({ list: vi.fn(() => lateSuccess.promise) })
    abandoned.view.unmount()
    lateSuccess.resolve({ ok: true, value: { path: '', entries: [], truncated: false } })
    await act(async () => { await Promise.resolve() })
  })

  it('ignores Sessions that are not retained by the main view', () => {
    const list: SessionListState = { ...sessions(), byId: { [SESSION]: { ...sessions().byId[SESSION]!, retainedBy: {} } } }
    mount({ list: vi.fn() }, list)
    expect(screen.getByText('当前会话没有工作区。').textContent).toBe('当前会话没有工作区。')
  })
})
