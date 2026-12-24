import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-workspace'
import type { DocumentSyncRow } from '../types.ts'
import { includes, preset, type Rules } from '../scope.ts'
import { children, synchronize, type Choices } from './engine.ts'
import { DocumentGit, key, readJson, saveFile, safePath, validRemote } from './git.ts'

type Workspace = Pick<DocumentSyncRow, 'id' | 'path' | 'title'>
type Settings = Pick<DocumentSyncRow, 'remote' | 'enabled' | 'minutes' | 'rules'>
type Status = Omit<DocumentSyncRow, keyof Workspace | keyof Settings | 'running'>
const defaults = (): Settings => ({ enabled: false, remote: '', minutes: 5, rules: preset() })
const intervals = [5, 15, 30, 60]
const blank = (): Status => ({ last: 0, uploaded: 0, downloaded: 0, conflicts: [], backup: '', error: '' })

function readRules(input: unknown): Rules {
  if (input === undefined) return preset()
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid')
  const entries = Object.entries(input)
  if (entries.some(([p, value]) => !safePath(p) || typeof value !== 'boolean')) throw new Error('invalid')
  return Object.fromEntries(entries)
}

/** Desktop and Web Hosts can share the same home. Exclude concurrent publishers. */
async function exclusive(folder: string, work: () => Promise<void>) {
  const lock = join(folder, 'running')
  try { await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 }) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const pid = Number(await readFile(lock, 'utf8'))
    if (!Number.isInteger(pid) || pid < 1) throw new Error('busy')
    try { process.kill(pid, 0) }
    catch (check) {
      if ((check as NodeJS.ErrnoException).code === 'ESRCH') {
        await rm(lock)
        return exclusive(folder, work)
      }
    }
    throw new Error('busy')
  }
  try { await work() }
  finally { await rm(lock, { force: true }) }
}

/** Own the timer and operations for one Host. Settings never accept filesystem roots from a client. */
export class SyncService {
  private readonly running = new Map<string, Promise<void>>()
  private readonly due = new Map<string, number>()
  private readonly stop = new AbortController()
  private closing?: Workspace[]
  private finalExchange?: Promise<void>
  constructor(private readonly list: () => Workspace[], private readonly home: string) {}

  private folder(ws: Workspace): string { return join(this.home, 'document-sync', key(ws.path)) }

  private async settings(ws: Workspace): Promise<Settings> {
    const data = await readJson<Settings>(join(this.folder(ws), 'config.json'), defaults())
    const { enabled, remote, minutes } = data
    if (typeof enabled !== 'boolean' || typeof remote !== 'string' || !intervals.includes(minutes)
      || ((enabled || remote) && !validRemote(remote))) throw new Error('config')
    return { enabled, remote, minutes, rules: readRules(data.rules) }
  }

  private async project(ws: Workspace): Promise<DocumentSyncRow> {
    let cfg = defaults()
    let status = blank()
    try {
      cfg = await this.settings(ws)
      status = await readJson<Status>(join(this.folder(ws), key(cfg.remote), 'status.json'), blank())
    } catch { status.error = 'io' }
    return { ...status, ...cfg, ...ws, running: this.running.has(ws.path) }
  }

  /**
   * Start due workspaces that have no active exchange.
   */
  async tick(): Promise<void> {
    for (const ws of this.list()) {
      if (this.running.has(ws.path) || (this.due.get(ws.path) ?? 0) > Date.now()) continue
      try {
        const cfg = await this.settings(ws)
        if (!this.closing && !this.stop.signal.aborted && cfg.enabled && cfg.remote && !this.running.has(ws.path)) {
          void this.start(ws, cfg, {})
        }
      } catch { console.warn('MAIKO document sync: check workspace configuration') }
    }
  }

  private start(ws: Workspace, cfg: Settings, choices: Choices) {
    if (this.running.has(ws.path)) throw new Error('busy')
    const folder = this.folder(ws)
    const dir = join(folder, key(cfg.remote))
    this.due.set(ws.path, Date.now() + cfg.minutes * 60000)
    const task = exclusive(folder, async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const path = join(dir, 'status.json')
      const old = await readJson<Status>(path, blank())
      let status: Status
      try {
        const fresh = await this.settings(ws)
        if (fresh.remote !== cfg.remote || !fresh.enabled || JSON.stringify(fresh.rules) !== JSON.stringify(cfg.rules)
          || !(this.closing ?? this.list()).some(w => w.path === ws.path && w.id === ws.id)) return
        const git = new DocumentGit(ws.path, join(dir, 'objects.git'), cfg.remote, this.stop.signal)
        const result = await synchronize(git, choices, cfg.rules)
        status = { ...result, error: '', last: result.conflicts.length ? old.last : Date.now() }
      } catch (error) {
        const reason = error instanceof Error ? error.message : ''
        status = { ...old, error: this.stop.signal.reason === 'exitTimeout' ? 'exitTimeout'
          : ['auth', 'unsafe', 'race', 'history', 'large', 'changed', 'git', 'timeout'].includes(reason) ? reason : 'io' }
      }
      await saveFile(path, JSON.stringify(status))
    }).catch((error: unknown) => {
      if (!(error instanceof Error && error.message === 'busy')) console.warn('MAIKO document sync: cannot access local sync state')
    }).finally(() => { this.running.delete(ws.path) })
    this.running.set(ws.path, task)
    return task
  }

  /**
   * Dispatch settings requests for registered workspaces.
   * @param request Same-origin JSON request.
   * @returns Settings, directory entries or a sanitized error.
   */
  async handle(request: Request): Promise<Response> {
    const headers = { 'Cache-Control': 'no-store' }
    if (this.closing) return new Response(null, { status: 409, headers })
    if (request.headers.get('content-type') !== 'application/json'
      || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) return new Response(null, { status: 403 })
    try {
      const raw = await request.text()
      if (raw.length > 256000) throw new Error('invalid')
      const body = JSON.parse(raw) as Record<string, unknown>
      if (body.action !== 'list') {
        const ws = this.list().find(w => w.id === body.id)
        if (!ws || await realpath(ws.path) !== ws.path) throw new Error('invalid')
        if (body.action === 'tree' && typeof body.path === 'string') {
          return Response.json(await children(ws.path, body.path), { headers })
        }
        if (this.running.has(ws.path)) throw new Error('busy')
        const choices = body.choices ?? {}
        if (Array.isArray(choices) || typeof choices !== 'object'
          || !Object.entries(choices).every(([k, v]) => /^[a-f0-9]{64}$/.test(k) && (v === 'local' || v === 'remote'))) throw new Error('invalid')
        const folder = this.folder(ws)
        if (body.action === 'preview') {
          const remote = body.remote
          if (typeof remote !== 'string' || !validRemote(remote)) throw new Error('invalid')
          await mkdir(folder, { recursive: true, mode: 0o700 })
          let files: string[] = []
          await exclusive(folder, async () => {
            const git = new DocumentGit(ws.path, join(folder, key(remote), 'objects.git'), remote,
              AbortSignal.any([this.stop.signal, request.signal]))
            await git.open()
            const { head } = await git.heads()
            files = Array.from((await git.tree(head)).keys())
          })
          return Response.json(files, { headers })
        }
        const saving = body.action === 'save' || body.action === 'configure'
        let cfg = saving ? defaults() : await this.settings(ws)
        if (saving || body.action === 'pause') {
          if (saving) {
            if (typeof body.remote !== 'string' || !validRemote(body.remote)
              || typeof body.minutes !== 'number' || !intervals.includes(body.minutes)) throw new Error('invalid')
            const rules = readRules(body.rules)
            const enabled = body.action === 'save'
            if (enabled && !Object.values(rules).includes(true)) throw new Error('invalid')
            cfg = { remote: body.remote, minutes: body.minutes, enabled, rules }
          } else {
            if (body.remote !== cfg.remote) throw new Error('invalid')
            cfg.enabled = false
          }
          await mkdir(folder, { recursive: true, mode: 0o700 })
          await exclusive(folder, async () => {
            if (saving) {
              // Deselecting must also invalidate the deletion baseline while sync is paused.
              const dir = join(folder, key(cfg.remote))
              const scope = join(dir, 'scope.json')
              const old = await readJson<{ head: string | null; rules: Rules }>(scope, { head: null, rules: preset() })
              const paths = new Set([...Object.keys(old.rules), ...Object.keys(cfg.rules)])
              const rules = Object.fromEntries([...paths].map(p => [p, includes(old.rules, p) && includes(cfg.rules, p)]))
              await mkdir(dir, { recursive: true, mode: 0o700 })
              await saveFile(scope, JSON.stringify({ head: old.head, rules }))
            }
            await saveFile(join(folder, 'config.json'), JSON.stringify(cfg))
          })
        } else if (body.action !== 'run' || !cfg.enabled || body.remote !== cfg.remote) throw new Error('invalid')
        if (cfg.enabled) void this.start(ws, cfg, body.action === 'run' ? choices as Choices : {})
      }
      return Response.json(await Promise.all(this.list().map(w => this.project(w))), { headers })
    } catch (error) {
      return new Response(null, { status: error instanceof Error && error.message === 'busy' ? 409 : 400, headers })
    }
  }

  /**
   * Snapshot the registry while it is live and perform one final check per enabled workspace.
   * The Host forces process exit after five seconds, including other plugin disposers.
   */
  beginShutdown(): void {
    if (this.finalExchange) return
    try { this.closing = this.list() }
    catch { console.warn('MAIKO document sync: workspace registry unavailable at exit'); return }
    const deadline = setTimeout(() => { this.stop.abort('exitTimeout') }, 4000)
    this.finalExchange = Promise.all(this.closing.map(async (ws) => {
      // A running exchange may already have scanned the file the user just saved.
      await this.running.get(ws.path)
      try {
        const cfg = await this.settings(ws)
        if (!this.stop.signal.aborted && cfg.enabled && cfg.remote) await this.start(ws, cfg, {})
      } catch { console.warn('MAIKO document sync: check workspace configuration') }
    })).then(() => { clearTimeout(deadline) })
  }

  /** Wait for an explicit desktop shutdown, but cancel on ordinary plugin unload. */
  async dispose(): Promise<void> {
    if (this.finalExchange) await this.finalExchange
    this.stop.abort()
    await Promise.all(this.running.values())
  }
}

/**
 * Register settings and periodic sync for this Host.
 * @param ctx Plugin lifecycle context.
 */
export function registerDocumentSync(ctx: Context): void {
  const service = new SyncService(() => ctx.workspaceRegistry.list().map(({ id, path, title }) => ({ id, path, title })),
    process.env.MAIKO_HOME || process.env.DSH_HOME || join(homedir(), '.maiko'))
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/maiko.document-sync', methods: ['POST'], requestBody: 'buffered',
    fetch: request => service.handle(request),
  }), 'document-sync: settings')
  ctx.effect(() => {
    const tick = () => { void service.tick().catch(() => { console.warn('MAIKO document sync: check configuration') }) }
    const timer = setInterval(tick, 60000)
    timer.unref()
    // Electron sends this message only after confirming quit. A window hide,
    // a quit inspection or a plugin reload must not start a transfer.
    const onMessage = (message: unknown) => {
      if (message && typeof message === 'object' && 'type' in message && message.type === 'shutdown') {
        clearInterval(timer)
        service.beginShutdown()
      }
    }
    if (process.connected && process.env.DSH_PRIMARY_RUNTIME) process.on('message', onMessage)
    tick()
    return async () => {
      process.off('message', onMessage)
      clearInterval(timer)
      await service.dispose()
    }
  }, 'document-sync: scheduled exchange')
}
