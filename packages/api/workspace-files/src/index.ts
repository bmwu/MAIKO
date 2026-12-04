/**
 * Workspace file service: bounded file previews, guarded workspace text
 * creation and replacement, workspace directory listings, workspace-wide name and path search, and the
 * filesystem-observation change feed, exposed as `workspaceFiles`.
 *
 * File reads follow the composed filesystem's read access, including paths
 * outside the workspace. The selected Session's workspace root supplies the
 * base for relative paths, with the header directory and then the sandbox
 * policy root as fallbacks, not a read-containment restriction. Directory
 * listings and directory watches are rooted at the workspace: the directory
 * resolves inside the root, or the path the filesystem backend resolved descends
 * from the root by child names, which admits a link in the workspace that
 * resolves outside it. Searches stay
 * inside the root and report workspace-relative paths. File-kind checks and
 * configured read caps apply to every preview. Text mutation is a narrower
 * authority: creation publishes only an absent path, replacement accepts only
 * an existing regular file, both stay inside the Session workspace, and replacement
 * requires the version the caller observed before editing.
 *
 * A page is cut from `streamText`, which decodes and rejects non-UTF-8 as it
 * goes, so the file is read only up to the first character past the page and
 * never held whole in memory; the NUL scan runs on the page itself.
 *
 * This is NOT modelled on `session.openWorkspacePath`. That endpoint hands a
 * path to the local opener and leaves the effect on the machine; this one sends
 * file content across the wire, which is a different level of exposure.
 */

import { posix, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-fs'
import type { FsDirEntry, FsInfo, FsPathInfo, FsTarget, FsVersion } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService, type TypertLookup } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import { WorkspaceChangeFeed } from './changes.ts'
import { workspaceDescent } from './descent.ts'
import { searchWorkspace, type SearchLimits } from './search.ts'
import type {
  WorkspaceByteRange,
  WorkspaceByteReadOptions,
  WorkspaceDirectoryEntry,
  WorkspaceDirectoryListing,
  WorkspaceFileBytes,
  WorkspaceFileRange,
  WorkspaceFileSearchRequest,
  WorkspaceFileSearchResult,
  WorkspaceFileStat,
  WorkspaceFileText,
  WorkspaceFileCreateRequest,
  WorkspaceFileCreateResult,
  WorkspaceFileCreateUntitledRequest,
  WorkspaceFileCreateUntitledResult,
  WorkspaceFileDeleteRequest,
  WorkspaceFileDeleteResult,
  WorkspaceFileMoveRequest,
  WorkspaceFileMoveResult,
  WorkspaceFileRenameRequest,
  WorkspaceFileRenameResult,
  WorkspaceFileWriteRequest,
  WorkspaceFileWriteResult,
  WorkspaceFileWatchFrame,
} from './types.ts'

export type * from './types.ts'

function untitledTimestamp(now: Date): string {
  const part = (value: number): string => value.toString().padStart(2, '0')
  return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())} ${part(now.getHours())}-${part(now.getMinutes())}-${part(now.getSeconds())}`
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the `workspaceFiles` Remote namespace. */
    workspaceFiles: WorkspaceFiles
  }
}

/** Header-derived file resolution context for one Session identity. */
export interface WorkspaceFileScope {
  /** Session identity received on the wire. */
  readonly sessionId: SessionId
  /**
   * Session workspace root: for a live Session the root the sandbox policy
   * bounds it by; for a stored one its directory in the projection cache, else
   * its header directory, else the deployment fallback.
   */
  readonly workspaceRoot: string
}

/**
 * Resolve the workspace root a Session's file views and directory listings
 * use, without loading its event body or activating an Agent.
 * @param ctx - Host context carrying the Session store and the sandbox policy, and optionally persistence
 *   and the projection cache.
 * @param sessionId - Session identity received on the wire.
 * @param signal - cancellation for the persistence read of a stored Session.
 * @returns the scope, or undefined when no live or stored Session has that identity.
 */
async function workspaceFileScopeOf(
  ctx: Context, sessionId: SessionId, signal?: AbortSignal,
): Promise<WorkspaceFileScope | undefined> {
  const live = ctx.get('sessions')?.get(sessionId)
  if (live !== undefined) return { sessionId, workspaceRoot: ctx.sandboxPolicy.resolve({ session: live }).workspaceRoot }
  const stored = await ctx.get('sessionPersistence')?.stat(sessionId, signal === undefined ? undefined : { signal })
  if (stored === undefined) return undefined
  const cached = ctx.get('sessionProjectionCache')?.cachedSnapshot(stored.header, ['workingDirectory'])?.values.workingDirectory
  return { sessionId, workspaceRoot: cached ?? stored.header.cwd ?? ctx.sandboxPolicy.workspaceRoot }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertLookupMap {
    /** Resolve a Session id to its workspace root without loading its event body or activating an Agent. */
    workspaceFileScope: TypertLookup<WorkspaceFileScope, SessionId>
  }
}

/** Deployment caps on one page, one listing, or one search. */
export interface Config {
  /**
   * Inclusive byte cap on one page's text and on one byte window.
   *
   * A page above this fails; it is not shortened, because a silently cut page
   * reads as the whole page. A byte window asking for more is refused the same
   * way. The file itself has no size cap: a caller pages through it.
   */
  readonly maxBytes: number
  /** Inclusive byte cap on a complete-file read; larger files are refused, never truncated. */
  readonly maxFileBytes: number
  /** Default and largest page size in lines; a request asking for more is refused. */
  readonly maxLines: number
  /** Cap on returned directory entries; the rest is dropped and reported cut. */
  readonly maxEntries: number
  /** Budgets on one search's matches, listed files, deadline and ripgrep process. */
  readonly search: SearchLimits
}

/** One page cut from a decoded text stream. */
interface Page {
  readonly text: string
  /** Lines in `text`; `0` for a page past the last line. */
  readonly lines: number
  readonly eof: boolean
}

/** The byte text never carries: its presence marks a page as binary. */
const NUL = String.fromCharCode(0)

/** Refuse anything the wire schema admits as a number but a window cannot use: only safe integers index a file. */
function integerAtLeast(value: number, min: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RemoteError('gateway/bad-request', `${name} must be a safe integer of at least ${min}`, {})
  }
  return value
}

/**
 * Cut lines `offset` through `offset + limit - 1` from decoded chunks, stopping
 * at the first character past the page so the rest of the file is never read.
 * Lines before the page are counted, not kept, and the page is refused the
 * moment its bytes exceed `maxBytes`, so one giant line cannot grow memory past
 * the cap either.
 */
async function cutPage(
  chunks: AsyncIterable<string>,
  offset: number,
  limit: number,
  maxBytes: number,
  path: string,
): Promise<Page> {
  const last = offset + limit - 1
  const lines: string[] = []
  let current = ''
  let bytes = 0
  let lineNumber = 1
  const admit = (size: number): void => {
    bytes += size
    if (bytes > maxBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `lines ${offset}-${last} of "${path}" exceed the ${maxBytes} byte cap`,
        { path, limit: maxBytes },
      )
    }
  }
  const complete = (): void => {
    if (lines.length > 0) admit(1)
    lines.push(current)
    current = ''
  }
  for await (const chunk of chunks) {
    let position = 0
    while (position < chunk.length) {
      if (lineNumber > last) return { text: lines.join('\n'), lines: lines.length, eof: false }
      const newline = chunk.indexOf('\n', position)
      const segment = newline === -1 ? chunk.slice(position) : chunk.slice(position, newline)
      if (lineNumber >= offset) {
        admit(Buffer.byteLength(segment, 'utf8'))
        current += segment
      }
      if (newline === -1) break
      if (lineNumber >= offset) complete()
      lineNumber += 1
      position = newline + 1
    }
  }
  // Only an in-page line can be pending here: earlier lines were never kept,
  // and a character past the page returned above.
  if (current.length > 0) complete()
  return { text: lines.join('\n'), lines: lines.length, eof: true }
}

/**
 * Workspace path of `target` relative to `root`, derived from the two canonical
 * `file:` URIs so the answer is `/`-joined on every platform. Empty for the root.
 */
function workspacePathOf(rootUrl: string, targetUrl: string): string {
  const root = new URL(rootUrl).pathname.replace(/\/+$/, '')
  const target = new URL(targetUrl).pathname
  if (target === root) return ''
  return target.slice(root.length + 1).split('/').map(decodeURIComponent).join('/')
}

/** Strip the resolved child target: the wire carries names and metadata only. */
function directoryEntry(child: FsDirEntry): WorkspaceDirectoryEntry {
  return {
    name: child.name,
    type: child.type,
    ...child.size === undefined ? {} : { size: child.size },
  }
}

/** Host Remote file reads and workspace directory observations over the composed filesystem. */
export class WorkspaceFiles extends TypertRemoteService {
  static inject = ['fs', 'sandboxPolicy', 'sessions', 'typert']

  static Config: z<Config> = z.object({
    maxBytes: z.number().step(1).min(1).default(2 * 1024 * 1024),
    maxFileBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER - 1).default(32 * 1024 * 1024),
    maxLines: z.number().step(1).min(1).default(5000),
    maxEntries: z.number().step(1).min(1).default(2000),
    search: z.object({
      maxResults: z.number().step(1).min(1).default(512),
      maxEntries: z.number().step(1).min(1).default(100000),
      graceMs: z.number().step(1).min(1).max(2147483647).default(3000),
      timeoutMs: z.number().step(1).min(1).max(2147483647).default(30000),
      stderrMaxBytes: z.number().step(1).min(1).default(65536),
    }),
  })

  private readonly feed: WorkspaceChangeFeed

  /**
   * @param ctx - Host context carrying the filesystem and the sandbox policy.
   * @param config - deployment caps on one page, one listing, or one search.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'workspaceFiles')
    this.feed = new WorkspaceChangeFeed(ctx)
    ctx.inject(['sessions', 'typert'], (scope) => {
      scope.typert.lookups.register('workspaceFileScope', {
        parameter: 'workspaceFileScope',
        wire: 'workspaceFileScopeId',
        resource: 'session',
        hostTypeSymbol: '@deepseek-ai/dsh-api-workspace-files#WorkspaceFileScope',
        wireTypeSymbol: '@deepseek-ai/dsh-session/types#SessionId',
        resolve: sessionId => workspaceFileScopeOf(scope, sessionId),
      })
    })
  }

  /**
   * Resolve the scope other Host services use to open the same `session/<id>/<path>` addresses:
   * a live Session's sandbox workspace root, else a stored Session's cached directory, else its header directory.
   * @param sessionId - Session identity received on the wire.
   * @param signal - cancellation for the persistence read of a stored Session.
   * @returns the scope, or undefined when no live or stored Session has that identity.
   */
  scopeOf(sessionId: SessionId, signal?: AbortSignal): Promise<WorkspaceFileScope | undefined> {
    return workspaceFileScopeOf(this.ctx, sessionId, signal)
  }

  /**
   * Read one page of lines from a UTF-8 file readable by the filesystem backend.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root; files outside it are allowed.
   * @param range - the line window; omitted fields take the page defaults.
   * @param signal - caller cancellation.
   * @returns the page, the file's version at the stat before it, and whether it reaches the last line.
   */
  @Remote
  async read(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    range: WorkspaceFileRange,
    signal: AbortSignal,
  ): Promise<WorkspaceFileText> {
    const { offset, limit } = this.resolvePage(range)
    const { target, info } = await this.locateFile(workspaceFileScope, path, signal)
    const page = await this.cutPage(target, offset, limit, signal, path)
    if (page.text.includes(NUL)) {
      throw new RemoteError('workspace-file/not-text', `"${path}" contains NUL bytes`, { path })
    }
    return { ...this.statOf(target, info), offset, text: page.text, lines: page.lines, eof: page.eof }
  }

  /**
   * Read a complete regular file or one byte range without text decoding.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - target path, absolute or workspace-relative; relative to the base file's directory when provided.
   * @param options - optional base file and range; without a range the complete-file cap applies.
   * @param signal - caller cancellation.
   * @returns native bytes with the file's version and size at the preceding stat, byte offset, and EOF marker.
   */
  @Remote
  async readBytes(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    options: WorkspaceByteReadOptions,
    signal: AbortSignal,
  ): Promise<WorkspaceFileBytes> {
    const window = options.range === undefined ? undefined : this.resolveWindow(options.range, path)
    const resolved = options.baseFile === undefined ? path : await this.relativePath(workspaceFileScope, options.baseFile, path, signal)
    const { target, info } = await this.locateFile(workspaceFileScope, resolved, signal)
    if (window !== undefined) {
      const { offset, length } = window
      const data = await this.ctx.fs.readByteRange(target, window, signal)
      const eof = info.size === undefined ? data.length < length : offset + data.length >= info.size
      return { ...this.statOf(target, info), offset, data, eof }
    }
    const limit = this.config.maxFileBytes
    const data = await this.ctx.fs.readBytes(target, signal, limit).catch((cause: unknown) => {
      if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'FS_TOO_LARGE') {
        throw new RemoteError('workspace-file/too-large', `"${path}" exceeds the ${limit} byte full-file cap`, { path, limit }, { cause })
      }
      throw cause
    })
    return { ...this.statOf(target, info), offset: 0, data, eof: true }
  }

  /**
   * Report one regular file's identity, version, and size without its content.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root; files outside it are allowed.
   * @param signal - caller cancellation.
   * @returns the file's absolute path, current version, and byte size.
   */
  @Remote
  async stat(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceFileStat> {
    const { target, info } = await this.locateFile(workspaceFileScope, path, signal)
    return this.statOf(target, info)
  }

  /**
   * Replace one existing UTF-8 workspace file when it still has the version the caller observed.
   * Unlike preview reads, the target must resolve inside the Session workspace; final links,
   * missing paths, directories, creates, blind overwrites and stale versions are refused.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root.
   * @param request - complete replacement text and the opaque observed version.
   * @param signal - caller cancellation, honored before atomic publication.
   * @returns metadata for the replacement the filesystem published.
   */
  @Remote
  async writeText(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    request: WorkspaceFileWriteRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileWriteResult> {
    const bytes = Buffer.byteLength(request.text, 'utf8')
    if (bytes > this.config.maxFileBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `replacement for "${path}" exceeds the ${this.config.maxFileBytes} byte full-file cap`,
        { path, limit: this.config.maxFileBytes },
      )
    }
    const { root, workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    if (entry.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${entry.type}`, { path, kind: entry.type })
    }
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    if (!this.ctx.fs.contains(root, target)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    try {
      const outcome = await this.ctx.fs.writeText(
        target,
        request.text,
        { kind: 'replaceIfVersion', version: brandString<FsVersion>(request.version) },
        signal,
        { mode: 'workspace-write', workspaceRoot },
      )
      return {
        operation: 'update',
        absolutePath: this.ctx.fs.processPath(target),
        version: outcome.version,
        bytes: Buffer.byteLength(outcome.after, 'utf8'),
      }
    } catch (cause: unknown) {
      signal.throwIfAborted()
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
      if (code === 'FS_STALE_VERSION' || code === 'FS_NOT_OBSERVED') {
        throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path }, { cause })
      }
      if (code === 'FS_NOT_FOUND') {
        throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, { cause })
      }
      if (code === 'FS_NOT_REGULAR_FILE') {
        throw new RemoteError('workspace-file/not-regular-file', `"${path}" is not a regular file`, { path, kind: 'other' }, { cause })
      }
      throw new RemoteError('workspace-file/write-failed', `could not replace "${path}"`, { path }, { cause })
    }
  }

  /**
   * Create one UTF-8 workspace file without replacing any entry that already owns the path.
   * The target and every resolved ancestor must stay inside the Session workspace. Missing
   * parent directories may be created atomically by the filesystem backend.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - absolute path or path relative to the workspace root.
   * @param request - complete initial text.
   * @param signal - caller cancellation, honored before atomic publication.
   * @returns metadata for the new file the filesystem published.
   */
  @Remote
  async createText(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    request: WorkspaceFileCreateRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileCreateResult> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'path is required', {})
    const bytes = Buffer.byteLength(request.text, 'utf8')
    if (bytes > this.config.maxFileBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `initial content for "${path}" exceeds the ${this.config.maxFileBytes} byte full-file cap`,
        { path, limit: this.config.maxFileBytes },
      )
    }
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const entry = await this.ctx.fs.lstat(path, { cwd: workspaceRoot }, signal)
    if (entry !== undefined) {
      throw new RemoteError('workspace-file/already-exists', `an entry already exists at "${path}"`, { path })
    }
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    if (!this.ctx.fs.contains(root, target)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    try {
      const outcome = await this.ctx.fs.writeText(
        target,
        request.text,
        { kind: 'createIfAbsent' },
        signal,
        { mode: 'workspace-write', workspaceRoot },
      )
      return {
        operation: 'create',
        absolutePath: this.ctx.fs.processPath(target),
        version: outcome.version,
        bytes: Buffer.byteLength(outcome.after, 'utf8'),
      }
    } catch (cause: unknown) {
      signal.throwIfAborted()
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
      if (code === 'FS_NOT_OBSERVED' || code === 'FS_ALREADY_EXISTS' || code === 'FS_NOT_REGULAR_FILE') {
        throw new RemoteError('workspace-file/already-exists', `an entry already exists at "${path}"`, { path }, { cause })
      }
      if (code === 'FS_NOT_FOUND') {
        throw new RemoteError('workspace-file/not-found', `could not create at "${path}"`, { path }, { cause })
      }
      throw new RemoteError('workspace-file/write-failed', `could not create "${path}"`, { path }, { cause })
    }
  }

  /**
   * Materialize a first-edit Markdown draft with a Host-generated collision-safe name.
   * No file exists before this method is called. The destination directory must already
   * exist inside the Session workspace; concurrent calls use create-if-absent publication
   * and advance to a numeric suffix rather than replacing one another.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param request - existing destination directory and complete first-edit text.
   * @param signal - caller cancellation, honored before atomic publication.
   * @returns metadata and the generated workspace-relative Markdown path.
   */
  @Remote
  async createUntitledText(
    workspaceFileScope: WorkspaceFileScope,
    request: WorkspaceFileCreateUntitledRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileCreateUntitledResult> {
    const directory = request.directory
    const segments = directory.split('/')
    if (directory.includes('\\') || directory.includes('\u0000') || directory.startsWith('/')
      || (directory.length > 0 && segments.some(segment => segment.length === 0 || segment === '.' || segment === '..'))) {
      throw new RemoteError('gateway/bad-request', 'directory must be a workspace-relative directory', {})
    }
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const directoryPath = directory.length === 0 ? workspaceRoot : directory
    const entry = await this.ctx.fs.lstat(directoryPath, { cwd: workspaceRoot }, signal)
    if (entry === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${directory}"`, { path: directory })
    }
    if (entry.type !== 'directory') {
      throw new RemoteError('workspace-file/not-directory', `"${directory}" is a ${entry.type}`, { path: directory, kind: entry.type })
    }
    const resolvedDirectory = await this.ctx.fs.resolve(directoryPath, { cwd: workspaceRoot, signal })
    if (!this.ctx.fs.contains(root, resolvedDirectory)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${directory}" is outside the workspace`, { path: directory })
    }

    const base = `Untitled ${untitledTimestamp(new Date())}`
    for (let sequence = 1; ; sequence += 1) {
      signal.throwIfAborted()
      const name = sequence === 1 ? `${base}.md` : `${base} (${sequence}).md`
      const relativePath = directory.length === 0 ? name : posix.join(directory, name)
      try {
        const created = await this.createText(workspaceFileScope, relativePath, { text: request.text }, signal)
        return { ...created, relativePath }
      } catch (error: unknown) {
        if (error instanceof RemoteError && error.code === 'workspace-file/already-exists') continue
        throw error
      }
    }
  }

  /**
   * Permanently remove one observed regular workspace file.
   * The target must remain inside the Session workspace and carry the version
   * the caller observed. Final links, directories, missing files and stale
   * versions are refused without deleting another entry.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - existing absolute path or path relative to the workspace root.
   * @param request - opaque observed source version.
   * @param signal - caller cancellation, honored before removal.
   * @returns canonical identity of the removed file.
   */
  @Remote
  async deleteText(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    request: WorkspaceFileDeleteRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileDeleteResult> {
    const { root, workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    if (entry.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${entry.type}`, { path, kind: entry.type })
    }
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    if (!this.ctx.fs.contains(root, target)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    try {
      await this.ctx.fs.deleteFile(
        target,
        { version: brandString<FsVersion>(request.version) },
        signal,
        { mode: 'workspace-write', workspaceRoot },
      )
    } catch (cause: unknown) {
      signal.throwIfAborted()
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
      if (code === 'FS_STALE_VERSION' || code === 'FS_NOT_OBSERVED') {
        throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path }, { cause })
      }
      if (code === 'FS_NOT_FOUND') {
        throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, { cause })
      }
      if (code === 'FS_NOT_REGULAR_FILE') {
        throw new RemoteError('workspace-file/not-regular-file', `"${path}" is not a regular file`, { path, kind: 'other' }, { cause })
      }
      throw new RemoteError('workspace-file/delete-failed', `could not delete "${path}"`, { path }, { cause })
    }
    return { operation: 'delete', absolutePath: this.ctx.fs.processPath(target) }
  }

  /**
   * Rename one observed regular workspace file without changing its directory.
   * The destination must be absent, both paths stay inside the Session workspace,
   * and the source must still carry the version the caller observed. A destination
   * publication whose source removal fails is reported explicitly instead of being
   * presented as a completed rename.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - existing absolute path or path relative to the workspace root.
   * @param request - sibling filename and opaque observed source version.
   * @param signal - caller cancellation, honored before destination publication.
   * @returns metadata for the renamed destination, or current metadata for an exact-name no-op.
   */
  @Remote
  async renameText(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    request: WorkspaceFileRenameRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileRenameResult> {
    const name = request.name.trim()
    if (name.length === 0 || name === '.' || name === '..' || name.includes('\u0000') || /[\\/]/u.test(name)) {
      throw new RemoteError('gateway/bad-request', 'name must be a filename without path separators', {})
    }
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const { target: source, info } = await this.locateFile(workspaceFileScope, path, signal)
    if (!this.ctx.fs.contains(root, source)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    if (info.version !== request.version) {
      throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path })
    }

    const previousAbsolutePath = this.ctx.fs.processPath(source)
    /* v8 ignore next -- the Windows arm executes only when the provider reports a drive-rooted canonical source. */
    const paths = previousAbsolutePath.startsWith('/') ? posix : win32
    if (paths.basename(previousAbsolutePath) === name) {
      return { operation: 'rename', previousAbsolutePath, ...this.statOf(source, info) }
    }
    const destinationPath = paths.join(paths.dirname(previousAbsolutePath), name)
    const destinationEntry = await this.ctx.fs.lstat(destinationPath, undefined, signal)
    if (destinationEntry !== undefined) {
      throw new RemoteError('workspace-file/already-exists', `an entry already exists at "${destinationPath}"`, { path: destinationPath })
    }
    const destination = await this.ctx.fs.resolve(destinationPath, { signal })
    if (!this.ctx.fs.contains(root, destination)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${destinationPath}" is outside the workspace`, { path: destinationPath })
    }

    let outcome: Awaited<ReturnType<Context['fs']['moveFile']>>
    try {
      outcome = await this.ctx.fs.moveFile(
        source,
        destination,
        {
          expectedSource: { version: brandString<FsVersion>(request.version) },
          expectedDestination: { kind: 'createIfAbsent' },
        },
        signal,
        { mode: 'workspace-write', workspaceRoot },
      )
    } catch (cause: unknown) {
      signal.throwIfAborted()
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
      if (code === 'FS_STALE_VERSION') {
        throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path }, { cause })
      }
      if (code === 'FS_NOT_OBSERVED' || code === 'FS_ALREADY_EXISTS' || code === 'FS_SAME_TARGET') {
        throw new RemoteError(
          'workspace-file/already-exists', `an entry already exists at "${destinationPath}"`, { path: destinationPath }, { cause },
        )
      }
      if (code === 'FS_NOT_FOUND') {
        throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, { cause })
      }
      if (code === 'FS_NOT_REGULAR_FILE') {
        throw new RemoteError('workspace-file/not-regular-file', `"${path}" is not a regular file`, { path, kind: 'other' }, { cause })
      }
      throw new RemoteError(
        'workspace-file/rename-failed', `could not rename "${path}"`, { path, destination: destinationPath }, { cause },
      )
    }
    if (!outcome.sourceDeleted) {
      throw new RemoteError(
        'workspace-file/rename-incomplete',
        `renamed destination "${destinationPath}" was published but source "${path}" was retained`,
        { path, destination: destinationPath },
      )
    }
    return {
      operation: 'rename',
      previousAbsolutePath,
      absolutePath: this.ctx.fs.processPath(destination),
      version: outcome.destination.version,
      bytes: Buffer.byteLength(outcome.destination.after, 'utf8'),
    }
  }

  /**
   * Move one regular workspace file to an existing directory while preserving its filename.
   * An open editor may supply its observed version; a closed tree item is guarded by the
   * version inspected immediately before the move. Source, directory and destination must
   * all resolve inside the Session workspace, and an occupied destination is preserved.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - existing absolute path or path relative to the workspace root.
   * @param request - destination workspace directory and optional observed source version.
   * @param signal - caller cancellation, honored before destination publication.
   * @returns metadata for the moved destination, or current metadata for a same-directory no-op.
   */
  @Remote
  async moveText(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    request: WorkspaceFileMoveRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileMoveResult> {
    if (request.directory.includes('\u0000')) {
      throw new RemoteError('gateway/bad-request', 'directory must not contain NUL', {})
    }
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const { target: source, info } = await this.locateFile(workspaceFileScope, path, signal)
    if (!this.ctx.fs.contains(root, source)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    if (request.version !== undefined && info.version !== request.version) {
      throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path })
    }

    const previousAbsolutePath = this.ctx.fs.processPath(source)
    /* v8 ignore next -- the Windows arm executes only for a drive-rooted canonical source. */
    const paths = previousAbsolutePath.startsWith('/') ? posix : win32
    const directoryPath = request.directory.length === 0 ? workspaceRoot : request.directory
    const directoryEntry = await this.ctx.fs.lstat(directoryPath, { cwd: workspaceRoot }, signal)
    if (directoryEntry === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${request.directory}"`, { path: request.directory })
    }
    if (directoryEntry.type !== 'directory') {
      throw new RemoteError(
        'workspace-file/not-directory', `"${request.directory}" is a ${directoryEntry.type}`,
        { path: request.directory, kind: directoryEntry.type },
      )
    }
    const directory = await this.ctx.fs.resolve(directoryPath, { cwd: workspaceRoot, signal })
    if (!this.ctx.fs.contains(root, directory)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${request.directory}" is outside the workspace`, { path: request.directory })
    }
    const destinationPath = paths.join(this.ctx.fs.processPath(directory), paths.basename(previousAbsolutePath))
    if (destinationPath === previousAbsolutePath) {
      return { operation: 'move', previousAbsolutePath, ...this.statOf(source, info) }
    }
    const destinationEntry = await this.ctx.fs.lstat(destinationPath, undefined, signal)
    if (destinationEntry !== undefined) {
      throw new RemoteError('workspace-file/already-exists', `an entry already exists at "${destinationPath}"`, { path: destinationPath })
    }
    const destination = await this.ctx.fs.resolve(destinationPath, { signal })
    if (!this.ctx.fs.contains(root, destination)) {
      throw new RemoteError('workspace-file/outside-workspace', `"${destinationPath}" is outside the workspace`, { path: destinationPath })
    }

    let outcome: Awaited<ReturnType<Context['fs']['moveFile']>>
    try {
      outcome = await this.ctx.fs.moveFile(
        source,
        destination,
        {
          expectedSource: { version: info.version },
          expectedDestination: { kind: 'createIfAbsent' },
        },
        signal,
        { mode: 'workspace-write', workspaceRoot },
      )
    } catch (cause: unknown) {
      signal.throwIfAborted()
      const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
      if (code === 'FS_STALE_VERSION') {
        throw new RemoteError('workspace-file/stale-version', `"${path}" changed after it was opened`, { path }, { cause })
      }
      if (code === 'FS_NOT_OBSERVED' || code === 'FS_ALREADY_EXISTS' || code === 'FS_SAME_TARGET') {
        throw new RemoteError(
          'workspace-file/already-exists', `an entry already exists at "${destinationPath}"`, { path: destinationPath }, { cause },
        )
      }
      if (code === 'FS_NOT_FOUND') {
        throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, { cause })
      }
      if (code === 'FS_NOT_REGULAR_FILE') {
        throw new RemoteError('workspace-file/not-regular-file', `"${path}" is not a regular file`, { path, kind: 'other' }, { cause })
      }
      throw new RemoteError(
        'workspace-file/move-failed', `could not move "${path}"`, { path, destination: destinationPath }, { cause },
      )
    }
    if (!outcome.sourceDeleted) {
      throw new RemoteError(
        'workspace-file/move-incomplete',
        `move destination "${destinationPath}" was published but source "${path}" was retained`,
        { path, destination: destinationPath },
      )
    }
    return {
      operation: 'move', previousAbsolutePath,
      absolutePath: this.ctx.fs.processPath(destination),
      version: outcome.destination.version,
      bytes: Buffer.byteLength(outcome.destination.after, 'utf8'),
    }
  }

  /**
   * List the direct children of one directory of the Session's workspace: one
   * that resolves inside the workspace root, or one whose path, as the backend
   * spells it before following links, descends from the root by child names
   * through a link that resolves outside it.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - workspace path, absolute or relative to the workspace root.
   * @param signal - caller cancellation.
   * @returns the directory's children in the backend's stable name order, bounded by the entry cap.
   */
  @Remote
  async list(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<WorkspaceDirectoryListing> {
    const { root, workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    // A final link — a Windows junction or a symlink — is listed through the
    // directory it resolves to, matching the child type `listDir` reports for
    // that entry; `read` keeps its own no-follow gate on the final component.
    if (entry.type !== 'directory' && entry.type !== 'symlink') {
      throw new RemoteError(
        'workspace-file/not-directory',
        `"${path}" is a ${entry.type}`,
        { path, kind: entry.type },
      )
    }
    const { target, workspacePath } = await this.confine(root, workspaceRoot, path, signal)
    if (entry.type === 'symlink') {
      const info = await this.ctx.fs.stat(target, signal)
      if (info?.type !== 'directory') {
        throw new RemoteError('workspace-file/not-directory', `"${path}" does not resolve to a directory`, { path, kind: 'symlink' })
      }
    }
    const children = await this.ctx.fs.listDir(target, signal)
    return {
      path: workspacePath,
      entries: children.slice(0, this.config.maxEntries).map(directoryEntry),
      truncated: children.length > this.config.maxEntries,
    }
  }

  /**
   * Search files and their inferred ancestor directories with packaged ripgrep.
   * Native ignore rules apply unless disabled; VCS metadata, symlinks and empty
   * directories are absent. Within the bounded set of listed files, matches
   * sort by depth, then workspace-relative path.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param request - the query, literal exclusions, and hidden/ignore switches.
   * @param signal - caller cancellation, forwarded to the subprocess; rejection preserves its reason.
   * @returns matches capped by search.maxResults; incomplete marks excess rg files or exit 2.
   * @throws RemoteError `gateway/bad-request`: the query is blank.
   * @throws RemoteError `workspace-file/not-found`: the workspace root does not exist.
   * @throws RemoteError `workspace-file/not-directory`: the workspace root is not a directory.
   * @throws RemoteError `workspace-file/search-failed`: subprocess is missing, rg cannot launch or execute, or the search times out.
   */
  @Remote
  async search(
    workspaceFileScope: WorkspaceFileScope,
    request: WorkspaceFileSearchRequest,
    signal: AbortSignal,
  ): Promise<WorkspaceFileSearchResult> {
    const query = request.query.trim()
    if (query.length === 0) throw new RemoteError('gateway/bad-request', 'query must not be blank', {})
    signal.throwIfAborted()
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    const info = await this.ctx.fs.stat(root, signal)
    if (info === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${workspaceRoot}"`, { path: workspaceRoot })
    }
    if (info.type !== 'directory') {
      throw new RemoteError('workspace-file/not-directory', `"${workspaceRoot}" is a ${info.type}`, { path: workspaceRoot, kind: info.type })
    }
    const subprocess = this.ctx.get('subprocess')
    if (subprocess === undefined) {
      throw new RemoteError('workspace-file/search-failed', 'Workspace file search requires a subprocess provider', {})
    }
    return searchWorkspace(subprocess, {
      cwd: this.ctx.fs.processPath(root),
      query,
      excludedPaths: request.excludedPaths,
      includeHidden: request.includeHidden,
      respectGitignore: request.respectGitignore,
      ...this.config.search,
    }, signal)
  }

  /**
   * Watch one file or a directory's direct entries in the Session's filesystem.
   * Files use the backend's read authority; a directory passes the same workspace check as `list`.
   * @param workspaceFileScope - header-derived workspace root for the Session identity on the wire.
   * @param path - target path; the Host determines its type and applies the workspace check to a directory.
   * @param signal - generation cancellation.
   * @returns `ready` once the target watch is active, then current metadata for queued and live invalidations.
   * @throws RemoteError when watching is unavailable, or a directory neither resolves inside the
   *   workspace root nor has a path that descends from it.
   */
  @Remote({ mode: 'stream' })
  changes(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): AsyncIterable<WorkspaceFileWatchFrame> {
    return this.feed.follow(workspaceFileScope.workspaceRoot, path, signal)
  }

  private async relativePath(scope: WorkspaceFileScope, baseFile: string, path: string, signal: AbortSignal): Promise<string> {
    const relative = path.replace(/\\/g, '/')
    if (relative.length === 0 || relative.startsWith('/') || /^[a-z][a-z\d+.-]*:/iu.test(relative) || relative.includes(NUL)) {
      throw new RemoteError('gateway/bad-request', 'path must be relative when baseFile is provided', {})
    }
    const { target } = await this.locateFile(scope, baseFile, signal)
    const absolute = this.ctx.fs.processPath(target)
    const paths = absolute.startsWith('/') ? posix : win32
    return paths.resolve(paths.dirname(absolute), relative)
  }

  /** Apply the page defaults and caps here, so the request never carries them implicitly. */
  private resolvePage(range: WorkspaceFileRange): { offset: number; limit: number } {
    const offset = range.offset === undefined ? 1 : integerAtLeast(range.offset, 1, 'offset')
    const limit = range.limit === undefined ? this.config.maxLines : integerAtLeast(range.limit, 1, 'limit')
    if (limit > this.config.maxLines) {
      throw new RemoteError('gateway/bad-request', `limit must be at most ${this.config.maxLines}`, {})
    }
    return { offset, limit }
  }

  /** Apply the byte-window defaults and cap; a window above the cap is refused, not shortened. */
  private resolveWindow(range: WorkspaceByteRange, path: string): { offset: number; length: number } {
    const offset = range.offset === undefined ? 0 : integerAtLeast(range.offset, 0, 'offset')
    const length = range.length === undefined ? this.config.maxBytes : integerAtLeast(range.length, 1, 'length')
    if (offset + length > Number.MAX_SAFE_INTEGER) {
      throw new RemoteError('gateway/bad-request', 'offset plus length must stay a safe integer', {})
    }
    if (length > this.config.maxBytes) {
      throw new RemoteError(
        'workspace-file/too-large',
        `${length} bytes of "${path}" exceed the ${this.config.maxBytes} byte cap`,
        { path, limit: this.config.maxBytes },
      )
    }
    return { offset, length }
  }
  /**
   * Inspect the requested path itself before resolution follows its final
   * component. `list` applies the workspace check separately.
   */
  private async inspect(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    signal: AbortSignal,
  ): Promise<{ root: FsTarget; workspaceRoot: string; entry: FsPathInfo }> {
    if (path.length === 0) throw new RemoteError('gateway/bad-request', 'path is required', {})
    const { workspaceRoot } = workspaceFileScope
    const root = await this.ctx.fs.resolve(workspaceRoot, { signal })
    // Gate on the path itself before anything follows it.
    const entry = await this.ctx.fs.lstat(path, { cwd: workspaceRoot }, signal)
    if (entry === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path })
    }
    return { root, workspaceRoot, entry }
  }

  /**
   * Resolve an inspected directory path and name it as a workspace path. A
   * target inside the workspace root is named by its resolved position; a
   * target outside it is accepted only when the backend's unresolved spelling
   * of the path descends from its spelling of the root, and is named by that
   * descent.
   */
  private async confine(
    root: FsTarget, workspaceRoot: string, path: string, signal: AbortSignal,
  ): Promise<{ target: FsTarget; workspacePath: string }> {
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    if (this.ctx.fs.contains(root, target)) {
      return { target, workspacePath: workspacePathOf(this.ctx.fs.fileUrl(root), this.ctx.fs.fileUrl(target)) }
    }
    const workspacePath = workspaceDescent(root.displayPath, target.displayPath)
    if (workspacePath === undefined) {
      throw new RemoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path })
    }
    return { target, workspacePath }
  }

  /**
   * All gates for a regular file, ending in the one stat that names its version
   * and size. The stat re-checks what `lstat` saw: the file may have gone or
   * changed kind in between.
   */
  private async locateFile(
    workspaceFileScope: WorkspaceFileScope,
    path: string,
    signal: AbortSignal,
  ): Promise<{ target: FsTarget; info: FsInfo }> {
    const { workspaceRoot, entry } = await this.inspect(workspaceFileScope, path, signal)
    if (entry.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${entry.type}`, { path, kind: entry.type })
    }
    const target = await this.ctx.fs.resolve(path, { cwd: workspaceRoot, signal })
    const info = await this.ctx.fs.stat(target, signal)
    if (info === undefined) {
      throw new RemoteError('workspace-file/not-found', `no entry at "${path}"`, { path })
    }
    if (info.type !== 'file') {
      throw new RemoteError('workspace-file/not-regular-file', `"${path}" is a ${info.type}`, { path, kind: info.type })
    }
    return { target, info }
  }

  private statOf(target: FsTarget, info: FsInfo): WorkspaceFileStat {
    return {
      absolutePath: this.ctx.fs.processPath(target),
      version: info.version,
      ...info.size === undefined ? {} : { bytes: info.size },
    }
  }

  /** Stream the file as text and cut the page, classifying the backend's non-text refusal. */
  private async cutPage(target: FsTarget, offset: number, limit: number, signal: AbortSignal, path: string): Promise<Page> {
    try {
      return await cutPage(await this.ctx.fs.streamText(target, signal), offset, limit, this.config.maxBytes, path)
    } catch (error: unknown) {
      if (isNotTextRefusal(error)) {
        throw new RemoteError('workspace-file/not-text', `"${path}" is not UTF-8 text`, { path }, { cause: error })
      }
      throw error
    }
  }
}

/**
 * The backend's non-text refusal, recognized by its code alone: the error class
 * belongs to whichever `dsh-fs` instance the provider loaded, so no class
 * identity is shared across the package boundary.
 */
function isNotTextRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'FS_NOT_TEXT'
}

export default WorkspaceFiles
