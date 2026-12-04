/** Guarded permanent text removal: delete only the observed regular workspace file. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file guarded text deletion', () => {
  let harness: Harness

  beforeEach(async () => { harness = await openWorkspace('workspace-delete-text-') })
  afterEach(async () => { await harness.dispose() })

  it('permanently removes the observed regular file and reports its canonical path', async () => {
    const path = join(harness.workspace, 'obsolete.md')
    await writeFile(path, '# remove me\n')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())

    await expect(service.deleteText(harness.scope, path, { version: observed.version }, signal())).resolves.toEqual({
      operation: 'delete', absolutePath: observed.absolutePath,
    })
    await expect(access(path)).rejects.toBeTruthy()
  })

  it('refuses a stale version and preserves the newer file', async () => {
    const path = join(harness.workspace, 'changed.md')
    await writeFile(path, 'first')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    await writeFile(path, 'changed elsewhere')

    await expect(failureOf(service.deleteText(harness.scope, path, { version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/stale-version', details: { path } })
    await expect(readFile(path, 'utf8')).resolves.toBe('changed elsewhere')
  })

  it('refuses outside files, final links and directories without removing their targets', async () => {
    const outside = join(harness.outside, 'private.md')
    const link = join(harness.workspace, 'linked.md')
    const directory = join(harness.workspace, 'folder')
    await writeFile(outside, 'private')
    await symlink(outside, link)
    await mkdir(directory)
    const service = harness.endpoint()

    await expect(failureOf(service.deleteText(harness.scope, outside, { version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: outside } })
    await expect(failureOf(service.deleteText(harness.scope, link, { version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-regular-file', details: { path: link, kind: 'symlink' } })
    await expect(failureOf(service.deleteText(harness.scope, directory, { version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-regular-file', details: { path: directory, kind: 'directory' } })
    await expect(readFile(outside, 'utf8')).resolves.toBe('private')
  })

  it.each([
    ['FS_NOT_OBSERVED', 'workspace-file/stale-version'],
    ['FS_STALE_VERSION', 'workspace-file/stale-version'],
    ['FS_NOT_FOUND', 'workspace-file/not-found'],
    ['FS_NOT_REGULAR_FILE', 'workspace-file/not-regular-file'],
    ['FS_PERMISSION_DENIED', 'workspace-file/delete-failed'],
  ] as const)('maps a filesystem %s race to %s and preserves the file in the harness', async (fsCode, remoteCode) => {
    const path = join(harness.workspace, 'race.md')
    await writeFile(path, 'keep')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    vi.spyOn(harness.ctx.fs, 'deleteFile').mockRejectedValueOnce(Object.assign(new Error(fsCode), { code: fsCode }))

    const failure = await failureOf(service.deleteText(harness.scope, path, { version: observed.version }, signal()))

    expect(failure.code).toBe(remoteCode)
    expect(failure.details).toMatchObject({ path })
    await expect(readFile(path, 'utf8')).resolves.toBe('keep')
  })

  it('maps an unclassified rejection and honors caller cancellation', async () => {
    const path = join(harness.workspace, 'cancel.md')
    await writeFile(path, 'keep')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    vi.spyOn(harness.ctx.fs, 'deleteFile').mockRejectedValueOnce(null)

    await expect(failureOf(service.deleteText(harness.scope, path, { version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/delete-failed', details: { path } })
    await expect(service.deleteText(harness.scope, path, { version: observed.version }, AbortSignal.abort()))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })
  })
})
