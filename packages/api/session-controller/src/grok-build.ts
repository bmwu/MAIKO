/** Local Grok Build (Cursor Agent) CLI. No browser credentials or workspace trust are shared. */
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { count, messages, record, start, type Output, type Run } from './cli-protocol.ts'

const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
type Choice = { family: string; name: string; variants: Map<string, string> }
type Catalog = Map<string, Choice>

/**
 * Keep Fast and Thinking distinct and only offer reported effort levels.
 * @param raw - Output from the CLI models command.
 * @returns Model families indexed by their preferred CLI ID.
 */
export function parseGrokModels(raw: string): Catalog {
  const families = new Map<string, { first: string; name: string; ids: Map<string, string> }>()
  for (const line of stripVTControlCharacters(raw).split(/\r?\n/)) {
    const match = /^([a-zA-Z0-9][\w.+-]{0,159}) - (.{1,180})$/.exec(line.trim())
    if (!match?.[1] || !match[2] || match[1] === 'default') continue
    const id = match[1]
    const effort = /-(none|minimal|low|medium|high|xhigh|max)(?=-fast$|$)/.exec(id)
    const key = effort ? id.replace(effort[0], '') : id
    const name = match[2].replace(/\u200b/g, '').replace(/ \((?:current|default|current, default)\)$/, '')
    const group = families.get(key) ?? { first: id, name: effort ? name.replace(/ (?:Extra High|XHigh|High|Medium|Low|Minimal|Max|None)\b/i, '') : name, ids: new Map<string, string>() }
    group.ids.set(effort?.[1] ?? '', id)
    families.set(key, group)
  }
  const result: Catalog = new Map()
  for (const [family, { first, name, ids }] of families) {
    const variants = new Map<string, string>()
    for (const level of levels) {
      const id = ids.get(level)
      if (id) variants.set(level, id)
    }
    const id = ids.get('') ?? ids.get('high') ?? ids.get('medium') ?? first
    result.set(id, { family, name, variants })
  }
  return result
}

/** Coalesce catalog reads, including concurrent settings, composer and cold-session lookups. */
export class GrokModels {
  private rows: Catalog = new Map()
  private until = 0
  private pending?: Promise<Catalog> | undefined

  constructor(private readonly subprocess: Pick<SubprocessRuntime, 'spawn'>) {}

  /**
   * Share pending catalog lookups across consumers.
   * @param executable - Local CLI executable.
   * @returns The most recent model catalog, initially empty.
   */
  async read(executable: string): Promise<Catalog> {
    if (Date.now() < this.until) return this.rows
    return this.pending ??= this.load(executable).finally(() => { this.pending = undefined })
  }

  private async load(executable: string): Promise<Catalog> {
    try {
      const child = this.subprocess.spawn({
        argv: [executable, 'models'], cwd: homedir(), graceMs: 1000, signal: AbortSignal.timeout(10_000),
        env: { CURSOR_API_KEY: undefined },
        stdio: { stdin: 'ignore', stdout: { maxBytes: 512 * 1024 }, stderr: { maxBytes: 1024 } },
      })
      const outcome = await child.done
      const output = child.collected.stdout?.readFrom(0)
      if (outcome.exitCode === 0 && output && !output.lossy) {
        const rows = parseGrokModels(output.text)
        if (rows.size) {
          this.rows = rows
          this.until = Date.now() + 300_000
          return rows
        }
      }
    } catch { /* A transient discovery failure must not break other providers. */ }
    this.until = Date.now() + 15_000
    return this.rows
  }
}

/**
 * Isolate CLI trust from the workspace.
 * @returns A fresh temporary directory that the caller must remove.
 */
export async function grokDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'maiko-grok-'))
}

/**
 * Run one read-only CLI step and leave edits to workbench tools.
 * @param run - Workbench prompt, model and managed process options.
 * @returns Text updates followed by the session identity and usage.
 */
export async function* grokTurn(run: Run): AsyncGenerator<Output> {
  const cwd = await grokDirectory()
  try {
    // Ask mode refuses even a proposed edit. Restrict the CLI itself to reflection
    // and (only when the preset permits) search. Never enable native writes or shell.
    const tools = run.nativeSearch ? 'reflect_tool_call,web_search_tool_call' : 'reflect_tool_call'
    const args = ['--print', '--allowed-tools', tools, '--trust', '--output-format', 'stream-json',
      '--stream-partial-output', '--model', run.model]
    const child = start({ ...run, cwd }, args)
    try {
      const prompt = [run.instructions,
        'Use only the workbench protocol below for document access and edits. The CLI directory is empty. Do not use local files, shell or MCP.',
        run.prompt].filter(Boolean).join('\n\n')
      child.stdin?.end(prompt)
      let id = run.resume
      let partial = ''
      let emitted = false
      for await (const frame of messages(child, run.signal)) {
        if (frame.type === 'error' || frame.is_error === true) throw new Error('Grok Build 请求失败，请检查登录、网络、模型及额度。')
        if (frame.session_id !== undefined) {
          if (typeof frame.session_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(frame.session_id)
            || (id && id !== frame.session_id)) throw new Error('Grok Build 会话标识不匹配。')
          id = frame.session_id
        }
        if (frame.type === 'assistant') {
          const blocks = record(frame.message).content
          if (!Array.isArray(blocks)) continue
          const content = blocks.map(record).filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('')
          // Timestamped deltas are followed by one un-timestamped copy of the message.
          const delta = frame.timestamp_ms === undefined && partial && content.startsWith(partial) ? content.slice(partial.length) : content
          partial = frame.timestamp_ms === undefined ? '' : partial + content
          if (delta) { emitted = true; yield { text: delta } }
        } else if (frame.type === 'result') {
          if (!id || frame.subtype !== 'success') throw new Error('Grok Build 未完成本轮请求。')
          if (!emitted && typeof frame.result === 'string') yield { text: frame.result }
          const usage = record(frame.usage)
          yield { nativeId: id, ...frame.usage ? { usage: {
            inputTokens: count(usage.inputTokens), outputTokens: count(usage.outputTokens),
            cacheReadTokens: count(usage.cacheReadTokens), cacheWriteTokens: count(usage.cacheWriteTokens),
          } } : {} }
          return
        }
      }
    } finally {
      child.terminate()
      await child.done.catch(() => {})
    }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}
