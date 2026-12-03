// @vitest-environment jsdom
/** User-visible multi-tab editing, save shortcuts, failures and guarded close behavior. */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  const close = vi.fn((id: string) => { store.update((state) => {
    state.tabs = state.tabs.filter(item => item.id !== id)
    if (state.activeId === id) state.activeId = state.tabs[0]?.id
  }) })
  const retry = vi.fn()
  const useKnowledge: KnowledgePanelProps['useKnowledge'] = selector => selector(useSyncExternalStore(
    listener => store.subscribe(listener), () => store.getSnapshot(),
  ))
  const props = { useKnowledge, select, setMode, update, save, close, retry, t: makeTranslate(zh) } as KnowledgePanelProps
  return { store, select, setMode, update, save, close, retry, view: render(<KnowledgePanel {...props} />) }
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('KnowledgePanel', () => {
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
})
