// @vitest-environment jsdom
/** Validated Session-scoped Knowledge tab persistence without stale document bytes. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { KnowledgeState, KnowledgeTab } from '../src/client/controller.ts'
import {
  clearKnowledgeTabs, knowledgePersistence, MAX_PERSISTED_KNOWLEDGE_TABS,
  readKnowledgeTabs, writeKnowledgeTabs,
} from '../src/client/persistence.ts'

const SESSION = 'knowledge-persist' as SessionId
const OTHER = 'knowledge-other' as SessionId
const key = `${knowledgePersistence}.${SESSION}`

function tab(path: string, sessionId: SessionId = SESSION, phase: KnowledgeTab['phase'] = 'ready'): KnowledgeTab {
  return {
    id: `${sessionId}\0${path || 'draft'}`, sessionId, path, absolutePath: `/work/${path}`, title: path || 'Untitled',
    mode: 'edit', phase, text: 'memory only', savedText: 'older disk text', version: 'v1', failure: undefined,
    saving: false, saveFailure: undefined, renaming: false, renameFailure: undefined,
    moving: false, moveFailure: undefined, deleting: false, deleteFailure: undefined,
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear() })

describe('Knowledge tab persistence', () => {
  it('stores only materialized identities and presentation mode in the owning Session partition', () => {
    const first = { ...tab('packages/client/ui-knowledge/README.md'), mode: 'preview' as const }
    const second = tab('two.markdown')
    const state: KnowledgeState = {
      tabs: [first, tab('', SESSION, 'draft'), tab('other.md', OTHER), second], activeId: first.id,
    }

    writeKnowledgeTabs(SESSION, state)

    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
      tabs: [{ path: 'packages/client/ui-knowledge/README.md', mode: 'preview' }, { path: 'two.markdown', mode: 'edit' }],
      activePath: 'packages/client/ui-knowledge/README.md',
    })
    expect(localStorage.getItem(key)).not.toContain('memory only')
    expect(localStorage.getItem(`${knowledgePersistence}.${OTHER}`)).toBeNull()
    expect(readKnowledgeTabs(SESSION)).toEqual({
      tabs: [{ path: 'packages/client/ui-knowledge/README.md', mode: 'preview' }, { path: 'two.markdown', mode: 'edit' }],
      activePath: 'packages/client/ui-knowledge/README.md',
    })
  })

  it('keeps Hylo\'s ten newest materialized tabs and falls back to the newest retained selection', () => {
    const tabs = Array.from({ length: 12 }, (_, index) => tab(`note-${index}.md`))
    writeKnowledgeTabs(SESSION, { tabs, activeId: tabs[0]!.id })

    const restored = readKnowledgeTabs(SESSION)
    expect(restored?.tabs).toHaveLength(MAX_PERSISTED_KNOWLEDGE_TABS)
    expect(restored?.tabs.map(item => item.path)).toEqual(Array.from({ length: 10 }, (_, index) => `note-${index + 2}.md`))
    expect(restored?.activePath).toBe('note-11.md')

    localStorage.setItem(key, JSON.stringify({ tabs: [{ path: 'one.md', mode: 'edit' }], activePath: 'missing.md' }))
    expect(readKnowledgeTabs(SESSION)?.activePath).toBe('one.md')
    localStorage.setItem(key, JSON.stringify({
      tabs: [{ path: 'one.md', mode: 'edit' }, { path: 'two.md', mode: 'preview' }],
    }))
    expect(readKnowledgeTabs(SESSION)?.activePath).toBe('two.md')
  })

  it.each([
    ['malformed JSON', '{nope'],
    ['null envelope', 'null'],
    ['missing tabs', '{}'],
    ['wrong tabs', '{"tabs":{}}'],
    ['wrong active path', '{"tabs":[{"path":"one.md","mode":"edit"}],"activePath":1}'],
    ['non-object tab', '{"tabs":[null]}'],
    ['absolute path', '{"tabs":[{"path":"/one.md","mode":"edit"}]}'],
    ['traversal', '{"tabs":[{"path":"../one.md","mode":"edit"}]}'],
    ['empty segment', '{"tabs":[{"path":"a//one.md","mode":"edit"}]}'],
    ['backslash', '{"tabs":[{"path":"a\\\\one.md","mode":"edit"}]}'],
    ['NUL', '{"tabs":[{"path":"bad\\u0000.md","mode":"edit"}]}'],
    ['non-Markdown path', '{"tabs":[{"path":"one.txt","mode":"edit"}]}'],
    ['wrong mode', '{"tabs":[{"path":"one.md","mode":"render"}]}'],
    ['duplicate path', '{"tabs":[{"path":"one.md","mode":"edit"},{"path":"one.md","mode":"preview"}]}'],
  ])('discards %s instead of restoring an unsafe tab identity', (_scenario, raw) => {
    localStorage.setItem(key, raw)
    expect(readKnowledgeTabs(SESSION)).toBeUndefined()
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('removes an obsolete empty inventory and contains unavailable or full browser storage', () => {
    localStorage.setItem(key, '{"tabs":[]}')
    expect(readKnowledgeTabs(SESSION)).toBeUndefined()
    expect(localStorage.getItem(key)).toBeNull()
    writeKnowledgeTabs(SESSION, { tabs: [tab('', SESSION, 'draft')], activeId: undefined })
    expect(localStorage.getItem(key)).toBeNull()

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readKnowledgeTabs(SESSION)).toBeUndefined()
    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => { writeKnowledgeTabs(SESSION, { tabs: [tab('one.md')], activeId: undefined }) }).not.toThrow()
    expect(error).toHaveBeenCalledWith('Knowledge tab persistence failed:', expect.any(Error))
    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => { clearKnowledgeTabs(SESSION) }).not.toThrow()

    vi.stubGlobal('localStorage', undefined)
    expect(readKnowledgeTabs(SESSION)).toBeUndefined()
    expect(() => {
      writeKnowledgeTabs(SESSION, { tabs: [tab('one.md')], activeId: undefined })
      clearKnowledgeTabs(SESSION)
    }).not.toThrow()
  })
})
