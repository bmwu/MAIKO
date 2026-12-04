/** Guarded cross-directory text moves: preserve content, reject unsafe targets, and surface partial publication. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file guarded text move', () => {
  let harness: Harness

  beforeEach(async () => { harness = await openWorkspace('workspace-move-text-') })
  afterEach(async () => { await harness.dispose() })

  it('moves an observed file into an existing workspace directory without changing its content', async () => {
    const source = join(harness.workspace, 'source.md')
    const directory = join(harness.workspace, 'notes')
    const destination = join(await realpath(harness.workspace), 'notes', basename(source))
    await mkdir(directory)
    await writeFile(source, '# unchanged\n')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())

    const moved = await service.moveText(harness.scope, source, { directory: 'notes', version: observed.version }, signal())

    expect(moved).toMatchObject({
      operation: 'move', previousAbsolutePath: observed.absolutePath, absolutePath: destination,
      bytes: Buffer.byteLength('# unchanged\n'),
    })
    expect(moved.version).not.toBe(observed.version)
    await expect(readFile(destination, 'utf8')).resolves.toBe('# unchanged\n')
    await expect(access(source)).rejects.toBeTruthy()
  })

  it('moves a closed tree item using the version inspected by the Host', async () => {
    const source = join(harness.workspace, 'closed.md')
    const directory = join(harness.workspace, 'archive')
    await mkdir(directory)
    await writeFile(source, 'closed')
    const destination = join(await realpath(harness.workspace), 'archive', 'closed.md')

    await expect(harness.endpoint().moveText(harness.scope, source, { directory: 'archive' }, signal()))
      .resolves.toMatchObject({ operation: 'move', absolutePath: destination })
  })

  it('preserves leading and trailing spaces in an existing directory name', async () => {
    const source = join(harness.workspace, 'spaced.md')
    const directoryName = ' notes '
    await mkdir(join(harness.workspace, directoryName))
    await writeFile(source, 'spaced')
    const destination = join(await realpath(harness.workspace), directoryName, 'spaced.md')

    await expect(harness.endpoint().moveText(harness.scope, source, { directory: directoryName }, signal()))
      .resolves.toMatchObject({ operation: 'move', absolutePath: destination })
    await expect(readFile(destination, 'utf8')).resolves.toBe('spaced')
  })

  it('treats the current directory as a guarded no-op and still rejects a stale editor version', async () => {
    const directory = join(harness.workspace, 'notes')
    const source = join(directory, 'same.md')
    await mkdir(directory)
    await writeFile(source, 'first')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const move = vi.spyOn(harness.ctx.fs, 'moveFile')

    await expect(service.moveText(harness.scope, source, { directory: 'notes', version: observed.version }, signal()))
      .resolves.toMatchObject({
        operation: 'move', absolutePath: observed.absolutePath,
        previousAbsolutePath: observed.absolutePath, version: observed.version,
      })
    expect(move).not.toHaveBeenCalled()

    await writeFile(source, 'newer')
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'notes', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/stale-version', details: { path: source } })
  })

  it('moves a nested file back to the workspace root', async () => {
    const directory = join(harness.workspace, 'nested')
    const source = join(directory, 'root.md')
    await mkdir(directory)
    await writeFile(source, 'root')
    const destination = join(await realpath(harness.workspace), 'root.md')

    await expect(harness.endpoint().moveText(harness.scope, source, { directory: '' }, signal()))
      .resolves.toMatchObject({ operation: 'move', absolutePath: destination })
  })

  it('refuses missing, non-directory, linked-outside, and occupied destinations while preserving the source', async () => {
    const source = join(harness.workspace, 'source.md')
    const fileTarget = join(harness.workspace, 'file-target')
    const occupiedDirectory = join(harness.workspace, 'occupied')
    const outsideDirectory = join(harness.outside, 'private')
    const link = join(harness.workspace, 'outside-link')
    await writeFile(source, 'source')
    await writeFile(fileTarget, 'not a directory')
    await mkdir(occupiedDirectory)
    await writeFile(join(occupiedDirectory, 'source.md'), 'destination')
    await mkdir(outsideDirectory)
    await symlink(outsideDirectory, link)
    const service = harness.endpoint()
    const occupiedDestination = join(await realpath(harness.workspace), 'occupied', 'source.md')

    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'missing' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-found', details: { path: 'missing' } })
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'file-target' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-directory', details: { path: 'file-target', kind: 'file' } })
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'outside-link' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-directory', details: { path: 'outside-link', kind: 'symlink' } })
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'occupied' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/already-exists', details: { path: occupiedDestination } })
    await expect(readFile(source, 'utf8')).resolves.toBe('source')
  })

  it('refuses malformed and outside targets before moving the source', async () => {
    const source = join(harness.workspace, 'source.md')
    await writeFile(source, 'source')
    const service = harness.endpoint()
    const move = vi.spyOn(harness.ctx.fs, 'moveFile')

    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'bad\u0000path' }, signal())))
      .resolves.toEqual({ code: 'gateway/bad-request', details: {} })
    await expect(failureOf(service.moveText(harness.scope, source, { directory: harness.outside }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: harness.outside } })
    expect(move).not.toHaveBeenCalled()
  })

  it('rechecks source and destination containment after canonical resolution', async () => {
    const source = join(harness.workspace, 'source.md')
    const directory = join(harness.workspace, 'target')
    await mkdir(directory)
    await writeFile(source, 'source')
    const service = harness.endpoint()
    const contains = vi.spyOn(harness.ctx.fs, 'contains')

    contains.mockReturnValueOnce(false)
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'target' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: source } })

    const destination = join(await realpath(harness.workspace), 'target', 'source.md')
    contains.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false)
    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'target' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: destination } })
  })

  it.each([
    ['FS_STALE_VERSION', 'workspace-file/stale-version'],
    ['FS_NOT_OBSERVED', 'workspace-file/already-exists'],
    ['FS_ALREADY_EXISTS', 'workspace-file/already-exists'],
    ['FS_SAME_TARGET', 'workspace-file/already-exists'],
    ['FS_NOT_FOUND', 'workspace-file/not-found'],
    ['FS_NOT_REGULAR_FILE', 'workspace-file/not-regular-file'],
    ['FS_PERMISSION_DENIED', 'workspace-file/move-failed'],
  ] as const)('maps a filesystem %s race to %s', async (fsCode, remoteCode) => {
    const source = join(harness.workspace, 'race.md')
    const directory = join(harness.workspace, 'target')
    await mkdir(directory)
    await writeFile(source, 'before')
    const service = harness.endpoint()
    vi.spyOn(harness.ctx.fs, 'moveFile').mockRejectedValueOnce(Object.assign(new Error(fsCode), { code: fsCode }))
    const destination = join(await realpath(harness.workspace), 'target', 'race.md')

    const failure = await failureOf(service.moveText(harness.scope, source, { directory: 'target' }, signal()))

    expect(failure.code).toBe(remoteCode)
    expect(failure.details).toMatchObject(remoteCode === 'workspace-file/already-exists'
      ? { path: destination } : remoteCode === 'workspace-file/move-failed'
        ? { path: source, destination } : { path: source })
  })

  it('reports a retained source after destination publication and honors cancellation', async () => {
    const source = join(harness.workspace, 'partial.md')
    const directory = join(harness.workspace, 'target')
    await mkdir(directory)
    await writeFile(source, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, source, signal())
    const destination = join(await realpath(harness.workspace), 'target', 'partial.md')
    vi.spyOn(harness.ctx.fs, 'moveFile').mockResolvedValueOnce({
      sourceBefore: 'before', sourceDeleted: false,
      destination: { operation: 'create', version: observed.version as never, before: null, after: 'before' },
      sourceFailure: { code: 'FS_PERMISSION_DENIED', message: 'source retained' },
    })

    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'target' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/move-incomplete', details: { path: source, destination } })
    await expect(service.moveText(harness.scope, source, { directory: 'target' }, AbortSignal.abort()))
      .rejects.toMatchObject({ code: 'FS_ABORTED' })
  })

  it('maps a non-object filesystem rejection to a move failure', async () => {
    const source = join(harness.workspace, 'rejected.md')
    const directory = join(harness.workspace, 'target')
    await mkdir(directory)
    await writeFile(source, 'before')
    const destination = join(await realpath(harness.workspace), 'target', 'rejected.md')
    const service = harness.endpoint()
    vi.spyOn(harness.ctx.fs, 'moveFile').mockRejectedValueOnce(null)

    await expect(failureOf(service.moveText(harness.scope, source, { directory: 'target' }, signal())))
      .resolves.toEqual({
        code: 'workspace-file/move-failed', details: { path: source, destination },
      })
  })
})
