import { Context } from '@deepseek-ai/cordis'
import * as Settings from '../src/index.ts'
import { execFileSync } from 'node:child_process'
import { chmod, readlink, stat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DocumentGit, key, validatePath, validRemote } from '../src/sync/git.ts'
import { SyncService } from '../src/sync/service.ts'
import type { DocumentSyncRow } from '../src/types.ts'
import { preset, toggle } from '../src/scope.ts'
import { synchronize, children } from '../src/sync/engine.ts'

async function setup() {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'maiko-docs-'))
  onTestFinished(() => rm(base, { recursive: true, force: true }))
  const remote = join(base, 'remote')
  execFileSync('git', ['init', '--bare', '-q', remote])
  const [a, b] = ['office', 'home'].map(name => new DocumentGit(join(base, name), join(base, 'state', name, 'db'), remote, new AbortController().signal)) as [DocumentGit, DocumentGit]
  for (const g of [a, b]) await mkdir(g.root)
  return { base, remote, a, b }
}

it('boots a second workspace from a real bare remote and exchanges edits without including Git history or hidden state', async () => {
  const { a, b, remote } = await setup()
  const files = ['工作/a.md', '生活/b.md', 'Templates/t.md', '模板/测试.md', '_assets/图 片.png', '附件/a.pdf']
  for (const path of [...files, '.claude/secret', '工作/.env', '工作/.private/state']) {
    await mkdir(join(a.root, path, '..'), { recursive: true })
    await writeFile(join(a.root, path), Buffer.from([0, 1, 2, 255]))
  }
  execFileSync('git', ['init', '-q', a.root])
  await symlink(join(a.root, '.claude/secret'), join(a.root, '工作/link.md'))
  expect((await synchronize(a)).uploaded).toBe(files.length)
  expect((await synchronize(b)).downloaded).toBe(files.length)
  for (const path of files) expect(await readFile(join(b.root, path))).toEqual(Buffer.from([0, 1, 2, 255]))
  expect(execFileSync('git', ['-C', remote, 'branch', '--list'], { encoding: 'utf8' }).trim()).toBe('maiko-documents')
  expect(execFileSync('git', ['-C', a.root, 'ls-files'], { encoding: 'utf8' })).toBe('')
  await writeFile(join(a.root, files[0]!), 'office')
  await writeFile(join(b.root, files[1]!), 'home')
  await synchronize(a)
  expect(await synchronize(b)).toMatchObject({ uploaded: 1, downloaded: 1 })
  await synchronize(a)
  expect(await readFile(join(a.root, files[1]!), 'utf8')).toBe('home')
  expect(await readFile(join(b.root, files[0]!), 'utf8')).toBe('office')
  expect(await synchronize(b)).toMatchObject({ uploaded: 0, downloaded: 0 })
}, 30000)

it('preserves both versions, invalidates stale choices and resolves edit versus deletion explicitly', async () => {
  const { a, b } = await setup()
  await mkdir(join(a.root, '工作'))
  const path = '工作/报告.md'
  const left = join(a.root, path)
  const right = join(b.root, path)
  await writeFile(left, 'v1')
  await synchronize(a)
  await synchronize(b)
  await writeFile(left, 'office')
  await writeFile(right, 'home')
  await synchronize(a)
  const conflict = await synchronize(b)
  expect((await synchronize(b)).conflicts).toEqual(conflict.conflicts)
  const id = conflict.conflicts[0]!.id
  expect(await readFile(right, 'utf8')).toBe('home')
  expect(await readFile(join(conflict.backup, id, '远端-报告.md'), 'utf8')).toBe('office')
  expect(await readFile(join(conflict.backup, id, '本机-报告.md'), 'utf8')).toBe('home')
  await writeFile(right, 'later')
  const again = await synchronize(b, { [id]: 'remote' })
  expect(again.conflicts[0]!.id).not.toBe(id)
  await synchronize(b, { [again.conflicts[0]!.id]: 'local' })
  await synchronize(a)
  expect(await readFile(left, 'utf8')).toBe('later')
  await rm(right)
  await writeFile(left, 'office edited')
  await synchronize(a)
  const deletion = await synchronize(b)
  expect(deletion.conflicts[0]).toMatchObject({ local: false, remote: true })
  await synchronize(b, { [deletion.conflicts[0]!.id]: 'remote' })
  expect(await readFile(right, 'utf8')).toBe('office edited')
  await rm(left)
  await synchronize(a)
  await synchronize(b)
  await expect(readFile(right)).rejects.toMatchObject({ code: 'ENOENT' })
}, 30000)

it('stops on unsafe tree entries, rewritten remote history or a workspace replaced by a symlink', async () => {
  const { a, b, base, remote } = await setup()
  await mkdir(join(a.root, '生活'))
  await writeFile(join(a.root, '生活/p.md'), 'entry')
  await synchronize(a)
  await symlink(base, join(b.root, '生活'))
  await expect(synchronize(b)).rejects.toThrow('unsafe')
  await expect(readFile(join(base, 'p.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  execFileSync('git', ['-C', remote, 'update-ref', '-d', 'refs/heads/maiko-documents'])
  await expect(synchronize(a)).rejects.toThrow('history')
  for (const path of ['工作/.git/config', '../file', 'other/.env', '生活/../test', '生活/a:b']) {
    expect(() =>{  validatePath(path) }).toThrow('unsafe')
    const oid = await a.text(['hash-object', '-w', '--stdin'], 'bad')
    if (path.includes('.git') || path.includes('..')) continue
    const commit = await a.commit(new Map([[path, oid]]), '')
    await expect(a.tree(commit)).rejects.toThrow('unsafe')
  }
}, 30000)

it('accepts SSH or HTTPS without embedded credentials and rejects external command transports', () => {
  for (const remote of ['https://example.org/team/notes.git', 'git@example.org:team/notes.git', 'ssh://git@example.org:2222/team/vault']) expect(validRemote(remote)).toBe(true)
  for (const remote of ['', 'file:///private/work', '-h', 'https://example.org', 'https://token@example.org/test',
    'https://example.org/test?key=value', 'ssh://git:token@example.org/notes', 'ext::command', 'git@x:folder\nother']) expect(validRemote(remote)).toBe(false)
})

it('streams large attachments and asks before propagating a missing document root', async () => {
  const { a, b } = await setup()
  const folder = join(a.root, '_assets')
  await mkdir(folder)
  const big = Buffer.alloc(9 * 1024 * 1024, 254)
  await writeFile(join(folder, 'large.zip'), big)
  await synchronize(a)
  await synchronize(b)
  expect((await readFile(join(b.root, '_assets/large.zip'))).equals(big)).toBe(true)
  await rm(folder, { recursive: true })
  const status = await synchronize(a)
  expect(status.conflicts).toMatchObject([{ path: '_assets/large.zip', local: false, remote: true }])
  await synchronize(a, { [status.conflicts[0]!.id]: 'remote' })
  expect((await readFile(join(folder, 'large.zip'))).equals(big)).toBe(true)
}, 30000)

it('only starts for the configured workspace and persists pause and re-enable across Host restarts', async () => {
  const { base, remote, a, b } = await setup()
  const url = 'https://example.org/notes.git'
  const db = join(base, 'document-sync', key(a.root), key(url), 'objects.git')
  execFileSync('git', ['init', '--bare', '-q', db])
  execFileSync('git', ['-C', db, 'config', 'url.' + remote + '.insteadOf', url])
  const calls = vi.spyOn(DocumentGit.prototype, 'run')
  const registry = () => [a, b].map(g => ({ id: g.root, path: g.root, title: g.root }))
  let service = new SyncService(registry, base)
  onTestFinished(async () => { await service.dispose(); calls.mockRestore() })
  const send = (body: object, site = 'same-origin') => service.handle(new Request('http://localhost/api/maiko.document-sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': site }, body: JSON.stringify(body),
  }))
  const list = async () => await (await send({ action: 'list' })).json() as DocumentSyncRow[]
  const done = async () => {
    await vi.waitFor(async () => {
      expect((await list())[0]).toMatchObject({ running: false, error: '' })
    }, { timeout: 10000 })
  }
  const save = { action: 'save', id: a.root, remote: url, minutes: 5 }
  for (const rules of [[], null, { '工作': 1 }, { '../secret': true }, { '.claude/settings.json': true }, {}]) {
    expect((await send({ ...save, rules })).status).toBe(400)
  }
  expect((await send({ ...save, action: 'tree', path: '../other' })).status).toBe(400)
  expect((await send({ ...save, action: 'preview', remote: '/tmp' })).status).toBe(400)
  expect((await send({ ...save, action: 'configure', rules: {} })).status).toBe(200)
  expect((await list())[0]).toMatchObject({ enabled: false, rules: {} })
  expect((await send(save, 'cross-site')).status).toBe(403)
  for (const bad of [{ id: base }, { remote: 'file:///tmp/vault' }, { minutes: 1 }, { choices: { bad: 'local' } }, { action: 'run' }]) {
    expect((await send({ ...save, ...bad })).status).toBe(400)
  }
  await service.tick()
  expect(calls).not.toHaveBeenCalled()
  await mkdir(join(a.root, '工作'))
  await writeFile(join(a.root, '工作/note.md'), 'office')
  expect((await send(save)).status).toBe(200)
  expect((await send(save)).status).toBe(409)
  await done()
  expect(await list()).toMatchObject([{ enabled: true, uploaded: 1, remote: url }, { enabled: false, remote: '' }])
  calls.mockClear()
  await service.tick()
  expect(calls).not.toHaveBeenCalled()
  await synchronize(b)
  await writeFile(join(b.root, '工作/note.md'), 'home')
  await synchronize(b)
  await service.dispose()
  service = new SyncService(registry, base)
  await service.tick()
  await done()
  expect(await readFile(join(a.root, '工作/note.md'), 'utf8')).toBe('home')
  expect((await send({ ...save, action: 'run' })).status).toBe(200)
  await done()
  expect((await send({ ...save, action: 'pause' })).status).toBe(200)
  const browse = await send({ ...save, action: 'tree', path: '工作' })
  expect(await browse.json()).toEqual([{ path: '工作/note.md', folder: false }])
  expect(await (await send({ ...save, action: 'preview' })).json()).toEqual(['工作/note.md'])
  expect((await send({ ...save, action: 'configure', rules: { '生活': true } })).status).toBe(200)
  await rm(join(a.root, '工作/note.md'))
  await service.dispose()
  service = new SyncService(registry, base)
  calls.mockClear()
  await service.tick()
  expect(calls).not.toHaveBeenCalled()
  expect((await list())[0]).toMatchObject({ enabled: false, remote: url })
  expect((await send(save)).status).toBe(200)
  await done()
  expect(await readFile(join(a.root, '工作/note.md'), 'utf8')).toBe('home')
}, 30000)

it('registers the owner route only with workspace and connection services and releases it on unload', async () => {
  const { a, base } = await setup()
  vi.stubEnv('MAIKO_HOME', base)
  onTestFinished(() => { vi.unstubAllEnvs() })
  const ctx = new Context()
  const release = vi.fn()
  const register = vi.fn((_route: { path: string; fetch: (r: Request) => Promise<Response> }) => release)
  ctx.provide('connection', { fetch: { register } } as never)
  await ctx.plugin(Settings)
  expect(register).not.toHaveBeenCalled()
  ctx.provide('workspaceRegistry', { list: () => [{ id: 'test', path: a.root, title: 'Test', extra: 'private' }] } as never)
  await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
  const route = register.mock.calls[0]![0]
  expect(route.path).toBe('/api/maiko.document-sync')
  const res = await route.fetch(new Request('http://localhost' + route.path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"list"}',
  }))
  const rows = await res.json() as DocumentSyncRow[]
  expect(rows).toMatchObject([{ id: 'test', enabled: false, path: a.root, minutes: 5 }])
  expect(rows[0]).not.toHaveProperty('extra')
  await ctx.fiber.dispose()
  expect(release).toHaveBeenCalledOnce()
})

it('never overwrites an edit made after scanning or publishes a stale push when both hosts race', async () => {
  const { a, b } = await setup()
  await mkdir(join(a.root, '工作'))
  await writeFile(join(a.root, '工作/test.md'), 'initial')
  await synchronize(a)
  await synchronize(b)
  await writeFile(join(a.root, '工作/test.md'), 'office')
  await synchronize(a)
  const run = b.run.bind(b)
  const path = join(b.root, '工作/test.md')
  b.run = async (args, input, fd) => {
    if (args.includes('--batch')) await writeFile(path, 'just typed')
    return run(args, input, fd)
  }
  await expect(synchronize(b)).rejects.toThrow('changed')
  expect(await readFile(path, 'utf8')).toBe('just typed')
  b.run = run
  const { conflicts } = await synchronize(b)
  const commit = b.commit.bind(b)
  b.commit = async (files, parent) => {
    await writeFile(join(a.root, '工作/another.md'), 'new')
    await synchronize(a)
    return commit(files, parent)
  }
  await expect(synchronize(b, { [conflicts[0]!.id]: 'local' })).rejects.toThrow('race')
  b.commit = commit
  await synchronize(b, { [conflicts[0]!.id]: 'local' })
  await synchronize(a)
  expect(await readFile(join(a.root, '工作/test.md'), 'utf8')).toBe('just typed')
  expect(await readFile(join(b.root, '工作/another.md'), 'utf8')).toBe('new')
}, 30000)

it('reports safe errors, recovers abandoned locks and never syncs through another running Host', async () => {
  const { a, b, base } = await setup()
  const service = new SyncService(() => [a, b].map(g => ({ id: g.root, path: g.root, title: 'Test' })), base)
  const folder = join(base, 'document-sync', key(a.root))
  const lock = join(folder, 'running')
  const cfg = join(folder, 'config.json')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const open = vi.spyOn(DocumentGit.prototype, 'open').mockRejectedValue(new Error('auth'))
  onTestFinished(async () => { await service.dispose(); warn.mockRestore(); open.mockRestore() })
  const save = { action: 'save', id: a.root, remote: 'https://example.org/team/notes.git', minutes: 5 }
  const send = (body: object) => service.handle(new Request('http://localhost/api/maiko.document-sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }))
  const rows = async () => await (await send({ action: 'list' })).json() as DocumentSyncRow[]
  await mkdir(folder, { recursive: true })
  await writeFile(cfg, '{')
  await service.tick()
  expect(warn).toHaveBeenCalled()
  expect(await rows()).toMatchObject([{ error: 'io' }, { error: '' }])
  await writeFile(cfg, JSON.stringify({ enabled: true, remote: 'file:///tmp/unsafe', minutes: 5 }))
  expect((await rows())[0]?.enabled).toBe(false)
  expect((await send({ ...save, action: 'run' })).status).toBe(400)
  for (const pid of ['', String(process.pid)]) {
    await writeFile(lock, pid)
    expect((await send(save)).status).toBe(409)
  }
  expect(open).not.toHaveBeenCalled()
  await writeFile(lock, '99999999')
  expect((await send(save)).status).toBe(200)
  await vi.waitFor(async () => { expect((await rows())[0]).toMatchObject({ running: false, error: 'auth' }) })
  open.mockRejectedValueOnce(new Error('sensitive diagnostic'))
  expect((await send({ ...save, action: 'run' })).status).toBe(200)
  await vi.waitFor(async () => { expect((await rows())[0]).toMatchObject({ running: false, error: 'io' }) })
  expect((await send({ ...save, action: 'pause', remote: '' })).status).toBe(400)
  expect((await send({ ...save, choices: [] })).status).toBe(400)
  expect((await send({ ...save, choices: { ['a'.repeat(64)]: 'both' } })).status).toBe(400)
  expect((await send({ ...save, remote: 'a'.repeat(256001) })).status).toBe(400)
  await writeFile(lock, String(process.pid))
  await send({ ...save, action: 'run' })
  await service.dispose()
  expect(open).toHaveBeenCalledTimes(2)
})

it('rejects case aliases, nested repositories at download destinations and file changes during hashing', async () => {
  const { a, b } = await setup()
  const path = join(a.root, '生活/a.md')
  await mkdir(join(a.root, '生活'))
  await mkdir(join(a.root, '生活/nested/.git'), { recursive: true })
  await writeFile(join(a.root, '生活/nested/ignore.md'), 'nested')
  await writeFile(path, 'old')
  const run = a.run.bind(a)
  a.run = async (args, input, fd) => {
    const data = await run(args, input, fd)
    if (args.includes('hash-object')) await writeFile(path, 'new')
    return data
  }
  await expect(synchronize(a)).rejects.toThrow('changed')
  a.run = run
  expect(await synchronize(a)).toMatchObject({ uploaded: 1 })
  await mkdir(join(b.root, '生活'))
  await writeFile(join(b.root, '生活/A.md'), 'different')
  await expect(synchronize(b)).rejects.toThrow('unsafe')
  await mkdir(join(b.root, '生活/.git'))
  await expect(synchronize(b)).rejects.toThrow('unsafe')
  await expect(a.run(['not-a-git-command'])).rejects.toThrow('git')
}, 30000)

it('stops if a folder becomes a regular file while hashing, without treating its contents as deleted', async () => {
  const { a } = await setup()
  const dir = join(a.root, '生活')
  await mkdir(dir)
  await writeFile(join(dir, 'a.md'), 'content')
  const run = a.run.bind(a)
  a.run = async (args, input, fd) => {
    const data = await run(args, input, fd)
    if (args.includes('hash-object')) {
      await rm(dir, { recursive: true })
      await writeFile(dir, 'now a file')
    }
    return data
  }
  await expect(synchronize(a)).rejects.toMatchObject({ code: 'ENOTDIR' })
  expect(await readFile(dir, 'utf8')).toBe('now a file')
})

it('detects redirected folders, invalid object modes, changed remote heads and unsuccessful git startup', async () => {
  const { a, b, base, remote } = await setup()
  const alias = join(base, 'alias')
  await symlink(a.root, alias)
  const sig = new AbortController().signal
  await expect(new DocumentGit(alias, a.dir, remote, sig).open()).rejects.toThrow('unsafe')
  await expect(new DocumentGit(b.root, alias, remote, sig).open()).rejects.toThrow('unsafe')
  await expect(new DocumentGit(join(base, 'missing'), b.dir, remote, sig).run(['status'])).rejects.toThrow('git')
  await a.open()
  const oid = await a.text(['hash-object', '-w', '--stdin'], '../outside')
  const tree = await a.text(['mktree'], '120000 blob ' + oid + '\tlink\n')
  await expect(a.tree(tree)).rejects.toThrow('unsafe')
  const submodule = await a.text(['mktree', '--missing'], '160000 commit ' + 'a'.repeat(40) + '\tmodule\n')
  await expect(a.tree(submodule)).rejects.toThrow('unsafe')
  const t = vi.spyOn(a, 'text')
  t.mockResolvedValueOnce('').mockResolvedValueOnce('bad')
  await expect(a.heads()).rejects.toThrow('git')
  await mkdir(join(b.root, '工作'))
  await writeFile(join(b.root, '工作/a.md'), 'first')
  await synchronize(b)
  const ref = '\trefs/heads/maiko-documents'
  t.mockResolvedValueOnce('').mockResolvedValueOnce('bad' + ref)
  await expect(a.heads()).rejects.toThrow('git')
  t.mockResolvedValueOnce('').mockResolvedValueOnce('b'.repeat(40) + ref)
  await expect(a.heads()).rejects.toThrow('race')
  t.mockResolvedValueOnce('a'.repeat(40)).mockResolvedValueOnce('b'.repeat(40) + ref)
    .mockResolvedValueOnce('b'.repeat(40)).mockResolvedValueOnce('c'.repeat(40))
  await expect(a.heads()).rejects.toThrow('history')
  t.mockRestore()
}, 30000)

it('rejects missing hashes and malformed or truncated incoming batches without replacing the file', async () => {
  const { a, b } = await setup()
  await mkdir(join(a.root, '工作'))
  const path = join(a.root, '工作/doc.md')
  await writeFile(path, 'abc')
  const left = a.run.bind(a)
  a.run = async (args, input, fd) => args.includes('hash-object') ? Buffer.from('x\ny') : left(args, input, fd)
  await expect(synchronize(a)).rejects.toThrow('git')
  a.run = left
  await synchronize(a)
  const right = b.run.bind(b)
  for (const sameOid of [false, true]) {
    b.run = async (args, input, fd) => {
      const data = await right(args, input, fd)
      if (!args.includes('--batch')) return data
      return sameOid ? data.subarray(0, data.length - 3) : Buffer.from('missing\n')
    }
    await expect(synchronize(b)).rejects.toThrow('git')
    await expect(readFile(join(b.root, '工作/doc.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
  b.run = right
  await synchronize(b)
  expect(await readFile(join(b.root, '工作/doc.md'), 'utf8')).toBe('abc')
}, 30000)

it('reports remote authentication, size errors and early child exits without exposing diagnostics', async () => {
  const { a } = await setup()
  await a.open()
  // Git prints the invalid revision in its diagnostic. No real host or helper is invoked.
  await expect(a.run(['cat-file', '-t', 'permission denied'])).rejects.toThrow('auth')
  await expect(a.run(['cat-file', '-t', 'GH001'])).rejects.toThrow('large')
  await expect(a.run(['cat-file', '-t', 'e'.repeat(6100)], '0'.repeat(2000000))).rejects.toThrow('git')
})

it('shares workspace habits, script permissions and Skill aliases while keeping accounts and nested repositories local', async () => {
  const { a, b } = await setup()
  const files = ['工作/测试.md', 'CLAUDE.md', '_memory/_preferences.md', ['docs', 'constitution', 'style.md'].join('/'),
    '.claude/skills/demo/SKILL.md', '.agents/skills/daily/SKILL.md', 'tools/run.sh']
  for (const path of [...files, 'tools/secret.pem', 'tools/.env', 'tools/nested/.git/config', 'tools/nested/private.md',
    '.claude/settings.json', '.claude/tmp/log', 'local.txt']) {
    await mkdir(join(a.root, path, '..'), { recursive: true })
    await writeFile(join(a.root, path), path)
  }
  await chmod(join(a.root, 'tools/run.sh'), 0o700)
  await symlink('../../.claude/skills/demo', join(a.root, '.agents/skills/demo'))
  await symlink('../../.agents/skills/daily', join(a.root, '.claude/skills/daily'))
  await symlink('../../.claude/settings.json', join(a.root, 'tools/unsafe'))
  expect(await children(a.root, '.claude')).toEqual([{ path: '.claude/skills', folder: true }])
  expect(await children(a.root, 'tools')).toEqual([{ path: 'tools/run.sh', folder: false }])
  expect(await children(a.root, '.agents/skills')).toContainEqual({ path: '.agents/skills/demo', folder: false })
  expect(await children(b.root, '工作')).toEqual([])
  expect((await children(a.root, '')).at(-1)?.folder).toBe(false)
  await expect(children(a.root, 'tools/unsafe')).rejects.toThrow('unsafe')
  const rules = { ...preset(true), tools: true }
  expect((await synchronize(a, {}, rules)).uploaded).toBe(files.length + 2)
  expect((await synchronize(b)).downloaded).toBe(1)
  expect((await synchronize(b, {}, rules)).downloaded).toBe(files.length + 1)
  expect(await readlink(join(b.root, '.claude/skills/daily'))).toBe('../../.agents/skills/daily')
  expect(await readFile(join(b.root, '.agents/skills/demo/SKILL.md'), 'utf8')).toBe('.claude/skills/demo/SKILL.md')
  expect((await stat(join(b.root, 'tools/run.sh'))).mode & 0o100).toBe(0o100)
  await writeFile(join(b.root, '_memory/_preferences.md'), 'home style')
  expect((await synchronize(b, {}, rules)).uploaded).toBe(1)
  expect((await synchronize(a, {}, rules)).downloaded).toBe(1)
  expect(await readFile(join(a.root, '_memory/_preferences.md'), 'utf8')).toBe('home style')
}, 30000)

it('preserves excluded remote and local files, includes new descendants and rechecks divergence after reselecting', async () => {
  const { a, b } = await setup()
  const rules = toggle(toggle({}, '工作', true), '工作/个人', false)
  const narrow = toggle(rules, '工作/个人/共享.md', true)
  for (const path of ['工作/个人/共享.md', '工作/个人/私有.md', '工作/报告.md']) {
    await mkdir(join(a.root, path, '..'), { recursive: true })
    await writeFile(join(a.root, path), 'v1')
  }
  await synchronize(a)
  expect((await synchronize(b, {}, narrow)).downloaded).toBe(2)
  await writeFile(join(b.root, '工作/新增.md'), 'v2')
  await synchronize(b, {}, rules)
  await writeFile(join(a.root, '工作/个人/共享.md'), 'office')
  expect(await synchronize(a)).toMatchObject({ uploaded: 1, downloaded: 1 })
  await synchronize(b, {}, rules)
  expect(await readFile(join(b.root, '工作/个人/共享.md'), 'utf8')).toBe('v1')
  expect((await synchronize(b, {}, narrow)).conflicts).toMatchObject([{ path: '工作/个人/共享.md' }])
  expect((await a.tree((await a.heads()).head)).size).toBe(4)
  expect(toggle(narrow, '工作/个人/共享.md', false)).toEqual(rules)
  expect(toggle(narrow, '工作', true)).toEqual({ '工作': true })
}, 30000)

it('does not replace a remote excluded subtree with a selected local file of the same name', async () => {
  const { a, b } = await setup()
  await mkdir(join(a.root, '工作'))
  await writeFile(join(a.root, '工作/file'), 'keep')
  await synchronize(a)
  await writeFile(join(b.root, '工作'), 'collision')
  await expect(synchronize(b, {}, { 工作: true, '工作/file': false })).rejects.toThrow('unsafe')
}, 30000)

it('allows thirty minutes per transfer and reports an expired Git transfer separately', async () => {
  const { a } = await setup()
  const timer = vi.spyOn(AbortSignal, 'timeout')
  onTestFinished(() => { timer.mockRestore() })
  for (const command of ['push', 'fetch', 'ls-remote']) {
    timer.mockReturnValueOnce(AbortSignal.abort())
    await expect(a.run([command])).rejects.toThrow('timeout')
    expect(timer).toHaveBeenLastCalledWith(command === 'ls-remote' ? 180000 : 1800000)
  }
})

it('on confirmed desktop quit, exchanges new edits before the interval and skips paused workspaces and duplicate requests', async () => {
  const { a, b, remote, base } = await setup()
  const url = 'https://example.org/shutdown.git'
  const dir = join(base, 'document-sync', key(a.root))
  const db = join(dir, key(url), 'objects.git')
  execFileSync('git', ['init', '--bare', '-q', db])
  execFileSync('git', ['-C', db, 'config', 'url.' + remote + '.insteadOf', url])
  const cfg = { remote: url, minutes: 60, rules: preset(), enabled: true }
  await writeFile(join(dir, 'config.json'), JSON.stringify(cfg))
  const paused = join(base, 'document-sync', key(b.root))
  await mkdir(paused, { recursive: true })
  await writeFile(join(paused, 'config.json'), JSON.stringify({ ...cfg, enabled: false }))
  const service = new SyncService(() => [a, b].map(g => ({ id: g.root, path: g.root, title: g.root })), base)
  onTestFinished(async () => { await service.dispose() })
  const status = async () => JSON.parse(await readFile(join(dir, key(url), 'status.json'), 'utf8')) as DocumentSyncRow
  await service.tick()
  await vi.waitFor(async () => { expect((await status()).last).toBeGreaterThan(0) })
  await mkdir(join(a.root, '工作'))
  await writeFile(join(a.root, '工作/临下班.md'), 'last edit')
  const calls = vi.spyOn(DocumentGit.prototype, 'heads')
  onTestFinished(() => { calls.mockRestore() })
  await service.tick()
  expect(calls).not.toHaveBeenCalled()
  service.beginShutdown()
  service.beginShutdown()
  expect((await service.handle(new Request('http://localhost/'))).status).toBe(409)
  await service.dispose()
  expect(calls).toHaveBeenCalledOnce()
  expect(await status()).toMatchObject({ uploaded: 1, error: '' })
  expect(JSON.parse(await readFile(join(paused, 'config.json'), 'utf8'))).toMatchObject({ enabled: false })
  await synchronize(b)
  expect(await readFile(join(b.root, '工作/临下班.md'), 'utf8')).toBe('last edit')
}, 30000)

it('drains the in-flight pass before checking edits saved during upload, even after the registry unloads', async () => {
  const { a, base } = await setup()
  const dir = join(base, 'document-sync', key(a.root))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'config.json'), JSON.stringify({ enabled: true, remote: 'https://example.org/test.git', minutes: 5 }))
  let live = true
  const service = new SyncService(() => {
    if (!live) throw new Error('registry disposed')
    return [{ id: 'one', path: a.root, title: 'one' }]
  }, base)
  const started = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  const calls = vi.spyOn(DocumentGit.prototype, 'heads').mockImplementation(async () => {
    started.resolve(undefined)
    await finish.promise
    return { base: '', head: '' }
  })
  onTestFinished(async () => { finish.resolve(undefined); await service.dispose(); calls.mockRestore() })
  await service.tick()
  await started.promise
  service.beginShutdown()
  live = false
  const exit = service.dispose()
  expect(calls).toHaveBeenCalledOnce()
  finish.resolve(undefined)
  await exit
  expect(calls).toHaveBeenCalledTimes(2)
})

it('cancels slow Git at the desktop deadline, releases the lock and retries on startup without changing the schedule', async () => {
  const { a, base } = await setup()
  const url = 'https://example.org/test.git'
  const dir = join(base, 'document-sync', key(a.root))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'config.json'), JSON.stringify({ enabled: true, remote: url, minutes: 5 }))
  const list = () => [{ id: 'one', path: a.root, title: 'one' }]
  const service = new SyncService(list, base)
  const started = Promise.withResolvers<undefined>()
  const calls = vi.spyOn(DocumentGit.prototype, 'heads').mockResolvedValue({ base: '', head: '' })
  calls.mockImplementationOnce(function (this: DocumentGit) {
    started.resolve(undefined)
    return new Promise((_, reject) => {
      this.signal.addEventListener('abort', () => { reject(new Error('git')) }, { once: true })
    })
  })
  const error = async () => (JSON.parse(await readFile(join(dir, key(url), 'status.json'), 'utf8')) as DocumentSyncRow).error
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => { vi.useRealTimers(); calls.mockRestore() })
  service.beginShutdown()
  await started.promise
  await vi.advanceTimersByTimeAsync(4000)
  await service.dispose()
  vi.useRealTimers()
  expect(await error()).toBe('exitTimeout')
  await expect(stat(join(dir, 'running'))).rejects.toMatchObject({ code: 'ENOENT' })
  const restart = new SyncService(list, base)
  onTestFinished(() => restart.dispose())
  await restart.tick()
  await vi.waitFor(async () => { expect(await error()).toBe('') })
  expect(calls).toHaveBeenCalledTimes(2)
})

it('only a confirmed desktop shutdown triggers a final exchange and the IPC listener is released on unload', async () => {
  const { a, base } = await setup()
  vi.stubEnv('MAIKO_HOME', base)
  vi.stubEnv('DSH_PRIMARY_RUNTIME', base)
  const ctx = new Context()
  const previous = process.listeners('message')
  const connected = Object.getOwnPropertyDescriptor(process, 'connected')
  const shutdown = vi.spyOn(SyncService.prototype, 'beginShutdown')
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    shutdown.mockRestore()
    vi.unstubAllEnvs()
  })
  ctx.provide('connection', { fetch: { register: () => () => {} } } as never)
  ctx.provide('workspaceRegistry', { list: () => [{ id: 'one', title: 'one', path: a.root }] } as never)
  try {
    Object.defineProperty(process, 'connected', { configurable: true, value: true })
    Settings.apply(ctx)
    await vi.waitFor(() => { expect(process.listeners('message').length).toBe(previous.length + 1) })
  } finally {
    if (connected) Object.defineProperty(process, 'connected', connected)
    else Reflect.deleteProperty(process, 'connected')
  }
  const listener = process.listeners('message').find(fn => !previous.includes(fn))!
  listener({ type: 'quit-inspection' }, undefined)
  expect(shutdown).not.toHaveBeenCalled()
  listener({ type: 'shutdown' }, undefined)
  expect(shutdown).toHaveBeenCalledOnce()
  await ctx.fiber.dispose()
  expect(process.listeners('message')).toEqual(previous)
})

it('tolerates unavailable workspace or invalid config during shutdown without starting any Git commands', async () => {
  const { a, base } = await setup()
  const dir = join(base, 'document-sync', key(a.root))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'config.json'), 'invalid')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const git = vi.spyOn(DocumentGit.prototype, 'run')
  onTestFinished(() => { warn.mockRestore(); git.mockRestore() })
  const unavailable = new SyncService(() => { throw new Error('already gone') }, base)
  unavailable.beginShutdown()
  await unavailable.dispose()
  const service = new SyncService(() => [{ id: 'id', title: 'title', path: a.root }], base)
  service.beginShutdown()
  await service.dispose()
  expect(warn).toHaveBeenCalledTimes(2)
  expect(git).not.toHaveBeenCalled()
})
