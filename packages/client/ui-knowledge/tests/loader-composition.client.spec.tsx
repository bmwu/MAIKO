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

const PACKAGE = '@deepseek-ai/dsh-client-ui-knowledge'
const SESSION = 'loader-knowledge' as SessionId
const encoder = new TextEncoder()
let runtime: SlotTestRuntime | undefined
let root: string | undefined

function isKnowledgeFace(value: Record<string, unknown>): value is Record<string, unknown> & KnowledgeInjected {
  return typeof value.open === 'function' && typeof value.select === 'function'
    && typeof value.create === 'function'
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
})

describe('real Loader composition', () => {
  it('loads the Knowledge row and exposes visible Markdown edit, preview and guarded save paths', async () => {
    runtime = await SlotTestRuntime.create()
    const workspaceFiles = {
      list: vi.fn(),
      createText: vi.fn(),
      deleteText: vi.fn(),
      moveText: vi.fn(),
      readBytes: vi.fn(async () => ({ ok: true as const, value: {
        absolutePath: '/work/wiki/guide.md', version: 'v1', bytes: 8,
        offset: 0, data: encoder.encode('# Guide\n'), eof: true,
      } })),
      renameText: vi.fn(),
      writeText: vi.fn(async () => ({ ok: true as const, value: {
        absolutePath: '/work/wiki/guide.md', version: 'v2', bytes: 10, operation: 'update' as const,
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

    const pluginEntry = [...runtime.ctx.loader.entries()].find(item => item.options.name === PACKAGE)!
    await pluginEntry.fiber!.dispose()
    await runtime.flush()
    expect(runtime.slots.entries('main').some(item => item.options.key === 'knowledge')).toBe(false)
  })

  it('keeps the function-plugin namespace free of a default export', () => {
    expect('default' in KnowledgePlugin).toBe(false)
  })
})
