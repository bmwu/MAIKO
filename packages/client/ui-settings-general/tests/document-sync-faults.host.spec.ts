import { Context } from '@deepseek-ai/cordis'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { synchronize } from '../src/sync/engine.ts'
import { DocumentGit, key } from '../src/sync/git.ts'
import { registerDocumentSync, SyncService } from '../src/sync/service.ts'
import type { DocumentSyncRow } from '../src/types.ts'

const faults = vi.hoisted(() => ({
  path: '', failLock: false, versions: [] as string[], redirect: false, stderr: false,
}))

// Inject races at filesystem boundaries instead of timing a real editor against Git.
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    realpath: async (p: string) => faults.redirect && p.endsWith('/工作') ? '/redirected' : p,
    writeFile: async (...args: Parameters<typeof fs.writeFile>) => {
      if (faults.failLock && typeof args[0] === 'string' && args[0].endsWith('/running')) throw new Error('read only')
      return fs.writeFile(...args)
    },
    lstat: async (p: string, opt: { bigint: true }) => {
      if (p === faults.path && faults.versions.length) {
        const version = faults.versions.shift()
        if (version === 'gone') throw Object.assign(new Error('gone'), { code: 'ENOENT' })
        if (version === 'hardlink') return { isFile: () => true, nlink: 2n }
        if (version === 'edited') return { isFile: () => true, nlink: 1n, ino: 42n }
      }
      return fs.lstat(p, opt)
    },
  }
})
vi.mock('node:child_process', async (original) => {
  const cp = await original<typeof import('node:child_process')>()
  return {
    ...cp,
    spawn: (...args: Parameters<typeof cp.spawn>) => {
      if (!faults.stderr) return cp.spawn(...args)
      const stderr = new EventEmitter()
      const child = Object.assign(new EventEmitter(), { stderr })
      queueMicrotask(() => {
        stderr.emit('data', Buffer.alloc(4096))
        stderr.emit('data', Buffer.from('permission denied'))
        child.emit('close', 1)
      })
      return child
    },
  }
})

let base = ''
async function fixture() {
  base = await mkdtemp(join(tmpdir(), 'maiko-fault-'))
  const path = join(base, 'vault')
  await mkdir(join(path, '工作'), { recursive: true })
  faults.path = join(path, '工作/test.md')
  await writeFile(faults.path, 'text')
  return { path, id: 'w', title: 'Work' }
}
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  Object.assign(faults, { redirect: false, failLock: false, stderr: false, versions: [], path: '' })
  if (base) await rm(base, { recursive: true, force: true })
  base = ''
})

it('stops when a parent is redirected, an inode is shared or the file disappears between listing and reading', async () => {
  const { path } = await fixture()
  const git = new DocumentGit(path, join(base, 'db'), '', new AbortController().signal)
  vi.spyOn(git, 'heads').mockResolvedValue({ base: '', head: '' })
  faults.redirect = true
  await expect(synchronize(git)).rejects.toThrow('unsafe')
  faults.redirect = false
  faults.versions = ['hardlink']
  await expect(synchronize(git)).rejects.toThrow('unsafe')
  faults.versions = ['gone']
  await expect(synchronize(git)).rejects.toThrow('changed')
  faults.versions = ['current', 'current', 'edited']
  await expect(synchronize(git)).rejects.toThrow('changed')
  const old = await git.text(['hash-object', '-w', '--stdin'], 'text')
  vi.spyOn(git, 'heads').mockResolvedValue({ base: 'prior', head: 'removed' })
  vi.spyOn(git, 'tree').mockImplementation(async rev => rev === 'prior' ? new Map([['工作/test.md', old]]) : new Map())
  faults.versions = ['current', 'current', 'edited']
  await expect(synchronize(git)).rejects.toThrow('changed')
  faults.stderr = true
  await expect(git.run(['status'])).rejects.toThrow('git')
})

it('surfaces lock storage failure, honors a protected live PID and cancels an unregistered workspace', async () => {
  const ws = await fixture()
  let active = true
  const service = new SyncService(() => active ? [ws] : [], base)
  const message = { action: 'save', remote: 'https://example.org/vault', id: 'w', minutes: 5 }
  const request = (action = 'save') => service.handle(new Request('http://localhost/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...message, action }),
  }))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const open = vi.spyOn(DocumentGit.prototype, 'open').mockRejectedValue(undefined)
  faults.failLock = true
  expect((await request()).status).toBe(400)
  faults.failLock = false
  const lock = join(base, 'document-sync', key(ws.path), 'running')
  await writeFile(lock, '1')
  vi.spyOn(process, 'kill').mockImplementationOnce(() => { throw Object.assign(new Error(), { code: 'EPERM' }) })
  expect((await request()).status).toBe(409)
  await rm(lock)
  expect((await request()).status).toBe(200)
  const idle = async () => {
    await vi.waitFor(async () => {
      const rows = await (await request('list')).json() as DocumentSyncRow[]
      expect(rows[0]?.running).toBe(false)
    })
  }
  await idle()
  faults.failLock = true
  await request('run')
  await idle()
  expect(warn).toHaveBeenCalled()
  faults.failLock = false
  const results = await Promise.all([request('run'), request('run')])
  expect(results.map(r => r.status).sort()).toEqual([200, 409])
  await idle()
  const calls = open.mock.calls.length
  await request('run')
  active = false
  await service.dispose()
  expect(open).toHaveBeenCalledTimes(calls)
})

it('keeps the previous success time visible when a second computer sends a conflicting edit', async () => {
  const ws = await fixture()
  const service = new SyncService(() => [ws], base)
  const remote = 'https://example.org/notes'
  const dir = join(base, 'document-sync', key(ws.path), key(remote))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'status.json'), JSON.stringify({ last: 1234 }))
  const request = (action: string) => service.handle(new Request('http://localhost/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id: ws.id, remote, minutes: 5 }),
  }))
  vi.spyOn(DocumentGit.prototype, 'heads').mockResolvedValue({ base: 'prior', head: 'removed' })
  vi.spyOn(DocumentGit.prototype, 'tree').mockImplementation(async rev => rev === 'prior' ? new Map([['工作/test.md', 'other']]) : new Map())
  await request('save')
  await vi.waitFor(async () => {
    expect(await (await request('list')).json()).toMatchObject([{ running: false, last: 1234, conflicts: [{ remote: false }] }])
  })
  await service.dispose()
})

it('uses the configured DSH home or local default and tolerates an unavailable startup registry', async () => {
  vi.stubEnv('MAIKO_HOME', undefined)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const home of [undefined, tmpdir()]) {
    vi.stubEnv('DSH_HOME', home)
    const ctx = new Context()
    ctx.provide('connection', { fetch: { register: () => () => {} } } as never)
    ctx.provide('workspaceRegistry', { list() { throw new Error('not ready') } } as never)
    registerDocumentSync(ctx)
    await ctx.fiber.dispose()
  }
  expect(warn).toHaveBeenCalledTimes(2)
})
