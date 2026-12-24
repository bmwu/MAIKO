/** Personal terms stay beside the local model. Context exists only for this request. */
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

class Invalid extends Error {}
const clean = text => text.trim().replace(/[ \t]+/g, ' ')
const key = text => clean(text).toLowerCase()
const printable = text => typeof text === 'string' && text.length <= 64 && !/[\p{Cc}\p{Cf}]/u.test(text)
const term = text => printable(text) && text.length <= 20 && /^[\p{L}\p{N}][\p{L}\p{N} .+#_-]*$/u.test(text)

function parse({ dynamic, hotwords, corrections, revision }) {
  if (typeof dynamic !== 'boolean' || typeof revision !== 'string' || typeof hotwords !== 'string'
    || typeof corrections !== 'string' || hotwords.length + corrections.length > 16000) throw new Invalid('invalid')
  const words = new Map(), rules = new Map()
  for (const line of hotwords.split('\n')) {
    const word = clean(line)
    if (!word) continue
    if (!term(word)) throw new Invalid('term')
    if (!words.has(key(word))) words.set(key(word), word)
    if (words.size > 100) throw new Invalid('limit')
  }
  for (const line of corrections.split('\n')) {
    if (!line.trim()) continue
    const [source, target, extra] = line.split(/=>|→/).map(clean)
    if (!source || !target || extra !== undefined || !printable(source) || !printable(target)) throw new Invalid('rule')
    if (rules.has(key(source))) throw new Invalid('duplicate')
    rules.set(key(source), { source, target })
    if (rules.size > 100) throw new Invalid('limit')
  }
  return { settings: { dynamic, hotwords, corrections, revision }, rules, words: [...words.values()] }
}

export function dictionary(root) {
  const path = join(root, 'personal-dictionary.json')
  function read() {
    try { return parse(JSON.parse(readFileSync(path, 'utf8'))) } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Unreadable dictionary')
      return parse({ dynamic: true, hotwords: '', corrections: '', revision: '' })
    }
  }
  function save(value) {
    const { settings } = parse(value)
    const next = { ...settings, revision: randomUUID() }
    // Web and desktop share one file. Lock before comparing revisions.
    const temporary = path + '.pending'
    try { writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 }) } catch (error) {
      if (error.code === 'EEXIST') throw new Invalid('conflict')
      throw error
    }
    try {
      if (settings.revision !== read().settings.revision) throw new Invalid('conflict')
      renameSync(temporary, path)
      return next
    } catch (error) {
      unlinkSync(temporary)
      throw error
    }
  }
  return { read, save }
}

export function promptTerms({ settings, words, rules }, context) {
  const seen = new Set(), terms = []
  let remaining = 96
  const targets = [...rules.values()].map(rule => rule.target)
  for (const word of [...(settings.dynamic ? context : []), ...words, ...targets]) {
    if (!term(word) || seen.has(key(word)) || word.length > remaining) continue
    terms.push(word)
    seen.add(key(word))
    remaining -= word.length
    if (terms.length === 16) break
  }
  return terms
}

function literal(text) {
  const pattern = text.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&').replaceAll(' ', '[ \\t]+')
  return (/^\w/.test(text) ? '(?<![a-zA-Z0-9_])' : '') + pattern + (/\w$/.test(text) ? '(?![a-zA-Z0-9_])' : '')
}

export function correct(text, { rules }) {
  if (!rules.size) return text
  // One pass over the original text. Shield URLs, inline code and already expanded phrases.
  const entries = new Set([...rules.values()].flatMap(({ source, target }) => [source, target]))
  const pattern = [...entries].sort((a, b) => b.length - a.length).map(literal).join('|')
  const matcher = new RegExp('(https?://[^\\s，。！？]+|\\x60[^\\x60\\n]*\\x60)|' + pattern, 'gi')
  return text.replace(matcher, (match, protectedText) => protectedText ?? rules.get(key(match))?.target ?? match)
}

export function voiceRoute(ctx, store, transcribe) {
  return ctx.connection.fetch.register({
    path: '/api/maiko/voice', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'Cache-Control': 'no-store' }
      try {
        if (request.headers.get('content-type') !== 'application/json' || request.headers.get('x-maiko-voice') !== '1'
          || ![null, 'same-origin'].includes(request.headers.get('sec-fetch-site'))) throw new Invalid('invalid')
        const body = await request.text()
        if (body.length > 5600000) throw new Invalid('invalid')
        const { action, settings, terms, audioBase64, language } = JSON.parse(body)
        if (action === 'read') return Response.json(store.read().settings, { headers })
        if (action === 'save') return Response.json(store.save(settings), { headers })
        if (action !== 'transcribe' || !Array.isArray(terms) || terms.length > 8 || !terms.every(term)
          || typeof audioBase64 !== 'string' || typeof language !== 'string') throw new Invalid('invalid')
        try {
          return Response.json(await transcribe({ audioBase64, language }, terms, request.signal), { headers })
        } catch (error) {
          const reason = error instanceof Error ? error.message : ''
          // Never expose raw transport errors, paths or the contents of a failed recording.
          return Response.json({ error: /^(?:本机 Whisper 转写|Whisper 正在转写)/.test(reason)
            ? reason : '本机 Whisper 转写失败，请检查语音插件或缩短录音后重试' }, { status: 400, headers })
        }
      } catch (error) {
        return Response.json({ error: error instanceof Invalid ? error.message : 'unavailable' }, { status: 400, headers })
      }
    },
  })
}
