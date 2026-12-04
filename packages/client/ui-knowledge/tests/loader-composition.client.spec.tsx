// @vitest-environment jsdom
/**
 * REAL-composition proof: a test-only cordis.yml loads the shipped Knowledge
 * plugin through the vendored Loader into the production Slot renderer. The
 * visible editor then reads, edits and saves through the scripted external
 * Workspace Remote boundary, and plugin disposal removes the rendered entry.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { act, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { createInProcessModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import * as KnowledgePlugin from '../src/client/index.ts'
import type { KnowledgeInjected } from '../src/client/controller.ts'
import { knowledgePersistence } from '../src/client/persistence.ts'

const PACKAGE = '@deepseek-ai/dsh-client-ui-knowledge'
const SESSION = 'loader-knowledge' as SessionId
const encoder = new TextEncoder()
let runtime: SlotTestRuntime | undefined
let root: string | undefined

function isKnowledgeFace(value: Record<string, unknown>): value is Record<string, unknown> & KnowledgeInjected {
  return typeof value.open === 'function' && typeof value.select === 'function'
    && typeof value.restore === 'function' && typeof value.newDraft === 'function' && typeof value.create === 'function'
    && typeof value.setMode === 'function' && typeof value.update === 'function' && typeof value.save === 'function'
    && typeof value.rename === 'function'
    && typeof value.move === 'function'
    && typeof value.close === 'function' && typeof value.retry === 'function'
    && typeof value.hooks === 'object' && value.hooks !== null
}

afterEach(async () => {
  await runtime?.dispose()
  runtime = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  localStorage.clear()
})

describe('real Loader composition', () => {
  it('loads the Knowledge row and exposes visible Markdown edit, preview and guarded save paths', async () => {
    runtime = await SlotTestRuntime.create()
    const materialized = Promise.withResolvers<{
      ok: true
      value: {
        absolutePath: string
        relativePath: string
        version: string
        bytes: number
        operation: 'create'
      }
    }>()
    const workspaceFiles = {
      list: vi.fn(),
      createText: vi.fn(),
      createUntitledText: vi.fn(() => materialized.promise),
      deleteText: vi.fn(),
      moveText: vi.fn(),
      readBytes: vi.fn(async (_session: SessionId, absolutePath: string) => {
        const text = absolutePath.endsWith('/restored.md') ? '# Restarted\n' : '# Guide\n'
        return { ok: true as const, value: {
          absolutePath, version: 'v1', bytes: encoder.encode(text).byteLength,
          offset: 0, data: encoder.encode(text), eof: true,
        } }
      }),
      renameText: vi.fn(),
      writeText: vi.fn(async (_session: SessionId, absolutePath: string) => ({ ok: true as const, value: {
        absolutePath, version: 'v2', bytes: 10, operation: 'update' as const,
      } })),
    }
    runtime.remote.provideNamespaces({ workspaceFiles })
    const locale = new LocaleRuntime(runtime.ctx)
    locale.setLocale('zh')
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    await runtime.declare({ main: { kind: 'keyed', scope: 'root' } })

    root = await mkdtemp(join(tmpdir(), 'maiko-knowledge-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, `- name: '${PACKAGE}'\n`)
    runtime.ctx.baseUrl = `${pathToFileURL(root).href}/`
    await runtime.ctx.plugin(Loader)
    runtime.ctx.loader.builtins.include = Include
    const graph: WebBootGraph = {
      rev: 'knowledge-test',
      entries: [{ id: PACKAGE, url: 'plugins/knowledge/client.js', rev: 'knowledge-test' }],
      batches: [{ phase: 'application', url: 'plugins/all.js', rev: 'knowledge-test', entries: [PACKAGE] }],
    }
    runtime.ctx.loader.internal = createInProcessModules(graph, new Map([[PACKAGE, KnowledgePlugin]])) as never
    await runtime.ctx.loader.create({
      name: 'cordis:include', config: { path: pathToFileURL(configPath).href },
    })
    await runtime.ctx.loader.await()

    expect([...runtime.ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
    const view = runtime.renderSlot('main', {}, { entryKey: 'knowledge' })
    expect(view.view.getByRole('heading', { name: '打开一篇 Markdown 文档' }).textContent)
      .toBe('打开一篇 Markdown 文档')
    const entry = runtime.slots.entries('main').find(row => row.options.key === 'knowledge')!
    const face = entry.inject!()
    if (!isKnowledgeFace(face)) throw new Error('Knowledge main entry returned an invalid injected face')
    localStorage.setItem(`${knowledgePersistence}.${SESSION}`, JSON.stringify({
      tabs: [{ path: 'restored.md', mode: 'preview' }], activePath: 'restored.md',
    }))
    act(() => { face.restore({ sessionId: SESSION, cwd: '/work/wiki' }) })
    await runtime.flush()
    expect(view.view.getByRole('heading', { name: 'Restarted' })).toBeTruthy()
    expect(workspaceFiles.readBytes).toHaveBeenCalledWith(SESSION, '/work/wiki/restored.md', {}, expect.any(AbortSignal))

    act(() => { face.open({ sessionId: SESSION, cwd: '/work/wiki', path: 'guide.md' }) })
    await runtime.flush()
    const editor = await view.view.findByRole<HTMLTextAreaElement>('textbox', { name: '编辑 guide.md' })
    expect(editor.value).toBe('# Guide\n')

    fireEvent.change(editor, { target: { value: '# Changed\n\n**Draft**\n' } })
    fireEvent.click(view.view.getByRole('button', { name: '预览' }))
    expect(view.view.getByRole('heading', { name: 'Changed' })).toBeTruthy()
    expect(view.view.getByText('Draft').tagName).toBe('STRONG')
    fireEvent.click(view.view.getByRole('button', { name: '保存' }))
    expect(workspaceFiles.writeText).toHaveBeenCalledWith(
      SESSION, '/work/wiki/guide.md', { text: '# Changed\n\n**Draft**\n', version: 'v1' },
    )
    await runtime.flush()

    act(() => { face.newDraft({ sessionId: SESSION, cwd: '/work/wiki' }) })
    const draft = await view.view.findByRole<HTMLTextAreaElement>('textbox', { name: '编辑 未命名' })
    fireEvent.change(draft, { target: { value: '# First edit' } })
    fireEvent.change(draft, { target: { value: '# First edit\n\nTyped while creating' } })
    expect(workspaceFiles.createUntitledText).toHaveBeenCalledExactlyOnceWith(
      SESSION, { directory: '', text: '# First edit' }, expect.any(AbortSignal),
    )
    materialized.resolve({ ok: true, value: {
      absolutePath: '/work/wiki/Untitled 2026-12-04 09-07-05.md',
      relativePath: 'Untitled 2026-12-04 09-07-05.md', version: 'draft-v1', bytes: 12, operation: 'create',
    } })
    await runtime.flush()
    expect(workspaceFiles.writeText).toHaveBeenLastCalledWith(
      SESSION, '/work/wiki/Untitled 2026-12-04 09-07-05.md',
      { text: '# First edit\n\nTyped while creating', version: 'draft-v1' },
    )
    expect(await view.view.findByRole('textbox', { name: '编辑 Untitled 2026-12-04 09-07-05.md' })).toBeTruthy()

    const pluginEntry = [...runtime.ctx.loader.entries()].find(item => item.options.name === PACKAGE)!
    await pluginEntry.fiber!.dispose()
    await runtime.flush()
    expect(runtime.slots.entries('main').some(item => item.options.key === 'knowledge')).toBe(false)
  })

  it('keeps the function-plugin namespace free of a default export', () => {
    expect('default' in KnowledgePlugin).toBe(false)
  })
})
