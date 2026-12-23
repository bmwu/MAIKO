// @vitest-environment jsdom
/** Markdown preview uses one accumulated document across page arrivals and EOF. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { undo } from '@codemirror/commands'
import { forceParsing } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { MarkdownBody, type MarkdownBodyProps } from '../src/client/markdown/MarkdownBody.tsx'
import { en, zh } from '../src/client/markdown/locales.ts'
import type { DocumentContent, DocumentEditorOwner } from '../src/client/document/contract.ts'

const drawDiagram = vi.hoisted(() => vi.fn(async (_id: string, code: string) => {
  if (code === 'invalid') throw new Error('Bad diagram')
  return { svg: '<svg viewBox="0 0 300 100"><foreignObject><p>start<br>' + code + '</p></foreignObject></svg>' }
}))
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: drawDiagram } }))

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function content(pageTexts: readonly string[], eof: boolean): DocumentContent {
  let offset = 1
  const pages = pageTexts.map((text) => {
    const lines = text.split('\n').length
    const page = { offset, text, lines }
    offset += lines
    return page
  })
  return { kind: 'text', text: pageTexts.join('\n'), pages, eof }
}

// Unused framework seats belong to the slot integration tests.
function props(
  value: DocumentContent, t: MarkdownBodyProps['t'] = makeTranslate(en), absolutePath?: string,
  editor?: DocumentEditorOwner,
): MarkdownBodyProps {
  return {
    useTabInfo: () => ({ tab: { visible: true, navigation: { revision: 0 } } }),
    resourceAddress: 'dsh-resource://file/session/markdown/notes.md', content: value, wrap: false, t,
    scrollportRef: vi.fn(), fileDrag: { prepare: vi.fn(), reportFailure: vi.fn() },
    ...(editor === undefined ? {} : { editor }),
    useStore: selector => selector({ layout: 'centered' }),
    useResource: () => ({
      status: absolutePath === undefined ? 'loading' : 'live',
      value: absolutePath === undefined ? undefined : { absolutePath, version: 'v1' },
      failure: undefined,
    }),
  } as MarkdownBodyProps
}

describe('MarkdownBody', () => {
  function weekly(text: string) {
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text, savedText: text, saving: false, failure: undefined,
      saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const fixture = props(content([text], true), makeTranslate(zh), '/work/week.md', editor)
    const view = render(<MarkdownBody {...fixture} />)
    const cm = EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor')!)!
    return { view, cm, editor, fixture }
  }

  it.each(['\n', '\r\n'])('opens on the body with properties folded, without saving until typing (%j)', (eol) => {
    const prefix = ['---', 'title: Demo', '---', ''].join(eol)
    const { view, cm, editor } = weekly(prefix + '正文')
    const card = () => view.container.querySelector('[data-markdown-live-widget="properties"]')
    expect(card()?.textContent).toBe('titleDemo')
    expect(cm.state.selection.main.head).toBe(cm.state.doc.line(4).from)
    expect(editor.update).not.toHaveBeenCalled()
    act(() => { cm.dispatch(cm.state.replaceSelection('新')) })
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(prefix + '新正文')
    fireEvent.mouseDown(card()!)
    expect(card()).toBeNull()
    expect(cm.contentDOM.textContent).toContain('title: Demo')
    act(() => { cm.dispatch({ selection: { anchor: cm.state.doc.length } }) })
    expect(card()?.textContent).toBe('titleDemo')
    expect(editor.update).toHaveBeenCalledOnce()
  })

  it.each(['正文', '\n正文'])('keeps metadata-only files intact and separates the first input %j exactly once', (input) => {
    const text = '---\ntitle: Demo\n---'
    const { view, cm, editor } = weekly(text)
    expect(view.container.querySelector('[data-markdown-live-widget="properties"]')).not.toBeNull()
    expect(editor.update).not.toHaveBeenCalled()
    act(() => { cm.dispatch({ ...cm.state.replaceSelection(input), userEvent: 'input.type' }) })
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(text + '\n正文')
    expect(cm.state.selection.main.head).toBe(cm.state.doc.length)
  })

  it('starts after a hidden heading marker and leaves plain or unfinished documents at the beginning', () => {
    const { cm, editor } = weekly('\uFEFF---\ntitle: Demo\n...\n# 标题')
    act(() => { cm.dispatch(cm.state.replaceSelection('新')) })
    expect(editor.update).toHaveBeenCalledWith('\uFEFF---\ntitle: Demo\n...\n# 新标题')
    expect(weekly('普通正文').cm.state.selection.main.head).toBe(0)
    expect(weekly('---\ntitle: incomplete').cm.state.selection.main.head).toBe(0)
  })

  it('formats the selected text as one transaction and keeps the selection bar out of code and IME', () => {
    const { view, cm, editor } = weekly('周报\n\n~~~css\np {}\n~~~\n\n~~~html\n<div>\n~~~')
    act(() => { cm.dispatch({ selection: { anchor: 0, head: 2 } }) })
    const bold = view.getByLabelText('加粗')
    fireEvent.mouseDown(bold)
    const composing = vi.spyOn(cm, 'composing', 'get').mockReturnValue(true)
    fireEvent.click(bold)
    expect(editor.update).not.toHaveBeenCalled()
    composing.mockRestore()
    fireEvent.click(bold)
    expect(cm.state.doc.toString()).toMatch(/^\*\*周报\*\*/)
    expect(editor.update).toHaveBeenCalledOnce()
    fireEvent.compositionStart(cm.contentDOM)
    expect(cm.dom.classList.contains('maiko-composing')).toBe(true)
    fireEvent.compositionEnd(cm.contentDOM)
    expect(cm.dom.classList.contains('maiko-composing')).toBe(false)
    const start = cm.state.doc.toString().indexOf('p {}')
    act(() => { cm.dispatch({ selection: { anchor: start, head: start + 2 } }) })
    expect(view.queryByLabelText('加粗')).toBeNull()
  })

  it('inserts an empty table at a blank line, validates its size and converts TSV outside code only', () => {
    const { view, cm } = weekly('')
    fireEvent.click(view.getByLabelText('插入表格'))
    const rows = view.getByLabelText('正文行数')
    fireEvent.change(rows, { target: { value: '101' } })
    fireEvent.click(view.getByLabelText('插入表格'))
    expect(cm.state.doc.length).toBe(0)
    fireEvent.change(rows, { target: { value: '2' } })
    fireEvent.click(view.getByLabelText('插入表格'))
    expect(view.container.querySelectorAll('tbody td')).toHaveLength(6)
    fireEvent.paste(cm.contentDOM, { clipboardData: { getData: (type: string) => type === 'text/plain' ? '姓名\t状态\n甲\t完成' : '' } })
    expect(cm.state.doc.toString()).toContain('完成')
    expect(view.container.querySelectorAll('table')).toHaveLength(2)
  })

  it('renders bold header and body text, revealing only the focused cell source and preserving pipes and inline code', () => {
    const text = '| **任务** | 状态 |\n| --- | --- |\n| 前 **甲\\|乙** 后 | __完成__ |\n| ***重点*** | `**示例**` |'
    const { view, editor } = weekly(text)
    const [first, second, nested, literal] = view.getAllByRole('cell')
    expect(view.container.querySelector('th strong')?.textContent).toBe('任务')
    expect(first!.querySelector('strong')?.textContent).toBe('甲|乙')
    expect(nested!.querySelector('em strong')?.textContent).toBe('重点')
    expect(literal!.querySelector('strong')).toBeNull()
    act(() => { first!.focus() })
    expect(first!.textContent).toBe('前 **甲|乙** 后')
    expect(second!.querySelector('strong')?.textContent).toBe('完成')
    act(() => { second!.focus() })
    expect(first!.textContent).toBe('前 甲|乙 后')
    expect(second!.textContent).toBe('__完成__')
    expect(editor.update).not.toHaveBeenCalled()
    second!.textContent = '**交付**'
    fireEvent.input(second!)
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(text.replace('__完成__', '**交付**'))
    act(() => { second!.blur() })
    expect(second!.querySelector('strong')?.textContent).toBe('交付')
  })

  it('toggles bold on a selected part of a cell by shortcut and toolbar, keeping the selection and other cells intact', () => {
    const text = '| A | B |\n| --- | --- |\n| 已完成 | **保留** |'
    const { view, cm } = weekly(text)
    const cell = view.getByText('已完成')
    act(() => { cell.focus() })
    const selection = document.getSelection()!
    selection.setBaseAndExtent(cell.firstChild!, 1, cell.firstChild!, 3)
    fireEvent.keyDown(cell, { key: 'b', metaKey: true })
    expect(cm.state.doc.toString()).toBe(text.replace('已完成', '已**完成**'))
    expect(selection.toString()).toBe('完成')
    const button = view.getByLabelText('加粗')
    fireEvent.mouseDown(button)
    fireEvent.click(button)
    expect(cm.state.doc.toString()).toBe(text)
    selection.collapseToEnd()
    fireEvent.keyDown(cell, { key: 'b', ctrlKey: true })
    expect(cm.state.doc.toString()).toBe(text)
    selection.removeAllRanges()
    fireEvent.click(button)
    selection.selectAllChildren(cell)
    fireEvent.compositionStart(cell)
    fireEvent.click(button)
    fireEvent.compositionEnd(cell)
    expect(cm.state.doc.toString()).toBe(text)
  })

  it('refreshes inactive cells on external Markdown edits and ignores selections outside the focused cell', () => {
    const { view, cm } = weekly('| A | B |\n| --- | --- |\n| x | y |')
    const cell = view.getByText('x')
    act(() => { cell.focus() })
    const start = cm.state.doc.toString().indexOf('y')
    act(() => { cm.dispatch({ changes: { from: start, to: start + 1, insert: '**新值**' } }) })
    const other = view.getByText('新值')
    expect(other.tagName).toBe('STRONG')
    document.getSelection()!.selectAllChildren(other)
    fireEvent.keyDown(cell, { key: 'b', ctrlKey: true })
    expect(cm.state.doc.toString()).toContain('| x | **新值** |')
    cell.textContent = '****'
    fireEvent.input(cell)
    document.getSelection()!.selectAllChildren(cell)
    fireEvent.keyDown(cell, { key: 'b', ctrlKey: true })
    expect(cell.textContent).toBe('')
    act(() => { cell.blur() })
    document.getSelection()!.selectAllChildren(other)
    fireEvent.click(view.getByLabelText('加粗'))
    expect(other.textContent).toBe('新值')
  })

  it.each(['edit', 'read'] as const)('renders only actual break tags and keeps inline formatting in %s cells', (mode) => {
    const text = [
      '| 一<br>二 | 说明 |', '| --- | --- |',
      '| **重点**<BR/>第二行<br />第三行 | `<br>` 和 \\<br> |',
      '| <br onclick="bad()"> | 连续<br><br>换行 |',
    ].join('\n')
    const { view, fixture, cm, editor } = weekly(text)
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode }} />)
    const [first, literal, unsafe, consecutive] = view.getAllByRole('cell')
    expect(view.getAllByRole('columnheader')[0]!.querySelectorAll('br')).toHaveLength(1)
    expect(first!.querySelectorAll('br')).toHaveLength(2)
    expect(first!.querySelector('strong')?.textContent).toBe('重点')
    expect(literal!.querySelector('code')?.textContent).toBe('<br>')
    expect(literal!.querySelector('br')).toBeNull()
    expect(unsafe!.querySelector('[onclick],br')).toBeNull()
    expect(consecutive!.querySelectorAll('br')).toHaveLength(2)
    expect(cm.state.doc.toString()).toBe(text)
    expect(editor.update).not.toHaveBeenCalled()
  })

  it.each(['edit', 'read'] as const)('opens table links and images without activating cell editing in %s mode', (mode) => {
    const text = [
      '| 项目 | 附件 |', '| --- | --- |',
      '| [**说明**](https://example.org/guide)<br>[本地](./notes%20one.md) | ![样图](img/a%20b.png) |',
      '| [参考][guide] | ![附件][pic] |', '', '[guide]: https://example.org/ref', '[pic]: img/ref.png',
    ].join('\n')
    const { view, fixture, editor } = weekly(text)
    const openResource = vi.fn()
    const useTabInfo = () => {
      const info = fixture.useTabInfo()
      return { ...info, tab: { ...info.tab, actions: { ...info.tab.actions, openResource } } }
    }
    view.rerender(<MarkdownBody {...fixture} useTabInfo={useTabInfo} editor={{ ...editor, mode }} />)
    const link = view.getByRole('link', { name: '说明' })
    expect(link.getAttribute('href')).toBe('https://example.org/guide')
    expect(link.querySelector('strong')).toBeTruthy()
    expect(view.getByRole('link', { name: '参考' }).getAttribute('href')).toBe('https://example.org/ref')
    const local = view.getByRole('button', { name: '本地' })
    fireEvent.mouseDown(local)
    fireEvent.click(local)
    expect(openResource).toHaveBeenCalledWith('dsh-resource://file/session/markdown//work/notes%20one.md',
      expect.objectContaining({ revealIfOpened: true }))
    const image = view.getByRole('img', { name: '样图' })
    expect(new URL(view.getByRole('img', { name: '附件' }).getAttribute('src')!).searchParams.get('path')).toBe('/work/img/ref.png')
    fireEvent.mouseDown(image)
    fireEvent.click(image)
    const modal = view.getByRole('dialog')
    expect(new URL(modal.querySelector('img')!.src).searchParams.get('path')).toBe('/work/img/a b.png')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(view.queryByRole('dialog')).toBeNull()
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('inserts a cell break at the caret, keeps the original CRLF row and shows only the focused source', () => {
    const text = '| A | B |\r\n|---|---|\r\n| 甲乙 | **旁边**<br>不变 |'
    const { view, editor } = weekly(text)
    const [a, b] = view.getAllByRole('cell')
    act(() => { a!.focus(); document.getSelection()!.collapse(a!.firstChild, 1) })
    fireEvent.keyDown(a!, { key: 'Enter', altKey: true })
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(text.replace('甲乙', '甲<br>乙'))
    expect(a!.textContent).toBe('甲\n乙')
    expect(b!.querySelector('br')).toBeTruthy()
    act(() => { b!.focus() })
    expect(a!.querySelector('br')).toBeTruthy()
    expect(b!.textContent).toBe('**旁边**\n不变')
    act(() => { b!.blur() })
    expect(b!.querySelector('strong')?.textContent).toBe('旁边')
    expect(editor.update).toHaveBeenCalledOnce()
  })

  it('shows two breaks at the cell end immediately and keeps typing on the new line in the same Markdown row', () => {
    const { view, cm } = weekly('| A | B |\n|---|---|\n| 甲 | 乙 |')
    const cell = view.getByText('甲')
    act(() => { cell.focus(); document.getSelection()!.collapse(cell.firstChild, 1) })
    fireEvent.keyDown(cell, { key: 'Enter', altKey: true })
    fireEvent.keyDown(cell, { key: 'Enter', altKey: true })
    expect(cell.textContent).toBe('甲\n\n')
    expect(cell.lastElementChild?.tagName).toBe('BR')
    fireEvent.paste(cell, { clipboardData: { getData: () => '新行' } })
    expect(cm.state.doc.toString()).toContain('| 甲<br><br>新行 | 乙 |')
    act(() => { cell.blur() })
    expect(cell.querySelectorAll('br')).toHaveLength(2)
  })

  it('copies the current row at a caret and leaves a native text selection alone', () => {
    const { view, editor } = weekly('| A | B |\n|---|---|\n| 甲乙 | **内容**<br>第二行 |')
    const cell = view.getByText('甲乙')
    const setData = vi.fn()
    act(() => { cell.focus(); document.getSelection()!.collapse(cell.firstChild, 1) })
    fireEvent.copy(cell, { clipboardData: { setData } })
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', '甲乙\t**内容**<br>第二行')
    document.getSelection()!.selectAllChildren(cell)
    expect(fireEvent.copy(cell, { clipboardData: { setData } })).toBe(true)
    expect(setData).toHaveBeenCalledOnce()
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('copies a reverse drag as a row, extends with Shift-click, and clears selection on Escape', () => {
    const { view, editor } = weekly('| A | B | C |\n|---|---|---|\n| 一 | 二 | 三 |\n| 四 | 五 | 六 |')
    const first = view.getByText('一')
    const last = view.getByText('三')
    const frame = view.container.querySelector<HTMLElement>('.maiko-lp-table-frame')!
    const writeText = vi.fn().mockResolvedValue(undefined)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      fireEvent.mouseDown(last)
      act(() => { last.focus() })
      fireEvent.mouseMove(first, { buttons: 1 })
      fireEvent.mouseUp(first)
      expect(document.activeElement).toBe(frame)
      expect(frame.querySelectorAll('[data-selected]')).toHaveLength(3)
      fireEvent.keyDown(frame, { key: 'c', metaKey: true })
      expect(writeText).toHaveBeenCalledExactlyOnceWith('一\t二\t三')
      fireEvent.mouseDown(view.getByText('五'), { shiftKey: true })
      fireEvent.keyDown(frame, { key: 'c', ctrlKey: true })
      expect(writeText).toHaveBeenLastCalledWith('二\t三\n五\t六')
      fireEvent.keyDown(frame, { key: 'Escape' })
      expect(frame.querySelectorAll('[data-selected]')).toHaveLength(0)
      expect(document.activeElement).toBe(last)
      expect(editor.update).not.toHaveBeenCalled()
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('pastes plain text into the focused cell, retaining an escaped pipe and restoring the original cell on Escape', () => {
    const { cm, view } = weekly('| A | B |\n| --- | --- |\n| x | y |')
    const x = view.getByText('x')
    act(() => { x.focus(); document.getSelection()?.selectAllChildren(x) })
    fireEvent.paste(x, { clipboardData: { getData: () => 'a|b\nc' } })
    expect(cm.state.doc.toString()).toContain('a\\|b<br>c')
    fireEvent.keyDown(x, { key: 'Escape' })
    expect(cm.state.doc.toString()).toContain('| x | y |')
  })

  it('scopes Select All and pasted input to the current header without touching following lines', () => {
    const { view, cm, editor } = weekly('| A | B |\n| --- | --- |\n| x | y |\n\nnext')
    const a = view.getByText('A')
    fireEvent.mouseDown(a)
    fireEvent.click(a)
    fireEvent.keyDown(a, { key: 'a', ctrlKey: true })
    expect(document.getSelection()?.toString()).toBe('A')
    fireEvent.keyDown(a, { key: 'ArrowLeft' })
    fireEvent.keyDown(a, { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    fireEvent.keyDown(a, { key: 'Enter', shiftKey: true })
    fireEvent.paste(a)
    document.getSelection()?.removeAllRanges()
    fireEvent.paste(a, { clipboardData: { getData: () => 'outside' } })
    fireEvent.input(a)
    expect(editor.update).not.toHaveBeenCalled()
    a.textContent = '项目'
    fireEvent.input(a)
    expect(cm.state.doc.toString()).toMatch(/^\| 项目 \| B/)
    fireEvent.mouseDown(view.getByLabelText('右对齐'))
    fireEvent.keyDown(a, { key: 'Enter', metaKey: true })
    expect(cm.state.doc.toString()).toMatch(/next$/)
  })

  it('opens a source document without widgets, reuses the same instance and handles a failed code copy', async () => {
    const text = '~~~\n~~~\n\ntext'
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'source', text, savedText: text, saving: false, failure: undefined, saveFailure: undefined,
      begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const fixture = props(content([text], true), makeTranslate(zh), '/work/week.md', editor)
    const view = render(<MarkdownBody {...fixture} />)
    expect(view.container.querySelector('.cm-content')?.textContent).toContain('~~~')
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode: 'edit' }} />)
    await act(async () => { fireEvent.click(view.getByText('复制')) })
    expect(view.getByText('复制')).toBeTruthy()
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('opens normal, titled, reference and automatic HTTP links from the editable text without changing the document', () => {
    const text = [
      '[官网](https://example.org/project)', '[**仓库**](https://example.org/project "Project home")',
      '<https://example.org/other>', '[文档][doc]', '', '[doc]: https://example.org/docs',
      '', '[危险](javascript:alert(1))', '`[示例](https://example.org/example)`',
    ].join('\n')
    const { view, editor } = weekly(text)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const anchor = view.getByRole('link', { name: '仓库' })
    expect(anchor.getAttribute('title')).toBe('Project home')
    expect(view.getByRole('link', { name: '文档' }).getAttribute('href')).toBe('https://example.org/docs')
    expect(view.getAllByRole('link')).toHaveLength(4)
    for (const target of [view.getByRole('link', { name: '官网' }), view.getByText('仓库')]) {
      fireEvent.click(target)
    }
    expect(open).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledWith('https://example.org/project', '_blank', 'noopener,noreferrer')
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('changes only the language token of the chosen fence, preserving CRLF, metadata, code and undo', () => {
    const text = '~~~~  python title="demo"\r\nprint(1)\r\n~~~~\r\n\r\n```python\r\nprint(2)\r\n```'
    const { view, editor, cm } = weekly(text)
    const selectors = view.getAllByRole('combobox', { name: '代码块语言' })
    fireEvent.change(selectors[0]!, { target: { value: 'javascript' } })
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(text.replace('python', 'javascript'))
    act(() => { undo(cm) })
    expect(editor.update).toHaveBeenLastCalledWith(text)
    fireEvent.change(view.getAllByLabelText('代码块语言')[1]!, { target: { value: '' } })
    expect(editor.update).toHaveBeenLastCalledWith(text.replace('```python', '```'))
  })

  it('switches an untyped code block into and out of a live Mermaid diagram', () => {
    const { view, cm } = weekly('标题\n\n~~~\nflowchart TD\nA --> B\n~~~')
    const change = (value: string) => fireEvent.change(view.getByLabelText('代码块语言'), { target: { value } })
    change('mermaid')
    expect(view.container.querySelector('[data-mermaid]')).not.toBeNull()
    change('python')
    expect(view.container.querySelector('[data-mermaid]')).toBeNull()
    expect(cm.state.doc.toString()).toBe('标题\n\n~~~python\nflowchart TD\nA --> B\n~~~')
  })

  it('keeps link destinations editable and redirects clicks beyond the code line to its last glyph', () => {
    const { view, cm } = weekly('文档\n\n~~~ts\nlet x = 0\n~~~')
    act(() => { cm.dispatch({ selection: { anchor: 0, head: 2 } }) })
    fireEvent.click(view.getByLabelText('链接'))
    expect(cm.state.sliceDoc(cm.state.selection.main.from, cm.state.selection.main.to)).toBe('url')
    const codeLine = view.getByText('let').closest('.cm-line')!
    const inside = cm.state.doc.toString().indexOf('let')
    act(() => { cm.dispatch({ selection: { anchor: inside } }) })
    // jsdom implements Range without layout. A click has no measured selection rectangle here.
    const geometry = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
    const position = vi.spyOn(cm, 'posAtCoords').mockReturnValue(null)
    fireEvent.mouseDown(codeLine, { button: 0, detail: 1 })
    expect(cm.state.selection.main.head).toBe(inside + 'let x = 0'.length)
    position.mockReturnValue(inside)
    fireEvent.mouseDown(codeLine, { button: 0, detail: 1 })
    fireEvent.mouseDown(codeLine, { button: 2 })
    fireEvent.mouseDown(codeLine, { button: 0, shiftKey: true })
    fireEvent.mouseDown(codeLine, { button: 0, detail: 2 })
    fireEvent.mouseDown(cm.contentDOM, { button: 0, detail: 1 })
    fireEvent.mouseUp(document)
    if (geometry) Object.defineProperty(Range.prototype, 'getClientRects', geometry)
    else Reflect.deleteProperty(Range.prototype, 'getClientRects')
  })

  it('leaves ragged tables and unresolved images as source and never turns fenced TSV into a table', () => {
    const text = 'intro\n\n| A | B |\n|---|---|\n|x|\n\n![missing](local.png)\n\n~~~\na\tb\n~~~'
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text, savedText: text, saving: false, failure: undefined, saveFailure: undefined,
      begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const view = render(<MarkdownBody {...props(content([text], true), undefined, undefined, editor)} />)
    const cm = EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor')!)!
    expect(view.container.querySelector('table')).toBeNull()
    expect(cm.contentDOM.textContent).toContain('![missing]')
    const from = text.indexOf('a\tb')
    act(() => { cm.dispatch({ selection: { anchor: from } }) })
    fireEvent.paste(cm.contentDOM, { clipboardData: { getData: () => 'a\tb\nx\ty', files: [] } })
    expect(cm.contentDOM.querySelector('table')).toBeNull()
    act(() => { cm.dispatch({ selection: { anchor: 2 } }) })
    fireEvent.paste(cm.contentDOM, { clipboardData: { getData: () => 'ordinary', files: [] } })
    fireEvent.paste(cm.contentDOM, { clipboardData: { getData: (type: string) => type === 'text/plain' ? 'a\tb\nx\ty' : '' } })
    expect(cm.contentDOM.querySelector('table')).not.toBeNull()
  })

  it('SoloMD #500 splits adjacent grids and leaves following prose outside them in both views without rewriting CRLF', () => {
    const text = [
      'A | B | C', '--- | :---: | ---', '无首尾管道 | 2 | 3', '',
      '| 空表 | 只有表头 |', '| :--- | ---: |', '',
      '| 变体A | 变体B | 变体C |', '| :-- | --: | :-: |', '| 1 | 2 | 3 |', '',
      '| 表一 | 列 |', '| --- | --- |', '| A | 1 |', '| 表二 | 列 |', '| --- | --- |', '| B | 2 |',
      '这里是紧随表格的正文。',
    ].join('\r\n')
    const { view, editor, fixture } = weekly(text)
    for (const mode of ['edit', 'read'] as const) {
      view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode }} />)
      const tables = view.getAllByRole('table')
      expect(tables.map(table => table.querySelector('th')?.textContent), mode).toEqual(['A', '空表', '变体A', '表一', '表二'])
      expect(tables[1]!.querySelectorAll('td')).toHaveLength(0)
      const host = view.container.querySelector(mode === 'edit' ? '.cm-content' : '[data-document-markdown]')!
      expect(host.querySelector('p:last-child, .cm-line:last-child')?.textContent).toBe('这里是紧随表格的正文。')
    }
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('SoloMD #457 and #500 keep table and image examples inside a long code fence inert', () => {
    const table = '| A | B |\n| --- | --- |\n| **示例** | 2 |'
    const fence = ['~~~md', 'x'.repeat(4200), table, '![示例](a.png)', '~~~'].join('\n')
    const { view, cm } = weekly(table + '\n\n' + fence)
    act(() => { expect(forceParsing(cm, cm.state.doc.length, 1000)).toBe(true) })
    const grids: number[] = []
    for (const set of cm.state.facet(EditorView.atomicRanges)) {
      set(cm).between(0, cm.state.doc.length, (from, to) => {
        if (to - from >= table.length) grids.push(from)
      })
    }
    expect(grids).toEqual([0])
    expect(view.container.querySelector('[data-markdown-live-widget="image"]')).toBeNull()
    expect(view.getByRole('cell', { name: '示例' }).querySelector('strong')).not.toBeNull()
  })

  it('ignores late input from a removed grid and does not rewrite an already aligned column', () => {
    const { cm, view, editor } = weekly('| A | B |\n|---|---|\n| x | y |')
    const y = view.getByText('y')
    act(() => { y.focus() })
    const align = view.getByLabelText('右对齐')
    fireEvent.click(align)
    expect(editor.update).toHaveBeenCalledOnce()
    fireEvent.click(align)
    expect(editor.update).toHaveBeenCalledOnce()
    fireEvent.click(view.getByLabelText('删除行'))
    fireEvent.blur(y)
    const header = view.getByText('A')
    act(() => { header.focus() })
    act(() => { cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: 'replacement' } }) })
    header.textContent = 'late'
    fireEvent.input(header)
    expect(cm.state.doc.toString()).toBe('replacement')
  })

  it('ignores Tab when the next cell has already been detached by a view update', () => {
    const { view, cm, editor } = weekly('| A | B |\n| --- | --- |\n| x | y |')
    const x = view.getByText('x')
    act(() => { x.focus() })
    view.getByText('y').remove()
    fireEvent.keyDown(x, { key: 'Tab' })
    expect(document.activeElement).toBe(x)
    expect(cm.state.doc.toString()).toContain('| x | y |')
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('starts a full file read on opening and never writes a partial preview', () => {
    const begin = vi.fn()
    const update = vi.fn()
    const idle: DocumentEditorOwner = { phase: 'idle', mode: 'edit', text: '', savedText: '', saving: false,
      failure: undefined, saveFailure: undefined, begin, update, setMode: vi.fn() }
    const view = render(<MarkdownBody {...props(content(['partial'], false), undefined, '/work/a.md', idle)} />)
    expect(begin).toHaveBeenCalledOnce()
    expect(view.container.querySelector<HTMLElement>('.cm-editor')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('commits one Chinese IME cell to the original CRLF row, retaining focus, pipes and the code body across modes', () => {
    const text = '# 周报\r\n\r\n| 任务 | 状态 |\r\n| :--- | ---: |\r\n| A\\|B  |  进行中  |\r\n\r\n~~~js\r\nlet a = 1\r\n~~~\r\n'
    const { view, cm, editor, fixture } = weekly(text)
    const cell = view.getByText('进行中')
    act(() => { cell.focus() })
    expect(editor.update).not.toHaveBeenCalled()
    fireEvent.compositionStart(cell)
    cell.textContent = 'yi'
    fireEvent.input(cell)
    fireEvent.keyDown(cell, { key: 'Enter', isComposing: true })
    expect(editor.update).not.toHaveBeenCalled()
    cell.textContent = '已完成'
    fireEvent.compositionEnd(cell)
    const changed = text.replace('进行中', '已完成')
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(changed)
    expect(document.activeElement).toBe(cell)
    const offset = cm.state.doc.toString().indexOf('1')
    act(() => { cm.dispatch({ changes: { from: offset, to: offset + 1, insert: '2' }, selection: { anchor: offset } }) })
    const latest = changed.replace('1', '2')
    expect(editor.update).toHaveBeenLastCalledWith(latest)
    expect(cm.contentDOM.textContent).not.toContain('~~~')
    for (const mode of ['source', 'read', 'edit'] as const) {
      view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode, text: latest }} />)
      expect(EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor')!)).toBe(cm)
      if (mode === 'source') expect(cm.contentDOM.textContent).toContain('~~~js')
      if (mode === 'edit') expect(view.getByText('已完成').closest('td')).toBeTruthy()
    }
    expect(editor.update).toHaveBeenCalledTimes(2)
  })

  it('inserts directly beneath the header and focuses the new cell, preserving the first data row on typing', () => {
    const { view, cm } = weekly('| 任务 | 状态 |\n| --- | --- |\n| **原任务** | 待办 |')
    act(() => { view.getByRole('columnheader', { name: '任务' }).focus() })
    fireEvent.click(view.getByLabelText('下方插入行'))
    const cells = view.getAllByRole('cell')
    expect(document.activeElement).toBe(cells[0])
    expect(cells[0]!.textContent).toBe('')
    cells[0]!.textContent = '新任务'
    fireEvent.input(cells[0]!)
    expect(cells[2]!.querySelector('strong')?.textContent).toBe('原任务')
    expect(cm.state.doc.line(3).text).toContain('新任务')
    expect(cm.state.doc.line(4).text).toContain('**原任务**')
  })

  it('supports header, cell cancellation, table boundaries, row append, alignment and column actions', () => {
    const { view, cm, editor } = weekly('| A | B |\n| --- | --- |\n| x | y |')
    const a = view.getByText('A')
    act(() => { a.focus() })
    fireEvent.keyDown(a, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(a)
    fireEvent.keyDown(a, { key: 'Enter' })
    const x = view.getByText('x')
    expect(document.activeElement).toBe(x)
    x.textContent = 'new'
    fireEvent.input(x)
    fireEvent.keyDown(x, { key: 'Escape' })
    expect(cm.state.doc.toString()).toContain('| x | y |')
    const y = view.getByText('y')
    act(() => { y.focus() })
    fireEvent.keyDown(y, { key: 'Tab' })
    expect(view.container.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(document.activeElement).toBe(view.container.querySelector('tbody tr:last-child td'))
    fireEvent.click(view.getByLabelText('右对齐'))
    expect(cm.state.doc.toString()).toMatch(/-+:/)
    fireEvent.click(view.getByLabelText('右侧插入列'))
    expect(view.container.querySelectorAll('th')).toHaveLength(3)
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', ctrlKey: true })
    expect(cm.state.doc.toString().endsWith('\n\n')).toBe(true)
    expect(editor.update).toHaveBeenCalled()
  })

  it('copies an unclosed long fence without stripping the last code line', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      const { view, cm } = weekly('~~~~py\nprint("a")\n# final')
      await act(async () => { fireEvent.click(view.getByText('复制')) })
      expect(writeText).toHaveBeenCalledWith('print("a")\n# final')
      expect(cm.contentDOM.querySelector('.maiko-lp-heading')).toBeNull()
      vi.advanceTimersByTime(1200)
      expect(view.getByText('复制')).toBeTruthy()
    } finally {
      vi.useRealTimers()
      if (original) Object.defineProperty(navigator, 'clipboard', original)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('uses the centered readable canvas by default', () => {
    const view = render(<MarkdownBody {...props(content(['# Notes'], true))} />)
    expect(view.container.querySelector('[data-document-markdown]')?.getAttribute('data-markdown-layout')).toBe('centered')
  })

  it('edits the full source in a retained CodeMirror document', () => {
    const update = vi.fn()
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text: '# Draft', savedText: '# Before', saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update,
    }
    const view = render(<MarkdownBody {...props(content(['# Before'], true), undefined, undefined, editor)} />)
    expect(view.getByRole('textbox', { name: 'Edit Markdown document' })).toBeDefined()
    expect(view.container.querySelector('[data-document-markdown-editor]')?.getAttribute('data-markdown-layout')).toBe('centered')
    const mounted = view.container.querySelector<HTMLElement>('.cm-editor')!
    const codeMirror = EditorView.findFromDOM(mounted)!
    act(() => { codeMirror.dispatch({ changes: { from: 0, to: codeMirror.state.doc.length, insert: '# Changed' } }) })
    expect(update).toHaveBeenCalledExactlyOnceWith('# Changed')
    act(() => { codeMirror.dispatch({ selection: { anchor: 1 } }) })
    expect(update).toHaveBeenCalledOnce()
  })

  it('keeps Markdown delimiters hidden while the caret edits formatted text', () => {
    const text = [
      '# Heading', '', 'Plain paragraph.', '',
      '**bold** and *italic* and ~~old~~ and `code`.', '',
      '> quoted', '', '- item', '1. next', '',
      '| A | B |', '| --- | --- |', '| one | two |', '',
      '```ts', 'const answer = 42', '```', '',
      '![diagram](images/a.png)',
    ].join('\n')
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text, savedText: text, saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const view = render(<MarkdownBody {...props(content([text], true), undefined, '/work/notes.md', editor)} />)
    const mounted = view.container.querySelector<HTMLElement>('.cm-editor')!
    const codeMirror = EditorView.findFromDOM(mounted)!
    act(() => { codeMirror.dispatch({}) })
    act(() => { codeMirror.dispatch({ selection: { anchor: text.indexOf('Plain') + 2 } }) })

    expect(view.container.querySelector('.maiko-lp-h1')?.textContent).toBe('Heading')
    expect(view.container.querySelector('.maiko-lp-strong')?.textContent).toBe('bold')
    expect(view.container.querySelector('.maiko-lp-em')?.textContent).toBe('italic')
    expect(view.container.querySelector('.maiko-lp-strike')?.textContent).toBe('old')
    expect(view.container.querySelector('[data-markdown-live-widget="table"]')).not.toBeNull()
    expect(view.container.querySelector('.cm-content')?.textContent).toContain('const answer = 42')
    const image = view.getByAltText('diagram')
    expect(new URL(image.getAttribute('src')!).searchParams.get('path')).toBe('/work/images/a.png')
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('**bold**')
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('| --- |')

    act(() => { codeMirror.dispatch({ selection: { anchor: text.indexOf('bold') + 2 } }) })
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('**bold**')
  })

  it('keeps the grid, code lines and visible formatting intact at the caret', () => {
    const text = [
      '---', 'title: Demo', 'status: draft', '---',
      '# One', '## Two', '### Three', '#### Four', '##### Five', '###### Six', '',
      'Plain [label](https://example.test) and https://bare.test.', '',
      '> quote', '', '- [ ] task', '- item', '1. ordered', '',
      '---', '', '| A | B |', '| --- | --- |', '| one | two |', '',
      '```ts', 'const answer = 42', '```', '', '![diagram](images/missing.png)',
    ].join('\n')
    const update = vi.fn()
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text, savedText: text, saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update,
    }
    const view = render(<MarkdownBody {...props(content([text], true), undefined, '/work/notes.md', editor)} />)
    const codeMirror = EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor')!)!
    const moveToPlain = (): void => {
      act(() => { codeMirror.dispatch({ selection: { anchor: codeMirror.state.doc.toString().indexOf('Plain') + 2 } }) })
    }
    moveToPlain()
    expect(view.container.querySelectorAll('.maiko-lp-heading')).toHaveLength(6)
    expect(view.container.querySelector('[data-markdown-live-widget="properties"]')?.textContent).toContain('titleDemo')
    expect(view.container.querySelector('[data-markdown-live-widget="rule"]')).not.toBeNull()
    expect(view.container.querySelector('[data-markdown-live-widget="table"]')).not.toBeNull()
    expect(view.container.querySelector('[data-markdown-live-widget="code"]')).not.toBeNull()
    expect(view.container.querySelector('[data-markdown-live-widget="image"]')).not.toBeNull()

    const properties = view.container.querySelector('[data-markdown-live-widget="properties"]')!
    fireEvent.mouseDown(properties)
    expect(view.container.querySelector('[data-markdown-live-widget="properties"]')).toBeNull()
    expect(view.container.querySelector('.cm-content')?.textContent).toContain('title: Demo')
    moveToPlain()

    const code = view.container.querySelector('[data-markdown-live-widget="code"]')!
    fireEvent.mouseDown(code)
    expect(view.container.querySelector('[data-markdown-live-widget="code"]')).not.toBeNull()
    expect(view.container.querySelector('.maiko-lp-code-source')).not.toBeNull()
    moveToPlain()

    const table = view.container.querySelector('[data-markdown-live-widget="table"]')!
    fireEvent.mouseDown(table)
    expect(view.container.querySelector('[data-markdown-live-widget="table"]')).not.toBeNull()
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('| --- | --- |')
    moveToPlain()

    const rule = view.container.querySelector('[data-markdown-live-widget="rule"]')!
    fireEvent.mouseDown(rule)
    expect(view.container.querySelector('[data-markdown-live-widget="rule"]')).not.toBeNull()
    moveToPlain()

    const imageFrame = view.container.querySelector('[data-markdown-live-widget="image"]')!
    fireEvent.error(imageFrame.querySelector('img')!)
    expect(imageFrame.textContent).toBe('diagram')
    fireEvent.mouseDown(imageFrame)
    expect(view.container.querySelector('[data-markdown-live-widget="image"]')).toBeNull()
    moveToPlain()

    const checkbox = view.container.querySelector('.maiko-lp-checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    fireEvent.mouseDown(checkbox)
    expect(codeMirror.state.doc.toString()).toContain('- [x] task')
    expect(update).toHaveBeenLastCalledWith(expect.stringContaining('- [x] task'))
    const checked = view.container.querySelector('.maiko-lp-checkbox') as HTMLInputElement
    expect(checked.checked).toBe(true)
    fireEvent.mouseDown(checked)
    expect(codeMirror.state.doc.toString()).toContain('- [ ] task')

    const current = codeMirror.state.doc.toString()
    act(() => { codeMirror.dispatch({ selection: { anchor: current.indexOf('label') + 2 } }) })
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('[label](https://example.test)')
    act(() => { codeMirror.dispatch({ selection: { anchor: current.indexOf('quote') + 2 } }) })
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('> quote')
    act(() => { codeMirror.dispatch({ selection: { anchor: current.indexOf('item') + 2 } }) })
    expect(view.container.querySelector('.cm-content')?.textContent).not.toContain('- item')
  })

  it('keeps uncommon Markdown forms editable without falling back to a source-only document', () => {
    const text = [
      '---', 'title: Demo', 'not-a-property', '---',
      '#', '', '>quote', '', '-\titem', '',
      'Empty []() label.', '',
      '```', 'first', '', 'last', '```', '',
      '![](images/missing.png)', '',
      '![reference][asset]', '', '[asset]: images/reference.png',
    ].join('\n')
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text, savedText: text, saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const view = render(<MarkdownBody {...props(content([text], true), undefined, '/work/notes.md', editor)} />)
    const codeMirror = EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor')!)!
    act(() => { codeMirror.dispatch({ selection: { anchor: text.indexOf('Empty') + 2 } }) })

    expect(view.container.querySelector('[data-markdown-live-widget="properties"]')?.textContent).toBe('titleDemo')
    expect(view.container.querySelector('.maiko-lp-h1')).not.toBeNull()
    expect(view.container.querySelector('.maiko-lp-quote')).not.toBeNull()
    expect(view.container.querySelector('.maiko-lp-list')).not.toBeNull()
    expect(view.getByLabelText('Code block language').getAttribute('title')).toBe('Plain text')
    expect(Array.from(view.container.querySelectorAll('.maiko-lp-code-source'), line => line.textContent).slice(1, 4)).toEqual(['first', '', 'last'])
    const closing = text.lastIndexOf('```')
    act(() => { codeMirror.dispatch({ selection: { anchor: closing + 3 } }) })
    expect(codeMirror.state.selection.main.head).toBe(closing - 1)
    expect(new URL(view.getByAltText('reference').getAttribute('src')!).searchParams.get('path')).toBe('/work/images/reference.png')
    expect(codeMirror.state.doc.toString()).toContain('![reference][asset]')

    const imageFrame = view.container.querySelector('[data-markdown-live-widget="image"]')!
    expect(new URL(imageFrame.querySelector('img')!.src).searchParams.get('path')).toBe('/work/images/missing.png')
    fireEvent.error(imageFrame.querySelector('img')!)
    expect(imageFrame.textContent).toContain('missing.png')

    act(() => { codeMirror.dispatch({ selection: { anchor: 0 } }) })
    expect(view.container.querySelector('[data-markdown-live-widget="properties"]')).toBeNull()
    expect(view.container.querySelector('.cm-content')?.textContent).toContain('not-a-property')

    view.unmount()
    const unclosed = '---\ntitle: Unclosed'
    const secondEditor = { ...editor, text: unclosed, savedText: unclosed }
    const second = render(<MarkdownBody {...props(content([unclosed], true), undefined, undefined, secondEditor)} />)
    expect(second.container.querySelector('[data-markdown-live-widget="properties"]')).toBeNull()
    expect(second.container.querySelector('.cm-content')?.textContent).toContain('title: Unclosed')
  })

  it('synchronizes an external draft without publishing it as a user edit', () => {
    const update = vi.fn()
    const scrollportRef = vi.fn()
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text: 'prefix old suffix', savedText: 'prefix old suffix', saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update,
    }
    const initial = { ...props(content(['prefix old suffix'], true), undefined, undefined, editor), scrollportRef }
    const view = render(<MarkdownBody {...initial} />)
    const mounted = view.container.querySelector<HTMLElement>('.cm-editor')!
    const codeMirror = EditorView.findFromDOM(mounted)!
    expect(codeMirror.state.doc.toString()).toBe('prefix old suffix')
    expect(scrollportRef).toHaveBeenLastCalledWith(codeMirror.scrollDOM)

    const synchronized = { ...editor, text: 'prefix new suffix' }
    view.rerender(<MarkdownBody {...{ ...initial, editor: synchronized }} />)
    expect(view.container.querySelector<HTMLElement>('.cm-editor')).toBe(mounted)
    expect(codeMirror.state.doc.toString()).toBe('prefix new suffix')
    expect(update).not.toHaveBeenCalled()

    view.rerender(<MarkdownBody {...{ ...initial, editor: { ...synchronized, mode: 'read' } }} />)
    expect(scrollportRef).toHaveBeenLastCalledWith(null)
  })

  it('renders the unsaved draft in reading view while retaining the editor state', () => {
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'edit', text: '# Draft reading', savedText: '# Before', saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const value = content(['# Before'], true)
    const view = render(<MarkdownBody {...props(value, undefined, undefined, editor)} />)
    const mounted = view.container.querySelector<HTMLElement>('.cm-editor')
    view.rerender(<MarkdownBody {...props(value, undefined, undefined, { ...editor, mode: 'read' })} />)
    expect(view.getByRole('heading', { name: 'Draft reading' })).toBeDefined()
    expect(view.queryByRole('heading', { name: 'Before' })).toBeNull()
    expect(view.container.querySelector<HTMLElement>('.cm-editor')).toBe(mounted)
  })

  it('can start in reading view and reveal the same retained editor on demand', () => {
    const editor: DocumentEditorOwner = {
      phase: 'ready', mode: 'read', text: '# Read first', savedText: '# Read first', saving: false,
      failure: undefined, saveFailure: undefined, begin: vi.fn(), setMode: vi.fn(), update: vi.fn(),
    }
    const value = content(['# Read first'], true)
    const view = render(<MarkdownBody {...props(value, undefined, undefined, editor)} />)
    const mounted = view.container.querySelector<HTMLElement>('.cm-editor')
    expect(view.getByRole('heading', { name: 'Read first' })).toBeDefined()
    view.rerender(<MarkdownBody {...props(value, undefined, undefined, { ...editor, mode: 'edit' })} />)
    expect(view.getByRole('textbox', { name: 'Edit Markdown document' })).toBeDefined()
    expect(view.container.querySelector<HTMLElement>('.cm-editor')).toBe(mounted)
  })

  it.each(['http://localhost/', 'dsh-app://app/'])('loads document images and failure text under %s', (base) => {
    vi.spyOn(document, 'baseURI', 'get').mockReturnValue(base)
    const text = '![relative](images/a.png) ![absolute](/tmp/a.png) ![external](https://example.test/a.png)'
    const view = render(<MarkdownBody {...props(content([text], true), undefined, '/work/guide/notes.md')} />)
    expect(new URL(view.getByAltText('relative').getAttribute('src')!).searchParams.get('path'))
      .toBe('/work/guide/images/a.png')
    expect(new URL(view.getByAltText('absolute').getAttribute('src')!).searchParams.get('path')).toBe('/tmp/a.png')
    expect(new URL(view.getByAltText('relative').getAttribute('src')!).protocol).toBe(new URL(base).protocol)
    expect(view.getByAltText('external').getAttribute('src')).toBe('https://example.test/a.png')
    fireEvent.error(view.getByAltText('relative'))
    expect(view.getByText('Image preview unavailable · relative').tagName).toBe('SPAN')
  })

  it('SoloMD #506 resolves local images in lists, quotes, links and case-insensitive references, excluding code', () => {
    const markdown = [
      '![plain](images/img.png)', '', '- ![列表](<images/图 片.png>)', '', '> ![[图1] 引用](images/a(1).png)',
      '', '[![badge](images/badge.png)](https://example.test)', '', '![附图][FIG  1]', '', '![缩写][]', '',
      '`![code](x.png)`', '', '~~~md', '[FIG 1]: wrong.png', '![fenced](x.png)', '~~~', '',
      '[fig 1]: images/ref.png "图一"', '[FIG 1]: duplicate.png', '[缩写]: images/short.png',
      '', '![external](https://example.test/not-local.png)', '', '![unknown][undefined]',
    ].join('\n')
    const { view, editor } = weekly(markdown)
    const images = Array.from(view.container.querySelectorAll<HTMLImageElement>('[data-markdown-live-widget="image"] img'))
    expect(images.map(image => image.alt)).toEqual(['plain', '列表', '[图1] 引用', 'badge', '附图', '缩写'])
    expect(images.map(image => new URL(image.src).searchParams.get('path'))).toEqual([
      '/work/images/img.png', '/work/images/图 片.png', '/work/images/a(1).png',
      '/work/images/badge.png', '/work/images/ref.png', '/work/images/short.png',
    ])
    for (const image of images) {
      expect(image.referrerPolicy).toBe('no-referrer')
      expect(image.draggable).toBe(false)
      fireEvent.click(image)
      expect(view.getByRole('dialog').querySelector('img')!.src).toBe(image.src)
      fireEvent.keyDown(window, { key: 'Escape' })
    }
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('sizes a tall Mermaid diagram in body font units in both views without writing to the document', async () => {
    drawDiagram.mockResolvedValueOnce({ svg: '<svg viewBox="0 0 808 1670"><text>Start</text></svg>' })
    const { view, fixture, editor } = weekly('~~~mermaid\nflowchart TD\nStart --> End\n~~~')
    const preview = await view.findByRole('button', { name: '放大图表' })
    // 808 SVG units at 16px per label become 707px wide at a 14px document font.
    expect(preview.querySelector('img')?.style.width).toBe('50.5em')
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode: 'read' }} />)
    const reader = await view.findByRole('button', { name: '放大图表' })
    expect(reader.querySelector('img')?.style.width).toBe('50.5em')
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('folds a Mermaid fence without saving, renders changes below the source and shares the latest diagram with reading view', async () => {
    const source = 'flowchart LR\nA --> B'
    const text = '# Diagram\n\n~~~mermaid\n' + source + '\n~~~\n\nNotes'
    const { view, cm, editor, fixture } = weekly(text)
    const preview = await view.findByRole('button', { name: '放大图表' })
    expect(cm.contentDOM.textContent).not.toContain('A --> B')
    fireEvent.click(preview)
    expect(view.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(view.getByRole('button', { name: '展开源码' }))
    expect(cm.contentDOM.textContent).toContain('A --> B')
    expect(cm.state.selection.main.head).toBe(cm.state.doc.line(4).from)
    expect(editor.update).not.toHaveBeenCalled()
    act(() => { cm.dispatch({ changes: { from: cm.state.doc.line(5).to, insert: ' --> C' } }) })
    const changed = text.replace('A --> B', 'A --> B --> C')
    expect(editor.update).toHaveBeenCalledExactlyOnceWith(changed)
    await waitFor(() => {
      expect(decodeURIComponent(cm.contentDOM.querySelector<HTMLImageElement>('[data-mermaid] img')!.src)).toContain('B --&gt; C')
    })
    fireEvent.click(view.getByRole('button', { name: '收起源码' }))
    expect(cm.contentDOM.textContent).not.toContain('A --> B')
    expect(cm.state.doc.toString()).toBe(changed)
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, text: changed, mode: 'read' }} />)
    const reader = await view.findByRole('button', { name: '放大图表' })
    fireEvent.click(reader)
    expect(decodeURIComponent(view.getByRole('dialog').querySelector('img')!.src)).toContain('B --&gt; C')
    expect(drawDiagram.mock.calls.filter(([, code]) => code === source + ' --> C')).toHaveLength(1)
    expect(editor.update).toHaveBeenCalledTimes(1)
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, text: changed, mode: 'source' }} />)
    expect(cm.contentDOM.textContent).toContain('~~~mermaid')
    expect(cm.contentDOM.querySelector('[data-mermaid]')).toBeNull()
  })

  it('exposes invalid Mermaid source and keeps code, math and incomplete streamed diagrams on their normal paths', async () => {
    const bad = '~~~mermaid\ninvalid\n~~~'
    const text = bad + '\n\n~~~ts\nconst flag = true\n~~~\n\n~~~math\nx^2\n~~~'
    const view = render(<MarkdownBody {...props(content([text], false))} />)
    expect(view.container.querySelector('[data-mermaid]')).toBeNull()
    view.rerender(<MarkdownBody {...props(content([text], true))} />)
    expect(await view.findByText('Cannot display diagram. Check the Mermaid source.')).toBeTruthy()
    expect(view.container.querySelector('[data-mermaid] pre')?.textContent).toContain('invalid')
    expect(view.container.textContent).toContain('const flag = true')
    expect(view.container.querySelector('.katex')).toBeTruthy()
  })

  it('reveals source when navigating into a folded diagram and recovers after fixing invalid syntax', async () => {
    const { cm, view, editor } = weekly('~~~mermaid\ninvalid\n~~~')
    expect(await view.findByRole('status')).toBeTruthy()
    act(() => { cm.dispatch({ selection: { anchor: cm.state.doc.line(2).from } }) })
    expect(view.getByRole('button', { name: '收起源码' })).toBeTruthy()
    expect(editor.update).not.toHaveBeenCalled()
    const line = cm.state.doc.line(2)
    act(() => { cm.dispatch({ changes: { from: line.from, to: line.to, insert: 'flowchart TD\nX --> Y' } }) })
    const button = await view.findByRole('button', { name: '放大图表' })
    const svg = decodeURIComponent(button.querySelector('img')!.src.split(',')[1]!)
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    expect(doc.querySelector('parsererror')).toBeNull()
    expect(doc.querySelector('br')).not.toBeNull()
    expect(doc.documentElement.textContent).toContain('X --> Y')
    expect(view.queryByRole('status')).toBeNull()
    expect(editor.update).toHaveBeenCalledExactlyOnceWith('~~~mermaid\nflowchart TD\nX --> Y\n~~~')
  })

  it('keeps folding independent across blocks, maps expansion after edits above it and leaves an unfinished fence editable', () => {
    const first = '~~~mermaid\nflowchart TD\nA --> B\n~~~\n\n'
    const { cm, view } = weekly(first + first + '~~~mermaid\nstill typing')
    expect(view.getAllByRole('button', { name: '展开源码' })).toHaveLength(2)
    fireEvent.click(view.getAllByRole('button', { name: '展开源码' })[1]!)
    act(() => { cm.dispatch({ changes: { from: 0, insert: 'Intro\n\n' } }) })
    expect(cm.contentDOM.textContent?.match(/A --> B/g)).toHaveLength(1)
    expect(cm.contentDOM.textContent).toContain('still typing')
    expect(view.getByRole('button', { name: '收起源码' })).toBeTruthy()
  })

  it('opens a local image in edit and reading views, restoring the opener and leaving Markdown and the caret intact', () => {
    const text = '![示意图](images/a%20b.png)\n\n说明'
    const { view, cm, fixture, editor } = weekly(text)
    const button = view.getByRole('button', { name: '查看大图: 示意图' })
    const before = cm.state.selection
    act(() => { button.focus() })
    fireEvent.mouseDown(button)
    fireEvent.click(button)
    const dialog = view.getByRole('dialog', { name: '图片预览' })
    expect(new URL(dialog.querySelector('img')!.src).searchParams.get('path')).toBe('/work/images/a b.png')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(view.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    expect(cm.state.selection.eq(before)).toBe(true)
    act(() => { cm.dispatch({ selection: { anchor: 2 } }) })
    expect(cm.contentDOM.textContent).toContain('![示意图]')
    view.rerender(<MarkdownBody {...fixture} editor={{ ...editor, mode: 'read' }} />)
    fireEvent.click(view.getByRole('button', { name: '查看大图: 示意图' }))
    const original = view.getByRole('dialog').querySelector('img')!
    expect(new URL(original.src).searchParams.get('path')).toBe('/work/images/a b.png')
    fireEvent.click(view.getByRole('button', { name: '关闭图片预览' }))
    expect(view.queryByRole('dialog')).toBeNull()
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('resolves reference images at EOF and updates their directory when metadata changes', () => {
    const first = '![figure][image]'
    const second = '\n[image]: images/a.png'
    const view = render(<MarkdownBody {...props(content([first], false))} />)
    view.rerender(<MarkdownBody {...props(content([first, second], false), undefined, '/work/guide/notes.md')} />)
    expect(view.container.querySelector('img')).toBeNull()
    view.rerender(<MarkdownBody {...props(content([first, second], true))} />)
    expect(view.container.querySelector('img')).toBeNull()
    for (const directory of ['/work/guide', '/other']) {
      view.rerender(<MarkdownBody {...props(content([first, second], true), undefined, `${directory}/notes.md`)} />)
      expect(new URL(view.getByAltText('figure').getAttribute('src')!).searchParams.get('path'))
        .toBe(`${directory}/images/a.png`)
    }
  })

  it('renders GFM headings, tables, task lists, strikeout, and localized code and footnote chrome', () => {
    const text = [
      '# Notes', '', '| Item | Value |', '| --- | --- |', '| a | 1 |', '',
      '- [x] Done', '- [ ] Pending', '', '~~Old~~ and **new**.', '',
      '```ts', 'const answer = 42', '```', '', 'Note[^one].', '', '[^one]: Detail.',
    ].join('\n')
    const view = render(<MarkdownBody {...props(content([text], true))} />)
    expect(view.getByRole('heading', { name: 'Notes' })).toBeDefined()
    expect(view.getAllByRole('columnheader').map(node => node.textContent)).toEqual(['Item', 'Value'])
    expect(view.getAllByRole('cell').map(node => node.textContent)).toEqual(['a', '1'])
    const tasks = view.getAllByRole('checkbox') as HTMLInputElement[]
    expect(tasks.map(task => task.checked)).toEqual([true, false])
    expect(tasks.every(task => task.disabled)).toBe(true)
    expect(view.container.querySelector('del')?.textContent).toBe('Old')
    expect(view.container.querySelector('strong')?.textContent).toBe('new')
    expect(view.getByRole('button', { name: 'Copy' })).toBeDefined()
    expect(view.getByRole('heading', { name: 'Footnotes' })).toBeDefined()
    expect(view.container.querySelector('pre')?.textContent).toBe('const answer = 42')
  })

  it('retains the Markdown and highlighted fence elements as pages extend and close a fence', () => {
    const first = '# Notes\n\nIntroduction.\n\n```ts\nconst first = 1'
    const second = 'const second = 2\n```\n\nFollowing paragraph.'
    const view = render(<MarkdownBody {...props(content([first], false))} />)
    const document = view.container.querySelector('[data-document-markdown]')
    const heading = view.getByRole('heading', { name: 'Notes' })
    const code = view.container.querySelector('pre.shiki')
    const firstLine = code?.querySelector('.line')
    expect(firstLine?.textContent).toBe('const first = 1')

    view.rerender(<MarkdownBody {...props(content([first, second], false))} />)
    expect(view.container.querySelector('[data-document-markdown]')).toBe(document)
    expect(view.getByRole('heading', { name: 'Notes' })).toBe(heading)
    expect(view.container.querySelectorAll('pre')).toHaveLength(1)
    expect(view.container.querySelector('pre.shiki')).toBe(code)
    expect(code?.querySelector('.line')).toBe(firstLine)
    expect(code?.textContent).toBe('const first = 1\nconst second = 2')
    expect(view.getByText('Following paragraph.')).toBeDefined()

    view.rerender(<MarkdownBody {...props(content([first, second], true))} />)
    expect(view.container.querySelector('pre.shiki')).toBe(code)
    expect(code?.querySelector('.line')).toBe(firstLine)
  })

  it('resolves cross-page references and math when the cumulative text reaches EOF', () => {
    const first = 'Read [the guide][guide].\n\nFirst.\n\nSecond.\n\nThird.\n\nFourth.'
    const second = '\n[guide]: https://example.test/guide\n\nValue $x^2$.'
    const view = render(<MarkdownBody {...props(content([first], false))} />)
    view.rerender(<MarkdownBody {...props(content([first, second], false))} />)
    expect(view.container.querySelector('.katex')).toBeNull()
    view.rerender(<MarkdownBody {...props(content([first, second], true))} />)
    expect(view.container.querySelector('a[href="https://example.test/guide"]')?.textContent).toBe('the guide')
    expect(view.container.querySelector('.katex')).not.toBeNull()
  })

  it('updates labels when translations change without replacing the translation function', () => {
    let dictionary = en
    const t: MarkdownBodyProps['t'] = key => Object.hasOwn(dictionary, key) ? dictionary[key as keyof typeof dictionary] : key
    const text = '```ts\nconst answer = 42\n```\n\nNote[^one].\n\n[^one]: Detail.'
    const value = content([text], true)
    const view = render(<MarkdownBody {...props(value, t)} />)
    expect(view.getByRole('button', { name: 'Copy' })).toBeDefined()
    dictionary = zh
    view.rerender(<MarkdownBody {...props(value, t)} />)
    expect(view.getByRole('button', { name: '复制' })).toBeDefined()
    expect(view.getByRole('heading', { name: '脚注' })).toBeDefined()
  })

  it('renders leading YAML frontmatter as fields instead of a heading', async () => {
    const text = [
      '---', 'name: pdf', 'description: >-', '  Extract text', '  from PDF files.',
      'metadata:', '  tags: [docs, pdf]', 'anchor: &list [a]', 'copy: *list', 'license:', 'version: 1.0', 'beta: true', '1: one', '? orphan',
      '---', '', '# Body',
    ].join('\n')
    const view = render(<MarkdownBody {...props(content([text], true))} />)
    // The lazily loaded field-list chunk can exceed the default 1 s wait under coverage.
    const fields = await vi.waitUntil(() => view.container.querySelector('[data-document-frontmatter] dl'), { timeout: 10_000 })
    expect([...fields.querySelectorAll('dt')].map(node => node.textContent))
      .toEqual(['name', 'description', 'metadata', 'anchor', 'copy', 'license', 'version', 'beta', '1', 'orphan'])
    expect([...fields.querySelectorAll('dd')].map(node => node.textContent)).toEqual([
      'pdf', 'Extract text from PDF files.', 'tags: [docs, pdf]', '[a]', '*list', '', '1.0', 'true', 'one', '',
    ])
    expect(view.getAllByRole('heading').map(node => node.textContent)).toEqual(['Body'])
  })

  it.each([
    ['invalid YAML', 'name: [unclosed'],
    ['a scalar document', '~'],
    ['a sequence document', '- first\n- second'],
  ])('shows the verbatim frontmatter source for %s', async (_, source) => {
    const view = render(<MarkdownBody {...props(content([`---\r\n${source}\r\n...\r\nBody.`], true))} />)
    await act(async () => { await import('../src/client/markdown/frontmatter-fields.tsx') })
    const block = view.container.querySelector('[data-document-frontmatter]')
    expect(block?.querySelector('dl')).toBeNull()
    expect(block?.querySelector('pre')?.textContent).toBe(source)
    expect(view.getByText('Body.')).toBeDefined()
  })

  it('collapses frontmatter without content and keeps an unterminated opening rule as Markdown', async () => {
    const view = render(<MarkdownBody {...props(content(['---\nname: pdf\n---\nBody.'], true))} />)
    const block = await vi.waitUntil(() => view.container.querySelector('[data-document-frontmatter]:has(dl)'))
    view.rerender(<MarkdownBody {...props(content(['---\n# comment\n---\nBody.'], true))} />)
    expect(view.container.querySelector('[data-document-frontmatter]')).toBe(block)
    expect(block.childElementCount).toBe(0)
    view.rerender(<MarkdownBody {...props(content(['---\n---\n# Next\n\n---\nTail'], true))} />)
    expect(view.container.querySelector('[data-document-frontmatter]')?.childElementCount).toBe(0)
    expect(view.getByRole('heading', { name: 'Next' })).toBeDefined()
    expect(view.getByText('Tail')).toBeDefined()
    view.rerender(<MarkdownBody {...props(content(['---\nname: pdf'], false))} />)
    expect(view.container.querySelector('[data-document-frontmatter]')).toBeNull()
    expect(view.container.querySelector('hr')).not.toBeNull()
  })

  it.each([
    ['a leading blank line', '\n---\nname: pdf\n---\nBody.'],
    ['leading text', 'Intro.\n\n---\nname: pdf\n---\nBody.'],
    ['an indented opening rule', ' ---\nname: pdf\n---\nBody.'],
  ])('treats a delimiter pair after %s as Markdown', (_, text) => {
    const view = render(<MarkdownBody {...props(content([text], true))} />)
    expect(view.container.querySelector('[data-document-frontmatter]')).toBeNull()
    expect(view.getByText('Body.')).toBeDefined()
  })

  it('renders empty text and leaves non-text deliveries to their selected implementation', () => {
    const view = render(<MarkdownBody {...props({ kind: 'text', text: '', pages: [], eof: true })} />)
    expect(view.container.querySelector('[data-document-markdown]')?.textContent).toBe('')
    view.rerender(<MarkdownBody {...props({ kind: 'bytes', data: new TextEncoder().encode('text') })} />)
    expect(view.container.childElementCount).toBe(0)
  })
})
