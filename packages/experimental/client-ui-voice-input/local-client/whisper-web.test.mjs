import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { apply } from './whisper-web/index.js'

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dictionary, correct, promptTerms } from './whisper-web/vocabulary.js'

const wav = new Uint8Array(32044)
wav.set([42, 123], 44)
const input = { audio: wav, language: 'zh' }

function install({ dataRoot = '/local speech', text = '{"text":"Markdown 文档"}', lossy = false, exitCode = 0, wait = false } = {}) {
  const spawned = []
  let route
  let provider, dispose, removed = false, terminated = false
  apply({
    connection: { fetch: { register(value) { route = value } } },
    speechController: { transcribe(request, signal) {
      assert.equal(request.providerId, provider.info.id)
      return provider.transcribe({ audio: Buffer.from(request.audioBase64, 'base64'), language: request.language }, signal)
    } },
    effect(register) { dispose = register() },
    speechToText: { register(value) { provider = value; return () => { removed = true } } },
    subprocess: {
      spawn(spec) {
        const stdin = new PassThrough()
        spawned.push({ spec, stdin })
        const done = wait ? new Promise(resolve => {
          spec.signal.addEventListener('abort', () => resolve({ exitCode: null }), { once: true })
        }) : Promise.resolve({ exitCode })
        const collected = { stdout: { readFrom: () => ({ text, lossy }) } }
        return { stdin, done, collected, terminate() { terminated = true } }
      },
    },
  }, { dataRoot })
  return { route, provider, spawned, dispose, removed: () => removed, terminated: () => terminated }
}

test('the shared plugin selects local Mandarin Whisper first without changing the base voice bundle', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  const web = read('./whisper-web/cordis.patch.yml')
  const { provider, spawned, dispose, removed } = install()
  assert.equal(provider.info.location, 'host-local')
  assert.ok(web.includes('defaultProvider: ' + provider.info.id))
  assert.match(web, /language: zh/)
  assert.ok(web.includes('autoOrder: [' + provider.info.id + ', sensevoice-local]'))
  assert.doesNotMatch(read('./cordis.patch.yml'), /whisper/i)
  assert.equal(spawned.length, 0)
  dispose()
  assert.ok(removed())
})

test('one second of PCM travels via stdin only and produces an editable transcript', async () => {
  const { provider, spawned, terminated } = install()
  const result = await provider.transcribe(input, new AbortController().signal)
  const [{ spec, stdin }] = spawned
  assert.equal(result.text, 'Markdown 文档')
  assert.equal(result.audioSeconds, 1)
  assert.ok(result.inferenceSeconds >= 0)
  assert.equal(spec.argv.at(-2), 'zh')
  assert.ok(spec.argv[0].startsWith('/local speech/'))
  assert.deepEqual(stdin.read(), Buffer.concat([Buffer.from('[]\n'), Buffer.from(wav.subarray(44))]))
  stdin.emit('error', new Error('pipe closed'))
  assert.ok(terminated())
})

test('cancellation stops the worker, rejects overlap and releases the next recording', async () => {
  const { provider, spawned } = install({ wait: true })
  const controller = new AbortController()
  const pending = provider.transcribe(input, controller.signal)
  await assert.rejects(provider.transcribe(input, controller.signal), /正在转写/)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(provider.transcribe(input, controller.signal), { name: 'AbortError' })
  const next = new AbortController()
  const again = provider.transcribe(input, next.signal)
  next.abort()
  await assert.rejects(again, { name: 'AbortError' })
  assert.equal(spawned.length, 2)
})

test('invalid, truncated or failed output never inserts a partial draft or echoes worker logs', async () => {
  for (const options of [{ text: 'not JSON' }, { text: '{"text":42}' }, { lossy: true }, { exitCode: 1 }]) {
    const { provider } = install(options)
    await assert.rejects(provider.transcribe(input, new AbortController().signal), /^Error: 本机 Whisper 转写失败/)
  }
})

test('deadline aborts the subprocess and reports a local timeout', async t => {
  const timer = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => timer.signal)
  const { provider } = install({ wait: true })
  const result = provider.transcribe(input, new AbortController().signal)
  timer.abort()
  await assert.rejects(result, /超时/)
})

test('Desktop and Web resolve the same offline worker and terminology with profile-local model paths', async () => {
  const workers = new Set()
  for (const home of ['/home/.maiko', '/home/.dsh']) {
    const dataRoot = home + '/speech-to-text'
    const { provider, spawned } = install({ dataRoot })
    await provider.transcribe(input, new AbortController().signal)
    const [{ spec }] = spawned
    const root = dataRoot + '/whisper-large-v3-turbo'
    assert.equal(spec.cwd, root)
    workers.add(spec.argv[3])
    assert.match(spec.argv[3], /\/recognize\.py$/)
    assert.deepEqual(spec.argv, [
      root + '/env/bin/python', '-I', '-B', spec.argv[3],
      root + '/model', dataRoot + '/sensevoice/models/silero/silero_vad.onnx', 'zh', '--terms',
    ])
  }
  assert.equal(workers.size, 1)
})

function fixture(t) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'maiko-whisper-'))
  const root = join(dataRoot, 'whisper-large-v3-turbo')
  mkdirSync(root)
  t.after(() => rmSync(dataRoot, { recursive: true }))
  const store = dictionary(root)
  const defaults = store.read().settings
  return { dataRoot, root, store, defaults }
}

function send(route, body, site = 'same-origin') {
  return route.fetch(new Request('http://localhost/api/maiko/voice', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-maiko-voice': '1', 'sec-fetch-site': site },
    body: JSON.stringify(body),
  }))
}

test('Web saves once, desktop gets new targets on the next recording and context never crosses requests', async t => {
  const { dataRoot } = fixture(t)
  const web = install({ dataRoot })
  const desk = install({ dataRoot, text: '{"text":"把Macron格式改成MD"}' })
  const settings = await (await send(web.route, { action: 'read' })).json()
  const update = { action: 'save', settings: { ...settings, hotwords: 'DSH\ndsh', corrections: 'Macron格式 => Markdown格式' } }
  const saved = await (await send(web.route, update)).json()
  assert.ok(saved.revision)
  const record = { action: 'transcribe', terms: ['周报'], language: 'zh', audioBase64: Buffer.from(wav).toString('base64') }
  const response = await send(desk.route, record)
  assert.equal((await response.json()).text, '把Markdown格式改成MD')
  assert.equal((await (await send(desk.route, update)).json()).error, 'conflict')
  await send(desk.route, { ...record, terms: ['会议'] })
  await send(web.route, { action: 'save', settings: { ...saved, dynamic: false } })
  await send(desk.route, record)
  await desk.provider.transcribe(input, new AbortController().signal)
  const prompts = desk.spawned.map(({ stdin }) => JSON.parse(stdin.read().toString().split('\n')[0]))
  assert.deepEqual(prompts, [['周报', 'DSH', 'Markdown格式'], ['会议', 'DSH', 'Markdown格式'], ['DSH', 'Markdown格式'], ['DSH', 'Markdown格式']])
  assert.equal(JSON.stringify(desk.spawned[0].spec).includes('周报'), false)
})

test('phrase priority, English boundaries, literal punctuation, no cascade or expansion in URLs/code', t => {
  const { store, defaults } = fixture(t)
  store.save({ ...defaults, corrections: '上成 => 生成\n上成一个 → 创建一个\nIMD => MD\nM D => MD\nC++ => C#\n飞书 => 飞书文档\n生成 => 改动' })
  const input = '上成一个，上成。IMD和imD、SIMD、IMD2、M   D、C++、飞书文档、飞书。https://x/IMD，\x60IMD\x60'
  assert.equal(correct(input, store.read()), '创建一个，生成。MD和MD、SIMD、IMD2、MD、C#、飞书文档、飞书文档。https://x/IMD，\x60IMD\x60')
  assert.equal(correct('Macron mark', store.read()), 'Macron mark')
})

test('malformed or conflicting edits never replace an existing dictionary', t => {
  const { root, store, defaults } = fixture(t)
  for (const corrections of ['x', 'X=>', 'a=>b=>c', 'x=>y\nX=>z']) assert.throws(() => store.save({ ...defaults, corrections }))
  assert.throws(() => store.save({ ...defaults, hotwords: '../abc' }), /term/)
  assert.throws(() => store.save({ ...defaults, hotwords: Array.from({ length: 101 }, (_, i) => 'a' + i).join('\n') }), /limit/)
  assert.deepEqual(store.read().settings, defaults)
  writeFileSync(join(root, 'personal-dictionary.json'), '{')
  assert.throws(() => store.save(defaults), /Unreadable/)
  assert.throws(() => store.read(), /Unreadable/)
})

test('the prompt stays bounded and a disabled dynamic switch keeps only personal vocabulary', t => {
  const { store, defaults } = fixture(t)
  const words = Array.from({ length: 50 }, (_, i) => 'project1234' + i)
  const settings = store.save({ ...defaults, hotwords: words.join('\n') })
  const terms = promptTerms(store.read(), ['周报'])
  assert.equal(terms[0], '周报')
  assert.ok(terms.length <= 16 && terms.join('').length <= 96)
  store.save({ ...settings, dynamic: false, hotwords: '' })
  assert.deepEqual(promptTerms(store.read(), ['周报']), [])
})

test('cross-site writes and oversized or non-term context are rejected before starting Whisper', async t => {
  const { dataRoot, defaults } = fixture(t)
  const { route, spawned } = install({ dataRoot })
  assert.equal((await send(route, { action: 'save', settings: defaults }, 'cross-site')).status, 400)
  for (const terms of [Array(9).fill('AI'), ['../file'], ['\n'], [1]]) {
    assert.equal((await send(route, { action: 'transcribe', terms, language: 'zh', audioBase64: '' })).status, 400)
  }
  assert.equal(spawned.length, 0)
})

test('contextual recognition failures retain a readable error without leaking raw worker output', async t => {
  const { dataRoot } = fixture(t)
  const { route } = install({ dataRoot, text: 'private error' })
  const response = await send(route, { action: 'transcribe', terms: ['MAIKO'], audioBase64: 'AAAA', language: 'zh' })
  assert.equal(response.status, 400)
  const { error } = await response.json()
  assert.match(error, /本机 Whisper 转写失败/)
  assert.doesNotMatch(error, /private error/)
})
