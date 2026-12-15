// @vitest-environment jsdom
/** Exercise the grid handoff independently of the browser's native cursor movement. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { liveTables } from '../src/client/markdown/live-tables.ts'

const grid = '| 项目 | 状态 |\n| --- | --- |\n| 甲 | 完成 |\n| 乙 | 进行中 |'

function openGrid(doc: string) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [EditorState.allowMultipleSelections.of(true), markdown({ extensions: [GFM] }), liveTables(key => key)],
    }),
  })
  onTestFinished(() => { view.destroy(); vi.restoreAllMocks() })
  view.focus()
  const press = (key: string) => runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor')
  const cellKey = (key: string, options = {}) => fireEvent.keyDown(document.activeElement!, { key, ...options })
  const select = (anchor: number) => { view.dispatch({ selection: { anchor } }) }
  return { view, press, cellKey, select }
}

it('enters from either side, moves a collapsed caret in the same column, and exits on the adjacent blank line', () => {
  const text = '前文\n\n' + grid + '\n\n后文'
  const { view, press, cellKey, select } = openGrid(text)
  const before = text.indexOf('|') - 1
  const after = text.lastIndexOf('|') + 2
  select(before)
  expect(press('ArrowDown')).toBe(true)
  expect(document.activeElement?.textContent).toBe('项目')
  expect(document.getSelection()?.isCollapsed).toBe(true)
  cellKey('ArrowDown')
  expect(document.activeElement?.textContent).toBe('甲')
  cellKey('ArrowDown')
  expect(document.activeElement?.textContent).toBe('乙')
  cellKey('ArrowDown')
  expect(view.hasFocus).toBe(true)
  expect(view.state.selection.main.head).toBe(after)
  expect(press('ArrowUp')).toBe(true)
  expect(document.activeElement?.textContent).toBe('乙')
  cellKey('ArrowUp')
  cellKey('ArrowUp')
  cellKey('ArrowUp')
  expect(view.hasFocus).toBe(true)
  expect(view.state.selection.main.head).toBe(before)
  expect(view.state.doc.toString()).toBe(text)
})

it('keeps IME, modifier arrows and document edges from moving or adding rows', () => {
  const { view, press, cellKey, select } = openGrid(grid)
  expect(press('ArrowUp')).toBe(false)
  select(grid.length)
  expect(press('ArrowDown')).toBe(false)
  const header = view.dom.querySelector('th')!
  header.focus()
  cellKey('ArrowUp')
  for (const options of [{ isComposing: true }, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    cellKey('ArrowDown', options)
    expect(document.activeElement).toBe(header)
  }
  const last = view.dom.querySelector<HTMLElement>('tbody tr:last-child td:last-child')!
  last.focus()
  cellKey('ArrowDown')
  expect(document.activeElement).toBe(last)
  expect(view.state.doc.toString()).toBe(grid)
})

it('leaves selection, composition, ordinary lines and a soft wrap before a table to CodeMirror', () => {
  const { view, press, select } = openGrid('正文\n第二行\n' + grid)
  expect(press('ArrowDown')).toBe(false)
  view.dispatch({ selection: { anchor: 3, head: 5 } })
  expect(press('ArrowDown')).toBe(false)
  view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4)]) })
  expect(press('ArrowDown')).toBe(false)
  select(4)
  const composing = vi.spyOn(view, 'composing', 'get').mockReturnValue(true)
  expect(press('ArrowDown')).toBe(false)
  composing.mockRestore()
  const move = vi.spyOn(view, 'moveVertically').mockReturnValue(EditorSelection.cursor(5))
  expect(press('ArrowDown')).toBe(false)
  move.mockReturnValue(EditorSelection.cursor(view.state.doc.length))
  expect(press('ArrowDown')).toBe(true)
  expect(document.activeElement?.textContent).toBe('项目')
})

it('waits for a virtualized grid and ignores its delayed focus request after a selection change', () => {
  const { view, press, select } = openGrid('前文\n\n' + grid)
  const frame = view.contentDOM.querySelector<HTMLElement>('[data-table-from]')!
  const start = frame.dataset.tableFrom!
  const measure = vi.spyOn(view, 'requestMeasure')
  for (const stay of [false, true]) {
    select(3)
    delete frame.dataset.tableFrom
    expect(press('ArrowDown')).toBe(true)
    const request = measure.mock.calls.at(-1)?.[0]
    frame.dataset.tableFrom = start
    if (!stay) select(0)
    const current = request!.read(view)
    request!.write!(current, view)
    expect(document.activeElement).toBe(stay ? frame.querySelector('th') : view.contentDOM)
  }
})
