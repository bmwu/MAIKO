// @vitest-environment jsdom
/**
 * REAL-composition proof: a test cordis.yml loads the shipped Deliverables
 * plugin, a retained Session publishes a real workspace/changes event, and
 * the rendered header opens the existing review path from the floating list.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { createInProcessModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules/client'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as DeliverablesPlugin from '../src/client/index.ts'

const PACKAGE = '@deepseek-ai/dsh-client-ui-deliverables'
let runtime: SlotTestRuntime | undefined
let root: string | undefined

afterEach(async () => {
  vi.unstubAllGlobals()
  await runtime?.dispose()
  runtime = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('real Loader composition', () => {
  it('switches the Changes entry and review target with the selected real Session', async () => {
    runtime = await SlotTestRuntime.create()
    new UiConversation(runtime.ctx, runtime.sessions)
    runtime.ctx.provide('contextMenus', { register: () => () => {}, open: vi.fn() } as never)
    runtime.ctx.provide('configForms', {
      developerTools: { enabled: createSnapshotStore(true) },
      get: () => stubConfigForm().scope,
    } as never)
    runtime.remote.provideNamespaces({ session: {} })
    const openResource = vi.fn()
    runtime.ctx.provide('sidebarRight', { openResource } as never)
    runtime.ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
    const locale = new LocaleRuntime(runtime.ctx)
    locale.setLocale('zh')
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    await runtime.declare({
      'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
      'conversation.chat.turnTail': { kind: 'list', scope: 'session' },
      'tool.call.toolview': { kind: 'keyed', scope: 'session' },
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
    } as never)

    root = await mkdtemp(join(tmpdir(), 'maiko-deliverables-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, `- name: '${PACKAGE}'\n`)
    runtime.ctx.baseUrl = `${pathToFileURL(root).href}/`
    await runtime.ctx.plugin(Loader)
    runtime.ctx.loader.builtins.include = Include
    const graph: WebBootGraph = {
      rev: 'deliverables-test',
      entries: [{ id: PACKAGE, url: 'plugins/deliverables/client.js', rev: 'deliverables-test' }],
      batches: [{
        phase: 'application', url: 'plugins/all.js', rev: 'deliverables-test', entries: [PACKAGE],
      }],
    }
    runtime.ctx.loader.internal = createInProcessModules(
      graph, new Map([[PACKAGE, DeliverablesPlugin]]),
    ) as never
    await runtime.ctx.loader.create({
      name: 'cordis:include', config: { path: pathToFileURL(configPath).href },
    })
    await runtime.ctx.loader.await()

    expect([...runtime.ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
    const sessionId = await runtime.sessions.add({
      id: 'loader-changes',
      events: [
        { type: 'event', event: { seq: SessionSeq(1), time: 1_000, type: 'turn/start', data: { turn: 1 } } },
        { type: 'event', event: { seq: SessionSeq(2), time: 2_000, type: 'workspace/changes', data: { turn: 1 } } },
      ],
    })
    const session = runtime.sessions.retainFor(runtime.ctx, sessionId, {
      source: 'testView', facets: { conversation: true },
    })
    await session.ready
    const otherId = await runtime.sessions.add({
      id: 'loader-other-changes',
      events: [
        { type: 'event', event: { seq: SessionSeq(1), time: 1_000, type: 'turn/start', data: { turn: 1 } } },
        { type: 'event', event: { seq: SessionSeq(2), time: 2_000, type: 'workspace/changes', data: { turn: 1 } } },
      ],
    })
    const other = runtime.sessions.retainFor(runtime.ctx, otherId, {
      source: 'testView', facets: { conversation: true },
    })
    await other.ready
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const otherSession = url.includes('loader-other-changes')
      return Response.json({
        turn: 1,
        cwd: otherSession ? '/other-workspace' : '/workspace',
        files: otherSession
          ? [
            { path: 'docs/other.md', display: 'docs/other.md', added: 2, deleted: 0 },
            { path: 'images/map.png', display: 'images/map.png', added: 1, deleted: 0 },
          ]
          : [{ path: 'docs/plan.md', display: 'docs/plan.md', added: 4, deleted: 1 }],
        total: otherSession ? 2 : 1,
        added: otherSession ? 3 : 4,
        deleted: otherSession ? 0 : 1,
      })
    })
    vi.stubGlobal('fetch', fetcher)

    const header = runtime.renderSlot('conversation.session.header.utilities', {}, { session })
    await runtime.flush()
    const trigger = await header.view.findByRole('button', { name: '已编辑 1 个文件' })
    expect(trigger.textContent).toBe('Changes1')
    expect(fetcher).toHaveBeenCalledWith('api/changes.summary?sessionId=loader-changes&seq=2', expect.anything())
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: '查看 docs/plan.md 的改动' }))
    expect(openResource).toHaveBeenCalledWith(
      'dsh-resource://changes-review/session/loader-changes/2/1', { params: { index: 0 } },
    )

    header.update({}, { session: other })
    await runtime.flush()
    expect(screen.queryByRole('button', { name: '已编辑 1 个文件' })).toBeNull()
    const otherTrigger = await header.view.findByRole('button', { name: '已编辑 2 个文件' })
    expect(otherTrigger.textContent).toBe('Changes2')
    expect(fetcher).toHaveBeenCalledWith('api/changes.summary?sessionId=loader-other-changes&seq=2', expect.anything())
    fireEvent.click(otherTrigger)
    fireEvent.click(screen.getByRole('button', { name: '查看 images/map.png 的改动' }))
    expect(openResource).toHaveBeenLastCalledWith(
      'dsh-resource://changes-review/session/loader-other-changes/2/1', { params: { index: 1 } },
    )

    header.update({}, { session })
    await runtime.flush()
    expect(header.view.getByRole('button', { name: '已编辑 1 个文件' }).textContent).toBe('Changes1')

    const pluginEntry = [...runtime.ctx.loader.entries()].find(item => item.options.name === PACKAGE)!
    await pluginEntry.fiber!.dispose()
    await runtime.flush()
    expect(runtime.slots.entries('conversation.session.header.utilities')).toHaveLength(0)
  })

  it('keeps the function-plugin namespace free of a default export', () => {
    expect('default' in DeliverablesPlugin).toBe(false)
  })
})
