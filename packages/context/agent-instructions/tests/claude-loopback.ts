/** Local-only Anthropic Messages fixture for the optional real-CLI workbench test. */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { onTestFinished } from 'vitest'

export const replacement = 'two\n' + '测'.repeat(2200) + '\n```json\n{"example":"quoted"}\n```'

/**
 * Script 29 reads, an edit, a final answer and a second turn with a refused edit.
 * @returns Loopback endpoint and a count of document-capable model requests.
 */
export async function loopbackModel() {
  let calls = 0
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"input_tokens":50}')
      return
    }
    const request = JSON.parse(raw) as { model: string; stream?: boolean; tools?: { name: string }[] }
    const step = request.tools?.some(tool => tool.name === 'mcp__vault__read') ? ++calls : 0
    const operation = step > 0 && step < 30 ? 'read' : step === 30 || step === 32 ? 'edit' : undefined
    const args = { file_path: 'sample.md', ...operation === 'edit' && {
      old_string: step === 30 ? 'one' : replacement, new_string: step === 30 ? replacement : 'three',
    } }
    const block = operation ? { type: 'tool_use', id: 'toolu_' + randomUUID(), name: 'mcp__vault__' + operation, input: {} }
      : { type: 'text', text: '' }
    const message = { type: 'message', id: 'msg_' + randomUUID(), role: 'assistant', model: request.model,
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, output_tokens: 1 } }
    const stop = operation ? 'tool_use' : 'end_turn'
    if (!request.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (type: string, payload = {}) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...payload }) + '\n\n')
    send('message_start', { message })
    send('content_block_start', { index: 0, content_block: block })
    send('content_block_delta', { index: 0, delta: operation ? { type: 'input_json_delta', partial_json: JSON.stringify(args) }
      : { type: 'text_delta', text: 'fixture done' } })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 6 } })
    send('message_stop')
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected loopback port')
  return { url: 'http://127.0.0.1:' + address.port, count: () => calls }
}
