/** Guarded text replacement: the editor may update exactly the workspace file/version it observed, never a stale or escaped target. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file guarded text replacement', () => {
  let harness: Harness

  beforeEach(async () => { harness = await openWorkspace('workspace-write-text-') })
  afterEach(async () => { await harness.dispose() })

  it('replaces the observed workspace file and returns its new version and byte size', async () => {
    const path = join(harness.workspace, 'notes.md')
    await writeFile(path, '# before\n')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())

    const written = await service.writeText(harness.scope, path, { text: '# 之后\n', version: observed.version }, signal())

    expect(written).toMatchObject({ operation: 'update', absolutePath: observed.absolutePath, bytes: Buffer.byteLength('# 之后\n') })
    expect(written.version).not.toBe(observed.version)
    await expect(readFile(path, 'utf8')).resolves.toBe('# 之后\n')
  })

  it('refuses a stale version without changing the newer file', async () => {
    const path = join(harness.workspace, 'decision.md')
    await writeFile(path, 'first')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    await writeFile(path, 'changed elsewhere')

    await expect(failureOf(service.writeText(harness.scope, path, { text: 'editor draft', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/stale-version', details: { path } })
    await expect(readFile(path, 'utf8')).resolves.toBe('changed elsewhere')
  })

  it('refuses files that resolve outside the workspace, including a final symlink', async () => {
    const outside = join(harness.outside, 'private.md')
    await writeFile(outside, 'private')
    const link = join(harness.workspace, 'linked.md')
    await symlink(outside, link)
    const service = harness.endpoint()

    await expect(failureOf(service.writeText(harness.scope, outside, { text: 'no', version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: outside } })
    await expect(failureOf(service.writeText(harness.scope, link, { text: 'no', version: 'any' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-regular-file', details: { path: link, kind: 'symlink' } })
    await expect(readFile(outside, 'utf8')).resolves.toBe('private')
  })

  it('refuses an oversized replacement before touching the file', async () => {
    const path = join(harness.workspace, 'bounded.md')
    await writeFile(path, 'small')
    const service = harness.endpoint({ maxFileBytes: 5 })
    const observed = await service.stat(harness.scope, path, signal())

    await expect(failureOf(service.writeText(harness.scope, path, { text: '123456', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/too-large', details: { path, limit: 5 } })
    await expect(readFile(path, 'utf8')).resolves.toBe('small')
  })

  it.each([
    ['FS_NOT_OBSERVED', 'workspace-file/stale-version'],
    ['FS_NOT_FOUND', 'workspace-file/not-found'],
    ['FS_NOT_REGULAR_FILE', 'workspace-file/not-regular-file'],
    ['FS_PERMISSION_DENIED', 'workspace-file/write-failed'],
  ] as const)('maps a filesystem %s race to %s without publishing success', async (fsCode, remoteCode) => {
    const path = join(harness.workspace, 'race.md')
    await writeFile(path, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    vi.spyOn(harness.ctx.fs, 'writeText').mockRejectedValueOnce(Object.assign(new Error(fsCode), { code: fsCode }))

    const failure = await failureOf(service.writeText(harness.scope, path, { text: 'after', version: observed.version }, signal()))

    expect(failure.code).toBe(remoteCode)
    expect(failure.details).toMatchObject({ path })
    await expect(readFile(path, 'utf8')).resolves.toBe('before')
  })

  it('maps an unclassified filesystem rejection to write-failed', async () => {
    const path = join(harness.workspace, 'rejected.md')
    await writeFile(path, 'before')
    const service = harness.endpoint()
    const observed = await service.stat(harness.scope, path, signal())
    vi.spyOn(harness.ctx.fs, 'writeText').mockRejectedValueOnce(null)

    await expect(failureOf(service.writeText(harness.scope, path, { text: 'after', version: observed.version }, signal())))
      .resolves.toEqual({ code: 'workspace-file/write-failed', details: { path } })
  })
})
