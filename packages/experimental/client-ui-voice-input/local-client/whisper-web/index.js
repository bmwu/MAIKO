/** Local speech provider for Web and Desktop. Audio goes through DSH's authenticated connection and speech controller. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { dictionary, correct, promptTerms, voiceRoute } from './vocabulary.js'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['connection', 'speechController', 'speechToText', 'subprocess']
const id = 'whisper-large-v3-turbo'
const worker = fileURLToPath(new URL('./recognize.py', import.meta.url))

export function apply(ctx, { dataRoot }) {
  const root = join(dataRoot, id)
  const python = join(root, 'env', 'bin', 'python')
  const vad = join(dataRoot, 'sensevoice', 'models', 'silero', 'silero_vad.onnx')
  const store = dictionary(root)
  // Carry terms across the existing WAV validator without changing the speech protocol.
  const context = new AsyncLocalStorage()
  ctx.effect(() => voiceRoute(ctx, store, (request, terms, signal) =>
    context.run(terms, () => ctx.speechController.transcribe({ ...request, providerId: id }, signal))))
  let busy = false
  ctx.effect(() => ctx.speechToText.register({
    info: {
      id, name: 'Whisper large-v3-turbo (MLX)', location: 'host-local',
      languages: ['auto', 'zh', 'en', 'ja', 'ko'],
    },
    async transcribe({ audio, language }, signal) {
      signal.throwIfAborted()
      if (busy) throw new Error('Whisper 正在转写，请稍后重试')
      busy = true
      const timeout = AbortSignal.timeout(90000)
      const combined = AbortSignal.any([signal, timeout])
      const started = performance.now()
      try {
        // The speech controller has already validated the canonical 44-byte PCM16 header.
        const pcm = audio.subarray(44)
        const personal = store.read()
        const terms = promptTerms(personal, context.getStore() ?? [])
        const child = ctx.subprocess.spawn({
          argv: [python, '-I', '-B', worker, join(root, 'model'), vad, language, '--terms'],
          cwd: root, graceMs: 1500, signal: combined,
          stdio: { stdin: 'pipe', stdout: { maxBytes: 65536 }, stderr: { maxBytes: 2048 } },
        })
        // Early exit or cancellation can close stdin before the write completes.
        child.stdin.on('error', () => child.terminate())
        child.stdin.end(Buffer.concat([Buffer.from(JSON.stringify(terms) + '\n'), pcm]))
        const result = await child.done
        combined.throwIfAborted()
        const output = child.collected.stdout.readFrom(0)
        if (result.exitCode !== 0 || output.lossy) throw new Error('Recognition failed')
        const { text } = JSON.parse(output.text)
        if (typeof text !== 'string') throw new Error('Invalid transcript')
        return { text: correct(text, personal), audioSeconds: pcm.byteLength / 32000, inferenceSeconds: (performance.now() - started) / 1000 }
      } catch {
        signal.throwIfAborted()
        if (timeout.aborted) throw new Error('本机 Whisper 转写超时，请缩短录音后重试')
        throw new Error('本机 Whisper 转写失败，请检查模型和运行环境，或切换到 SenseVoice')
      } finally {
        busy = false
      }
    },
  }))
}
