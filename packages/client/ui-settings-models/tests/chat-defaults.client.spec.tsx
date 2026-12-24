// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import { ChatDefaults } from '../src/client/ChatDefaults.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

function mount(provider = 'native', writable = true, missing = '') {
  const writeSettings = vi.fn().mockResolvedValue({ kind: 'written' })
  const reload = vi.fn().mockResolvedValue(undefined)
  const groups = ['native', 'next', 'maiko-claude', 'maiko-codex', 'maiko-grok'].filter(id => id !== missing).map(id => ({
    id, name: id, models: [{ id: 'default', name: 'Auto' }, {
      id: 'm', name: 'MiniMax', reasoning: { efforts: [{ id: 'high', name: 'High' }] },
    }],
  }))
  const namespaces = new Map<string, SettingsNamespaceView>(['agent-default-model', 'ui-settings-models'].map(ns =>
    [ns, { ns, revision: 12, schema: {}, autoGenerate: false, secrets: [], applies: 'live',
      value: { provider, model: 'default', ...provider === 'next' ? {} : { reasoningEffort: 'high' } } }]))
  render(<ChatDefaults namespaces={namespaces} writable={writable} reload={reload} t={key => zh[key]}
    catalog={{ default: { provider, model: 'default' }, groups, routableProviders: groups.map(group => group.id), failures: [] }}
    operations={{ writeSettings, discoverModels: vi.fn(), storeCredential: vi.fn(), removeCredential: vi.fn() }} />)
  return { writeSettings, reload, apply: screen.getAllByRole('button', { name: zh.apply }) }
}

it('sets Claude and MiniMax together, clears stale DSH effort and only enables follow-last when requested', async () => {
  const { writeSettings, reload, apply } = mount()
  fireEvent.change(screen.getByLabelText(zh.provider), { target: { value: 'next' } })
  fireEvent.change(screen.getByLabelText(zh.defaultTool), { target: { value: 'maiko-claude' } })
  expect(screen.queryByLabelText(zh.provider)).toBeNull()
  fireEvent.change(screen.getByLabelText(zh.defaultModel), { target: { value: 'm' } })
  fireEvent.click(screen.getByLabelText(zh.followLast))
  fireEvent.click(apply[0]!)
  await screen.findByText(zh.saved)
  expect(writeSettings).toHaveBeenCalledWith('agent-default-model', [
    { op: 'set', path: ['provider'], value: 'maiko-claude' },
    { op: 'set', path: ['model'], value: 'm' },
    { op: 'set', path: ['followLast'], value: true },
    { op: 'unset', path: ['reasoningEffort'] },
  ], 12)
  expect(reload).toHaveBeenCalledOnce()
})

it('saves the default effort with its model and resets it when the model changes', async () => {
  const { apply, writeSettings } = mount('maiko-claude')
  fireEvent.change(screen.getByLabelText(zh.defaultModel), { target: { value: 'm' } })
  fireEvent.change(screen.getByLabelText(zh.defaultEffort), { target: { value: 'high' } })
  fireEvent.click(apply[0]!)
  await screen.findByText(zh.saved)
  expect(writeSettings.mock.calls[0]![1]).toContainEqual({ op: 'set', path: ['reasoningEffort'], value: 'high' })
  fireEvent.change(screen.getByLabelText(zh.defaultModel), { target: { value: 'default' } })
  expect(screen.queryByLabelText(zh.defaultEffort)).toBeNull()
})

it('rejects invalid custom IDs, persists toggles without secrets, and can rescan the host', async () => {
  const { apply, writeSettings, reload } = mount()
  const input = screen.getByLabelText('Codex · ' + zh.extraModels)
  fireEvent.change(input, { target: { value: '--invalid' } })
  expect(screen.getByRole('alert').textContent).toBe(zh.invalidModel)
  fireEvent.click(apply[1]!)
  expect(writeSettings).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: 'x, y' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /Claude Code/ }))
  fireEvent.click(apply[1]!)
  await screen.findByText(zh.saved)
  expect(writeSettings).toHaveBeenCalledWith('ui-settings-models', [
    { op: 'set', path: ['claudeEnabled'], value: false }, { op: 'set', path: ['claudeModels'], value: '' },
    { op: 'set', path: ['codexEnabled'], value: true }, { op: 'set', path: ['codexModels'], value: 'x, y' },
    { op: 'set', path: ['grokEnabled'], value: true }, { op: 'set', path: ['grokModels'], value: '' },
  ], 12)
  fireEvent.click(screen.getByText(zh.refreshTools))
  expect(reload).toHaveBeenCalledTimes(2)
})

it('shows unavailable defaults without silently replacing them or writing read-only settings', () => {
  const { apply, writeSettings } = mount('missing', false)
  expect(screen.getAllByText(/不可用/)).toHaveLength(2)
  fireEvent.click(apply[0]!)
  expect(writeSettings).not.toHaveBeenCalled()
})

it('shows missing binaries and handles a stale choice when a route disappears', () => {
  const { apply } = mount('native', true, 'maiko-claude')
  expect(screen.getByText(/未检测到/)).toBeTruthy()
  fireEvent.change(screen.getByLabelText(zh.defaultTool), { target: { value: 'maiko-claude' } })
  fireEvent.change(screen.getByLabelText(zh.provider), { target: { value: 'removed' } })
  expect((apply[0] as HTMLButtonElement).disabled).toBe(true)
})

it('keeps unsaved selections on version conflicts or a disconnected host', async () => {
  const { apply, writeSettings } = mount('next')
  writeSettings.mockResolvedValueOnce({ kind: 'conflict', message: 'conflict' }).mockRejectedValueOnce(new Error())
  fireEvent.click(apply[0]!)
  await screen.findByText('conflict')
  fireEvent.click(apply[0]!)
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh.loadFailed) })
})

it('persists Grok Build and its selected effort as the default tool without an API key', async () => {
  const { apply, writeSettings } = mount()
  fireEvent.change(screen.getByLabelText(zh.defaultTool), { target: { value: 'maiko-grok' } })
  fireEvent.change(screen.getByLabelText(zh.defaultModel), { target: { value: 'm' } })
  fireEvent.change(screen.getByLabelText(zh.defaultEffort), { target: { value: 'high' } })
  fireEvent.click(apply[0]!)
  await screen.findByText(zh.saved)
  expect(writeSettings).toHaveBeenCalledWith('agent-default-model', expect.arrayContaining([
    { op: 'set', path: ['provider'], value: 'maiko-grok' }, { op: 'set', path: ['model'], value: 'm' },
    { op: 'set', path: ['reasoningEffort'], value: 'high' },
  ]), 12)
})
