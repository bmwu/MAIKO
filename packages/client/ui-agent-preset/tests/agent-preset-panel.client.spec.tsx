// @vitest-environment jsdom
/** The AI destination delegates to the existing settings-section Factory. */
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AgentPresetPanel, type AgentPresetPanelProps } from '../src/client/AgentPresetPanel.tsx'

it('renders the canonical Agent preset section and forwards its leave action', () => {
  const close = vi.fn()
  const renderFactorySlot = vi.fn((_name: string, props: { id: string; close: () => void }) =>
    <button type="button" onClick={props.close}>{props.id}</button>)
  const props = { close, renderFactorySlot } as AgentPresetPanelProps
  render(<AgentPresetPanel {...props} />)

  expect(renderFactorySlot).toHaveBeenCalledOnce()
  expect(renderFactorySlot.mock.calls[0]?.[0]).toBe('settings.section.view')
  expect(renderFactorySlot.mock.calls[0]?.[1]?.id).toBe('agent-presets')
  screen.getByRole('button', { name: 'agent-presets' }).click()
  expect(close).toHaveBeenCalledOnce()
  expect(screen.getByRole('main')).toBeDefined()
})
