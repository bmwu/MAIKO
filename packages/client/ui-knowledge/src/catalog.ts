/** Host-side bounded Knowledge metadata derivation over the selected Session workspace. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { parseDocument } from 'yaml'
import {
  knowledgeImageUrl, KNOWLEDGE_CATALOG_PATH, KNOWLEDGE_IMAGE_PATH,
  type KnowledgeCatalogSnapshot, type KnowledgeImageEntry, type KnowledgeTagEntry,
} from './catalog-types.ts'

/** Deployment bounds for one on-demand catalog scan. */
export interface KnowledgeCatalogLimits {
  readonly maxEntries: number
  readonly maxMarkdownFiles: number
  readonly maxFileBytes: number
  readonly maxTotalBytes: number
  readonly maxImages: number
  readonly maxImageBytes: number
  readonly concurrency: number
}

const DEFAULT_LIMITS: KnowledgeCatalogLimits = {
  maxEntries: 20_000,
  maxMarkdownFiles: 5_000,
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxImages: 2_000,
  maxImageBytes: 10 * 1024 * 1024,
  concurrency: 8,
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage'])
const TAG_RUN = /(^|\s)#([\p{L}\p{N}\p{M}_\-/]+)/gu
const FENCE = /^ {0,3}(`{3,}|~{3,})/u
const IMAGE_REFERENCE = new RegExp(
  String.raw`!\[[^\]]*\]\(\s*(?:<([^>]+)>|((?:[^()\s]|\([^()\s]*\))+))`
    + String.raw`(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]`,
  'gu',
)
const IMAGE_CONTENT_TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml',
} as const
type ImageExtension = keyof typeof IMAGE_CONTENT_TYPES
const IMAGE_BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
}
const IMAGE_NO_STORE = { ...IMAGE_BASE_HEADERS, 'Cache-Control': 'private, no-store' }
const IMAGE_VERSIONED = { ...IMAGE_BASE_HEADERS, 'Cache-Control': 'private, max-age=31536000, immutable' }

interface MarkdownFile {
  readonly path: string
  readonly target: FsTarget
  readonly size: number | undefined
}

interface ImageFile {
  readonly path: string
  readonly name: string
  readonly size: number | undefined
  readonly version: string | undefined
}

function normalizeTag(value: string): string {
  return value.trim().replace(/^#+/u, '').trim().replace(/\s+/gu, '-').normalize('NFC').toLowerCase()
}

function trimInlineTag(run: string): string {
  if (run.startsWith('/')) return ''
  const doubled = run.indexOf('//')
  if (doubled >= 0) run = run.slice(0, doubled)
  run = run.replace(/\/+$/u, '')
  return run !== '' && !/^\p{Nd}+$/u.test(run) ? run : ''
}

function frontmatter(text: string): { readonly header: string | undefined; readonly body: string } {
  const opening = /^---\r?\n/u.exec(text)
  if (opening === null) return { header: undefined, body: text }
  const rest = text.slice(opening[0].length)
  const closing = /\r?\n---(?:\r?\n|$)/u.exec(rest)
  if (closing === null) return { header: undefined, body: text }
  return {
    header: rest.slice(0, closing.index),
    body: rest.slice(closing.index + closing[0].length),
  }
}

function frontmatterTags(header: string | undefined): string[] {
  if (header === undefined) return []
  const document = parseDocument(header, { prettyErrors: false, uniqueKeys: false })
  if (document.errors.length > 0) return []
  const value: unknown = document.toJS()
  if (typeof value !== 'object' || value === null || !('tags' in value)) return []
  const tags: unknown = (value as { readonly tags?: unknown }).tags
  if (Array.isArray(tags)) return tags.filter((tag): tag is string => typeof tag === 'string')
  return typeof tags === 'string' ? tags.split(/[,\s]+/u) : []
}

/** Replace code, HTML and wiki-link spans so their `#` characters cannot become tags. */
function visibleMarkdown(body: string): string {
  let fence: { readonly marker: string; readonly length: number } | undefined
  const lines = body.split(/(?<=\n)/u)
  return lines.map((line) => {
    const marker = FENCE.exec(line)
    if (marker !== null) {
      const run = marker[0].trimStart()
      if (fence === undefined) fence = { marker: run.charAt(0), length: run.length }
      else if (run[0] === fence.marker && run.length >= fence.length) fence = undefined
      return ' '.repeat(line.length)
    }
    if (fence !== undefined || /^(?: {4}|\t)/u.test(line)) return ' '.repeat(line.length)
    const chars = line.split('')
    const hide = (pattern: RegExp, fill = ' '): void => {
      for (const match of line.matchAll(pattern)) {
        const start = match.index
        for (let index = start; index < start + match[0].length; index += 1) chars[index] = fill
      }
    }
    hide(/(`+)(?:[^`]|`(?!\1))*?\1/gu)
    hide(/!?\[\[[^\]]*\]\]/gu)
    hide(/<[^>]*>/gu, 'x')
    hide(/\\#[\p{L}\p{N}\p{M}_\-/]*/gu)
    return chars.join('')
  }).join('')
}

function imageExtension(name: string): ImageExtension | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  const extension = name.slice(dot).toLowerCase()
  return Object.hasOwn(IMAGE_CONTENT_TYPES, extension) ? extension as ImageExtension : undefined
}

function withoutFencedCode(body: string): string {
  let fence: { readonly marker: string; readonly length: number } | undefined
  return body.split(/(?<=\n)/u).map((line) => {
    const marker = FENCE.exec(line)
    if (marker !== null) {
      const run = marker[0].trimStart()
      if (fence === undefined) fence = { marker: run.charAt(0), length: run.length }
      else if (run[0] === fence.marker && run.length >= fence.length) fence = undefined
      return ' '.repeat(line.length)
    }
    return fence === undefined ? line : ' '.repeat(line.length)
  }).join('')
}

function localImageName(reference: string): string {
  const trimmed = reference.trim().replaceAll('\\', '/')
  if (trimmed === '' || /^(?:https?:)?\/\//iu.test(trimmed)) return ''
  let candidate = trimmed
  try {
    const base = new URL('https://knowledge.invalid/')
    const parsed = new URL(trimmed, base)
    if (parsed.origin !== base.origin) return ''
    candidate = parsed.searchParams.get('name') ?? decodeURIComponent(parsed.pathname)
  } catch {
    // Keep the literal path when URL parsing or percent decoding fails.
  }
  const name = candidate.split('/').filter(Boolean).at(-1)?.trim() ?? ''
  return imageExtension(name) === undefined ? '' : name
}

/**
 * Extract normalized, document-unique tags using Hylo-compatible frontmatter and inline rules.
 * @param text Markdown source to inspect.
 * @returns Tags in first-seen order after normalization and de-duplication.
 */
export function extractKnowledgeTags(text: string): string[] {
  const { header, body } = frontmatter(text)
  const tags = frontmatterTags(header)
  for (const match of visibleMarkdown(body).matchAll(TAG_RUN)) {
    const inline = trimInlineTag(match[0].slice(match[0].lastIndexOf('#') + 1))
    if (inline !== '') tags.push(inline)
  }
  return [...new Set(tags.map(normalizeTag).filter(tag => tag !== ''))]
}

/**
 * Extract document-unique local image basenames using Hylo's Markdown and wiki-embed forms.
 * @param text Markdown source to inspect.
 * @returns Image basenames in document order, excluding remote and fenced-code references.
 */
export function extractKnowledgeImageNames(text: string): string[] {
  const { body } = frontmatter(text)
  const names: string[] = []
  for (const match of withoutFencedCode(body).matchAll(IMAGE_REFERENCE)) {
    const name = localImageName(String(match[1] ?? match[2] ?? match[3]))
    if (name !== '') names.push(name)
  }
  return [...new Set(names)]
}

function skippedDirectory(name: string): boolean {
  return name.startsWith('.') || SKIPPED_DIRECTORIES.has(name)
}

/**
 * Derive a deterministic, bounded tag catalog from a Workspace root.
 * @param ctx Host context exposing the shared filesystem service.
 * @param workspaceRoot Session-scoped Workspace root resolved by DSH.
 * @param signal Cancellation signal for traversal and reads.
 * @param limits Resource bounds for the on-demand scan.
 * @returns Deterministic tag catalog plus completeness metadata.
 */
export async function scanKnowledgeCatalog(
  ctx: Pick<Context, 'fs'>,
  workspaceRoot: string,
  signal: AbortSignal,
  limits: KnowledgeCatalogLimits = DEFAULT_LIMITS,
): Promise<KnowledgeCatalogSnapshot> {
  signal.throwIfAborted()
  const root = await ctx.fs.resolve(workspaceRoot, { signal })
  const directories: Array<{ readonly path: string; readonly target: FsTarget }> = [{ path: '', target: root }]
  const markdown: MarkdownFile[] = []
  const imageFiles: ImageFile[] = []
  let entries = 0
  let skippedFiles = 0
  let skippedImages = 0
  let incomplete = false
  for (const directory of directories) {
    signal.throwIfAborted()
    let children
    try {
      children = await ctx.fs.listDir(directory.target, signal)
    } catch (_error) {
      incomplete = true
      continue
    }
    for (const child of children) {
      if (entries >= limits.maxEntries) { incomplete = true; break }
      entries += 1
      const path = directory.path === '' ? child.name : `${directory.path}/${child.name}`
      if (child.type === 'directory') {
        if (!skippedDirectory(child.name)) directories.push({ path, target: child.target })
      } else if (child.type === 'file' && /\.(?:md|markdown)$/iu.test(child.name)) {
        if (markdown.length >= limits.maxMarkdownFiles) { incomplete = true; skippedFiles += 1 }
        else markdown.push({ path, target: child.target, size: child.size })
      } else if (child.type === 'file' && imageExtension(child.name) !== undefined) {
        if (imageFiles.length >= limits.maxImages || (child.size !== undefined && child.size > limits.maxImageBytes)) {
          incomplete = true
          skippedImages += 1
        } else {
          imageFiles.push({ path, name: child.name, size: child.size, version: child.version })
        }
      }
    }
    if (entries >= limits.maxEntries) break
  }

  markdown.sort((left, right) => left.path.localeCompare(right.path))
  const admitted: MarkdownFile[] = []
  let totalBytes = 0
  for (const file of markdown) {
    const budget = file.size ?? limits.maxFileBytes
    if (budget > limits.maxFileBytes || totalBytes + budget > limits.maxTotalBytes) {
      skippedFiles += 1
      incomplete = true
      continue
    }
    totalBytes += budget
    admitted.push(file)
  }

  const pathsByTag = new Map<string, string[]>()
  const documentsByImage = new Map<string, string[]>()
  const queue = admitted.values()
  const worker = async (): Promise<void> => {
    for (;;) {
      const item = queue.next()
      if (item.done) return
      const file = item.value
      signal.throwIfAborted()
      try {
        const bytes = await ctx.fs.readBytes(file.target, signal, limits.maxFileBytes)
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        for (const tag of extractKnowledgeTags(text)) {
          const paths = pathsByTag.get(tag) ?? []
          paths.push(file.path)
          pathsByTag.set(tag, paths)
        }
        for (const name of extractKnowledgeImageNames(text)) {
          const paths = documentsByImage.get(name) ?? []
          paths.push(file.path)
          documentsByImage.set(name, paths)
        }
      } catch (_error) {
        signal.throwIfAborted()
        skippedFiles += 1
        incomplete = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limits.concurrency, admitted.length) }, worker))
  const tags: KnowledgeTagEntry[] = [...pathsByTag].map(([tag, paths]) => ({
    tag, count: paths.length, paths: paths.toSorted((left, right) => left.localeCompare(right)),
  }))
    .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag))
  const images: KnowledgeImageEntry[] = imageFiles
    .toSorted((left, right) => left.path.localeCompare(right.path))
    .map(image => ({
      path: image.path,
      name: image.name,
      ...(image.size === undefined ? {} : { bytes: image.size }),
      ...(image.version === undefined ? {} : { version: image.version }),
      linkedDocuments: documentsByImage.get(image.name)?.toSorted((left, right) => left.localeCompare(right)) ?? [],
    }))
  return { tags, images, markdownFiles: admitted.length, skippedFiles, skippedImages, incomplete }
}

/**
 * Answer one authenticated Session-scoped Knowledge catalog request.
 * @param ctx Host context exposing Connection, Workspace files, and filesystem services.
 * @param request Authenticated request registered through Connection.
 * @returns JSON catalog or a bounded public error response.
 */
export async function handleKnowledgeCatalog(ctx: Context, request: Request): Promise<Response> {
  const sessionId = new URL(request.url).searchParams.get('sessionId')
  if (sessionId === null || sessionId === '') return new Response('Missing Session id.', { status: 400 })
  try {
    const scope = await ctx.workspaceFiles.scopeOf(sessionId as SessionId, request.signal)
    if (scope === undefined) return new Response('Session workspace unavailable.', { status: 404 })
    const snapshot = await scanKnowledgeCatalog(ctx, scope.workspaceRoot, request.signal)
    return Response.json(snapshot, { headers: { 'cache-control': 'no-store' } })
  } catch (_error) {
    request.signal.throwIfAborted()
    return new Response('Knowledge catalog unavailable.', { status: 500 })
  }
}

function safeImagePath(path: string): boolean {
  return path !== '' && !path.startsWith('/') && !path.includes('\\') && !path.includes('\0')
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/**
 * Serve one catalogued Workspace image through the authenticated Connection boundary.
 * @param ctx Host context exposing Workspace files and the shared filesystem service.
 * @param request Authenticated GET or HEAD request carrying a Session and relative path.
 * @param maxBytes Inclusive complete-image read cap.
 * @returns Versioned image response, redirect, or a bounded public error response.
 */
export async function handleKnowledgeImage(
  ctx: Context,
  request: Request,
  maxBytes = DEFAULT_LIMITS.maxImageBytes,
): Promise<Response> {
  const fail = (status: number, message: string): Response =>
    new Response(request.method === 'HEAD' ? null : message, { status, headers: IMAGE_NO_STORE })
  const parameters = new URL(request.url).searchParams
  const sessionId = parameters.get('sessionId')
  const path = parameters.get('path')
  const extension = path === null ? undefined : imageExtension(path)
  if (sessionId === null || sessionId === '' || path === null || extension === undefined || !safeImagePath(path)) {
    return fail(400, 'Invalid Knowledge image address.')
  }
  try {
    const scope = await ctx.workspaceFiles.scopeOf(sessionId as SessionId, request.signal)
    if (scope === undefined) return fail(404, 'Session workspace unavailable.')
    const target = await ctx.fs.resolve(path, { cwd: scope.workspaceRoot, signal: request.signal })
    const info = await ctx.fs.stat(target, request.signal)
    if (info === undefined) return fail(404, 'Image unavailable.')
    if (info.type !== 'file') return fail(403, 'Image is not a regular file.')
    if (info.size !== undefined && info.size > maxBytes) return fail(413, 'Image exceeds byte limit.')
    if (parameters.get('v') !== info.version) {
      return new Response(null, {
        status: 302,
        headers: { ...IMAGE_NO_STORE, Location: knowledgeImageUrl(sessionId as SessionId, path, info.version) },
      })
    }
    const headers: Record<string, string> = { ...IMAGE_VERSIONED, 'Content-Type': IMAGE_CONTENT_TYPES[extension] }
    if (request.method === 'HEAD') {
      if (info.size !== undefined) headers['Content-Length'] = String(info.size)
      return new Response(null, { headers })
    }
    const bytes = await ctx.fs.readBytes(target, request.signal, maxBytes)
    headers['Content-Length'] = String(bytes.byteLength)
    return new Response(bytes.slice(), { headers })
  } catch (error: unknown) {
    request.signal.throwIfAborted()
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined
    if (code !== undefined) {
      const status: Readonly<Record<string, number>> = {
        FS_NOT_FOUND: 404,
        FS_NOT_REGULAR_FILE: 403,
        FS_PERMISSION_DENIED: 403,
        FS_SANDBOX_DENIED: 403,
        FS_TOO_LARGE: 413,
        FS_ABORTED: 499,
      }
      return fail(status[code] ?? 500, 'Knowledge image unavailable.')
    }
    return fail(500, 'Knowledge image unavailable.')
  }
}

/**
 * Register the catalog route inside Connection's authentication fence.
 * @param ctx Host context that owns the route lifecycle.
 */
export function registerKnowledgeCatalog(ctx: Context): void {
  ctx.effect(() => ctx.connection.fetch.register({
    path: KNOWLEDGE_CATALOG_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: request => handleKnowledgeCatalog(ctx, request),
  }), 'ui-knowledge: catalog route')
  ctx.effect(() => ctx.connection.fetch.register({
    path: KNOWLEDGE_IMAGE_PATH,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: request => handleKnowledgeImage(ctx, request),
  }), 'ui-knowledge: image route')
}
