import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { resultDocument } from '../src/result-document.ts'

it('requires an explicit vault and a real Markdown result without directory traversal, hidden files or links', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'schedule-report-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'vault')
  await mkdir(workspace)
  await writeFile(join(workspace, 'one.md'), 'ok')
  await writeFile(join(root, 'outside.md'), 'not a result')
  await symlink(root, join(workspace, 'redirect'))
  await mkdir(join(workspace, 'folder.md'))
  const argv = ['script', '--vault', workspace]
  const output = (path: string) => JSON.stringify({ resultDocument: path })
  expect(await resultDocument(argv, output('one.md'))).toEqual({ workspace, path: 'one.md' })
  for (const path of ['../outside.md', 'redirect/outside.md', 'missing.md', '.private.md', 'folder.md',
    '/one.md', 'file://one.md', 'a\\b.md', 'a\n.md', 'wrong.html', 'a//b.md']) {
    expect(await resultDocument(argv, output(path))).toBeUndefined()
  }
  expect(await resultDocument(argv, 'ordinary stdout')).toBeUndefined()
  expect(await resultDocument(argv, '{}')).toBeUndefined()
  expect(await resultDocument([], output('one.md'))).toBeUndefined()
  expect(await resultDocument([...argv, '--vault', root], output('one.md'))).toBeUndefined()
})
