/** A local stream-json peer. The real SDK, MCP server and DSH adapter stay in the loop. */
import { PassThrough } from 'node:stream'
import { createInterface } from 'node:readline'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'

type Request = { name: string; arguments: Record<string, unknown> }
type Step = { prompt?: string; result?: unknown; tools: string[] }

/** Script a CLI process without a model, a login, or a filesystem settings source. */
export function scriptedClaude(reply: (step: Step) => Request | string | unknown[] | undefined, instructions: string[] = []) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const exit = Promise.withResolvers<{ exitCode: number; signal: null }>()
  const send = (packet: unknown) => stdout.write(JSON.stringify(packet) + '\n')
  let seq = 0
  let list = false
  let prompt = ''
  let tools: string[] = []
  const rpc = (method: string, params = {}) => send({ type: 'control_request', request_id: String(++seq),
    request: { subtype: 'mcp_message', server_name: 'vault', message: { jsonrpc: '2.0', id: seq, method, params } } })
  const advance = (step: Step) => {
    const next = reply(step)
    if (typeof next === 'string') send({ type: 'result', subtype: 'success', result: next, session_id: 'native' })
    else if (Array.isArray(next)) next.forEach(send)
    else if (next) rpc('tools/call', next)
  }
  createInterface({ input: stdin }).on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.request?.subtype === 'initialize') {
      list = !!frame.request.sdkMcpServers?.includes('vault')
      instructions.push(frame.request.appendSystemPrompt)
    }
    if (frame.type === 'control_request') {
      send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: {} } })
    } else if (frame.type === 'user') {
      prompt = frame.message.content
      if (list) rpc('tools/list')
      else advance({ prompt, tools })
    } else if (frame.type === 'control_response') {
      const result = frame.response.response?.mcp_response?.result ?? frame.response.response
      if (result?.tools || frame.response.subtype === 'error') {
        tools = (result?.tools ?? []).map((tool: { name: string }) => tool.name)
        advance({ prompt, tools })
      } else advance({ result, tools })
    }
  })
  const terminate = () => { stdout.end(); stdin.end(); exit.resolve({ exitCode: 0, signal: null }) }
  return { stdin, stdout, stderr, terminate, done: exit.promise } as unknown as SubprocessHandle
}
