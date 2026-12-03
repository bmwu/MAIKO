// @vitest-environment jsdom
/**
 * REAL-composition proof: a test-only cordis.yml loads the shipped IM browser
 * plugin through the vendored Loader into the production Slot renderer. The
 * external Chat project consumes a scripted Host stream, opens a real Session
 * through its Workbench owner, and disappears when the plugin unloads.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { createInProcessModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import * as ImPlugin from '../src/client/index.ts'
import type { ImWorkbenchFrame } from '../src/workbench-types.ts'

const PACKAGE = '@deepseek-ai/dsh-client-ui-im-workbench'
const SESSION = 'im:dispatcher' as SessionId
let runtime: SlotTestRuntime | undefined
let root: string | undefined

afterEach(async () => {
  await runtime?.dispose()
  runtime = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('real Loader composition', () => {
  it('loads the external Chat project, opens its real Session, and unloads the contribution', async () => {
    runtime = await SlotTestRuntime.create()
    const unmountRemote = vi.fn(async () => {})
    vi.spyOn(runtime.remote, '$mount').mockResolvedValue(unmountRemote)
    async function* watchWorkbench(signal?: AbortSignal): AsyncGenerator<ImWorkbenchFrame> {
      yield { type: 'snapshot', sessions: [{ sessionId: SESSION, platforms: ['feishu'], chatCount: 2 }] }
      if (signal?.aborted === true) return
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => { resolve() }, { once: true }))
    }
    runtime.remote.provideNamespaces({ imWorkbench: { watchWorkbench } })
    const locale = new LocaleRuntime(runtime.ctx)
    locale.setLocale('zh')
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    await runtime.declare({ 'sidebar.workspaces.project': { kind: 'list', scope: 'root' } })
    await runtime.sessions.add({
      id: SESSION,
      summary: { title: '飞书外部会话', displayTitle: '飞书外部会话', updatedAt: 10 },
    })

    root = await mkdtemp(join(tmpdir(), 'maiko-im-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, `- name: '${PACKAGE}'\n`)
    runtime.ctx.baseUrl = `${pathToFileURL(root).href}/`
    await runtime.ctx.plugin(Loader)
    runtime.ctx.loader.builtins.include = Include
    const graph: WebBootGraph = {
      rev: 'im-workbench-test',
      entries: [{ id: PACKAGE, url: 'plugins/im/client.js', rev: 'im-workbench-test' }],
      batches: [{ phase: 'application', url: 'plugins/all.js', rev: 'im-workbench-test', entries: [PACKAGE] }],
    }
    runtime.ctx.loader.internal = createInProcessModules(graph, new Map([[PACKAGE, ImPlugin]])) as never
    await runtime.ctx.loader.create({
      name: 'cordis:include', config: { path: pathToFileURL(configPath).href },
    })
    await runtime.ctx.loader.await()

    expect([...runtime.ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
    const openSession = vi.fn()
    const project = runtime.renderSlot(
      'sidebar.workspaces.project', { openSession }, { only: 'im-chat' },
    )
    const toggle = project.view.getByRole('button', { name: '聊天' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    const row = await project.view.findByRole('button', { name: '打开飞书外部会话' })
    expect(row.textContent).toContain('飞书 · 2 个聊天')
    fireEvent.click(row)
    expect(openSession).toHaveBeenCalledWith(SESSION)

    const pluginEntry = [...runtime.ctx.loader.entries()].find(item => item.options.name === PACKAGE)!
    await pluginEntry.fiber!.dispose()
    await runtime.flush()
    expect(runtime.slots.entries('sidebar.workspaces.project')).toEqual([])
    expect(unmountRemote).toHaveBeenCalledOnce()
  })

  it('keeps the function-plugin namespace free of a default export', () => {
    expect('default' in ImPlugin).toBe(false)
  })
})
