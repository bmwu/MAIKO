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
import { KnowledgeContext, type KnowledgeContextProps, type KnowledgeTreeRemote } from '../src/client/KnowledgeContext.tsx'
import type { KnowledgeState } from '../src/client/controller.ts'
import { zh } from '../src/client/locales.ts'

const SESSION = 'tree-session' as SessionId
const ROOT = '/work/wiki'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function sessions(cwd: string | null = ROOT): SessionListState {
  return {
    ids: cwd === null ? [] : [SESSION], phase: 'ready', projectionsBySession: {},
    byId: cwd === null ? {} : { [SESSION]: {
      id: SESSION, displayTitle: 'Wiki', running: false, retainedBy: { mainView: 1 }, blank: false, updatedAt: 0, cwd,
    } },
  }
}

function mount(files: KnowledgeTreeRemote, list = sessions(), wide = true) {
  const knowledge = createSnapshotStore<KnowledgeState>({ tabs: [], activeId: undefined })
  const open = vi.fn()
  let tree: FileTreeInput | undefined
  const useKnowledge: KnowledgeContextProps['useKnowledge'] = selector => selector(useSyncExternalStore(
    listener => knowledge.subscribe(listener), () => knowledge.getSnapshot(),
  ))
  const props = {
    wide, useSessions: <T,>(selector: (state: SessionListState) => T) => selector(list),
    useSectionScroller: () => ({ bindScrollerRef: () => undefined }), useKnowledge, files, open,
    renderFactorySlot: (_name: string, input: FileTreeInput) => { tree = input; return <div data-testid="tree" /> },
    t: makeTranslate(zh),
  } as KnowledgeContextProps
  return { open, knowledge, get tree() { return tree }, view: render(<KnowledgeContext {...props} />) }
}

describe('KnowledgeContext', () => {
  it('lists the selected main Session root, lazily expands directories and opens only Markdown files', async () => {
    const files = { list: vi.fn<KnowledgeTreeRemote['list']>(async (_session, path) => ({ ok: true, value: path === '.'
      ? { path: '', entries: [{ name: 'docs', type: 'directory' }, { name: 'README.md', type: 'file', size: 12 }, { name: 'logo.png', type: 'file' }], truncated: true }
      : { path: 'docs', entries: [{ name: 'guide.markdown', type: 'file' }], truncated: false } })) }
    const h = mount(files)
    await waitFor(() => { expect(h.tree?.entries).toHaveLength(3) })
    expect(files.list).toHaveBeenCalledWith(SESSION, '.', expect.any(AbortSignal))
    expect(h.tree?.directories?.['']?.truncated).toBe(true)
    expect(h.tree?.canOpen?.({ path: 'README.md', name: 'README.md' })).toBe(true)
    expect(h.tree?.canOpen?.({ path: 'logo.png', name: 'logo.png' })).toBe(false)
    act(() => { h.tree!.onOpen({ path: 'README.md', name: 'README.md' }) })
    act(() => { h.tree!.onOpen({ path: 'logo.png', name: 'logo.png' }) })
    expect(h.open).toHaveBeenCalledOnce()
    expect(h.open).toHaveBeenCalledWith({ sessionId: SESSION, cwd: ROOT, path: 'README.md' })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs', meta: { kind: 'directory' } }, true) })
    await waitFor(() => { expect(h.tree?.entries.some(entry => entry.path === 'docs/guide.markdown')).toBe(true) })
    expect(files.list).toHaveBeenLastCalledWith(SESSION, 'docs', expect.any(AbortSignal))
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, false) })
    expect(h.tree?.expanded).toEqual([])
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, true) })
    act(() => { h.tree!.onToggle({ path: 'docs', name: 'docs' }, true) })
    expect(files.list).toHaveBeenCalledTimes(2)
    h.knowledge.update((state) => { state.tabs = [{
      id: 'open', sessionId: SESSION, path: 'README.md', absolutePath: `${ROOT}/README.md`, title: 'README.md',
      mode: 'edit', phase: 'ready', text: '', savedText: '', version: 'v1', failure: undefined, saving: false, saveFailure: undefined,
    }]; state.activeId = 'open' })
    await waitFor(() => { expect(h.tree?.current).toBe('README.md') })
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
        markdownFiles: 3, skippedFiles: 1, incomplete: true,
      }))
    vi.stubGlobal('fetch', fetcher)
    const h = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) })
    h.knowledge.update((state) => {
      state.tabs = [{
        id: 'open', sessionId: SESSION, path: 'notes/b.md', absolutePath: `${ROOT}/notes/b.md`, title: 'b.md',
        mode: 'edit', phase: 'ready', text: '', savedText: '', version: 'v1', failure: undefined,
        saving: false, saveFailure: undefined,
      }]
      state.activeId = 'open'
    })
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '#agent2' })).toBeTruthy() })
    expect(fetcher.mock.calls[0]?.[0]).toBe('api/knowledge.catalog?sessionId=tree-session')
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

  it('contains invalid and failed catalogs, retries explicitly and renders a real empty state', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 503, statusText: 'Unavailable' }))
      .mockResolvedValueOnce(Response.json({ tags: 'wrong' }))
      .mockRejectedValueOnce('offline')
      .mockResolvedValueOnce(Response.json({ tags: [], markdownFiles: 0, skippedFiles: 0, incomplete: false }))
    vi.stubGlobal('fetch', fetcher)
    const h = mount({ list: vi.fn<KnowledgeTreeRemote['list']>().mockResolvedValue({
      ok: true, value: { path: '', entries: [], truncated: false },
    }) })
    fireEvent.click(screen.getByRole('tab', { name: '标签' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('503 Unavailable') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('标签索引格式无效') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('offline') })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(screen.getByText('知识库中还没有标签。')).toBeTruthy() })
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
    success.resolve(Response.json({ tags: [], markdownFiles: 0, skippedFiles: 0, incomplete: false }))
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
