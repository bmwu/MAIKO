/** Guarded same-directory text rename: preserve content, reject collisions and surface partial moves. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, readFile, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file guarded text rename', () => {
  let harness: Harness

  beforeEach(async () => { harness = await openWorkspace('workspace-rename-text-') })
  afterEach(async () => { await harness.dispose() })

  it('renames an observed file inside its directory without changing its content', async () => {
    const source = join(harness.workspace, 'old.md')
    const destination = join(harness.workspace, '新名字.md')
    await writeFile(source, '# unchanged\n')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const canonicalDestination = join(dirname(observed.absolutePath), '新名字.md')

    const renamed = await service.renameText(harness.scope, source, { name: ' 新名字.md ', version: observed.version }, signal())

    expect(renamed).toMatchObject({
      operation: 'rename', previousAbsolutePath: observed.absolutePath, absolutePath: canonicalDestination,
      bytes: Buffer.byteLength('# unchanged\n'),
    })
    expect(renamed.version).not.toBe(observed.version)
    await expect(readFile(destination, 'utf8')).resolves.toBe('# unchanged\n')
    await expect(access(source)).rejects.toBeTruthy()
  })

  it('treats an exact-name request as a guarded no-op and refuses its stale version', async () => {
    const source = join(harness.workspace, 'same.md')
    await writeFile(source, 'first')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const move = vi.spyOn(harness.ctx.fs, 'moveFile')

    await expect(service.renameText(harness.scope, source, { name: basename(source), version: observed.version }, signal()))
      .resolves.toMatchObject({
        operation: 'rename', absolutePath: observed.absolutePath,
        previousAbsolutePath: observed.absolutePath, version: observed.version,
      })
    expect(move).not.toHaveBeenCalled()

    await writeFile(source, 'newer')
    await expect(failureOf(service.renameText(harness.scope, source, { name: basename(source), version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/stale-version', details: { path: source } })
  })

  it.each(['', '   ', '.', '..', 'folder/name.md', 'folder\\name.md', 'bad\u0000name.md'])(
    'refuses invalid filename %j before a filesystem move', async (name) => {
      const source = join(harness.workspace, 'source.md')
      await writeFile(source, 'keep')
      const service = harness.endpoint()
      const observed = await service.stat(harness.scope, source, signal())
      const move = vi.spyOn(harness.ctx.fs, 'moveFile')

      await expect(failureOf(service.renameText(harness.scope, source, { name, version: observed.version }, signal())))
        .resolves.toEqual({ code: 'gateway/bad-request', details: {} })
      expect(move).not.toHaveBeenCalled()
    },
  )

  it('refuses an occupied sibling and preserves both files', async () => {
    const source = join(harness.workspace, 'source.md')
    const destination = join(harness.workspace, 'occupied.md')
    await writeFile(source, 'source')
    await writeFile(destination, 'destination')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const canonicalDestination = join(dirname(observed.absolutePath), 'occupied.md')

    await expect(failureOf(service.renameText(harness.scope, source, { name: 'occupied.md', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/already-exists', details: { path: canonicalDestination } })
    await expect(readFile(source, 'utf8')).resolves.toBe('source')
    await expect(readFile(destination, 'utf8')).resolves.toBe('destination')
  })

  it('refuses sources outside the workspace and final symlinks', async () => {
    const outside = join(harness.outside, 'private.md')
    const link = join(harness.workspace, 'linked.md')
    await writeFile(outside, 'private')
    await symlink(outside, link)
    const service = harness.endpoint()

    await expect(failureOf(service.renameText(harness.scope, outside, { name: 'renamed.md', version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: outside } })
    await expect(failureOf(service.renameText(harness.scope, link, { name: 'renamed.md', version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-regular-file', details: { path: link, kind: 'symlink' } })
  })

  it('rechecks the derived sibling after resolution and refuses a destination that leaves the workspace', async () => {
    const source = join(harness.workspace, 'source.md')
    await writeFile(source, 'private parent race')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const destination = join(dirname(observed.absolutePath), 'escaped.md')
    vi.spyOn(harness.ctx.fs, 'contains').mockReturnValueOnce(true).mockReturnValueOnce(false)

    await expect(failureOf(service.renameText(harness.scope, source, { name: 'escaped.md', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: destination } })
  })

  it.each([
    ['FS_STALE_VERSION', 'workspace-file/stale-version'],
    ['FS_NOT_OBSERVED', 'workspace-file/already-exists'],
    ['FS_ALREADY_EXISTS', 'workspace-file/already-exists'],
    ['FS_SAME_TARGET', 'workspace-file/already-exists'],
    ['FS_NOT_FOUND', 'workspace-file/not-found'],
    ['FS_NOT_REGULAR_FILE', 'workspace-file/not-regular-file'],
    ['FS_PERMISSION_DENIED', 'workspace-file/rename-failed'],
  ] as const)('maps a filesystem %s race to %s', async (fsCode, remoteCode) => {
    const source = join(harness.workspace, 'race.md')
    await writeFile(source, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const canonicalDestination = join(dirname(observed.absolutePath), 'renamed.md')
    vi.spyOn(harness.ctx.fs, 'moveFile').mockRejectedValueOnce(Object.assign(new Error(fsCode), { code: fsCode }))

    const failure = await failureOf(service.renameText(harness.scope, source, { name: 'renamed.md', version: observed.version }, signal()))

    expect(failure.code).toBe(remoteCode)
    expect(failure.details).toMatchObject(remoteCode === 'workspace-file/already-exists'
      ? { path: canonicalDestination } : remoteCode === 'workspace-file/rename-failed'
        ? { path: source, destination: canonicalDestination } : { path: source })
  })

  it('reports a published destination with a retained source as an incomplete rename', async () => {
    const source = join(harness.workspace, 'partial.md')
    await writeFile(source, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const canonicalDestination = join(dirname(observed.absolutePath), 'copy.md')
    vi.spyOn(harness.ctx.fs, 'moveFile').mockResolvedValueOnce({
      sourceBefore: 'before', sourceDeleted: false,
      destination: { operation: 'create', version: observed.version as never, before: null, after: 'before' },
      sourceFailure: { code: 'FS_PERMISSION_DENIED', message: 'source retained' },
    })

    await expect(failureOf(service.renameText(harness.scope, source, { name: 'copy.md', version: observed.version }, signal())))
      .resolves.toEqual({
        code: 'workspace-file/rename-incomplete', details: { path: source, destination: canonicalDestination },
      })
  })

  it('maps an unclassified rejection and honors caller cancellation', async () => {
    const source = join(harness.workspace, 'cancel.md')
    await writeFile(source, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const canonicalDestination = join(dirname(observed.absolutePath), 'rejected.md')
    vi.spyOn(harness.ctx.fs, 'moveFile').mockRejectedValueOnce(null)
    await expect(failureOf(service.renameText(harness.scope, source, { name: 'rejected.md', version: observed.version }, signal())))
      .resolves.toEqual({
        code: 'workspace-file/rename-failed',
        details: { path: source, destination: canonicalDestination },
      })

    await expect(service.renameText(harness.scope, source, { name: 'aborted.md', version: observed.version }, AbortSignal.abort()))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })
  })
})
