/** Managed CLI transports and Codex app-server. One subprocess per model step. */
import { createInterface } from 'node:readline'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

const initialize = { id: 1, method: 'initialize', params: { clientInfo: { name: 'maiko', title: 'MAIKO', version: '1.0.0' } } }
type RecordValue = Record<string, unknown>
/**
 * Text updates or the final native session identity and usage.
 */
export type Output = { text: string } | { nativeId: string; usage?: TokenUsage }
/**
 * CLI launch parameters, conversation context and cancellation signal.
 */
export type Run = {
  spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  executable: string
  cwd: string
  model: string
  effort?: string | undefined
  prompt: string
  instructions?: string
  ephemeral: boolean
  nativeSearch?: boolean
  resume?: string
  signal: AbortSignal
}

/**
 * Read fields from an untrusted CLI frame.
 * @param value - Decoded JSON value.
 * @returns The object or an empty record.
 */
export function record(value: unknown): RecordValue {
  return typeof value === 'object' && value !== null ? value as RecordValue : {}
}

/**
 * Normalize a token counter.
 * @param value - Counter supplied by the CLI.
 * @returns A nonnegative safe integer, or zero for invalid input.
 */
export function count(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

function tokenCounts(value: unknown): TokenUsage {
  const usage = record(value)
  const cached = count(usage.cachedInputTokens)
  return {
    inputTokens: Math.max(0, count(usage.inputTokens) - cached),
    outputTokens: count(usage.outputTokens),
    cacheReadTokens: cached,
    cacheWriteTokens: count(usage.cache_creation_input_tokens),
  }
}

type Connection = Pick<Run, 'spawn' | 'executable' | 'cwd' | 'signal'>

/**
 * Open a managed CLI subprocess with piped streams.
 * @param run - Executable, directory, launcher and cancellation signal.
 * @param args - Arguments after the executable.
 * @returns The child handle owned by the turn.
 */
export function start(run: Connection, args: string[]): SubprocessHandle {
  run.signal.throwIfAborted()
  const child = run.spawn({
    argv: [run.executable, ...args], cwd: run.cwd, signal: run.signal, graceMs: 2000,
    stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
    // Keep the Host's provider credentials out of CLI processes.
    env: { CURSOR_API_KEY: undefined, CLAUDECODE: undefined, ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined,
      ANTHROPIC_BASE_URL: undefined, ANTHROPIC_MODEL: undefined },
  })
  // A launch failure may arrive before the first read or after a cancelled write.
  child.stderr?.resume()
  void child.done.catch(() => {})
  child.stdin?.on('error', () => { child.terminate() })
  return child
}

/**
 * Read newline-delimited CLI frames until the caller consumes a terminal event.
 * @param child - Process with piped standard streams.
 * @param signal - Turn cancellation signal.
 * @returns An asynchronous sequence of decoded frames.
 */
export async function* messages(child: SubprocessHandle, signal: AbortSignal): AsyncGenerator<RecordValue> {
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
      // Follow the selected Codex profile (including disabled/cached modes) unless this preset forbids search.
      ...run.nativeSearch ? {} : { config: { web_search: 'disabled' } },
      cwd: run.cwd, ...model, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions,
    },
  })
  let threadId: string | undefined
  let turnId: string | undefined
  let usage: TokenUsage | undefined
  const emitted = new Set<unknown>()
  try {
    send(initialize)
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
        usage = tokenCounts(record(params.tokenUsage).last)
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

/**
 * Read account limits without starting a Codex thread or turn.
 * @param run - CLI connection and cancellation context.
 * @returns The raw app-server rate limit response.
 */
export async function codexRateLimits(run: Connection): Promise<unknown> {
  const child = start(run, ['app-server', '--stdio'])
  const send = (packet: RecordValue) => child.stdin?.write(JSON.stringify(packet) + '\n')
  try {
    send(initialize)
    for await (const frame of messages(child, run.signal)) {
      if (frame.method !== undefined) continue
      if (frame.error) throw new Error('Codex rate limits unavailable')
      if (frame.id === 1) {
        send({ method: 'initialized', params: {} })
        send({ id: 2, method: 'account/rateLimits/read', params: {} })
      } else if (frame.id === 2) return frame.result
    }
  } finally {
    child.terminate()
    await child.done.catch(() => {})
  }
}
