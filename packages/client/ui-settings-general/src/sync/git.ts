/** Git objects live outside the working directory. Never stage, check out or push the user's code branch. */
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'

/** Dedicated remote ref for workspace content. */
export const branch = 'refs/heads/maiko-documents'
/** Maximum duration of one push or fetch in milliseconds. */
export const transferTimeout = 30 * 60_000
/**
 * Derive a filesystem-safe identifier for plugin state.
 * @param text Workspace path, remote URL or version tuple.
 * @returns Stable hexadecimal identifier.
 */
export const key = (text: string): string => createHash('sha256').update(text).digest('hex')
/** Relative paths mapped to mode-qualified Git object IDs. */
export type Tree = Map<string, string>

/**
 * Check for an SSH or HTTPS repository URL without embedded credentials.
 * @param remote Candidate repository URL.
 * @returns Whether Git may use the address.
 */
export function validRemote(remote: string): boolean {
  if (!remote || remote.length > 1024 || /\s|[\x00-\x1f\x7f?#\\]/.test(remote)) return false
  if (/^git@[\w.-]+:[\w.-][\w./-]*$/.test(remote)) return true
  try {
    const u = new URL(remote)
    return /^(https|ssh):\/\//.test(remote) && !!u.hostname && u.pathname.length > 1 && !u.password
      && (!u.username || (u.protocol === 'ssh:' && u.username === 'git'))
  } catch { return false }
}

/**
 * Extract the first workspace path component.
 * @param path Relative workspace path.
 * @returns Top-level filename or directory.
 */
export function pathRoot(path: string): string {
  return path.replace(/\/.*/s, '')
}

/**
 * Check path components and allowed hidden namespaces.
 * @param path Relative path to browse or select.
 * @returns Whether the path is eligible.
 */
export function safePath(path: string): boolean {
  if (path.startsWith('"') || /[\x00-\x1f\x7f\\:]/.test(path)) return false
  const parts = path.split('/')
  const first = pathRoot(path)
  if (first.startsWith('.')) {
    if (!['.agents', '.claude', '.dsh'].includes(first)) return false
    if (parts.length > 1 && parts[1] !== 'skills'
      && !(first === '.claude' && (parts[1] === 'memory' || path === '.claude/MEMORY.md'))) return false
    parts.shift()
  }
  return parts.every(part => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith(' ')
    && !['node_modules', '__pycache__', '__proto__'].includes(part)
    && !/^(?:credentials\.(?:json|ya?ml)|id_(?:rsa|ed25519)|.*\.(?:key|p12|pem|pfx|kdbx))$/i.test(part))
}

/**
 * Reject unsafe file paths and bare hidden namespaces.
 * @param path Workspace-relative file path.
 */
export function validatePath(path: string): void {
  if (!safePath(path) || (path.startsWith('.') && !path.includes('/'))) throw new Error('unsafe')
}

/**
 * Allow only same-name relative Skill aliases across the two workspace directories.
 * @param path Relative alias path.
 * @returns Expected relative target or an empty string.
 */
export function skillTarget(path: string): string {
  const m = /^\.(agents|claude)\/skills\/([\w.-]+)$/.exec(path)
  if (!m) return ''
  return '../../.' + (m[1] === 'agents' ? 'claude' : 'agents') + '/skills/' + String(m[2])
}

/**
 * Remove optional mode information.
 * @param value Mode-qualified tree entry.
 * @returns Git object identifier.
 */
export function blobId(value: string): string { return value.slice(-40) }

/**
 * Replace a private state file through a sibling temporary file.
 * @param path Destination filename.
 * @param body Serialized content.
 */
export async function saveFile(path: string, body: string | Buffer): Promise<void> {
  const tmp = path + '.' + randomUUID()
  try {
    await writeFile(tmp, body, { mode: 0o600, flag: 'wx' })
    await rename(tmp, path)
  } finally { await rm(tmp, { force: true }) }
}

/**
 * Read local state, falling back only for missing files.
 * @param path JSON file path.
 * @param fallback Value for an absent file.
 * @returns Parsed state or the supplied default.
 */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

/** Binary-safe, non-interactive Git. Do not put raw stderr, remote URLs or credentials into status. */
export class DocumentGit {
  constructor(readonly root: string, readonly dir: string, readonly remote: string, readonly signal: AbortSignal) {}

  /**
   * Run noninteractive Git with a bounded lifetime.
   * @param args Git command and arguments.
   * @param input Standard input text.
   * @param output Optional output file descriptor.
   * @returns Captured binary output.
   */
  async run(args: string[], input = '', output?: number): Promise<Buffer> {
    this.signal.throwIfAborted()
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
    Object.assign(env, {
      GIT_DIR: this.dir, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=15',
      GIT_AUTHOR_NAME: 'MAIKO', GIT_AUTHOR_EMAIL: 'sync@maiko.invalid',
      GIT_COMMITTER_NAME: 'MAIKO', GIT_COMMITTER_EMAIL: 'sync@maiko.invalid',
    })
    const transfer = args[0] === 'push' || args[0] === 'fetch'
    const deadline = AbortSignal.timeout(transfer ? transferTimeout : 180_000)
    return new Promise((resolve, reject) => {
      const proc = spawn('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never',
        '-c', 'credential.interactive=false', ...args], { cwd: this.root, env, signal: AbortSignal.any([this.signal, deadline]),
        stdio: ['pipe', output ?? 'pipe', 'pipe'] })
      const chunks: Buffer[] = []
      let diagnostic = ''
      proc.stdout?.on('data', (b: Buffer) => chunks.push(b))
      proc.stderr?.on('data', (b: Buffer) => { if (diagnostic.length < 4096) diagnostic += b.toString() })
      proc.once('error', () => { reject(new Error(deadline.aborted ? 'timeout' : 'git')) })
      proc.stdin?.on('error', () => { /* A child exiting early reports the failure on close. */ })
      proc.stdin?.end(input)
      proc.once('close', (code) => {
        if (code === 0) { resolve(Buffer.concat(chunks)); return }
        const reason = /large files|exceeds.*limit|too large|GH001/i.test(diagnostic) ? 'large'
          : /authentication|permission denied|publickey|could not read Username|host key/i.test(diagnostic) ? 'auth'
            : /non-fast-forward|fetch first|failed to update ref/i.test(diagnostic) ? 'race' : 'git'
        reject(new Error(reason))
      })
    })
  }

  /**
   * Stream an attachment into a new private file.
   * @param path Temporary destination.
   * @param oid Git blob identifier.
   */
  async writeBlob(path: string, oid: string): Promise<void> {
    const file = await open(path, 'wx', 0o600)
    try { await this.run(['cat-file', 'blob', oid], '', file.fd) }
    finally { await file.close() }
  }

  /**
   * Read trimmed textual Git output.
   * @param args Git command and arguments.
   * @param input Standard input text.
   * @returns Trimmed command output.
   */
  async text(args: string[], input = ''): Promise<string> {
    return (await this.run(args, input)).toString().trim()
  }

  /**
   * Validate the workspace and initialize the private object store if missing.
   */
  async open(): Promise<void> {
    if (await realpath(this.root) !== this.root) throw new Error('unsafe')
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    if (await realpath(this.dir) !== this.dir) throw new Error('unsafe')
    if (existsSync(join(this.dir, 'HEAD'))) return
    await this.run(['init', '--bare', '--quiet', '--object-format=sha1', this.dir])
  }

  /**
   * Fetch changes and reject rewritten remote history.
   * @returns Last synchronized and current remote commits.
   */
  async heads(): Promise<{ base: string; head: string }> {
    const base = await this.text(['for-each-ref', '--format=%(objectname)', 'refs/maiko/base'])
    const result = await this.text(['ls-remote', '--heads', '--', this.remote, branch])
    const suffix = '\t' + branch
    if (result && !result.endsWith(suffix)) throw new Error('git')
    const head = result.slice(0, -suffix.length)
    if (base && !head) throw new Error('history')
    if (head && !/^[a-f0-9]{40}$/.test(head)) throw new Error('git')
    if (head && head !== base) {
      await this.run(['fetch', '--no-tags', '--no-recurse-submodules', '--', this.remote, branch])
      if (await this.text(['rev-parse', 'FETCH_HEAD']) !== head) throw new Error('race')
      if (base && await this.text(['merge-base', base, head]) !== base) throw new Error('history')
    }
    return { base, head }
  }

  /**
   * Validate and decode a Git tree.
   * @param commit Revision or an empty string for an empty tree.
   * @returns File paths and mode-qualified blob IDs.
   */
  async tree(commit: string): Promise<Tree> {
    const result: Tree = new Map()
    if (!commit) return result
    const raw = await this.run(['ls-tree', '-rz', commit])
    for (const entry of new TextDecoder('utf-8', { fatal: true }).decode(raw).split('\0')) {
      if (!entry) continue
      const match = /^(100644|100755|120000) blob ([a-f0-9]{40})\t(.+)$/.exec(entry)
      if (!match?.[3] || !match[2] || !match[1]) throw new Error('unsafe')
      const mode = match[1]
      const oid = match[2]
      const path = match[3]
      validatePath(path)
      if (mode === '120000') {
        const target = skillTarget(path)
        if (!target || createHash('sha1').update(`blob ${target.length}\0${target}`).digest('hex') !== oid) throw new Error('unsafe')
      }
      result.set(path, mode === '100644' ? oid : mode + ':' + oid)
    }
    return result
  }

  /**
   * Write a new commit in the private Git store.
   * @param files Complete merged tree.
   * @param parent Remote head or empty for an initial commit.
   * @returns New commit identifier.
   */
  async commit(files: Tree, parent: string): Promise<string> {
    await this.run(['read-tree', '--empty'])
    const entries = Array.from(files, ([path, value]) => {
      const mode = value.length === 40 ? '100644' : value.slice(0, 6)
      return mode + ' ' + blobId(value) + '\t' + path + '\0'
    })
    await this.run(['update-index', '-z', '--index-info'], entries.join(''))
    const tree = await this.text(['write-tree'])
    return this.text(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'MAIKO document sync'])
  }
}
