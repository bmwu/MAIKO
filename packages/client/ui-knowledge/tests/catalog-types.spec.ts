/** Browser/Host wire agreement for the Knowledge catalog. */
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isKnowledgeCatalogSnapshot, knowledgeCatalogUrl, knowledgeImageUrl } from '../src/catalog-types.ts'

describe('Knowledge catalog wire contract', () => {
  it('addresses the selected Session and accepts only complete bounded snapshots', () => {
    expect(knowledgeCatalogUrl('space / 一' as SessionId)).toBe('/api/knowledge.catalog?sessionId=space%20%2F%20%E4%B8%80')
    expect(knowledgeImageUrl('space / 一' as SessionId, '图 片/a&b.png', 'v/1')).toBe(
      '/api/knowledge.image?sessionId=space+%2F+%E4%B8%80&path=%E5%9B%BE+%E7%89%87%2Fa%26b.png&v=v%2F1',
    )
    expect(knowledgeImageUrl('session' as SessionId, 'a.png')).toBe('/api/knowledge.image?sessionId=session&path=a.png')
    const valid = {
      tags: [{ tag: 'agent', count: 2, paths: ['a.md', 'b.md'] }],
      images: [{ path: 'media/a.png', name: 'a.png', bytes: 12, version: 'v1', linkedDocuments: ['a.md'] }],
      markdownFiles: 2, skippedFiles: 0, skippedImages: 0, incomplete: false,
    }
    expect(isKnowledgeCatalogSnapshot(valid)).toBe(true)
    for (const invalid of [
      null, [], {}, { ...valid, markdownFiles: -1 }, { ...valid, skippedFiles: 1.5 },
      { ...valid, skippedImages: -1 }, { ...valid, incomplete: 'no' }, { ...valid, tags: 'agent' },
      { ...valid, tags: [null] }, { ...valid, tags: [{ tag: '', count: 1, paths: ['a.md'] }] },
      { ...valid, tags: [{ tag: 'a', count: 0, paths: [] }] },
      { ...valid, tags: [{ tag: 'a', count: 2, paths: ['a.md'] }] },
      { ...valid, tags: [{ tag: 'a', count: 1, paths: [''] }] },
      { ...valid, images: 'a.png' }, { ...valid, images: [null] },
      { ...valid, images: [{ path: '', name: 'a.png', linkedDocuments: [] }] },
      { ...valid, images: [{ path: 'a.png', name: '', linkedDocuments: [] }] },
      { ...valid, images: [{ path: 'a.png', name: 'a.png', bytes: -1, linkedDocuments: [] }] },
      { ...valid, images: [{ path: 'a.png', name: 'a.png', version: '', linkedDocuments: [] }] },
      { ...valid, images: [{ path: 'a.png', name: 'a.png', linkedDocuments: [''] }] },
    ]) expect(isKnowledgeCatalogSnapshot(invalid)).toBe(false)
  })
})
