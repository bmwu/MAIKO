/** One CLI subprocess per turn. The native conversation outlives that process. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

type RecordValue = Record<string, unknown>
type Output = { text: string } | { nativeId: string; usage?: TokenUsage }
type Run = {
  spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  executable: string
  cwd: string
  model: string
  effort?: string | undefined
  prompt: string
  instructions?: string
  ephemeral: boolean
  resume?: string
  signal: AbortSignal
}

function record(value: unknown): RecordValue {
  return typeof value === 'object' && value !== null ? value as RecordValue : {}
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function tokenCounts(value: unknown, codex: boolean): TokenUsage {
  const usage = record(value)
  const cached = count(codex ? usage.cachedInputTokens : usage.cache_read_input_tokens)
  return {
    inputTokens: codex ? Math.max(0, count(usage.inputTokens) - cached) : count(usage.input_tokens),
    outputTokens: count(codex ? usage.outputTokens : usage.output_tokens),
    cacheReadTokens: cached,
    cacheWriteTokens: count(usage.cache_creation_input_tokens),
  }
}

function start(run: Run, args: string[]): SubprocessHandle {
  run.signal.throwIfAborted()
  const child = run.spawn({
    argv: [run.executable, ...args], cwd: run.cwd, signal: run.signal, graceMs: 2000,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    // Never override the user's Claude Code settings with the Host's provider credentials.
    env: { CLAUDECODE: undefined, ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined,
      ANTHROPIC_BASE_URL: undefined, ANTHROPIC_MODEL: undefined },
  })
  // A launch failure may arrive before the first read or after a cancelled write.
  child.stderr?.resume()
  void child.done.catch(() => {})
  child.stdin?.on('error', () => { child.terminate() })
  return child
}

async function* messages(child: SubprocessHandle, signal: AbortSignal): AsyncGenerator<RecordValue> {
  if (!child.stdout || !child.stdin) throw new Error('CLI communication unavailable')
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      signal.throwIfAborted()
      if (!line.trim()) continue
      try { yield record(JSON.parse(line)) }
      catch { throw new Error('CLI returned malformed JSON') }
    }
    signal.throwIfAborted()
    await child.done
    throw new Error('CLI exited without a result. Check the CLI login and model configuration.')
  } finally { lines.close() }
}

/**
 * Use Claude Code's user settings on each launch, including the current CC Switch route.
 * @param run - Workspace, prompt and optional previous native session.
 * @returns Text deltas followed by the acknowledged native session ID.
 */
export async function* claudeTurn(run: Run): AsyncGenerator<Output> {
  if (!run.instructions) {
    yield* streamClaude(run, [])
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'maiko-claude-'))
  try {
    const path = join(dir, 'instructions.md')
    await writeFile(path, run.instructions, { flag: 'wx', mode: 0o600, signal: run.signal })
    yield* streamClaude(run, ['--append-system-prompt-file', path, '--system-prompt-snapshot', 'off'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function* streamClaude(run: Run, instructions: string[]): AsyncGenerator<Output> {
  const child = start(run, [
    ...instructions, '-p', '--verbose', '--output-format', 'stream-json', '--include-partial-messages',
    '--setting-sources', 'user', '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    ...run.model === 'default' ? [] : ['--model', run.model],
    ...run.effort ? ['--effort', run.effort] : [],
    ...run.resume ? ['--resume', run.resume] : run.ephemeral ? ['--no-session-persistence'] : [],
  ])
  let streamed = false
  try {
    child.stdin?.end(run.prompt)
    for await (const frame of messages(child, run.signal)) {
      if (frame.type === 'stream_event') {
        const event = record(frame.event)
        const delta = record(event.delta)
        if (event.type === 'content_block_delta' && delta.type === 'text_delta' && typeof delta.text === 'string') {
          streamed = true
          yield { text: delta.text }
        }
      }
      if (frame.type !== 'result') continue
      if (frame.is_error || frame.subtype !== 'success' || typeof frame.session_id !== 'string' || !frame.session_id) {
        throw new Error(run.resume
          ? 'Claude Code 未能继续会话，请检查原会话、CC Switch 账号及额度。历史已保留。'
          : 'Claude Code 请求失败，请检查 CLI 登录、CC Switch 账号、模型及额度。')
      }
      if (!streamed && typeof frame.result === 'string' && frame.result) yield { text: frame.result }
      yield { nativeId: frame.session_id, ...frame.usage ? { usage: tokenCounts(frame.usage, false) } : {} }
      return
    }
  } finally {
    child.terminate()
    await child.done.catch(() => {})
  }
}

/**
 * Speak app-server JSON-RPC over private stdio. Only the bound thread may complete this turn.
 * @param run - Workspace, prompt and optional Codex thread.
 * @returns Text deltas followed by the completed thread identity.
 */
export async function* codexTurn(run: Run): AsyncGenerator<Output> {
  const child = start(run, ['app-server', '--stdio'])
  const send = (packet: RecordValue) => child.stdin?.write(JSON.stringify(packet) + '\n')
  const model = run.model === 'default' ? {} : { model: run.model }
  const openThread = (developerInstructions?: string) => send({
    id: 2, method: run.resume ? 'thread/resume' : 'thread/start', params: {
      ...run.resume ? { threadId: run.resume } : { ephemeral: run.ephemeral },
      cwd: run.cwd, ...model, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions,
    },
  })
  let threadId: string | undefined
  let turnId: string | undefined
  let usage: TokenUsage | undefined
  const emitted = new Set<unknown>()
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'maiko', title: 'MAIKO', version: '1.0.0' } } })
    for await (const frame of messages(child, run.signal)) {
      if (frame.method !== undefined && frame.id !== undefined) {
        // A server-initiated approval must never be treated as our own RPC response.
        send({ id: frame.id, error: { code: -32601, message: 'Use the workbench tools instead' } })
        continue
      }
      if (frame.error) throw new Error(run.resume
        ? 'Codex 无法继续原线程，请检查当前账号及本机历史。原对话已保留。'
        : 'Codex 请求失败，请检查 CLI 登录及所选模型。')
      const result = record(frame.result)
      if (frame.id === 1) {
        send({ method: 'initialized', params: {} })
        if (run.instructions) send({ id: 4, method: 'config/read', params: { includeLayers: false, cwd: run.cwd } })
        else openThread()
      } else if (frame.id === 4 && run.instructions) {
        if (!result.config) throw new Error('Codex config/read returned no configuration')
        const existing = record(result.config).developer_instructions
        openThread(typeof existing === 'string' && existing.trim() ? existing + '\n\n' + run.instructions : run.instructions)
      } else if (frame.id === 2) {
        const id = record(result.thread).id
        if (typeof id !== 'string' || !id || (run.resume && id !== run.resume)) throw new Error('Unexpected Codex thread')
        threadId = id
        send({ id: 3, method: 'turn/start', params: { threadId, ...model,
          ...run.effort ? { effort: run.effort } : {},
          input: [{ type: 'text', text: run.prompt, text_elements: [] }] } })
      } else if (frame.id === 3) {
        const id = record(result.turn).id
        if (typeof id !== 'string' || !id) throw new Error('Missing Codex turn ID')
        turnId = id
      }
      const params = record(frame.params)
      if (!threadId || params.threadId !== threadId || !turnId || (params.turnId && params.turnId !== turnId)) continue
      if (frame.method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        emitted.add(params.itemId)
        yield { text: params.delta }
      } else if (frame.method === 'item/completed') {
        const item = record(params.item)
        if (item.type === 'agentMessage' && !emitted.has(item.id) && typeof item.text === 'string') yield { text: item.text }
      } else if (frame.method === 'thread/tokenUsage/updated') {
        usage = tokenCounts(record(params.tokenUsage).last, true)
      } else if (frame.method === 'turn/completed') {
        const turn = record(params.turn)
        if (turn.id !== turnId) continue
        if (turn.status !== 'completed') throw new Error('Codex 未完成本轮请求，请检查登录、额度及模型。')
        yield { nativeId: threadId, ...usage ? { usage } : {} }
        return
      }
    }
  } finally {
    child.terminate()
    await child.done.catch(() => {})
  }
}
