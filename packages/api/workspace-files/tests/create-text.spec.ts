/** Guarded text creation: publish only a new workspace path and preserve every collision or escape. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file guarded text creation', () => {
  let harness: Harness

  beforeEach(async () => { harness = await openWorkspace('workspace-create-text-') })
  afterEach(async () => { await harness.dispose() })

  it('requires a non-empty target path', async () => {
    await expect(failureOf(harness.endpoint().createText(harness.scope, '', { text: '' }, signal())))
      .resolves.toEqual({ code: 'gateway/bad-request', details: {} })
  })

  it('creates a new UTF-8 file and missing parent directories with explicit metadata', async () => {
    const path = join(harness.workspace, 'notes', '新文档.md')
    const created = await harness.endpoint().createText(harness.scope, path, { text: '# 第一版\n' }, signal())

    expect(created).toMatchObject({ operation: 'create', absolutePath: await realpath(path), bytes: Buffer.byteLength('# 第一版\n') })
    expect(created.version).toBeTruthy()
    await expect(readFile(path, 'utf8')).resolves.toBe('# 第一版\n')
  })

  it('refuses an existing file and preserves its content', async () => {
    const path = join(harness.workspace, 'existing.md')
    await writeFile(path, 'keep me')

    await expect(failureOf(harness.endpoint().createText(harness.scope, path, { text: 'replace' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/already-exists', details: { path } })
    await expect(readFile(path, 'utf8')).resolves.toBe('keep me')
  })

  it('refuses outside paths and missing targets below an escaping symlink', async () => {
    const outside = join(harness.outside, 'private.md')
    const linkedDirectory = join(harness.workspace, 'linked')
    await symlink(harness.outside, linkedDirectory)
    const linkedTarget = join(linkedDirectory, 'through-link.md')
    const service = harness.endpoint()

    await expect(failureOf(service.createText(harness.scope, outside, { text: 'no' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: outside } })
    await expect(failureOf(service.createText(harness.scope, linkedTarget, { text: 'no' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: linkedTarget } })
    await expect(access(outside)).rejects.toBeTruthy()
    await expect(access(join(harness.outside, 'through-link.md'))).rejects.toBeTruthy()
  })

  it('refuses oversized initial text before creating a target', async () => {
    const path = join(harness.workspace, 'bounded.md')
    const service = harness.endpoint({ maxFileBytes: 5 })

    await expect(failureOf(service.createText(harness.scope, path, { text: '123456' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/too-large', details: { path, limit: 5 } })
    await expect(access(path)).rejects.toBeTruthy()
  })

  it.each([
    ['FS_NOT_OBSERVED', 'workspace-file/already-exists'],
    ['FS_ALREADY_EXISTS', 'workspace-file/already-exists'],
    ['FS_NOT_REGULAR_FILE', 'workspace-file/already-exists'],
    ['FS_NOT_FOUND', 'workspace-file/not-found'],
    ['FS_PERMISSION_DENIED', 'workspace-file/write-failed'],
  ] as const)('maps a filesystem %s race to %s without publishing success', async (fsCode, remoteCode) => {
    const path = join(harness.workspace, 'race.md')
    const service = harness.endpoint()
    vi.spyOn(harness.ctx.fs, 'writeText').mockRejectedValueOnce(Object.assign(new Error(fsCode), { code: fsCode }))

    const failure = await failureOf(service.createText(harness.scope, path, { text: 'draft' }, signal()))

    expect(failure).toEqual({ code: remoteCode, details: { path } })
    await expect(access(path)).rejects.toBeTruthy()
  })

  it('maps an unclassified filesystem rejection and honors caller cancellation', async () => {
    const rejectedPath = join(harness.workspace, 'rejected.md')
    const service = harness.endpoint()
    vi.spyOn(harness.ctx.fs, 'writeText').mockRejectedValueOnce(null)
    await expect(failureOf(service.createText(harness.scope, rejectedPath, { text: 'draft' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/write-failed', details: { path: rejectedPath } })

    const abortedPath = join(harness.workspace, 'aborted.md')
    await expect(service.createText(harness.scope, abortedPath, { text: 'draft' }, AbortSignal.abort()))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })
    await expect(access(abortedPath)).rejects.toBeTruthy()
  })

  it('lets exactly one concurrent creator win and preserves the published body', async () => {
    const path = join(harness.workspace, 'concurrent.md')
    const service = harness.endpoint()
    const settled = await Promise.allSettled([
      service.createText(harness.scope, path, { text: 'one' }, signal()),
      service.createText(harness.scope, path, { text: 'two' }, signal()),
    ])

    expect(settled.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = settled.find(result => result.status === 'rejected')
    expect(rejected).toBeDefined()
    const reason: unknown = (rejected as PromiseRejectedResult).reason
    if (!(reason instanceof Error)) throw new Error('concurrent creator rejection must be an Error')
    expect(await failureOf(Promise.reject(reason)))
      .toEqual({ code: 'workspace-file/already-exists', details: { path } })
    expect(['one', 'two']).toContain(await readFile(path, 'utf8'))
  })
})
