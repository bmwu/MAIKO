// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ChatProject, type ChatProjectProps } from '../src/client/ChatProject.tsx'
import type { ImWorkbenchState } from '../src/client/controller.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const sid = (value: string): SessionId => value as SessionId
const summary = (id: string, updatedAt: number, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  id: sid(id), title: id, displayTitle: id, running: false, blank: false, updatedAt, retainedBy: {}, ...overrides,
})

function sessions(rows: readonly SessionSummary[]): SessionListState {
  return {
    ids: rows.map(row => row.id),
    byId: Object.fromEntries(rows.map(row => [row.id, row])),
    phase: 'ready',
    projectionsBySession: {},
  }
}

function mount(state: ImWorkbenchState, rows: readonly SessionSummary[] = [], currentSessionId?: SessionId) {
  const source = createSnapshotStore(state)
  const open = vi.fn()
  const retry = vi.fn()
  const props = {
    openSession: open,
    retry,
    currentSessionId,
    useImWorkbench: bindSnapshotSelector(source),
    useSessions: (select: (value: SessionListState) => unknown) => select(sessions(rows)),
    t: makeTranslate(zh),
  } as ChatProjectProps
  return { source, open, retry, view: render(<ChatProject {...props} />) }
}

describe('ChatProject', () => {
  it('starts folded, then shows real IM Sessions in update order and opens the selected conversation', () => {
    const older = summary('older', 10, { displayTitle: '飞书项目群' })
    const newer = summary('newer', 20, { displayTitle: '外部客户', running: true })
    const project = mount({ phase: 'ready', sessions: [
      { sessionId: older.id, platforms: ['feishu'], chatCount: 1 },
      { sessionId: newer.id, platforms: ['feishu', 'qq'], chatCount: 3 },
    ] }, [older, newer], newer.id)

    const toggle = project.view.getByRole('button', { name: '聊天' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(project.view.queryByRole('button', { name: '打开外部客户' })).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const buttons = project.view.getAllByRole('button').map(button => button.textContent)
    expect(buttons).toEqual(['聊天2', '外部客户多平台 · 3 个聊天', '飞书项目群飞书 · 1 个聊天'])
    const selected = project.view.getByRole('button', { name: '打开外部客户' })
    expect(selected.getAttribute('aria-current')).toBe('page')
    fireEvent.click(project.view.getByRole('button', { name: '打开飞书项目群' }))
    expect(project.open).toHaveBeenCalledWith(older.id)
  })

  it('shows honest loading, empty and retryable error states only after expansion', () => {
    const project = mount({ phase: 'loading', sessions: [] })
    expect(project.view.queryByText('正在加载外部聊天…')).toBeNull()
    fireEvent.click(project.view.getByRole('button', { name: '聊天' }))
    expect(project.view.getByRole('status').textContent).toBe('正在加载外部聊天…')

    act(() => { project.source.set({ phase: 'ready', sessions: [] }) })
    expect(project.view.getByText('暂无外部聊天；连接飞书后会显示在这里。')).toBeDefined()

    act(() => { project.source.set({ phase: 'error', sessions: [] }) })
    const alert = project.view.getByRole('alert')
    expect(alert.textContent).toContain('暂时无法读取外部聊天。')
    fireEvent.click(within(alert).getByRole('button', { name: '重试' }))
    expect(project.retry).toHaveBeenCalledOnce()
  })

  it('keeps known conversations visible while their replacement stream reconnects or fails', () => {
    const row = summary('known', 10, { displayTitle: '', title: '' })
    const project = mount({ phase: 'error', sessions: [
      { sessionId: row.id, platforms: [], chatCount: 2 },
    ] }, [row])
    fireEvent.click(project.view.getByRole('button', { name: '聊天' }))
    expect(project.view.getByRole('button', { name: '打开外部' }).textContent).toContain('外部 · 2 个聊天')
    expect(project.view.queryByRole('alert')).toBeNull()
  })

  it('uses stable fallback ordering, titles and every single-platform label', () => {
    const titled = summary('b-titled', 0, { displayTitle: '', title: '标题回退' })
    const qq = summary('c-qq', 0, { displayTitle: '', title: '' })
    const project = mount({ phase: 'ready', sessions: [
      { sessionId: titled.id, platforms: ['feishu'], chatCount: 1 },
      { sessionId: qq.id, platforms: ['qq'], chatCount: 1 },
      { sessionId: sid('a-sparse'), platforms: [undefined as never], chatCount: 1 },
    ] }, [titled, qq])
    fireEvent.click(project.view.getByRole('button', { name: '聊天' }))
    expect(project.view.getAllByRole('button').map(button => button.textContent)).toEqual([
      '聊天3', '外部外部 · 1 个聊天', '标题回退飞书 · 1 个聊天', 'QQQQ · 1 个聊天',
    ])
    project.view.unmount()

    const reverse = mount({ phase: 'ready', sessions: [
      { sessionId: sid('a-sparse'), platforms: [], chatCount: 1 },
      { sessionId: titled.id, platforms: ['feishu'], chatCount: 1 },
    ] }, [titled])
    fireEvent.click(reverse.view.getByRole('button', { name: '聊天' }))
    expect(reverse.view.getAllByRole('button')).toHaveLength(3)
    reverse.view.unmount()
  })
})
