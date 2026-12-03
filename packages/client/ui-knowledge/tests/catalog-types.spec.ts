/** Browser/Host wire agreement for the Knowledge catalog. */
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isKnowledgeCatalogSnapshot, knowledgeCatalogUrl } from '../src/catalog-types.ts'

describe('Knowledge catalog wire contract', () => {
  it('addresses the selected Session and accepts only complete bounded snapshots', () => {
    expect(knowledgeCatalogUrl('space / 一' as SessionId)).toBe('api/knowledge.catalog?sessionId=space%20%2F%20%E4%B8%80')
    const valid = {
      tags: [{ tag: 'agent', count: 2, paths: ['a.md', 'b.md'] }],
      markdownFiles: 2, skippedFiles: 0, incomplete: false,
    }
    expect(isKnowledgeCatalogSnapshot(valid)).toBe(true)
    for (const invalid of [
      null, [], {}, { ...valid, markdownFiles: -1 }, { ...valid, skippedFiles: 1.5 },
      { ...valid, incomplete: 'no' }, { ...valid, tags: 'agent' },
      { ...valid, tags: [null] }, { ...valid, tags: [{ tag: '', count: 1, paths: ['a.md'] }] },
      { ...valid, tags: [{ tag: 'a', count: 0, paths: [] }] },
      { ...valid, tags: [{ tag: 'a', count: 2, paths: ['a.md'] }] },
      { ...valid, tags: [{ tag: 'a', count: 1, paths: [''] }] },
    ]) expect(isKnowledgeCatalogSnapshot(invalid)).toBe(false)
  })
})
