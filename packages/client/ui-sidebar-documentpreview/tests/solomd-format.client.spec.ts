/** Exercise the Markdown changes produced by the visual editor. */
import { expect, it } from 'vitest'
import { formatSelection, isBubbleSelection } from '../src/client/markdown/format-selection.ts'
import { editableTable, cellChange } from '../src/client/markdown/live-tables.ts'
import { clipboardTableToMarkdown, isTableOnlyHtml, htmlTableToMarkdown, formatMarkdownTable, tsvToMarkdown } from '../src/client/markdown/table-paste.ts'
import {
  displayWidth, isDelimiterRow, serializeTable, applyTableAction, colAfterAction, deleteRow, emptyTable, moveRow, moveColumn,
  parseTable, rowAfterAction,
  setAlign, setCell, splitRow, stepCell, stepCellVertical, tableActionEnabled,
} from '../src/client/markdown/table-model.ts'

it('adds and removes only the chosen delimiter around Chinese text and selects the link destination', () => {
  for (const [kind, marker] of [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['inline', '`']] as const) {
    const result = formatSelection('周报', 0, 2, kind)
    expect(result.insert).toBe(marker + '周报' + marker)
    expect(formatSelection(result.insert, result.selFrom, result.selTo, kind).insert).toBe('周报')
    expect(formatSelection(result.insert, 0, result.insert.length, kind).insert).toBe('周报')
  }
  expect(formatSelection('***合并***', 3, 5, 'bold')).toMatchObject({ from: 1, to: 7, insert: '合并' })
  expect(formatSelection('周报', 0, 2, 'link')).toMatchObject({ insert: '[周报](url)', selFrom: 5, selTo: 8 })
  expect(formatSelection('https://a', 0, 9, 'link').insert).toBe('[](https://a)')
  expect(['', '  ', '内容'].map(isBubbleSelection)).toEqual([false, false, true])
})

it('preserves padding, inline syntax, escaped pipes and untouched cells, refusing ragged rows', () => {
  const line = '  |  A\\|B  | `q` | [标题](a.md) |'
  expect(cellChange(line, 0, 'A|B')).toBeUndefined()
  expect(cellChange(line, 4, 'x')).toBeUndefined()
  const edit = cellChange(line, 1, '值|1')
  expect(edit).toBeDefined()
  if (edit) expect(line.slice(0, edit.from) + edit.insert + line.slice(edit.to)).toBe(line.replace('`q`', '值\\|1'))
  expect(cellChange('a | b', 0, '空')).toEqual({ from: 0, to: 1, insert: '空' })
  expect(cellChange('| x | z |', 0, 'x\ny')).toBeUndefined()
  expect(editableTable('a | b\n--- | ---\nonly')).toBeNull()
  expect(editableTable('|a|\n|--|\n|x|y|')).toBeNull()
  expect(editableTable('a | b\n--- | ---\nx | y')).toMatchObject({ header: ['a', 'b'] })
  expect(editableTable('no table')).toBeNull()
  expect(splitRow('|  |')).toEqual([''])
})

it('handles table action edges and keeps the caret on the inserted or moved row', () => {
  const t = emptyTable(2, 2)
  for (const action of ['row-up', 'row-down', 'row-delete'] as const) {
    expect(applyTableAction(t, action, -1, 0)).toBe(t)
  }
  expect(applyTableAction(t, 'table-delete', 0, 0)).toBe(t)
  expect(applyTableAction(t, 'row-below', -1, 0).rows).toHaveLength(3)
  expect(applyTableAction(t, 'row-up', 1, 0).rows).toHaveLength(2)
  expect(applyTableAction(t, 'col-move-right', 1, 0).header).toHaveLength(2)
  expect(applyTableAction(t, 'align-left', 1, 0).aligns[0]).toBe('left')
  expect(applyTableAction(t, 'align-center', 1, 0).aligns[0]).toBe('center')
  expect(applyTableAction(t, 'align-all-left', 1, 0).aligns).toEqual(['left', 'left'])
  expect(rowAfterAction('row-below', -1, t)).toBe(0)
  expect(rowAfterAction('row-delete', 0, emptyTable(1, 0))).toBe(-1)
  expect(rowAfterAction('row-up', 1, t)).toBe(0)
  expect(rowAfterAction('row-down', 0, t)).toBe(1)
  expect(colAfterAction('col-delete', 2, t)).toBe(1)
  expect(tableActionEnabled(t, 'align-all-left', 0, 0)).toBe(true)
  expect(tableActionEnabled(t, 'align-center', 0, -1)).toBe(false)
  expect(stepCell(emptyTable(0, 0), 0, 0, 1)).toBeNull()
  expect(stepCellVertical(t, 0, -1, 1)).toBeNull()
  expect(stepCellVertical(t, 0, 2, 1)).toBeNull()
  expect(stepCellVertical(emptyTable(0, 0), 0, 0, 1)).toBeNull()
  expect(setAlign(t, -1, null)).toBe(t)
  expect(setCell(t, 7, 0, 'x')).toBe(t)
  expect(deleteRow(t, -1)).toBe(t)
  expect(moveRow(t, 7, 1)).toBe(t)
  expect(moveColumn(t, -1, 1)).toBe(t)
  expect(parseTable('a|b\n---|---\n1|2\n')?.rows).toHaveLength(1)
})

it('decodes spreadsheet entities and row spans and ignores empty, nested or mixed clipboard data', () => {
  const html = '<table><tr><th rowspan="2" align="right">&#x5468;&#25253;</th><th style="text-align:center">B</th></tr><tr><td>1</td></tr></table>'
  expect(htmlTableToMarkdown(html)).toContain('周报')
  expect(htmlTableToMarkdown('<table><tr><td colspan="2">merged</td></tr></table>')).toContain('| merged |  |')
  expect(htmlTableToMarkdown('<table><tr><td>&#99999999;</td><td>&#xffffff;</td></tr></table>')).toContain('&#99999999;')
  for (const sample of ['', 'abc', '<table>', '<table><table></table></table>', '<table><tr></tr></table>']) {
    expect(htmlTableToMarkdown(sample)).toBeNull()
  }
  for (const rows of [[], [[]], [['', '']]]) expect(formatMarkdownTable(rows)).toBeNull()
  for (const plain of ['', 'plain', 'a\tb', '\ta\n\tb', 'a\tb\nplain', 'a\tb\nx\ty\tz']) {
    expect(tsvToMarkdown(plain)).toBeNull()
  }
})

it('keeps East Asian column widths, GFM padding and partial clipboard rows stable', () => {
  expect(displayWidth('가豈︰Ａ￠😀🤗')).toBe(14)
  expect(isDelimiterRow('|---||')).toBe(true)
  expect(isDelimiterRow('no-pipe')).toBe(false)
  expect(parseTable('')).toBeNull()
  expect(parseTable('a|b|c\n---|---')?.aligns).toEqual([null, null, null])
  expect(parseTable('a|b\n---|---|---')?.header).toEqual(['a', 'b', ''])
  expect(serializeTable({ header: ['a', 'b'], rows: [['x']], aligns: [] })).toContain('x')
  const model = emptyTable()
  expect(setCell(model, 0, -1, 'z')).toBe(model)
  expect(formatMarkdownTable([['a', 'b'], ['c']], ['left', null])).toContain(':---')
  expect(formatMarkdownTable([['\na\n\nb\n', 'x']])).toContain('a<br><br>b')
  expect(htmlTableToMarkdown('<table><tr><td rowspan="3"><br><br>A<br><br></td><td></td></tr><tr><td>B</td></tr><tr><td>C</td></tr></table>')).toContain('C')
  expect(isTableOnlyHtml('<img src="a"><table></table>')).toBe(false)
  expect(clipboardTableToMarkdown('<table></table>', undefined)).toBeNull()
  expect(clipboardTableToMarkdown(undefined, undefined)).toBeNull()
})
