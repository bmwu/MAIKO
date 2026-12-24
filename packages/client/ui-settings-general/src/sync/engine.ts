import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, readlink, symlink, mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { includes, partial, preset, type Rules, type Entry } from '../scope.ts'
import { blobId, branch, DocumentGit, key, pathRoot, readJson, safePath, saveFile, skillTarget, validatePath, type Tree } from './git.ts'

interface Stamp { stamp: string; oid: string }
/** A divergent path with a choice ID tied to its exact versions. */
export interface Conflict { path: string; id: string; local: boolean; remote: boolean }
/** Counts for one exchange and any unresolved conflicts. */
export interface Outcome { uploaded: number; downloaded: number; conflicts: Conflict[]; backup: string }
/** User decisions keyed by the version-specific conflict ID. */
export type Choices = Record<string, 'local' | 'remote'>

async function stat(path: string) {
  try { return await lstat(path, { bigint: true }) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function stamp(path: string, rel: string): Promise<string> {
  const s = await stat(path)
  if (!s) return ''
  if (skillTarget(rel) && s.isSymbolicLink() && await readlink(path) === skillTarget(rel)) return 'link:' + skillTarget(rel)
  if (!s.isFile() || s.nlink !== 1n) throw new Error('unsafe')
  const mode = s.mode && (s.mode & 0o111n) ? 'exec:' : ''
  return mode + [s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
}

async function guard(root: string, path: string, create = false): Promise<void> {
  validatePath(path)
  let dir = root
  for (const name of path.split('/').slice(0, -1)) {
    dir = join(dir, name)
    const s = await stat(dir)
    if (s && !s.isDirectory()) throw new Error('unsafe')
    if (!s && !create) return
    if (!s) await mkdir(dir, { mode: 0o700 })
    if (await realpath(dir) !== dir || await stat(join(dir, '.git'))) throw new Error('unsafe')
  }
}

/**
 * List one directory level without traversing symbolic links.
 * @param root Canonical workspace directory.
 * @param rel Relative folder or the empty string for the root.
 * @returns Selectable children, directories first.
 */
export async function children(root: string, rel: string): Promise<Entry[]> {
  if (rel) await guard(root, rel + '/skills')
  const folder = join(root, rel)
  if (!(await stat(folder))?.isDirectory()) return []
  const entries: Entry[] = []
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const path = rel ? rel + '/' + item.name : item.name
    if (!safePath(path)) continue
    if (item.isDirectory()) {
      if (!await stat(join(folder, item.name, '.git'))) entries.push({ path, folder: true })
    } else if (item.isFile() || (item.isSymbolicLink() && skillTarget(path) && await readlink(join(root, path)) === skillTarget(path))) {
      validatePath(path)
      entries.push({ path, folder: false })
    }
  }
  return entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path, 'zh-CN'))
}

async function scan(git: DocumentGit, dir: string, rules: Rules) {
  const cache = join(dir, 'files.json')
  const last = await readJson<Record<string, Stamp>>(cache, {})
  const rows: Record<string, Stamp> = Object.create(null) as Record<string, Stamp>
  const changed: string[] = []
  const absent = new Set<string>()
  async function visit(rel: string): Promise<void> {
    git.signal.throwIfAborted()
    const folder = join(git.root, rel)
    if (rel && (!(await stat(folder))?.isDirectory() || await stat(join(folder, '.git')))) return
    if (await realpath(folder) !== folder) throw new Error('unsafe')
    for (const item of await readdir(folder, { withFileTypes: true })) {
      git.signal.throwIfAborted()
      const path = rel ? rel + '/' + item.name : item.name
      if (!safePath(path)) continue
      const selected = includes(rules, path)
      if (item.isDirectory()) {
        if (selected || partial(rules, path)) await visit(path)
        continue
      }
      if (!selected || (!item.isFile() && !(item.isSymbolicLink() && skillTarget(path)))) continue
      validatePath(path)
      const version = await stamp(join(git.root, path), path)
      if (!version) throw new Error('changed')
      const old = last[path]
      let oid = old?.stamp === version && /^(?:(?:100755|120000):)?[0-9a-f]{40}$/.test(old.oid) ? old.oid : ''
      if (!oid && version.startsWith('link:')) oid = '120000:' + await git.text(['hash-object', '-w', '--stdin'], skillTarget(path))
      rows[path] = { stamp: version, oid }
      if (!oid) changed.push(path)
    }
  }
  for (const root of new Set(Object.keys(rules).map(pathRoot))) {
    if (!await stat(join(git.root, root))) absent.add(root)
  }
  await visit('')
  if (changed.length) {
    const hashes = (await git.text(['hash-object', '-w', '--no-filters', '--stdin-paths'], changed.join('\n') + '\n')).split('\n')
    if (hashes.length !== changed.length) throw new Error('git')
    for (const [i, path] of changed.entries()) {
      const row = rows[path]
      const hash = hashes[i]
      if (!row || !hash || row.stamp !== await stamp(join(git.root, path), path)) throw new Error('changed')
      row.oid = row.stamp.startsWith('exec:') ? '100755:' + hash : hash
    }
  }
  if (changed.length || Object.keys(last).length !== Object.keys(rows).length) await saveFile(cache, JSON.stringify(rows))
  return { rows, absent, local: new Map(Object.entries(rows).map(([path, row]) => [path, row.oid])) }
}

function merge(base: Tree, local: Tree, remote: Tree, choices: Choices, absent: Set<string>, rules: Rules) {
  const files = new Map(remote)
  const conflicts: Conflict[] = []
  const incoming: string[] = []
  const outgoing: string[] = []
  const aliases = new Map<string, string>()
  for (const path of new Set([...local.keys(), ...remote.keys(), ...base.keys()])) {
    const normalized = path.normalize('NFC').toLowerCase()
    if (aliases.has(normalized) && aliases.get(normalized) !== path) throw new Error('unsafe')
    aliases.set(normalized, path)
    if (!includes(rules, path)) continue
    const l = local.get(path)
    const r = remote.get(path)
    if (l === r) continue
    const prior = base.get(path)
    const id = key(JSON.stringify([path, prior, l, r]))
    // A detached volume or accidentally removed root must not erase the other computer.
    const missingRoot = prior && !l && absent.has(pathRoot(path)) && path.includes('/')
    const choice = missingRoot ? choices[id] : l === prior ? 'remote' : r === prior ? 'local' : choices[id]
    if (choice === 'remote') incoming.push(path)
    else if (choice === 'local') {
      outgoing.push(path)
      if (l) files.set(path, l)
      else files.delete(path)
    } else conflicts.push({ path, id, local: !!l, remote: !!r })
  }
  return { files, conflicts, incoming, outgoing }
}

async function download(git: DocumentGit, names: string[], files: Tree, rows: Record<string, Stamp>) {
  for (let i = 0; i < names.length; i += 16) {
    git.signal.throwIfAborted()
    const group = names.slice(i, i + 16)
    const ids = group.flatMap((p) => {
      const value = files.get(p)
      return value && !value.startsWith('120000:') ? [blobId(value)] : []
    })
    const input = ids.join('\n') + '\n'
    const sizes = ids.length ? await git.text(['cat-file', '--batch-check=%(objectsize)'], input) : ''
    const stream = sizes.split('\n').reduce((sum, size) => sum + Number(size), 0) > 8 * 1024 * 1024
    const data = ids.length && !stream ? await git.run(['cat-file', '--batch'], input) : Buffer.alloc(0)
    let pos = 0
    for (const path of group) {
      const target = join(git.root, path)
      const value = files.get(path)
      const oid = value && blobId(value)
      await guard(git.root, path, !!oid)
      const expected = rows[path]?.stamp ?? ''
      if (!oid) {
        if (expected !== await stamp(target, path)) throw new Error('changed')
        git.signal.throwIfAborted()
        await rm(target)
        continue
      }
      const tmp = join(dirname(target), '.maiko-' + randomUUID())
      try {
        if (value.startsWith('120000:')) {
          const targetPath = skillTarget(path)
          await guard(git.root, targetPath.slice(6) + '/SKILL.md')
          await symlink(targetPath, tmp)
        }
        else if (stream) await git.writeBlob(tmp, oid)
        else {
          const end = data.indexOf(10, pos)
          const [hash, kind, size] = data.toString('ascii', pos, end).split(' ')
          if (hash !== oid || kind !== 'blob') throw new Error('git')
          const body = data.subarray(end + 1, end + 1 + Number(size))
          if (createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex') !== oid) throw new Error('git')
          pos = end + 2 + body.length
          await writeFile(tmp, body, { flag: 'wx', mode: 0o600 })
        }
        if (value.startsWith('100755:')) await chmod(tmp, 0o700)
        await guard(git.root, path)
        if (expected !== await stamp(target, path)) throw new Error('changed')
        git.signal.throwIfAborted()
        await rename(tmp, target)
      } finally { await rm(tmp, { force: true }) }
    }
  }
}

/**
 * Compare exact paths against the last completed exchange without force pushing.
 * @param git Workspace Git operations.
 * @param choices Explicit resolutions for this attempt.
 * @param rules Local selection including exceptions.
 * @returns Exchange counts or conflicts requiring user input.
 */
export async function synchronize(git: DocumentGit, choices: Choices = {}, rules = preset()): Promise<Outcome> {
  await git.open()
  const dir = dirname(git.dir)
  const { base, head } = await git.heads()
  const previous = await git.tree(base)
  const remote = base === head ? previous : await git.tree(head)
  // An excluded file was never observed locally. Re-select it as a first encounter.
  const scopePath = join(dir, 'scope.json')
  const old = await readJson<{ head: string | null; rules: Rules }>(scopePath, { head: base, rules: preset() })
  const prior = new Map([...previous].filter(([path]) => (old.head === null || old.head === base) && includes(old.rules, path)))
  const { local, rows, absent } = await scan(git, dir, rules)
  const { files, conflicts, incoming, outgoing } = merge(prior, local, remote, choices, absent, rules)
  const backup = join(dir, 'conflicts')
  for (const c of conflicts) {
    const folder = join(backup, c.id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    for (const [label, oid] of [['本机', local.get(c.path)], ['远端', remote.get(c.path)]] as const) {
      if (!oid) continue
      const copy = join(folder, label + '-' + basename(c.path))
      if (await stat(copy)) continue
      const tmp = join(folder, randomUUID())
      try {
        await git.writeBlob(tmp, blobId(oid))
        await rename(tmp, copy)
      } finally { await rm(tmp, { force: true }) }
    }
  }
  if (conflicts.length) return { conflicts, uploaded: 0, downloaded: 0, backup }
  for (const path of [...incoming, ...outgoing]) {
    if (!rows[path]) await guard(git.root, path)
    if ((rows[path]?.stamp ?? '') !== await stamp(join(git.root, path), path)) throw new Error('changed')
  }
  let next = head
  if (outgoing.length) {
    // Git's index can silently replace an excluded subtree with a single file.
    for (const path of files.keys()) {
      let parent = dirname(path)
      while (parent !== '.') {
        if (files.has(parent)) throw new Error('unsafe')
        parent = dirname(parent)
      }
    }
    next = await git.commit(files, head)
    await git.run(['push', '--no-follow-tags', '--', git.remote, next + ':' + branch])
  }
  await download(git, incoming, files, rows)
  if (next && next !== base) await git.run(['update-ref', 'refs/maiko/base', next, base || '0'.repeat(40)])
  if (old.head !== next || JSON.stringify(old.rules) !== JSON.stringify(rules)) {
    await saveFile(scopePath, JSON.stringify({ head: next, rules }))
  }
  return { uploaded: outgoing.length, downloaded: incoming.length, conflicts: [], backup: '' }
}
