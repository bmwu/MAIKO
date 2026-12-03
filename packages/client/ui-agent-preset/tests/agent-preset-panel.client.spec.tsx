// @vitest-environment jsdom
/** The AI destination delegates to the existing settings-section Factory. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { AgentPresetPanel, type AgentPresetPanelProps } from '../src/client/AgentPresetPanel.tsx'

afterEach(cleanup)

const copy: Record<string, string> = {
  cliHeading: 'AI CLIs', cliIntro: 'CLI intro', cliDescription: 'CLI description',
  cliManageNamed: 'Manage {name}', memoryHeading: 'Memory', memoryIntro: 'Memory intro',
  memoryDescription: 'Memory description', memoryManage: 'Manage memory', memoryProvider: 'Hindsight',
  skillsHeading: 'Skills', skillsIntro: 'Skills intro', skillsSearchLabel: 'Search Skills',
  skillsSearchPlaceholder: 'Search Skills', skillsLoading: 'Loading Skills', skillsNoSession: 'Select a conversation',
  skillsEmpty: 'No Skills', skillsEmptySearch: 'No matching Skills', skillsFailed: 'Failed: {message}',
  skillsRetry: 'Retry', skillsUserOnly: 'User only', skillsModelAvailable: 'Agent available', skillsOpen: 'Open source',
  teamHeading: 'Agent Teams', teamIntro: 'Team intro', teamNoSession: 'Select a Team conversation',
  teamChild: 'Child conversation', teamManaged: 'Root-managed', teamOpen: 'Open conversation',
  teamLoading: 'Loading Team', teamEnabledDescription: 'Team enabled', teamDisabledDescription: 'Team disabled',
  teamOn: 'On', teamOff: 'Off', teamPending: 'Pending', teamActive: 'In progress', teamCompleted: 'Completed',
  teamFailed: 'Board warning: {message}',
}

const t = (key: string, params?: Record<string, string>) => (copy[key] ?? key)
  .replace('{name}', params?.['name'] ?? '').replace('{message}', params?.['message'] ?? '')

function sessionsHook(state: SessionListState): AgentPresetPanelProps['useSessions'] {
  return function select<S>(selector: (value: SessionListState) => S): S {
    return selector(state)
  }
}

function panelProps(overrides: Partial<AgentPresetPanelProps> = {}): AgentPresetPanelProps {
  const sessions = {
    ids: ['inactive' as never], phase: 'ready' as const, projectionsBySession: {},
    byId: { inactive: { id: 'inactive' as never, displayTitle: 'Inactive', running: false, blank: false, updatedAt: 0, retainedBy: {} } },
  }
  return {
    close: vi.fn(), openBundle: vi.fn(),
    renderFactorySlot: vi.fn((_name: string, props: { id: string; close: () => void }) =>
      <button type="button" onClick={props.close}>{props.id}</button>),
    useSessions: sessionsHook(sessions),
    useSkillCatalogRevision: selector => selector(0),
    listSkills: vi.fn(async () => []), openSkill: vi.fn(), openConversation: vi.fn(), t,
    ...overrides,
  } as AgentPresetPanelProps
}

it('renders the canonical Agent preset section and forwards its leave action', () => {
  const props = panelProps()
  render(<AgentPresetPanel {...props} />)

  expect(props.renderFactorySlot).toHaveBeenCalledOnce()
  expect(vi.mocked(props.renderFactorySlot).mock.calls[0]?.[0]).toBe('settings.section.view')
  expect(vi.mocked(props.renderFactorySlot).mock.calls[0]?.[1]).toMatchObject({ id: 'agent-presets' })
  screen.getByRole('button', { name: 'agent-presets' }).click()
  expect(props.close).toHaveBeenCalledOnce()
  expect(screen.getByRole('main')).toBeDefined()
  expect(screen.getByRole('heading', { name: 'AI CLIs' })).toBeDefined()
  expect(screen.getByRole('heading', { name: 'Skills' })).toBeDefined()
  expect(screen.getByRole('heading', { name: 'Agent Teams' })).toBeDefined()
  expect(screen.getByText('Select a conversation')).toBeDefined()
  expect(screen.getByText('Select a Team conversation')).toBeDefined()
  expect(screen.getAllByText('CLI description')).toHaveLength(2)
  screen.getByRole('button', { name: 'Manage memory' }).click()
  expect(props.openBundle).toHaveBeenCalledWith('@maiko/hindsight-memory')
  screen.getByRole('button', { name: 'Manage Codex' }).click()
  expect(props.openBundle).toHaveBeenLastCalledWith('@deepseek-ai/dsh-subagent-codex')
})

it('summarizes the selected root conversation Team projection and opens its canonical conversation', async () => {
  const sessionId = 'session-team' as never
  const openConversation = vi.fn()
  const props = panelProps({
    useSessions: sessionsHook({
      ids: [sessionId], phase: 'ready',
      byId: { [sessionId]: { id: sessionId, displayTitle: 'Project team', running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } } },
      projectionsBySession: { [sessionId]: { state: 'ready', error: null, values: { agentTeam: {
        enabled: true, failure: 'replayed warning', tasks: [
          { id: 'task-1', revision: 1, subject: 'Pending', description: '', status: 'pending', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
          { id: 'task-2', revision: 1, subject: 'Active', description: '', status: 'in_progress', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
          { id: 'task-3', revision: 1, subject: 'Done', description: '', status: 'completed', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] },
        ],
      } } } },
    } as never),
    openConversation,
  })
  render(<AgentPresetPanel {...props} />)

  const section = screen.getByRole('heading', { name: 'Agent Teams' }).closest('section')
  if (section === null) throw new Error('Agent Teams section missing')
  expect(within(section).getByText('Project team')).toBeDefined()
  expect(within(section).getByText('On')).toBeDefined()
  expect(within(section).getByText('Team enabled')).toBeDefined()
  expect(within(section).getAllByText('1')).toHaveLength(3)
  expect(within(section).getByRole('alert').textContent).toContain('replayed warning')
  within(section).getByRole('button', { name: 'Open conversation' }).click()
  expect(openConversation).toHaveBeenCalledExactlyOnceWith(sessionId)
})

it('keeps Team loading, disabled, and child ownership states source-aligned', () => {
  const sessionId = 'session-team-states' as never
  const openConversation = vi.fn()
  const session = { id: sessionId, displayTitle: 'Team states', running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } }
  const view = render(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook({ ids: [sessionId], phase: 'ready', byId: { [sessionId]: session }, projectionsBySession: {} } as never),
    openConversation,
  })} />)
  expect(screen.getByText('Loading Team')).toBeDefined()

  view.rerender(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook({
      ids: [sessionId], phase: 'ready', byId: { [sessionId]: session },
      projectionsBySession: { [sessionId]: { state: 'ready', error: null, values: { agentTeam: { enabled: false, tasks: [] } } } },
    } as never), openConversation,
  })} />)
  expect(screen.getByText('Off')).toBeDefined()
  expect(screen.getByText('Team disabled')).toBeDefined()

  view.rerender(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook({
      ids: [sessionId], phase: 'ready', projectionsBySession: {},
      byId: { [sessionId]: { ...session, origin: 'subagent' } },
    } as never), openConversation,
  })} />)
  expect(screen.getByText('Child conversation')).toBeDefined()
  expect(screen.getByText('Root-managed')).toBeDefined()
  screen.getByRole('button', { name: 'Open conversation' }).click()
  expect(openConversation).toHaveBeenCalledExactlyOnceWith(sessionId)
})

it('loads, filters, labels, and opens the selected conversation Skill catalog', async () => {
  const sessionId = 'session-skills' as never
  const listSkills = vi.fn(async () => [{
    name: 'document-writer', description: 'Write maintained documents', modelInvocable: true, path: '/repo/SKILL.md',
  }, {
    name: 'private-checklist', description: 'Run a private checklist', modelInvocable: false,
  }])
  const openSkill = vi.fn()
  const props = panelProps({
    useSessions: sessionsHook({
      ids: [sessionId], phase: 'ready', projectionsBySession: {},
      byId: { [sessionId]: { id: sessionId, displayTitle: 'Skills', running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } } },
    }),
    listSkills, openSkill,
  } as never)
  render(<AgentPresetPanel {...props} />)

  expect(await screen.findByText('/document-writer')).toBeDefined()
  expect(screen.getByText('Agent available')).toBeDefined()
  expect(screen.getByText('User only')).toBeDefined()
  expect(listSkills).toHaveBeenCalledWith(sessionId, expect.any(AbortSignal))
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search Skills' }), { target: { value: 'private' } })
  expect(screen.queryByText('/document-writer')).toBeNull()
  expect(screen.getByText('/private-checklist')).toBeDefined()
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search Skills' }), { target: { value: 'missing' } })
  expect(screen.getByText('No matching Skills')).toBeDefined()
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search Skills' }), { target: { value: 'document' } })
  screen.getByRole('button', { name: 'Open source' }).click()
  expect(openSkill).toHaveBeenCalledWith(sessionId, expect.objectContaining({ name: 'document-writer' }))
})

it('keeps a failed Skill read retryable', async () => {
  const sessionId = 'session-retry' as never
  const listSkills = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce('transport')
    .mockResolvedValueOnce([{ name: 'recovered', description: 'Recovered Skill', modelInvocable: true }])
  const props = panelProps({
    useSessions: sessionsHook({
      ids: [sessionId], phase: 'ready', projectionsBySession: {},
      byId: { [sessionId]: { id: sessionId, displayTitle: 'Retry', running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } } },
    }),
    listSkills,
  } as never)
  render(<AgentPresetPanel {...props} />)

  expect((await screen.findByRole('alert')).textContent).toContain('Failed: offline')
  screen.getByRole('button', { name: 'Retry' }).click()
  expect((await screen.findByRole('alert')).textContent).toContain('Failed: transport')
  screen.getByRole('button', { name: 'Retry' }).click()
  expect(await screen.findByText('/recovered')).toBeDefined()
  expect(listSkills).toHaveBeenCalledTimes(3)
})

it('renders an empty catalog and ignores late success and failure after cancellation', async () => {
  const first = Promise.withResolvers<readonly []>()
  const second = Promise.withResolvers<readonly []>()
  const listSkills = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValue([])
  const state = (id?: string) => id === undefined
    ? { ids: [], byId: {}, phase: 'ready' as const, projectionsBySession: {} }
    : {
      ids: [id as never], phase: 'ready' as const, projectionsBySession: {},
      byId: { [id]: { id: id as never, displayTitle: id, running: false, blank: false, updatedAt: 1, retainedBy: { mainView: 1 } } },
    }
  const view = render(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook(state('one')), listSkills,
  } as never)} />)
  view.rerender(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook(state('two')), listSkills,
  } as never)} />)
  await act(async () => { first.resolve([]); await first.promise })
  view.rerender(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook(state()), listSkills,
  } as never)} />)
  await act(async () => { second.reject(new Error('late')); await second.promise.catch(() => {}) })
  view.rerender(<AgentPresetPanel {...panelProps({
    useSessions: sessionsHook(state('empty')), listSkills,
  } as never)} />)
  expect(await screen.findByText('No Skills')).toBeDefined()
})
