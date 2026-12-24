import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { afterEach, expect, it, vi } from 'vitest'
import { openScriptResult } from '../src/client/open-result.ts'

const report = { workspace: '/wiki', path: '工作/03-输出/工作文档整理/2026-12-24/对比.md' }

function setup() {
  const workspace = { workspaceId: 'wiki', path: '/wiki', sessionIds: ['archived', 'recent', 'current'] }
  const sessions = {
    phase: 'ready', ids: ['script', ...workspace.sessionIds],
    byId: { script: { cwd: '/scripts' }, archived: { cwd: '/wiki' }, recent: { cwd: '/wiki' }, current: { cwd: '/wiki' } },
  }
  const workspaces = { phase: 'ready', items: [workspace], archivedSessionIds: ['archived'] }
  let mounted: string | undefined
  const openResource = vi.fn()
  const openSession = vi.fn((id: string) => { mounted = id })
  const openWorkspace = vi.fn(async (_workspace: string, select: (id: string) => void) => {
    select('fresh')
    mounted = 'fresh'
  })
  const ctx = {
    sessions: { list: { getSnapshot: () => sessions } },
    workspaces: { list: { getSnapshot: () => workspaces } },
    uiWorkspace: { openSession, openWorkspace },
    sidebarRight: { mounted: { getSnapshot: () => mounted }, openResource },
  } as unknown as Parameters<typeof openScriptResult>[0]
  return { ctx, openResource, openSession, openWorkspace, workspaces, workspace }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('reuses the selected Wiki session and opens the exact dated file in the document pane', async () => {
  const { ctx, openSession, openWorkspace, openResource } = setup()
  expect(await openScriptResult(ctx, report, 'current')).toBe(true)
  expect(openSession).toHaveBeenCalledExactlyOnceWith('current')
  expect(openWorkspace).not.toHaveBeenCalled()
  expect(openResource).toHaveBeenCalledExactlyOnceWith(fileAddressFor('current', '/wiki', report.path), { destination: 'sidebar' })
})

it('skips the script cwd and archived sessions, waiting for the selected Wiki pane to finish mounting', async () => {
  const { ctx, openSession, openResource } = setup()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0) })
  openResource.mockImplementationOnce(() => { throw new Error('sidebarRight: no session surface is mounted') })
  expect(await openScriptResult(ctx, report, 'script')).toBe(true)
  expect(openSession).toHaveBeenCalledExactlyOnceWith('recent')
  expect(openResource).toHaveBeenCalledTimes(2)
  expect(openResource).toHaveBeenLastCalledWith(fileAddressFor('recent', '/wiki', report.path), { destination: 'sidebar' })
})

it('opens the original workspace when it has no prior usable session and stops on superseding navigation', async () => {
  const { ctx, workspace, openWorkspace, openResource } = setup()
  workspace.sessionIds = []
  await openScriptResult(ctx, report)
  expect(openWorkspace).toHaveBeenCalledWith('wiki', expect.any(Function))
  expect(openResource).toHaveBeenCalledExactlyOnceWith(fileAddressFor('fresh', '/wiki', report.path), { destination: 'sidebar' })
  openWorkspace.mockResolvedValueOnce(undefined)
  await openScriptResult(ctx, report)
  expect(openResource).toHaveBeenCalledTimes(1)
})

it('never opens a report in a substitute workspace or after switching away during mount', async () => {
  const { ctx, openResource, openSession } = setup()
  expect(await openScriptResult(ctx, { ...report, workspace: '/removed' })).toBe(false)
  expect(openSession).not.toHaveBeenCalled()
  openResource.mockImplementationOnce(() => { throw new Error('sidebarRight: no session surface is mounted') })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    openSession('script')
    cb(0)
  })
  await openScriptResult(ctx, report)
  expect(openResource).toHaveBeenCalledTimes(1)
})

it('reports failure when a pane never mounts instead of trying forever', async () => {
  const { ctx, openSession, openResource } = setup()
  openSession.mockImplementationOnce(() => {})
  vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValue(6000)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0) })
  expect(await openScriptResult(ctx, report)).toBe(false)
  expect(openResource).not.toHaveBeenCalled()
})
