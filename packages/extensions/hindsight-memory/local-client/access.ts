import type { WikiIndex } from './wiki-index.ts'
/** Authenticated desktop actions, restricted to the bound root and its current write policy. */
import type { Notice } from './automatic.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { digest, MemoryError, type Action } from './preferences.ts'
import type { Manager, Notes } from './manager.ts'

const path = '_memory/_preferences.md'
const unavailable = '无法操作当前工作区记忆，请检查权限和文件版本。'
export function explain(error: unknown) {
  return error instanceof MemoryError ? error.message : unavailable
}

export async function access(ctx: Context, sessionId: SessionId, root: string, signal: AbortSignal, writing: boolean): Promise<Notes> {
  const scope = await ctx.workspaceFiles.scopeOf(sessionId, signal)
  const live = ctx.sessions.get(sessionId)
  const header = live?.header ?? (await ctx.get('sessionPersistence')?.stat(sessionId, { signal }))?.header
  if (!scope || scope.workspaceRoot !== root || header?.cwd !== root || header.origin
    || ctx.workspaceRegistry.archivedSessionIds.includes(sessionId) || await realpath(root) !== root) throw new MemoryError(unavailable)
  const check = async () => {
    signal.throwIfAborted()
    if (writing) {
      const session = ctx.sessions.get(sessionId)
      const mode = session && ctx.sandboxPolicy.resolve({ session })
      if (!mode || mode.workspaceRoot !== root || !['workspace-write', 'danger-full-access'].includes(mode.mode)) {
        throw new MemoryError('请在允许工作区写入的活动会话中操作。')
      }
    }
    const dir = await optionalStat(join(root, '_memory'))
    if (dir && !dir.isDirectory()) throw new MemoryError(unavailable)
    const file = await optionalStat(join(root, path))
    if (file && (!file.isFile() || file.nlink !== 1 || file.size > 8192)) throw new MemoryError('偏好文件超限或路径异常，请检查原文。')
    return file
  }
  return {
    async read() {
      if (!await check()) return { raw: '', version: '' }
      const result = await ctx.workspaceFiles.readBytes(scope, path, {}, signal)
      return { raw: new TextDecoder('utf-8', { fatal: true }).decode(result.data), version: result.version }
    },
    async write(text, version) {
      if (!writing) throw new MemoryError(unavailable)
      await check()
      const result = version
        ? await ctx.workspaceFiles.writeText(scope, path, { text, version }, signal)
        : await ctx.workspaceFiles.createText(scope, path, { text }, signal)
      return result.version
    },
  }
}

export function register(ctx: Context, manager: Manager, root: string, notices: WeakMap<Agent['session'], Notice>, index: WikiIndex) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/maiko/recall', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'Cache-Control': 'no-store' }
      try {
        if (request.headers.get('content-type') !== 'application/json' || request.headers.get('x-maiko-memory') !== '1'
          || !['same-origin', null].includes(request.headers.get('sec-fetch-site'))) throw new MemoryError(unavailable)
        const body = await request.text()
        if (body.length > 4096) throw new MemoryError(unavailable)
        const { sessionId, action, revision, autoId, choice } = JSON.parse(body) as
          { autoId?: string; choice?: string; sessionId: SessionId; action?: Action; revision?: string }
        if (typeof sessionId !== 'string' || !/^session-[\w-]{1,100}$/.test(sessionId)
          || (action && typeof revision !== 'string')) throw new MemoryError(unavailable)
        const notes = await access(ctx, sessionId, root, request.signal, !!action || choice === 'accept')
        if (autoId) {
          const session = ctx.sessions.get(sessionId)
          const notice = session && notices.get(session)
          if (!session || notice?.id !== autoId) return Response.json({ notice: null }, { headers })
          if (choice) {
            if (!notice.revision || notice.receipt || !['dismiss', 'accept'].includes(choice)) throw new MemoryError(unavailable)
            if (choice === 'dismiss') {
              notices.delete(session)
              return Response.json({ notice: null }, { headers })
            }
            const { target, kind, text } = notice
            const change: Action = notice.forget ? { op: 'forget', target: text, kind }
              : target ? { op: 'edit', target, kind, text } : { op: 'add', kind, text }
            notice.receipt = await manager.act(notes, sessionId, change, notice.revision,
              digest(sessionId + '/' + autoId), !notice.forget)
          }
          return Response.json({ notice }, { headers })
        }
        const receipt = action ? await manager.act(notes, sessionId, action, revision) : ''
        return Response.json({ ...await manager.list(notes), receipt, wiki: index.status() }, { headers })
      } catch (e) {
        return Response.json({ error: explain(e) }, { status: 400, headers })
      }
    },
  }), 'maiko-recall: workspace controls')
}

async function optionalStat(file: string) {
  try { return await lstat(file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}
