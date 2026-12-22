/** Exercise the native watcher against disposable files, never the user's vault or Hindsight. */
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WikiIndex } from '../local-client/wiki-index.ts'
import * as current from '../local-client/current.ts'

let home: string
let workspace: string
let index: WikiIndex
const dir = '工作/02-wiki'
const file = dir + '/会议.md'
const topic = '上次水印密度怎么定的？'
const create = (bank = 'fixture') => new WikiIndex({ workspace, bank }, home)
const ready = async (count: number) => vi.waitFor(() => {
  expect(index.status()).toEqual({ count, state: 'ready' })
}, { timeout: 5000 })
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'wiki-index-')))
  workspace = join(home, 'vault')
  await mkdir(join(workspace, dir), { recursive: true })
})
afterEach(async () => {
  await index.dispose()
  vi.restoreAllMocks()
  await rm(home, { recursive: true, force: true })
})

it('does not open old bodies or rewrite them on restart, and catches offline creates, replacements and removals', async () => {
  const reads = vi.spyOn(current, 'readWiki')
  const path = join(workspace, file)
  await writeFile(path, '水印密度原文')
  await wait(30)
  index = create()
  await index.start()
  await ready(0)
  expect(reads).not.toHaveBeenCalled()
  await index.dispose()
  await writeFile(path, '水印密度降低，避免遮挡')
  await writeFile(join(workspace, dir, '另一篇.md'), '每周周报汇总')
  index = create()
  await index.start()
  await ready(2)
  expect(index.find(topic, [])).toEqual([{ source: file, draft: false, titleMatch: false }])
  expect(index.find(topic, [file])).toEqual([])
  expect(index.find('上次怎么定的？', [])).toEqual([])
  await index.dispose()
  expect((await readFile(index['file'])).includes('水印密度')).toBe(false)
  reads.mockClear()
  index = create()
  await index.start()
  expect(index.find(topic, [])).toHaveLength(1)
  expect(reads).not.toHaveBeenCalled()
  await index.dispose()
  await rm(path)
  index = create()
  await index.start()
  await ready(1)
  expect(index.find(topic, [])).toEqual([])
  await index.dispose()
  index = create('other')
  await index.start()
  await ready(0)
})

it('coalesces rapid saves, reconciles folder moves, separates personal notes and drops obsolete terms', async () => {
  const reads = vi.spyOn(current, 'readWiki')
  index = create()
  await index.start()
  const folder = join(workspace, dir, '项目')
  await mkdir(folder)
  const target = join(folder, '结论.md')
  for (let i = 0; i < 12; i++) await writeFile(target, '水印密度改为低密度 ' + String(i))
  index.change(dir)
  index.change(dir + '/项目')
  await ready(1)
  expect(reads).toHaveBeenCalledTimes(1)
  expect(index.find(topic, [])[0]?.source).toContain('项目/结论')
  await writeFile(target, '运营周报改为周五发布')
  await vi.waitFor(() => { expect(index.find('上次运营周报怎么定的', [])).toHaveLength(1) }, { timeout: 4000 })
  expect(index.find(topic, [])).toEqual([])
  await mkdir(join(workspace, '生活/02-wiki'), { recursive: true })
  await rename(folder, join(workspace, '生活/02-wiki/新目录'))
  await vi.waitFor(() => {
    expect(index.find('上次生活区运营周报怎么定的', [])[0]?.source).toBe('生活/02-wiki/新目录/结论.md')
  }, { timeout: 4000 })
  expect(index.find('上次运营周报怎么定的', [])).toEqual([])
  await ready(1)
  expect(reads).toHaveBeenCalledTimes(3)
}, 15000)

it('filters unsafe roots, private or archived content, non-Markdown and links, and limits the indexed text per document', async () => {
  index = create()
  await index.start()
  const secret = join(home, 'outside.md')
  await writeFile(secret, '水印密度泄漏')
  await symlink(secret, join(workspace, file))
  await symlink(home, join(workspace, dir, '外部'))
  for (const path of ['工作/03-输出', dir + '/07-流程与规范', dir + '/archive', dir + '/.cache']) {
    await mkdir(join(workspace, path), { recursive: true })
    await writeFile(join(workspace, path, '秘密.md'), '水印密度泄漏')
  }
  for (const [name, content] of Object.entries({
    '附件.pdf': '水印密度泄漏', '超大.md': '水印密度'.repeat(150000),
    '敏感.md': '水印密度密码：abc', '退役.md': '---\nstatus: archived\n---\n水印密度',
    '受限.md': '---\nhindsight-mode: metadata-only\n---\n水印密度', '代码.md': '~~~\n水印密度\n~~~',
    '有效.md': '运营周报改为周五发布\n'.repeat(300) + '水印密度',
  })) await writeFile(join(workspace, dir, name), content)
  index.change(dir + '/外部/outside.md')
  index.change(null)
  await ready(1)
  expect(index.find(topic, [])).toEqual([])
  expect(index.find('上次运营周报怎么定的', [])).toHaveLength(1)
})

it('commits large bursts in bounded transactions and deduplicates a watcher replay after a dropped event', async () => {
  index = create()
  await index.start()
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeFile(join(workspace, dir, String(i) + '.md'), '水印密度最新调整')))
  index['watcher']!.emit('error', Error('dropped events'))
  await ready(20)
  expect(index.find(topic, [])).toHaveLength(4)
  const reads = vi.spyOn(current, 'readWiki')
  index.change(null)
  await ready(20)
  expect(reads).not.toHaveBeenCalled()
})

it('keeps the host available when storage is unsafe and cancels retries on unload', async () => {
  index = create()
  await mkdir(join(home, '.maiko/recall'), { recursive: true })
  await symlink(join(home, 'outside'), index['file'])
  await index.start()
  expect(index.status()).toEqual({ state: 'retry', count: 0 })
  expect(index.find(topic, [])).toEqual([])
  await expect(readFile(join(home, 'outside'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('can dispose the plugin during startup without starting a watcher', async () => {
  index = create()
  void index.start()
  await index.dispose()
  expect(index['watcher']).toBeUndefined()
})

it('preserves an unreadable SQLite file and reports a retry instead of wiping or reimporting history', async () => {
  index = create()
  await mkdir(join(home, '.maiko/recall'), { recursive: true })
  await writeFile(index['file'], 'unsupported format')
  await index.start()
  expect(index.status().state).toBe('retry')
  expect(await readFile(index['file'], 'utf8')).toBe('unsupported format')
})

it('refuses redirected workspaces and treats a symlink cycle as an I/O failure rather than a deletion', async () => {
  await symlink(workspace, join(home, 'link'))
  index = new WikiIndex({ workspace: join(home, 'link'), bank: 'fixture' }, home)
  await index.start()
  expect(index.status().state).toBe('retry')
  await index.dispose()
  await symlink('生活', join(workspace, '生活'))
  index = create()
  await index.start()
  expect(index.status().state).toBe('retry')
})

it('rolls a failed replacement back and retries its pending path without a second file event', async () => {
  index = create()
  await index.start()
  const db = index['db']!
  await writeFile(join(workspace, file), '水印密度当前值 10')
  index.change(file)
  await ready(1)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON docs BEGIN SELECT RAISE(ABORT,'busy'); END")
  await writeFile(join(workspace, file), '运营周报改为周五发布')
  index.change(file)
  await vi.waitFor(() => { expect(index.status().state).toBe('retry') }, { timeout: 3000 })
  expect(index.find(topic, [])).toHaveLength(1)
  db.exec('DROP TRIGGER fail')
  await vi.waitFor(() => { expect(index.status().state).toBe('ready') }, { timeout: 7500 })
  expect(index.find(topic, [])).toEqual([])
  expect(index.find('上次运营周报怎么定的', [])).toHaveLength(1)
}, 12000)

it('keeps previously indexed entries on a directory read error and processes independent changes in the same batch', async () => {
  index = create()
  await index.start()
  await writeFile(join(workspace, file), '水印密度调整')
  index.change(file)
  await ready(1)
  await index.dispose()
  await rename(join(workspace, '工作'), join(workspace, 'saved'))
  await symlink('工作', join(workspace, '工作'))
  await mkdir(join(workspace, '生活/02-wiki'), { recursive: true })
  await writeFile(join(workspace, '生活/02-wiki/总结.md'), '水印密度调整')
  index = create()
  await index.start()
  expect(index.status()).toEqual({ state: 'retry', count: 2 })
  expect(index.find('上次生活区水印密度怎么定的', [])[0]?.source).toBe('生活/02-wiki/总结.md')
  expect(index['pending'].has(dir)).toBe(true)
})

it('still prunes a deleted sibling when opening an updated note fails during offline catch-up', async () => {
  index = create()
  await index.start()
  const sibling = join(workspace, dir, '旧文档.md')
  await writeFile(sibling, '水印密度调整')
  index.change(dir)
  await ready(1)
  await index.dispose()
  await rm(sibling)
  await writeFile(join(workspace, file), '水印密度最新调整')
  vi.spyOn(current, 'readWiki').mockRejectedValueOnce(Error('locked'))
  index = create()
  await index.start()
  expect(index.status()).toEqual({ state: 'retry', count: 0 })
  expect(index['pending'].has(file)).toBe(true)
})
