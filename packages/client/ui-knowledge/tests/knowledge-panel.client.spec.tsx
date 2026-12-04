// @vitest-environment jsdom
/** User-visible multi-tab editing, save shortcuts, failures and guarded close behavior. */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { KnowledgePanel, type KnowledgePanelProps } from '../src/client/KnowledgePanel.tsx'
import type { KnowledgeState, KnowledgeTab } from '../src/client/controller.ts'
import { zh } from '../src/client/locales.ts'

const SESSION = 'panel-session' as SessionId

function tab(id: string, text: string, savedText = text, phase: KnowledgeTab['phase'] = 'ready'): KnowledgeTab {
  return {
    id, sessionId: SESSION, path: `${id}.md`, absolutePath: `/work/${id}.md`, title: `${id}.md`, phase,
    mode: 'edit', text, savedText, version: 'v1', failure: undefined, saving: false, saveFailure: undefined,
    renaming: false, renameFailure: undefined, moving: false, moveFailure: undefined,
    deleting: false, deleteFailure: undefined,
  }
}

function mount(initial: KnowledgeState) {
  const store = createSnapshotStore(initial)
  const select = vi.fn((id: string) => { store.update((state) => { state.activeId = id }) })
  const update = vi.fn((id: string, text: string) => {
    store.update((state) => { state.tabs.find(item => item.id === id)!.text = text })
  })
  const setMode = vi.fn((id: string, mode: KnowledgeTab['mode']) => {
    store.update((state) => { state.tabs.find(item => item.id === id)!.mode = mode })
  })
  const save = vi.fn()
  const rename = vi.fn<KnowledgePanelProps['rename']>(async () => undefined)
  const deleteDocument = vi.fn<KnowledgePanelProps['deleteDocument']>(async () => undefined)
  const close = vi.fn((id: string) => { store.update((state) => {
    state.tabs = state.tabs.filter(item => item.id !== id)
    if (state.activeId === id) state.activeId = state.tabs[0]?.id
  }) })
  const retry = vi.fn()
  const useKnowledge: KnowledgePanelProps['useKnowledge'] = selector => selector(useSyncExternalStore(
    listener => store.subscribe(listener), () => store.getSnapshot(),
  ))
  const props = {
    useKnowledge, select, setMode, update, save, rename, deleteDocument, close, retry, t: makeTranslate(zh),
  } as KnowledgePanelProps
  return { store, select, setMode, update, save, rename, deleteDocument, close, retry, view: render(<KnowledgePanel {...props} />) }
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('KnowledgePanel', () => {
  it('renders an Untitled draft in edit mode without file-only actions and confirms dirty close', () => {
    const draft = { ...tab('draft', '', '', 'draft'), path: '', absolutePath: '/work', title: 'Untitled', version: undefined }
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const h = mount({ tabs: [draft], activeId: draft.id })

    expect(screen.getByRole('tab', { name: '未命名' })).toBeTruthy()
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑 未命名' }).value).toBe('')
    expect(screen.getByText('输入内容后创建')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重命名' })).toBeNull()
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
    expect(screen.queryByRole('button', { name: '预览' })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '# First' } })
    fireEvent.click(screen.getByRole('button', { name: '关闭 未命名' }))
    expect(confirm).toHaveBeenCalledWith('“未命名”还有未保存的修改，确定关闭吗？')
    expect(h.close).toHaveBeenCalledWith('draft')
  })

  it('starts in edit mode, switches tabs, edits, saves from the button and Command/Ctrl+S', () => {
    const h = mount({ tabs: [tab('one', '# One'), tab('two', '# Two')], activeId: 'one' })
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑 one.md' }).value).toBe('# One')
    fireEvent.click(screen.getByRole('tab', { name: /two\.md/u }))
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑 two.md' }).value).toBe('# Two')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '# Changed' } })
    expect(h.update).toHaveBeenLastCalledWith('two', '# Changed')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(h.save).toHaveBeenLastCalledWith('two')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 's', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'S', ctrlKey: true })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'x', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 's' })
    expect(h.save).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByRole('button', { name: '关闭 one.md' }))
    expect(h.close).toHaveBeenCalledWith('one')
  })

  it('previews each tab independently from its current draft and resolves local images beside the document', () => {
    const h = mount({
      tabs: [tab('one', '# Draft\n\n**bold**\n\n![Diagram](images/flow.png)'), tab('two', '# Two')],
      activeId: 'one',
    })
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(h.setMode).toHaveBeenLastCalledWith('one', 'preview')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Draft' })).toBeTruthy()
    expect(screen.getByText('bold').tagName).toBe('STRONG')
    const image = screen.getByRole<HTMLImageElement>('img', { name: 'Diagram' })
    expect(new URL(image.src).searchParams.get('path')).toBe('/work/images/flow.png')

    fireEvent.click(screen.getByRole('tab', { name: /two\.md/u }))
    expect(screen.getByRole('textbox', { name: '编辑 two.md' })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /one\.md/u }))
    expect(screen.getByLabelText('预览 one.md')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    expect(h.setMode).toHaveBeenLastCalledWith('one', 'edit')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toContain('![Diagram]')
  })

  it('renames the active Markdown tab inline, validates filenames and supports Enter, blur and Escape', async () => {
    const h = mount({ tabs: [tab('one', '# One')], activeId: 'one' })
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    let input = screen.getByRole<HTMLInputElement>('textbox', { name: '重命名 one.md' })
    expect(input.value).toBe('one')
    fireEvent.change(input, { target: { value: 'folder/name' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toContain('请输入不含路径分隔符')
    expect(h.rename).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await vi.waitFor(() => { expect(h.rename).toHaveBeenCalledWith('one', 'renamed.md') })
    await vi.waitFor(() => { expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull() })

    fireEvent.doubleClick(screen.getByTitle('/work/one.md'))
    input = screen.getByRole('textbox', { name: '重命名 one.md' })
    fireEvent.change(input, { target: { value: 'blurred.md' } })
    fireEvent.blur(input)
    await vi.waitFor(() => { expect(h.rename).toHaveBeenLastCalledWith('one', 'blurred.md') })

    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    input = screen.getByRole('textbox', { name: '重命名 one.md' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    input = screen.getByRole('textbox', { name: '重命名 one.md' })
    fireEvent.blur(input)
    await vi.waitFor(() => { expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull() })
  })

  it('cancels inline rename on an external tab switch and ignores entry while save or rename is active', () => {
    const h = mount({ tabs: [tab('one', '# One'), tab('two', '# Two')], activeId: 'one' })
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    expect(screen.getByRole('textbox', { name: '重命名 one.md' })).toBeTruthy()
    act(() => { h.store.update((state) => { state.activeId = 'two' }) })
    expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull()
    act(() => { h.store.update((state) => { state.activeId = 'one'; state.tabs[0]!.saving = true }) })
    fireEvent.doubleClick(screen.getByTitle('/work/one.md'))
    expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull()
    act(() => { h.store.update((state) => { state.tabs[0]!.saving = false; state.tabs[0]!.renaming = true }) })
    fireEvent.doubleClick(screen.getByTitle('/work/one.md'))
    expect(screen.queryByRole('textbox', { name: '重命名 one.md' })).toBeNull()
  })

  it('submits rename once while pending, keeps the input on failure and blocks cancellation during the operation', async () => {
    const h = mount({ tabs: [tab('one', '# One')], activeId: 'one' })
    const pending = Promise.withResolvers<Awaited<ReturnType<KnowledgePanelProps['rename']>>>()
    h.rename.mockImplementationOnce(() => pending.promise)
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '重命名 one.md' })
    fireEvent.change(input, { target: { value: 'failed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(h.rename).toHaveBeenCalledOnce()
    act(() => { h.store.update((state) => { state.tabs[0]!.renaming = true }) })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByRole('textbox', { name: '重命名 one.md' })).toBeTruthy()
    pending.resolve({ code: 'gateway/internal', message: 'offline' })
    await vi.waitFor(() => { expect(h.rename).toHaveBeenCalledWith('one', 'failed.md') })
    expect(screen.getByRole('textbox', { name: '重命名 one.md' })).toBeTruthy()
  })

  it('confirms permanent deletion, calls out an unsaved draft and supports cancellation', async () => {
    const h = mount({ tabs: [tab('one', 'draft', 'saved')], activeId: 'one' })
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('dialog', { name: '删除“one.md”？' })).toBeTruthy()
    expect(screen.getByText('文档：one.md').textContent).toBe('文档：one.md')
    expect(screen.getByText('这篇文档还有未保存的修改，确认后也会一并丢失。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '删除“one.md”？' })).toBeNull()
    expect(h.deleteDocument).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(screen.getByRole('button', { name: '永久删除' }))
    await vi.waitFor(() => { expect(h.deleteDocument).toHaveBeenCalledExactlyOnceWith('one') })
    await vi.waitFor(() => { expect(screen.queryByRole('dialog', { name: '删除“one.md”？' })).toBeNull() })
  })

  it('submits delete once, keeps the modal while pending and reports guarded failures', async () => {
    const h = mount({ tabs: [tab('one', '# One')], activeId: 'one' })
    const pending = Promise.withResolvers<Awaited<ReturnType<KnowledgePanelProps['deleteDocument']>>>()
    h.deleteDocument.mockImplementationOnce(() => pending.promise)
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(screen.getByRole('button', { name: '永久删除' }))
    fireEvent.click(screen.getByRole('button', { name: '永久删除' }))
    expect(h.deleteDocument).toHaveBeenCalledOnce()
    act(() => { h.store.update((state) => { state.tabs[0]!.deleting = true }) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '正在删除…' }).disabled).toBe(true)
    expect(screen.getByRole('dialog', { name: '删除“one.md”？' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭删除确认' }))
    expect(screen.getByRole('dialog', { name: '删除“one.md”？' })).toBeTruthy()

    const stale = { code: 'workspace-file/stale-version', message: 'stale' }
    act(() => { h.store.update((state) => {
      state.tabs[0]!.deleting = false
      state.tabs[0]!.deleteFailure = stale
    }); pending.resolve(stale) })
    const dialog = screen.getByRole('dialog', { name: '删除“one.md”？' })
    await vi.waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toContain('文件已在其他位置被修改') })

    const failures = [
      [{ code: 'workspace-file/not-found', message: 'gone' }, '文档已经不存在'],
      [{ code: 'gateway/internal', message: 'offline' }, '删除失败：offline'],
    ] as const
    for (const [failure, expected] of failures) {
      act(() => { h.store.update((state) => { state.tabs[0]!.deleteFailure = failure }) })
      expect(within(dialog).getByRole('alert').textContent).toContain(expected)
    }
  })

  it('closes a delete confirmation when the target tab disappears independently', () => {
    const h = mount({ tabs: [tab('one', '# One')], activeId: 'one' })
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('dialog', { name: '删除“one.md”？' })).toBeTruthy()
    act(() => { h.store.set({ tabs: [], activeId: undefined }) })
    expect(screen.queryByRole('dialog', { name: '删除“one.md”？' })).toBeNull()
  })

  it('keeps a dirty tab when discard is refused and closes it after confirmation', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const h = mount({ tabs: [tab('draft', 'changed', 'saved')], activeId: 'draft' })
    const close = screen.getByRole('button', { name: '关闭 draft.md' })
    fireEvent.click(close)
    expect(h.close).not.toHaveBeenCalled()
    fireEvent.click(close)
    expect(confirm).toHaveBeenCalledWith('“draft.md”还有未保存的修改，确定关闭吗？')
    expect(h.close).toHaveBeenCalledWith('draft')
    expect(screen.getByRole('heading', { name: '打开一篇 Markdown 文档' }).textContent).toBe('打开一篇 Markdown 文档')
  })

  it('shows loading, read failure retry, stale and generic save failures without replacing the draft', () => {
    const loading = tab('note', '', '', 'loading')
    const h = mount({ tabs: [loading], activeId: 'note' })
    expect(screen.getByText('正在读取…').textContent).toBe('正在读取…')
    act(() => { h.store.update((state) => {
      state.tabs[0]!.phase = 'failed'
    }) })
    expect(screen.getByRole('alert').textContent).toContain('文档读取失败：')
    act(() => { h.store.update((state) => { state.tabs[0]!.failure = { code: 'gateway/internal', message: 'offline' } }) })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(h.retry).toHaveBeenCalledWith('note')
    act(() => { h.store.update((state) => {
      const active = state.tabs[0]!
      active.phase = 'ready'; active.text = 'draft'; active.savedText = 'saved'; active.failure = undefined
      active.saveFailure = { code: 'workspace-file/stale-version', message: 'stale' }
    }) })
    expect(screen.getByRole('alert').textContent).toContain('文件已在其他位置被修改')
    act(() => { h.store.update((state) => { state.tabs[0]!.saveFailure = { code: 'gateway/internal', message: 'offline' } }) })
    expect(screen.getByRole('alert').textContent).toContain('保存失败：offline')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('draft')
    act(() => { h.store.update((state) => {
      state.tabs[0]!.saveFailure = undefined; state.tabs[0]!.saving = true
    }) })
    expect(screen.getAllByText('正在保存…')).toHaveLength(2)
  })

  it('reports rename progress, collisions, partial moves, open tabs and generic failures', () => {
    const h = mount({ tabs: [tab('note', '# Note')], activeId: 'note' })
    act(() => { h.store.update((state) => { state.tabs[0]!.renaming = true }) })
    expect(screen.getByText('正在重命名…').textContent).toBe('正在重命名…')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑 note.md' }).disabled).toBe(true)

    const failures = [
      ['workspace-file/already-exists', 'exists', '同一目录中已存在这个名称。'],
      ['workspace-file/stale-version', 'stale', '文件已在其他位置被修改'],
      ['workspace-file/rename-incomplete', 'partial', '新文件已创建，但旧文件未能删除'],
      ['knowledge/rename-tab-open', 'open', '目标文档已在另一个标签页中打开。'],
      ['gateway/internal', 'offline', '重命名失败：offline'],
    ] as const
    for (const [code, message, expected] of failures) {
      act(() => { h.store.update((state) => {
        state.tabs[0]!.renaming = false
        state.tabs[0]!.renameFailure = { code, message }
      }) })
      expect(screen.getByRole('alert').textContent).toContain(expected)
    }
  })

  it('reports move progress and every guarded move failure while freezing document controls', () => {
    const h = mount({ tabs: [tab('note', '# Note')], activeId: 'note' })
    act(() => { h.store.update((state) => { state.tabs[0]!.moving = true }) })
    expect(screen.getByText('正在移动…').textContent).toBe('正在移动…')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑 note.md' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '重命名' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '删除' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '关闭 note.md' }).disabled).toBe(true)

    const failures = [
      ['workspace-file/already-exists', 'exists', '目标目录中已存在同名文档。'],
      ['workspace-file/stale-version', 'stale', '文件已在其他位置被修改'],
      ['workspace-file/move-incomplete', 'partial', '目标文件已创建，但原文件未能删除'],
      ['knowledge/move-tab-open', 'open', '目标文档已在另一个标签页中打开。'],
      ['gateway/internal', 'offline', '移动失败：offline'],
    ] as const
    for (const [code, message, expected] of failures) {
      act(() => { h.store.update((state) => {
        state.tabs[0]!.moving = false
        state.tabs[0]!.moveFailure = { code, message }
      }) })
      expect(screen.getByRole('alert').textContent).toContain(expected)
    }
  })
})
