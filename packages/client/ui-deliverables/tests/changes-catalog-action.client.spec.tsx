// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { changesSummaryUrl, type ChangesSummary } from '../src/changes.ts'
import {
  ChangesCatalogAction, type ChangesCatalogActionProps,
} from '../src/client/ChangesCatalogAction.tsx'
import { en } from '../src/client/locales.ts'
import type { ChangesCatalogSnapshot } from '../src/client/turn-deliverables.ts'

const SESSION = 'changes-session' as SessionId
const summary: ChangesSummary = {
  turn: 4,
  cwd: '/workspace',
  files: [
    { path: 'docs/plan.md', display: 'docs/plan.md', added: 5, deleted: 1 },
    { path: 'docs/notes.md', display: 'docs/notes.md', added: 2, deleted: 0 },
  ],
  total: 2,
  added: 7,
  deleted: 1,
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function fixture(
  catalog: ChangesCatalogSnapshot | undefined,
  summaries: Record<string, ChangesSummary | 'missing' | 'loading'> = {},
) {
  const catalogStore = createSnapshotStore(catalog)
  const summaryStore = createSnapshotStore(summaries)
  const diffStore = createSnapshotStore({})
  const useStore = <State,>(store: ReturnType<typeof createSnapshotStore<State>>) =>
    <Selected,>(select: (value: State) => Selected): Selected =>
      select(useSyncExternalStore(
        listener => store.subscribe(listener),
        () => store.getSnapshot(),
      ))
  const loadChangesSummary = vi.fn(async () => {})
  const loadChangesDiff = vi.fn(async () => {})
  const openChangesReview = vi.fn()
  const props = {
    sessionId: SESSION,
    useChangesCatalog: useStore(catalogStore),
    useChangesSummary: useStore(summaryStore),
    useChangesDiff: useStore(diffStore),
    loadChangesSummary,
    loadChangesDiff,
    openChangesReview,
    t: makeTranslate(en),
  } as ChangesCatalogActionProps
  return { props, catalogStore, summaryStore, loadChangesSummary, openChangesReview }
}

describe('ChangesCatalogAction', () => {
  it('stays absent until the Session has a recorded change announcement', () => {
    for (const catalog of [undefined, []] as const) {
      const f = fixture(catalog)
      const view = render(<ChangesCatalogAction {...f.props} />)
      expect(view.container.innerHTML).toBe('')
      expect(f.loadChangesSummary).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it('loads every announcement and shows a dismissible loading popover', async () => {
    const f = fixture([{ turn: 2, seq: 8 }, { turn: 4, seq: 19 }])
    render(<ChangesCatalogAction {...f.props} />)
    expect(f.loadChangesSummary).toHaveBeenCalledWith(SESSION, 8)
    expect(f.loadChangesSummary).toHaveBeenCalledWith(SESSION, 19)
    const trigger = screen.getByRole('button', { name: en['changes.catalog'] })
    fireEvent.click(trigger)
    expect(screen.getByRole('status').textContent).toBe(en['diff.loading'])
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' })
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    fireEvent.click(trigger)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the served summary and opens the selected file in the existing review tab', () => {
    const url = changesSummaryUrl(SESSION, 19)
    const f = fixture([{ turn: 4, seq: 19 }], { [url]: summary })
    render(<ChangesCatalogAction {...f.props} />)
    const trigger = screen.getByRole('button', { name: 'Edited 2 files' })
    expect(trigger.textContent).toBe('Changes2')
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: en['changes.catalog'] })
    expect(within(dialog).getByText('plan.md')).toBeDefined()
    expect(within(dialog).queryByText('docs/plan.md')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'View changes to docs/notes.md' }))
    expect(f.openChangesReview).toHaveBeenCalledWith({ sessionId: SESSION, seq: 19, turn: 4 }, 1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows only filenames while keeping same-named documents in different directories independently reviewable', () => {
    const files = ['docs/方案.md', 'archive/方案.md'].map(path => ({ path, display: path, added: 1, deleted: 0 }))
    const f = fixture([{ turn: 4, seq: 19 }], { [changesSummaryUrl(SESSION, 19)]: { ...summary, files } })
    render(<ChangesCatalogAction {...f.props} />)
    const trigger = screen.getByRole('button', { name: 'Edited 2 files' })
    for (const [index, file] of files.entries()) {
      fireEvent.click(trigger)
      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getAllByText('方案.md')).toHaveLength(2)
      const row = dialog.getByRole('button', { description: '/workspace/' + file.path })
      expect(row.textContent).not.toContain('/')
      fireEvent.click(row)
      expect(f.openChangesReview).toHaveBeenLastCalledWith({ sessionId: SESSION, seq: 19, turn: 4 }, index)
    }
  })

  it('counts unique paths, keeps each turn’s diff and ignores an expired summary', () => {
    const f = fixture([{ turn: 1, seq: 1 }, { turn: 2, seq: 8 }, { turn: 4, seq: 19 }], {
      [changesSummaryUrl(SESSION, 1)]: 'missing',
      [changesSummaryUrl(SESSION, 8)]: { ...summary, turn: 2 },
      [changesSummaryUrl(SESSION, 19)]: { ...summary, total: 1, files: [summary.files[1]!] },
    })
    render(<ChangesCatalogAction {...f.props} />)
    const trigger = screen.getByRole('button', { name: 'Edited 2 files' })
    fireEvent.click(trigger)
    const rows = screen.getAllByRole('button', { name: 'View changes to docs/notes.md' })
    expect(rows).toHaveLength(2)
    fireEvent.click(rows[1]!)
    expect(f.openChangesReview).toHaveBeenCalledWith({ sessionId: SESSION, seq: 8, turn: 2 }, 1)
    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('dismisses the portaled summary on an outside pointer', () => {
    const f = fixture([{ turn: 4, seq: 19 }], { [changesSummaryUrl(SESSION, 19)]: summary })
    render(<ChangesCatalogAction {...f.props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edited 2 files' }))
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('removes an open entry when the Host reports missing or empty changes', () => {
    const url = changesSummaryUrl(SESSION, 19)
    const f = fixture([{ turn: 4, seq: 19 }], { [url]: summary })
    render(<ChangesCatalogAction {...f.props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edited 2 files' }))
    act(() => { f.summaryStore.set({ [url]: 'missing' }) })
    expect(screen.queryByRole('button', { name: 'Edited 2 files' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()

    act(() => { f.summaryStore.set({ [url]: { ...summary, files: [], total: 0 } }) })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('retains a loading answer without starting a duplicate summary read', () => {
    const url = changesSummaryUrl(SESSION, 19)
    const f = fixture([{ turn: 4, seq: 19 }], { [url]: 'loading' })
    render(<ChangesCatalogAction {...f.props} />)
    expect(screen.getByRole('button', { name: en['changes.catalog'] })).toBeDefined()
    expect(f.loadChangesSummary).not.toHaveBeenCalled()
  })
})
