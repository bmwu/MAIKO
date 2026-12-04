// @vitest-environment jsdom
/** Restart recovery reloads persisted tab identities through the authoritative Workspace Remote. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { KnowledgeController, knowledgeTabId, type KnowledgeFilesRemote } from '../src/client/controller.ts'
import { knowledgePersistence } from '../src/client/persistence.ts'

const SESSION = 'knowledge-restart' as SessionId
const ROOT = '/work/wiki'
const encoder = new TextEncoder()

function remote(): KnowledgeFilesRemote {
  return {
    createText: vi.fn(), createUntitledText: vi.fn(), deleteText: vi.fn(), moveText: vi.fn(), renameText: vi.fn(), writeText: vi.fn(),
    readBytes: vi.fn<KnowledgeFilesRemote['readBytes']>(async (_session, path) => {
      const text = path.endsWith('/one.md') ? '# Latest one\n' : '# Latest two\n'
      const data = encoder.encode(text)
      return { ok: true as const, value: { absolutePath: path, version: `disk:${path}`, bytes: data.byteLength, offset: 0, data, eof: true } }
    }),
  }
}

async function settle(): Promise<void> { await Promise.resolve(); await Promise.resolve() }

afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

describe('KnowledgeController restart recovery', () => {
  it('restores ordered materialized tabs once, reloads disk bytes and preserves mode and active document', async () => {
    const before = new KnowledgeController(remote())
    before.newDraft({ sessionId: SESSION, cwd: ROOT })
    before.open({ sessionId: SESSION, cwd: ROOT, path: 'one.md' })
    before.open({ sessionId: SESSION, cwd: ROOT, path: 'nested/two.md' })
    await settle()
    const oneId = knowledgeTabId(SESSION, `${ROOT}/one.md`)
    before.setMode(oneId, 'preview')
    before.select(oneId)
    before.dispose()

    const raw = localStorage.getItem(`${knowledgePersistence}.${SESSION}`)
    expect(raw).not.toContain('Latest one')
    expect(JSON.parse(raw!)).toEqual({
      tabs: [{ path: 'one.md', mode: 'preview' }, { path: 'nested/two.md', mode: 'edit' }], activePath: 'one.md',
    })

    const files = remote()
    const after = new KnowledgeController(files)
    after.restore({ sessionId: SESSION, cwd: ROOT })
    after.restore({ sessionId: SESSION, cwd: ROOT })
    await settle()

    expect(files.readBytes).toHaveBeenCalledTimes(2)
    expect(after.state.getSnapshot()).toMatchObject({
      activeId: oneId,
      tabs: [
        { path: 'one.md', mode: 'preview', phase: 'ready', text: '# Latest one\n', savedText: '# Latest one\n' },
        { path: 'nested/two.md', mode: 'edit', phase: 'ready', text: '# Latest two\n', savedText: '# Latest two\n' },
      ],
    })

    after.close(oneId)
    after.close(knowledgeTabId(SESSION, `${ROOT}/nested/two.md`))
    expect(localStorage.getItem(`${knowledgePersistence}.${SESSION}`)).toBeNull()
    after.dispose()
  })

  it('contains absent or invalid saved state and leaves a missing restored document as a visible failed tab', async () => {
    const files = remote()
    const empty = new KnowledgeController(files)
    empty.restore({ sessionId: SESSION, cwd: ROOT })
    expect(empty.state.getSnapshot().tabs).toEqual([])
    empty.dispose()

    localStorage.setItem(`${knowledgePersistence}.${SESSION}`, JSON.stringify({
      tabs: [{ path: 'missing.md', mode: 'edit' }], activePath: 'missing.md',
    }))
    const missingRemote = remote()
    missingRemote.readBytes = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'workspace-file/not-found', message: 'gone', details: { path: 'missing.md' } } as never,
    }))
    const restored = new KnowledgeController(missingRemote)
    restored.restore({ sessionId: SESSION, cwd: ROOT })
    await settle()
    expect(restored.state.getSnapshot().tabs[0]).toMatchObject({
      path: 'missing.md', phase: 'failed', failure: { code: 'workspace-file/not-found', message: 'gone' },
    })
    restored.dispose()
  })
})
