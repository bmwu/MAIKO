/** Hylo-aligned tag extraction, bounded Workspace scanning and authenticated route ownership. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as KnowledgeHost from '../src/index.ts'
import {
  extractKnowledgeImageNames, extractKnowledgeTags, handleKnowledgeCatalog, handleKnowledgeImage,
  scanKnowledgeCatalog, type KnowledgeCatalogLimits,
} from '../src/catalog.ts'

const cleanups: Array<() => Promise<unknown>> = []

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
  vi.restoreAllMocks()
})

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'maiko-knowledge-catalog-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'notes'), { recursive: true })
  await mkdir(join(root, 'assets'), { recursive: true })
  await mkdir(join(root, 'other'), { recursive: true })
  await mkdir(join(root, 'folder.png'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'noise'), { recursive: true })
  await mkdir(join(root, '.secret'), { recursive: true })
  await writeFile(join(root, 'a.md'), [
    '---', 'tags: [AI, "indie dev"]', '---', '# Heading', '#new #AI', '',
    '`#inline-code` [[#wiki]] <span>#html</span> \\#escaped',
    '![shot](assets/a.png) ![[b.svg]]', '```md', '![hidden](ignored.gif)', '```', '',
  ].join('\n'))
  await writeFile(join(root, 'notes', 'b.markdown'), [
    '---', 'tags: reading, 项目/MAIKO', '---', '#new #2024 #a//b #trail/',
    '![duplicate](../other/a.png) ![[a.png]] ![remote](https://example.com/remote.png)', '',
  ].join('\n'))
  await writeFile(join(root, 'assets', 'a.png'), Uint8Array.of(1, 2, 3))
  await writeFile(join(root, 'assets', 'b.svg'), '<svg/>')
  await writeFile(join(root, 'other', 'a.png'), Uint8Array.of(4, 5))
  await writeFile(join(root, 'notes', 'plain.txt'), '#not-indexed')
  await writeFile(join(root, 'node_modules', 'noise', 'ignored.md'), '#dependency')
  await writeFile(join(root, '.secret', 'ignored.md'), '#secret')
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(LocalFileSystem, { cwd: root })
  return { ctx, root }
}

describe('Knowledge tag grammar', () => {
  it('normalizes frontmatter and inline tags while excluding Markdown syntax ranges', () => {
    expect(extractKnowledgeTags([
      '---', 'tags:', '  - "#Reading"', '  - Indie Dev', '  - 42', '---',
      '#body #读书 #2024 #a//b #trail/ #/leading /#not-a-tag C#',
      '    #indented', '~~~md', '#fenced', '```', '#still-fenced', '~~~',
      '`#code` [[#wiki]] <i>#html</i> \\#escaped',
    ].join('\n'))).toEqual(['reading', 'indie-dev', 'body', '读书', 'a', 'trail'])
  })

  it('contains absent, malformed and non-string frontmatter without hiding body tags', () => {
    expect(extractKnowledgeTags('#plain')).toEqual(['plain'])
    expect(extractKnowledgeTags('---\ntags: [unterminated\n---\n#body')).toEqual(['body'])
    expect(extractKnowledgeTags('---\ntags: 42\n---\n#body')).toEqual(['body'])
    expect(extractKnowledgeTags('---\ntitle: x\n---\n#body')).toEqual(['body'])
    expect(extractKnowledgeTags('---\ntags: a\nno close\n#body')).toEqual(['body'])
  })
})

describe('Knowledge image-reference grammar', () => {
  it('matches Hylo local Markdown and wiki embeds while excluding remote, non-image, frontmatter and fenced refs', () => {
    expect(extractKnowledgeImageNames([
      '---', 'image: front.png', '---',
      '![one](media/a.png "title") ![angle](<media/b%20x.webp>) ![[c.svg|cover]]',
      '![query](/api/images/serve?name=d.avif) ![[c.svg]]',
      '![remote](https://example.com/e.png) ![protocol](//example.com/f.gif) ![text](notes/readme.md)',
      '![scheme](data:image/png;base64,x) ![root](/) ![noext](plain) ![[   ]]',
      '~~~md', '![hidden](hidden.png)', '```', '![still-hidden](also-hidden.png)', '~~~',
    ].join('\n'))).toEqual(['a.png', 'b x.webp', 'c.svg', 'd.avif'])
  })
})

describe('Knowledge catalog scan', () => {
  it('walks real documents and images, skips dependency and hidden trees, and derives Hylo-style links', async () => {
    const { ctx, root } = await workspace()
    const snapshot = await scanKnowledgeCatalog(ctx, root, new AbortController().signal)
    expect(snapshot).toMatchObject({
      tags: [
        { tag: 'new', count: 2, paths: ['a.md', 'notes/b.markdown'] },
        { tag: 'a', count: 1, paths: ['notes/b.markdown'] },
        { tag: 'ai', count: 1, paths: ['a.md'] },
        { tag: 'indie-dev', count: 1, paths: ['a.md'] },
        { tag: 'reading', count: 1, paths: ['notes/b.markdown'] },
        { tag: 'trail', count: 1, paths: ['notes/b.markdown'] },
        { tag: '项目/maiko', count: 1, paths: ['notes/b.markdown'] },
      ],
      images: [
        { path: 'assets/a.png', name: 'a.png', bytes: 3, linkedDocuments: ['a.md', 'notes/b.markdown'] },
        { path: 'assets/b.svg', name: 'b.svg', bytes: 6, linkedDocuments: ['a.md'] },
        { path: 'other/a.png', name: 'a.png', bytes: 2, linkedDocuments: ['a.md', 'notes/b.markdown'] },
      ],
      markdownFiles: 2, skippedFiles: 0, skippedImages: 0, incomplete: false,
    })
    expect(snapshot.images.every(image => image.version !== undefined)).toBe(true)
  })

  it('reports entry, file, byte, read and directory limits without serving a partial result as complete', async () => {
    const { ctx, root } = await workspace()
    const base: KnowledgeCatalogLimits = {
      maxEntries: 100, maxMarkdownFiles: 1, maxFileBytes: 1024, maxTotalBytes: 1024,
      maxImages: 10, maxImageBytes: 1024, concurrency: 2,
    }
    const fileLimited = await scanKnowledgeCatalog(ctx, root, new AbortController().signal, base)
    expect(fileLimited).toMatchObject({ markdownFiles: 1, skippedFiles: 1, incomplete: true })

    const imageLimited = await scanKnowledgeCatalog(ctx, root, new AbortController().signal, {
      ...base, maxMarkdownFiles: 10, maxImages: 1, maxImageBytes: 2,
    })
    expect(imageLimited).toMatchObject({ images: [{ path: 'other/a.png' }], skippedImages: 2, incomplete: true })

    const byteLimited = await scanKnowledgeCatalog(ctx, root, new AbortController().signal, {
      ...base, maxMarkdownFiles: 10, maxTotalBytes: 1,
    })
    expect(byteLimited).toMatchObject({ markdownFiles: 0, skippedFiles: 2, incomplete: true })

    const entryLimited = await scanKnowledgeCatalog(ctx, root, new AbortController().signal, {
      ...base, maxEntries: 1, maxMarkdownFiles: 10,
    })
    expect(entryLimited.incomplete).toBe(true)

    const read = vi.spyOn(ctx.fs, 'readBytes').mockRejectedValueOnce(new Error('unreadable'))
    const unreadable = await scanKnowledgeCatalog(ctx, root, new AbortController().signal, {
      ...base, maxMarkdownFiles: 10, maxTotalBytes: 4096,
    })
    expect(unreadable).toMatchObject({ markdownFiles: 2, skippedFiles: 1, incomplete: true })
    read.mockRestore()

    const list = vi.spyOn(ctx.fs, 'listDir').mockRejectedValueOnce(new Error('unlistable'))
    expect(await scanKnowledgeCatalog(ctx, root, new AbortController().signal, base))
      .toMatchObject({ markdownFiles: 0, incomplete: true })
    list.mockRestore()

    const fakeTarget = (name: string) => ({ targetKey: name, displayPath: name }) as never
    const fake = { fs: {
      resolve: vi.fn(async () => fakeTarget('root')),
      listDir: vi.fn(async () => [
        { name: 'z.md', type: 'file', target: fakeTarget('z') },
        { name: 'a.md', type: 'file', target: fakeTarget('a') },
        { name: 'raw.png', type: 'file', target: fakeTarget('raw') },
      ]),
      readBytes: vi.fn(async (target: { displayPath: string }) => new TextEncoder().encode(`#${target.displayPath}`)),
    } } as never
    expect(await scanKnowledgeCatalog(fake, '/workspace', new AbortController().signal, {
      ...base, maxMarkdownFiles: 10, maxTotalBytes: 4096,
    })).toMatchObject({
      tags: [{ tag: 'a', count: 1, paths: ['a.md'] }, { tag: 'z', count: 1, paths: ['z.md'] }],
      images: [{ path: 'raw.png', name: 'raw.png', linkedDocuments: [] }],
      markdownFiles: 2,
    })

    await expect(scanKnowledgeCatalog(ctx, root, AbortSignal.abort(new Error('stop')), base)).rejects.toThrow('stop')
  })
})

describe('Knowledge catalog route', () => {
  it('registers authenticated routes and serves only a resolved Session workspace', async () => {
    const { ctx, root } = await workspace()
    type CatalogRoute = { readonly path: string; readonly fetch: (request: Request) => Promise<Response> }
    const routes = new Map<string, CatalogRoute>()
    ctx.provide('connection', { fetch: { register: vi.fn((value: CatalogRoute) => {
      routes.set(value.path, value); return () => { routes.delete(value.path) }
    }) } } as never)
    ctx.provide('workspaceFiles', {
      scopeOf: vi.fn(async (id: string) => id === 'owner' ? { sessionId: id, workspaceRoot: root } : undefined),
    } as never)
    const fiber = ctx.plugin(KnowledgeHost)
    await fiber.await()
    expect([...routes.keys()]).toEqual(['/api/knowledge.catalog', '/api/knowledge.image'])
    const route = routes.get('/api/knowledge.catalog')!
    const response = await route.fetch(new Request('http://localhost/api/knowledge.catalog?sessionId=owner'))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect((await response.json() as { markdownFiles: number }).markdownFiles).toBe(2)
    expect((await route.fetch(new Request('http://localhost/api/knowledge.catalog'))).status).toBe(400)
    expect((await route.fetch(new Request('http://localhost/api/knowledge.catalog?sessionId=other'))).status).toBe(404)

    const imageRoute = routes.get('/api/knowledge.image')!
    const unversioned = await imageRoute.fetch(new Request(
      'http://localhost/api/knowledge.image?sessionId=owner&path=assets%2Fa.png',
    ))
    expect(unversioned.status).toBe(302)
    expect(unversioned.headers.get('cache-control')).toBe('private, no-store')
    const versionedURL = new URL(unversioned.headers.get('location')!, 'http://localhost/')
    const image = await imageRoute.fetch(new Request(versionedURL))
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('cache-control')).toContain('immutable')
    expect(image.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([1, 2, 3])
    const head = await imageRoute.fetch(new Request(versionedURL, { method: 'HEAD' }))
    expect(head.headers.get('content-length')).toBe('3')
    expect(await head.text()).toBe('')
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image'))).status).toBe(400)
    const invalidHead = await imageRoute.fetch(new Request('http://localhost/api/knowledge.image', { method: 'HEAD' }))
    expect(invalidHead.status).toBe(400)
    expect(await invalidHead.text()).toBe('')
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=owner&path=..%2Fa.png'))).status).toBe(400)
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=owner&path=a.txt'))).status).toBe(400)
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=owner&path=plain'))).status).toBe(400)
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=other&path=a.png'))).status).toBe(404)
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=owner&path=missing.png'))).status).toBe(404)
    expect((await imageRoute.fetch(new Request('http://localhost/api/knowledge.image?sessionId=owner&path=folder.png'))).status).toBe(403)
    expect((await handleKnowledgeImage(ctx, new Request(versionedURL), 2)).status).toBe(413)

    const noSize = {
      workspaceFiles: { scopeOf: vi.fn(async () => ({ sessionId: 'owner', workspaceRoot: root })) },
      fs: {
        resolve: vi.fn(async () => ({ targetKey: 'target', displayPath: 'target' })),
        stat: vi.fn(async () => ({ type: 'file', version: 'v-no-size' })),
        readBytes: vi.fn(async () => Uint8Array.of(9)),
      },
    } as unknown as Context
    const noSizeURL = 'http://localhost/api/knowledge.image?sessionId=owner&path=a.png&v=v-no-size'
    const noSizeHead = await handleKnowledgeImage(noSize, new Request(noSizeURL, { method: 'HEAD' }))
    expect(noSizeHead.status).toBe(200)
    expect(noSizeHead.headers.get('content-length')).toBeNull()
    expect([...new Uint8Array(await (await handleKnowledgeImage(noSize, new Request(noSizeURL))).arrayBuffer())]).toEqual([9])
    await fiber.dispose()
    expect(routes.size).toBe(0)
  })

  it('contains Host failures and preserves request cancellation', async () => {
    const ctx = {
      workspaceFiles: { scopeOf: vi.fn().mockRejectedValue(new Error('/private/workspace')) },
    } as unknown as Context
    const failed = await handleKnowledgeCatalog(ctx, new Request('http://localhost/api/knowledge.catalog?sessionId=owner'))
    expect(failed.status).toBe(500)
    expect(await failed.text()).not.toContain('/private/workspace')
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(handleKnowledgeCatalog(ctx, new Request('http://localhost/api/knowledge.catalog?sessionId=owner', {
      signal: controller.signal,
    }))).rejects.toThrow('cancelled')

    const imageFailed = await handleKnowledgeImage(ctx, new Request(
      'http://localhost/api/knowledge.image?sessionId=owner&path=a.png',
    ))
    expect(imageFailed.status).toBe(500)
    expect(await imageFailed.text()).not.toContain('/private/workspace')
    await expect(handleKnowledgeImage(ctx, new Request(
      'http://localhost/api/knowledge.image?sessionId=owner&path=a.png', { signal: controller.signal },
    ))).rejects.toThrow('cancelled')

    for (const [code, status] of [
      ['FS_NOT_FOUND', 404], ['FS_NOT_REGULAR_FILE', 403], ['FS_PERMISSION_DENIED', 403],
      ['FS_SANDBOX_DENIED', 403], ['FS_TOO_LARGE', 413], ['FS_ABORTED', 499], ['FS_IO_ERROR', 500],
    ] as const) {
      const failedFs = {
        workspaceFiles: { scopeOf: vi.fn(async () => ({ sessionId: 'owner', workspaceRoot: '/workspace' })) },
        fs: { resolve: vi.fn(async () => { throw new FsError('private detail', code) }) },
      } as unknown as Context
      const response = await handleKnowledgeImage(failedFs, new Request(
        'http://localhost/api/knowledge.image?sessionId=owner&path=a.png',
      ))
      expect(response.status).toBe(status)
      expect(await response.text()).toBe('Knowledge image unavailable.')
    }
  })
})
