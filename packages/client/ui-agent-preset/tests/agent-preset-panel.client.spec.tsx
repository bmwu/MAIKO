// @vitest-environment jsdom
/** The AI destination delegates to the existing settings-section Factory. */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AgentPresetPanel, type AgentPresetPanelProps } from '../src/client/AgentPresetPanel.tsx'

it('renders the canonical Agent preset section and forwards its leave action', () => {
  const close = vi.fn()
  const openBundle = vi.fn()
  const renderFactorySlot = vi.fn((_name: string, props: { id: string; close: () => void }) =>
    <button type="button" onClick={props.close}>{props.id}</button>)
  const copy: Record<string, string> = {
    cliHeading: 'AI CLIs', cliIntro: 'CLI intro', cliDescription: 'CLI description',
    cliManageNamed: 'Manage {name}', memoryHeading: 'Memory', memoryIntro: 'Memory intro',
    memoryDescription: 'Memory description', memoryManage: 'Manage memory', memoryProvider: 'Hindsight',
  }
  const t = (key: string, params?: Record<string, string>) =>
    (copy[key] ?? key).replace('{name}', params?.['name'] ?? '')
  const props = { close, openBundle, renderFactorySlot, t } as AgentPresetPanelProps
  render(<AgentPresetPanel {...props} />)

  expect(renderFactorySlot).toHaveBeenCalledOnce()
  expect(renderFactorySlot.mock.calls[0]?.[0]).toBe('settings.section.view')
  expect(renderFactorySlot.mock.calls[0]?.[1]?.id).toBe('agent-presets')
  screen.getByRole('button', { name: 'agent-presets' }).click()
  expect(close).toHaveBeenCalledOnce()
  expect(screen.getByRole('main')).toBeDefined()
  expect(screen.getByRole('heading', { name: 'AI CLIs' })).toBeDefined()
  expect(screen.getAllByText('CLI description')).toHaveLength(2)
  screen.getByRole('button', { name: 'Manage memory' }).click()
  expect(openBundle).toHaveBeenCalledWith('@maiko/hindsight-memory')
  screen.getByRole('button', { name: 'Manage Codex' }).click()
  expect(openBundle).toHaveBeenLastCalledWith('@deepseek-ai/dsh-subagent-codex')
})
