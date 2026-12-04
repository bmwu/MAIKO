/** First-edit materialization: Host naming, collision safety and workspace containment. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Harness } from './harness.ts'
import { failureOf, openWorkspace, signal } from './harness.ts'

describe('workspace file untitled text creation', () => {
  let harness: Harness

  beforeEach(async () => {
    harness = await openWorkspace('workspace-create-untitled-')
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 4, 9, 7, 5))
  })
  afterEach(async () => { vi.useRealTimers(); await harness.dispose() })

  it('materializes first-edit content at the workspace root with a Host-generated timestamp name', async () => {
    const created = await harness.endpoint().createUntitledText(
      harness.scope, { directory: '', text: '# First edit\n' }, signal(),
    )
    const expectedPath = 'Untitled 2026-12-04 09-07-05.md'
    const expectedAbsolutePath = join(await realpath(harness.workspace), expectedPath)

    expect(created).toMatchObject({
      operation: 'create', relativePath: expectedPath, absolutePath: expectedAbsolutePath,
      bytes: Buffer.byteLength('# First edit\n'),
    })
    await expect(readFile(expectedAbsolutePath, 'utf8')).resolves.toBe('# First edit\n')
  })

  it('uses numeric suffixes for occupied names and concurrent creators without replacing content', async () => {
    const base = 'Untitled 2026-12-04 09-07-05'
    await writeFile(join(harness.workspace, `${base}.md`), 'existing')
    const service = harness.endpoint()

    const created = await Promise.all(Array.from({ length: 4 }, (_, index) => service.createUntitledText(
      harness.scope, { directory: '', text: `draft ${index}` }, signal(),
    )))

    expect(created.map(item => item.relativePath).sort()).toEqual([
      `${base} (2).md`, `${base} (3).md`, `${base} (4).md`, `${base} (5).md`,
    ])
    await expect(readFile(join(harness.workspace, `${base}.md`), 'utf8')).resolves.toBe('existing')
    await Promise.all(created.map(async (item, index) => {
      await expect(readFile(item.absolutePath, 'utf8')).resolves.toBe(`draft ${index}`)
    }))
  })

  it('creates inside an existing nested directory and preserves spaces in its name', async () => {
    const directory = 'notes/ work '
    await mkdir(join(harness.workspace, directory), { recursive: true })

    const created = await harness.endpoint().createUntitledText(
      harness.scope, { directory, text: 'nested' }, signal(),
    )

    expect(created.relativePath).toBe(`${directory}/Untitled 2026-12-04 09-07-05.md`)
    await expect(readFile(created.absolutePath, 'utf8')).resolves.toBe('nested')
  })

  it.each(['../escape', './notes', 'notes//nested', '/absolute', 'windows\\path', 'bad\u0000path'])(
    'refuses malformed destination directory %j before creating a file', async (directory) => {
      await expect(failureOf(harness.endpoint().createUntitledText(
        harness.scope, { directory, text: 'no' }, signal(),
      ))).resolves.toEqual({ code: 'gateway/bad-request', details: {} })
    },
  )

  it('refuses missing, non-directory and linked directories', async () => {
    await writeFile(join(harness.workspace, 'file'), 'not a directory')
    await symlink(harness.outside, join(harness.workspace, 'linked'))
    const service = harness.endpoint()

    await expect(failureOf(service.createUntitledText(harness.scope, { directory: 'missing', text: '' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-found', details: { path: 'missing' } })
    await expect(failureOf(service.createUntitledText(harness.scope, { directory: 'file', text: '' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-directory', details: { path: 'file', kind: 'file' } })
    await expect(failureOf(service.createUntitledText(harness.scope, { directory: 'linked', text: '' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/not-directory', details: { path: 'linked', kind: 'symlink' } })
  })

  it('rechecks resolved directory containment before publishing a generated path', async () => {
    const directory = join(harness.workspace, 'notes')
    await mkdir(directory)
    const service = harness.endpoint()
    const rootTarget = await harness.ctx.fs.resolve(harness.workspace)
    const outsideTarget = await harness.ctx.fs.resolve(harness.outside)
    const resolve = vi.spyOn(harness.ctx.fs, 'resolve')
    resolve.mockResolvedValueOnce(rootTarget).mockResolvedValueOnce(outsideTarget)

    await expect(failureOf(service.createUntitledText(harness.scope, { directory: 'notes', text: '' }, signal())))
      .resolves.toEqual({ code: 'workspace-file/outside-workspace', details: { path: 'notes' } })
  })

  it('inherits the complete-file byte cap without publishing an oversized draft', async () => {
    const bounded = harness.endpoint({ maxFileBytes: 3 })
    await expect(failureOf(bounded.createUntitledText(harness.scope, { directory: '', text: 'four' }, signal())))
      .resolves.toEqual({
        code: 'workspace-file/too-large',
        details: { path: 'Untitled 2026-12-04 09-07-05.md', limit: 3 },
      })
    await expect(access(join(harness.workspace, 'Untitled 2026-12-04 09-07-05.md'))).rejects.toBeTruthy()
  })

  it('honors caller cancellation before publishing a generated path', async () => {
    const target = join(harness.workspace, 'Untitled 2026-12-04 09-07-05.md')
    await expect(harness.endpoint().createUntitledText(
      harness.scope, { directory: '', text: 'cancelled' }, AbortSignal.abort(),
    )).rejects.toBeTruthy()
    await expect(access(target)).rejects.toBeTruthy()
  })
})
