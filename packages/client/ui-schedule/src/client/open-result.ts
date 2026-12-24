import type { Context } from '@deepseek-ai/cordis'
import type { ScriptRun } from '@deepseek-ai/dsh-script-schedule/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { sessionLinkState } from './session-link.ts'

type Services = Pick<Context, 'sessions' | 'workspaces' | 'uiWorkspace' | 'sidebarRight'>

/**
 * Reveal a report in its original workspace. Script cwd is often a separate code repository.
 * @param ctx - Session navigation and document tab services.
 * @param report - Verified Markdown reference stored on this individual run.
 * @param selected - Session selected before visiting the task page, if any.
 * @returns False for a disconnected workspace or a document surface that failed to mount.
 */
export async function openScriptResult(ctx: Services, report: NonNullable<ScriptRun['resultDocument']>, selected?: string): Promise<boolean> {
  const workspaces = ctx.workspaces.list.getSnapshot()
  const sessions = ctx.sessions.list.getSnapshot()
  const workspace = workspaces.items.find(item => item.path === report.workspace)
  if (!workspace || workspaces.state === 'error' || workspaces.phase !== 'ready' || sessions.phase !== 'ready') return false
  const current = sessions.ids.find(id => id === selected)
  const candidates = current ? [current, ...sessions.ids] : sessions.ids
  let sessionId: SessionId | undefined = candidates.find(id =>
    workspace.sessionIds.includes(id) && sessions.byId[id]?.cwd === workspace.path &&
    sessionLinkState(id, sessions, workspaces) === 'available')
  if (sessionId) {
    ctx.uiWorkspace.openSession(sessionId)
  } else {
    await ctx.uiWorkspace.openWorkspace(workspace.workspaceId, (id) => { sessionId = id })
  }
  // A superseding navigation owns the screen. Never open an old report in its session.
  if (!sessionId) return true
  const sidebar = ctx.sidebarRight
  const address = fileAddressFor(sessionId, workspace.path, report.path)
  // Selection is synchronous, but React adopts the document pane only on render.
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const mounted = sidebar.mounted.getSnapshot()
    if (mounted && mounted !== sessionId) return true
    if (!mounted) {
      await new Promise<void>(resolve => requestAnimationFrame(() => { resolve() }))
      continue
    }
    try {
      sidebar.openResource(address, { destination: 'sidebar' })
      return true
    } catch (error) {
      // A fresh session has no layout until the first open, so commandTarget can still be empty.
      if (!(error instanceof Error) || error.message !== 'sidebarRight: no session surface is mounted') throw error
    }
    await new Promise<void>(resolve => requestAnimationFrame(() => { resolve() }))
  }
  return false
}
