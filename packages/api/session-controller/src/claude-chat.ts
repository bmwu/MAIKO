/** Persistent Claude workbench queries. Only the DSH agent loop executes tools. */
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { query, type Options, type SDKResultSuccess } from '@anthropic-ai/claude-agent-sdk'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { GenerateOptions, StreamChunk, ToolCallId, ToolSchema } from '@deepseek-ai/dsh-llm'
import { claudeSpawnSpec, ManagedClaudeCodeProcess } from '@deepseek-ai/dsh-subagent-claude-code'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'

type Input = {
  executable: string
  cwd: string
  instructions: string
  prompt: string
  resume: string | undefined
  tools: ToolSchema[]
  settings: Record<string, unknown>
}
type Call = { id: ToolCallId; name: string; args: string; resolve: (value: CallToolResult) => void }
type Output = { call: Call } | { text: string } | { result: SDKResultSuccess }
const unavailable = { isError: true, content: [{ type: 'text', text: 'Workbench tool unavailable' }] } satisfies CallToolResult
const routeKeys = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_EFFORT_LEVEL', 'API_TIMEOUT_MS']

function route(settings: Input['settings']) {
  const values = new Map(Object.entries(settings.env ?? {}))
  const excluded = new Set([...routeKeys, 'CLAUDECODE', 'CLAUDE_CODE_OAUTH_TOKEN'])
  const env = Object.fromEntries(Object.entries(scrubbedParentEnv()).filter(([key]) => !excluded.has(key)))
  for (const key of routeKeys) {
    const value = values.get(key)
    if (typeof value === 'string') env[key] = value
  }
  env.ENABLE_TOOL_SEARCH = 'false'
  return env
}

function effort(level: string | undefined): Options['effort'] {
  switch (level) {
    case 'low': case 'medium': case 'high': case 'xhigh': case 'max': return level
    default: return undefined
  }
}

class Conversation {
  readonly input = new Readable({ objectMode: true, read() {} })
  readonly output = new Readable({ objectMode: true, read() {} })
  readonly events = this.output.iterator() as AsyncIterator<Output>
  readonly controller = new AbortController()
  readonly calls = new Set<Call>()
  readonly handle: ReturnType<typeof query>
  pending?: Call
  nativeId: string | undefined
  timer?: NodeJS.Timeout
  reading = false

  constructor(ctx: Context, readonly key: string, input: Input, options: GenerateOptions<string>, env: NodeJS.ProcessEnv,
    readonly forget: () => void) {
    const { cwd, tools, instructions, resume, executable } = input
    const server = new McpServer({ name: 'vault', version: '1' }, { capabilities: { tools: {} } })
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: tools.map(({ name, description, parameters }) => ({ name, description, inputSchema: { ...parameters, type: 'object' as const } })),
    }))
    server.server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      if (this.controller.signal.aborted || !tools.some(t => t.name === params.name)) return unavailable
      return new Promise<CallToolResult>((resolve) => {
        const call = { id: brandString<ToolCallId>(randomUUID()), name: params.name, args: JSON.stringify(params.arguments ?? {}), resolve }
        this.calls.add(call)
        this.output.push({ call })
      })
    })
    const model = options.model === 'default' ? input.settings.model : options.model
    const level = effort(options.reasoningEffort)
    this.handle = query({ prompt: this.input, options: {
      cwd, env, abortController: this.controller, pathToClaudeCodeExecutable: executable,
      settingSources: [], tools: [], strictMcpConfig: true, includePartialMessages: true,
      persistSession: !options.purpose, ...(resume && { resume }),
      ...(typeof model === 'string' && model && { model }), ...(level && { effort: level }),
      ...(instructions && { systemPrompt: { type: 'preset', preset: 'claude_code', append: instructions } }),
      mcpServers: tools.length ? { vault: { type: 'sdk', name: 'vault', instance: server } } : {},
      canUseTool: async (name, args) => tools.some(t => name === 'mcp__vault__' + t.name)
        ? { behavior: 'allow', updatedInput: args } : { behavior: 'deny', message: 'Use only workbench tools' },
      spawnClaudeCodeProcess: (spec) => {
        const child = ctx.subprocess.spawn({ ...claudeSpawnSpec(spec, 2000), stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' } })
        child.stderr?.resume()
        return new ManagedClaudeCodeProcess(child)
      },
    } })
    void this.pump()
  }

  private async pump() {
    try {
      for await (const event of this.handle) {
        if (event.type === 'stream_event' && !event.parent_tool_use_id && event.event.type === 'content_block_delta'
          && event.event.delta.type === 'text_delta') this.output.push({ text: event.event.delta.text })
        if (event.type !== 'result') continue
        if (event.subtype !== 'success' || event.is_error || !event.session_id) break
        this.nativeId = event.session_id
        this.output.push({ result: event })
      }
    } catch { /* Never forward raw CLI diagnostics, which may contain account details. */ }
    finally { this.close() }
  }

  close = () => {
    if (this.controller.signal.aborted) return
    clearTimeout(this.timer)
    this.forget()
    this.controller.abort()
    for (const call of this.calls) call.resolve(unavailable)
    this.calls.clear()
    this.output.push(null)
    this.input.push(null)
    this.handle.close()
  }
}

/** Own live queries only for this Host generation. */
export class ClaudeChats {
  private readonly chats = new Map<string, Conversation>()

  constructor(private readonly ctx: Context) {
    ctx.on('session/disposed', session => this.chats.get(session.id)?.close())
    ctx.on('session/event', (session, event) => {
      const current = this.chats.get(session.id)
      if (event.type === 'turn/end' && current?.pending) current.close()
    })
    ctx.effect(() => () => { for (const chat of this.chats.values()) chat.close() })
  }

  /**
   * Submit a human turn or return one matching DSH tool result to the waiting SDK callback.
   * @param options - Agent loop step, including the durable DSH history.
   * @param input - Current workspace, permitted tools and provider configuration.
   * @returns DSH blocks for exactly one step.
   */
  async *stream(options: GenerateOptions<string>, input: Input): AsyncGenerator<StreamChunk> {
    const { sessionId, purpose, signal, messages } = options
    signal?.throwIfAborted()
    const { cwd, executable, tools, instructions, resume } = input
    const slot = purpose || !sessionId ? randomUUID() : sessionId
    const env = route(input.settings)
    // In-memory comparison only. Never persist account configuration in replay state.
    const key = createHash('sha256').update(JSON.stringify([cwd, executable, options.model, options.reasoningEffort, input.settings.model,
      env.CLAUDE_CONFIG_DIR, routeKeys.map(name => env[name]), tools, instructions])).digest('hex')
    let chat = this.chats.get(slot)
    if (chat?.reading) throw new Error('Claude Code 会话正在运行。')
    const last = messages.findLastIndex(m => m.role === 'assistant')
    const previous = messages[last]
    const pending = chat?.pending
    const step = messages.slice(last + 1)
    const answer = step.find(m => m.role === 'tool' && m.toolCallId === pending?.id)
    if (chat && (chat.key !== key || (!pending && (!resume || chat.nativeId !== resume)))) {
      chat.close()
      chat = undefined
    }
    if (pending && (!chat || answer?.role !== 'tool' || !previous?.content.some(b => b.type === 'tool-call' && b.id === pending.id))) {
      chat?.close()
      throw new Error('Claude Code 工具请求已失效，已停止本轮。')
    }
    if (!chat) {
      if (messages.at(-1)?.role === 'tool') throw new Error('Claude Code 工具会话已中断，未重复执行。')
      chat = new Conversation(this.ctx, key, input, options, env, () => this.chats.delete(slot))
      this.chats.set(slot, chat)
    }
    clearTimeout(chat.timer)
    chat.reading = true
    signal?.addEventListener('abort', chat.close, { once: true })
    let finished = false
    try {
      if (pending && answer?.role === 'tool') {
        delete chat.pending
        chat.calls.delete(pending)
        const content = answer.content.flatMap(b => b.type === 'text' ? [{ type: 'text' as const, text: b.text }] : [])
        // DSH can admit a user correction while the tool is awaiting approval.
        for (const message of step) {
          if (message.role !== 'user' || message.source?.kind !== 'user') continue
          for (const block of message.content) {
            if (block.type === 'text') content.push({ type: 'text', text: 'User follow-up: ' + block.text })
          }
        }
        pending.resolve({ content, isError: !!answer.isError })
      } else {
        chat.input.push({ type: 'user', message: { role: 'user', content: input.prompt }, parent_tool_use_id: null })
      }
      let text = ''
      for (;;) {
        const next = await chat.events.next()
        signal?.throwIfAborted()
        if (next.done) throw new Error(resume ? 'Claude Code 未能继续会话，请检查原会话和账号。' : 'Claude Code 请求失败，请检查 CLI、账号和模型。')
        const event = next.value
        if ('text' in event) {
          if (!event.text) continue
          if (!text) yield { type: 'block-start', index: 0, blockType: 'text' }
          text += event.text
          yield { type: 'text-delta', index: 0, text: event.text }
          continue
        }
        if ('result' in event && !text) {
          text = event.result.result
          if (!text.trim()) throw new Error('CLI 没有返回可显示的内容。')
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text }
        }
        if (text) yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        if ('call' in event) {
          const { id, name, args } = event.call
          const index = text ? 1 : 0
          chat.pending = event.call
          yield { type: 'block-start', index, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index, id, name, argumentsDelta: args }
          yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: args } }
          finished = true
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
        } else {
          const { usage, session_id: nativeId } = event.result
          if (usage) yield { type: 'usage', usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens,
            cacheReadTokens: usage.cache_read_input_tokens ?? 0, cacheWriteTokens: usage.cache_creation_input_tokens ?? 0 } }
          finished = true
          yield { type: 'finish', reason: { kind: 'stop' }, ...sessionId && !purpose
            ? { replayState: { response: { cwd, sessionId, nativeId, protocol: 'sdk' } } } : {} }
        }
        return
      }
    } finally {
      chat.reading = false
      signal?.removeEventListener('abort', chat.close)
      if (!finished || purpose || !sessionId) chat.close()
      else if (!chat.pending) chat.timer = setTimeout(chat.close, 300_000).unref()
    }
  }
}
