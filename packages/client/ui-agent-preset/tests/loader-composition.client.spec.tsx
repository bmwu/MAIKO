// @vitest-environment jsdom
/**
 * REAL-composition proof: a test-only cordis.yml loads the shipped Agent
 * preset plugin through the vendored Loader into the production Slot
 * renderer. The MAIKO AI destination then renders the canonical settings
 * section through the production settings-section Factory; disposal removes
 * both the main destination and its sidebar row.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import {
  SlotTestRuntime, stubConfigForm,
} from '@deepseek-ai/dsh-client-test-runtime'
import { createInProcessModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules/client'
import { SettingsSectionView } from '@deepseek-ai/dsh-client-ui-settings-general/src/client/SettingsSectionView.tsx'
import * as AgentPresetPlugin from '../src/client/index.ts'
import type { AgentPresetPanelInjected } from '../src/client/AgentPresetPanel.tsx'

const PACKAGE = '@deepseek-ai/dsh-client-ui-agent-preset'
let runtime: SlotTestRuntime | undefined
let root: string | undefined

function isPanelFace(value: Record<string, unknown> | undefined): value is Record<string, unknown> & AgentPresetPanelInjected {
  return value !== undefined && typeof value.close === 'function' && typeof value.openBundle === 'function'
}

afterEach(async () => {
  await runtime?.dispose()
  runtime = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('real Loader composition', () => {
  it('loads AI as a real Agent preset destination and unloads both registrations', async () => {
    runtime = await SlotTestRuntime.create()
    const toolsSettings = stubConfigForm<{ enabled: boolean }>()
    toolsSettings.publish({ status: 'ready', value: { enabled: true }, writable: true, revision: 1 })
    const presetSettings = stubConfigForm<{ selectedDefault: string }>()
    presetSettings.publish({
      status: 'ready', value: { selectedDefault: 'standard' }, writable: true, revision: 1,
    })
    runtime.ctx.provide('configForms', {
      developerTools: { enabled: createSnapshotStore(true) },
      get: (namespace: string) => namespace === 'ui-settings' ? toolsSettings.scope : presetSettings.scope,
    } as never)
    const layout = { selectPanel: vi.fn() }
    runtime.ctx.provide('layout', layout as never)
    const modelDirectories = { directoryFor: vi.fn(() => ({ load: vi.fn(async () => ({
      current: { provider: 'deepseek', model: 'reasoner', reasoningEffort: 'high' },
      retainedEffort: '高', routable: true, status: 'ready' as const, pending: null, error: null,
      groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'reasoner', name: 'Reasoner' }] }],
      failures: [],
    })) })) }
    runtime.ctx.provide('modelDirectories', modelDirectories as never)
    const pluginNavigation = { openBundle: vi.fn(), openList: vi.fn() }
    runtime.ctx.provide('pluginNavigation', pluginNavigation)
    const openResource = vi.fn()
    runtime.ctx.provide('sidebarRight', { openResource } as never)
    const agentPresets = {
      list: vi.fn(async () => ({ ok: true as const, value: { presets: [{
        id: 'standard', name: 'Standard', description: 'General-purpose agent', isDefault: true,
      }] } })),
      read: vi.fn(async (id: string) => ({
        ok: true as const, value: { agentPreset: id, name: 'Standard', content: '[]\n' },
      })),
      save: vi.fn(),
      select: vi.fn(),
    }
    runtime.remote.provideNamespaces({
      agentPresets,
      settings: { update: vi.fn(async () => ({ ok: true as const, value: {} })) },
      skills: { list: vi.fn(async () => ({ ok: true as const, value: { skills: [{
        name: 'document-writer', description: 'Write maintained documents',
        path: '/workspace/.agents/skills/document-writer/SKILL.md', modelInvocable: true,
      }] } })) },
    })
    const locale = new LocaleRuntime(runtime.ctx)
    locale.setLocale('zh')
    runtime.ctx.provide('locale', locale)
    runtime.slots.installLocale(locale)
    runtime.slots.registerFactory({
      name: 'settings.section.view',
      scope: 'root',
      children: { 'settings.section': { kind: 'list', scope: 'root' } },
    }, SettingsSectionView)
    await runtime.declare({
      main: { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    })
    const sessionId = await runtime.sessions.add({
      id: 'skill-session',
      summary: {
        cwd: '/workspace',
        projectionValues: { agentTeam: { enabled: true, tasks: [{
          id: 'task-1' as never, revision: 1, subject: 'Review plan', description: '', status: 'in_progress',
          blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [],
        }] } },
      },
    })
    const main = runtime.sessions.retainFor(runtime.ctx, sessionId, {
      source: 'mainView', facets: { conversation: true },
    })
    await main.ready

    root = await mkdtemp(join(tmpdir(), 'maiko-ai-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, `- name: '${PACKAGE}'\n`)
    runtime.ctx.baseUrl = `${pathToFileURL(root).href}/`
    await runtime.ctx.plugin(Loader)
    runtime.ctx.loader.builtins.include = Include
    const graph: WebBootGraph = {
      rev: 'agent-preset-test',
      entries: [{ id: PACKAGE, url: 'plugins/agent-preset/client.js', rev: 'agent-preset-test' }],
      batches: [{
        phase: 'application', url: 'plugins/all.js', rev: 'agent-preset-test', entries: [PACKAGE],
      }],
    }
    runtime.ctx.loader.internal = createInProcessModules(
      graph, new Map([[PACKAGE, AgentPresetPlugin]]),
    ) as never
    await runtime.ctx.loader.create({
      name: 'cordis:include', config: { path: pathToFileURL(configPath).href },
    })
    await runtime.ctx.loader.await()

    expect([...runtime.ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
    const panel = runtime.renderSlot('main', {}, { entryKey: 'ai' })
    expect(await panel.view.findByRole('heading', { name: 'Agent 预设' })).toBeTruthy()
    expect(await panel.view.findByText('Standard')).toBeTruthy()
    expect(agentPresets.list).toHaveBeenCalled()
    expect(await panel.view.findByText('/document-writer')).toBeTruthy()
    panel.view.getByRole('button', { name: '打开源码' }).click()
    expect(openResource).toHaveBeenCalledWith(expect.stringContaining('dsh-resource://file/session/skill-session/'))
    expect(panel.view.getByText('已开启')).toBeTruthy()
    expect(panel.view.getByText('进行中')).toBeTruthy()
    expect(await panel.view.findByText('DeepSeek · Reasoner')).toBeTruthy()
    expect(panel.view.getByText('可用')).toBeTruthy()
    expect(modelDirectories.directoryFor).toHaveBeenCalledWith(sessionId)
    panel.view.getAllByRole('button', { name: '打开会话' })[0]!.click()
    expect(layout.selectPanel).toHaveBeenCalledWith(null)
    panel.view.getByRole('button', { name: '管理记忆' }).click()
    expect(pluginNavigation.openBundle).toHaveBeenCalledWith('@deepseek-ai/dsh-hindsight-memory')
    panel.view.getByRole('button', { name: '管理 Codex' }).click()
    expect(pluginNavigation.openBundle).toHaveBeenLastCalledWith('@deepseek-ai/dsh-subagent-codex')
    const sidebar = runtime.renderSlot('sidebar.panellist', { size: 18, active: true }, { only: 'ai' })
    expect(sidebar.container.querySelector('svg')).not.toBeNull()

    const mainEntry = runtime.slots.entries('main').find(entry => entry.options.key === 'ai')!
    const face = mainEntry.inject?.()
    if (!isPanelFace(face)) throw new Error('AI panel returned an invalid injected face')
    face.close()
    expect(layout.selectPanel).toHaveBeenCalledWith(null)

    const pluginEntry = [...runtime.ctx.loader.entries()].find(item => item.options.name === PACKAGE)!
    await pluginEntry.fiber!.dispose()
    await runtime.flush()
    expect(runtime.slots.entries('main').some(item => item.options.key === 'ai')).toBe(false)
    expect(runtime.slots.entries('sidebar.panellist').some(item => item.options.id === 'ai')).toBe(false)
  })

  it('keeps the function-plugin namespace free of a default export', () => {
    expect('default' in AgentPresetPlugin).toBe(false)
  })
})
