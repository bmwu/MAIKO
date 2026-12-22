/** One desktop watcher per binding. Never start a sync from a model turn. */
import { watch, type FSWatcher } from 'node:fs'
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { wikiQuery, type LocalRecall } from '../src/local-recall.ts'
import { readWiki, wikiBody, wikiLines } from './current.ts'
import { digest, validText } from './preferences.ts'
import { tokens } from './manager.ts'

const roots = ['工作/02-wiki', '生活/02-wiki']
const skip = /(?:^|\/)(?:\.|07-流程与规范(?:\/|$)|(?:backup|archive|归档|备份|回收站|私密)(?:\/|$))|[\\\r\n]/i
const word = (value: string) => digest(value).slice(0, 24)
type Change = { source: string; stamp?: string; words?: string | undefined }

// Only paths, file versions and bounded term fingerprints persist. Always re-read the
// original on recall, including its current status, exclusions and redaction rules.
function fingerprints(source: string, raw: string) {
  const doc = wikiBody(raw)
  if (!doc) return
  const keys = new Set(tokens(basename(source, '.md')))
  let lines = 0
  for (const line of wikiLines(doc.body)) {
    for (const t of tokens(line)) keys.add(t)
    if (++lines >= 256 || keys.size >= 512) break
  }
  if (lines && keys.size) return [...keys].map(word).join(' ')
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path, { bigint: true })
  } catch (e) {
    if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code!)) throw e
  }
}

export class WikiIndex {
  private db: DatabaseSync | undefined
  private watcher: FSWatcher | undefined
  private controller = new AbortController()
  private pending = new Set<string>()
  private timer: NodeJS.Timeout | undefined
  private job: Promise<void> | undefined
  private since = Date.now()
  private attempts = 0
  private readonly root: string
  private readonly file: string

  constructor(binding: LocalRecall, home: string) {
    this.root = binding.workspace
    this.file = join(home, '.maiko', 'recall', digest(JSON.stringify([this.root, binding.bank])) + '.wiki.sqlite')
  }

  private async connect() {
    const dir = dirname(this.file)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if (await realpath(dir) !== dir || await realpath(this.root) !== this.root) throw Error('Invalid Wiki root')
    const existing = await statIfPresent(this.file)
    if (existing && (!existing.isFile() || existing.nlink !== 1n)) throw Error('Invalid Wiki index')
    const db = new DatabaseSync(this.file)
    try {
      db.exec(`PRAGMA busy_timeout=100; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS activation(id INTEGER PRIMARY KEY, since INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS docs(id INTEGER PRIMARY KEY, path TEXT UNIQUE, stamp TEXT, indexed INTEGER);
        CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(words, detail=none);
        CREATE TRIGGER IF NOT EXISTS discard AFTER DELETE ON docs BEGIN DELETE FROM terms WHERE rowid=old.id; END;`)
      db.prepare('INSERT OR IGNORE INTO activation VALUES(1,?)').run(this.since)
      this.since = Number(db.prepare('SELECT since FROM activation').get()!.since)
      this.db = db
    } catch (e) { db.close(); throw e }
  }

  private write(batch: Change[]) {
    const db = this.db!
    db.exec('BEGIN IMMEDIATE')
    try {
      const drop = db.prepare('DELETE FROM docs WHERE path=?')
      const put = db.prepare('INSERT INTO docs(path,stamp,indexed) VALUES(?,?,?)')
      const add = db.prepare('INSERT INTO terms(rowid,words) VALUES(?,?)')
      for (const { source, stamp, words } of batch) {
        drop.run(source)
        if (stamp) {
          const row = put.run(source, stamp, Number(!!words))
          if (words) add.run(row.lastInsertRowid, words)
        }
      }
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }

  private async *changes(source: string, retry: Set<string>): AsyncGenerator<Change> {
    const db = this.db!
    const prior = new Map(db.prepare('SELECT path,stamp FROM docs WHERE path=? OR (path>=? AND path<?)')
      .all(source, source + '/', source + '0').map(row => [String(row.path), row.stamp]))
    const todo = [source]
    const signal = this.controller.signal
    while (todo.length) {
      signal.throwIfAborted()
      const name = todo.pop()!
      const path = join(this.root, name)
      try {
        const file = await statIfPresent(path)
        if (!file || file.isSymbolicLink() || await realpath(path) !== path) continue
        if (file.isDirectory()) {
          for (const child of await readdir(path, { withFileTypes: true })) {
            const item = name + '/' + child.name
            if ((child.isDirectory() || child.name.endsWith('.md')) && eligible(item)) todo.push(item)
          }
        } else if (file.isFile() && file.nlink === 1n && name.endsWith('.md') && file.size <= 524288n) {
          const stamp = [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':')
          const last = prior.get(name)
          prior.delete(name)
          if (stamp === last || (!last && file.ctimeMs < this.since)) continue
          const raw = await readWiki(this.root, name, signal)
          yield { source: name, stamp, words: fingerprints(name, raw) }
        }
      } catch {
        // A locked note or directory cannot invalidate its subtree or stall other work.
        retry.add(name)
        for (const path of prior.keys()) {
          if (path === name || path.startsWith(name + '/')) prior.delete(path)
        }
      }
    }
    for (const path of prior.keys()) yield { source: path }
  }

  private async drain() {
    if (!this.db) await this.connect()
    if (this.controller.signal.aborted) return
    if (!this.watcher) {
      this.watcher = watch(this.root, { recursive: true, persistent: false }, (_, path) => this.change(path))
      this.watcher.once('error', () => {
        this.watcher?.close()
        this.watcher = undefined
        this.change(null)
      })
    }
    const paths = [...this.pending].filter((path) => {
      for (let parent = dirname(path); parent !== '.'; parent = dirname(parent)) {
        if (this.pending.has(parent)) return false
      }
      return true
    })
    this.pending.clear()
    const retry = new Set<string>()
    const batch: Change[] = []
    try {
      for (const path of paths) {
        for await (const item of this.changes(path, retry)) {
          batch.push(item)
          if (batch.length >= 16) this.write(batch.splice(0))
        }
      }
      if (batch.length) this.write(batch)
    } catch (error) {
      for (const path of paths) this.change(path)
      throw error
    }
    for (const path of retry) this.change(path)
    this.attempts = retry.size ? this.attempts + 1 : 0
  }

  private run() {
    this.job = this.drain().catch(() => {
      this.attempts++
    }).finally(() => {
      this.job = undefined
      this.schedule()
    })
    return this.job
  }

  private schedule() {
    if (!this.pending.size || this.job || this.timer || this.controller.signal.aborted) return
    const delay = this.attempts ? Math.min(300000, 5000 * 2 ** (this.attempts - 1)) : 600
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.run()
    }, delay)
    this.timer.unref()
  }

  change(path: string | null) {
    if (!path || this.pending.size >= 512) this.pending = new Set(roots)
    else {
      if (path === '工作' || path === '生活') path += '/02-wiki'
      if (!eligible(path)) return
      this.pending.add(path)
    }
    this.schedule()
  }

  start() {
    this.pending = new Set(roots)
    return this.run()
  }

  async dispose() {
    this.controller.abort()
    this.watcher?.close()
    clearTimeout(this.timer)
    await this.job
    this.db?.close()
    this.db = undefined
  }

  status() {
    return { count: Number(this.db?.prepare('SELECT count(*) AS n FROM docs WHERE indexed=1').get()?.n ?? 0),
      state: this.attempts ? 'retry' : this.job || this.pending.size ? 'busy' : 'ready' }
  }

  find(prompt: string, excluded: string[]) {
    const { terms, area } = wikiQuery(prompt)
    const keys = terms.filter(t => !/^(生活区|生活|个人|目录|我的|依据|原因|文档|看看|一下|当时|怎么|为什么|后来|决定|如何|相关|记录|最近|请问|时间)$/.test(t)).slice(0, 8)
    if (!this.db || !keys.length) return []
    const match = keys.map(word).join(' AND ')
    const rows = this.db.prepare(`SELECT path FROM terms JOIN docs ON docs.id=terms.rowid
      WHERE terms MATCH ? AND path GLOB ? ORDER BY rank, docs.id DESC LIMIT 32`).all(match, area + '/*')
    return rows.map(row => String(row.path)).filter(path => eligible(path) && !excluded.includes(path))
      .slice(0, 4).map(source => ({ source, draft: false,
        titleMatch: keys.every(key => basename(source, '.md').toLowerCase().includes(key)) }))
  }
}

function eligible(path: string) {
  return roots.some(root => path === root || path.startsWith(root + '/')) && path.length <= 260
    && !skip.test(path) && validText(path)
}
