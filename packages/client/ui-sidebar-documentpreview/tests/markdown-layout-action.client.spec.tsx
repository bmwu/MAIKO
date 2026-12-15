// @vitest-environment jsdom
/** The Markdown width control keeps its menu state and shared preference in sync. */
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MarkdownLayoutAction, type MarkdownLayoutActionProps } from '../src/client/markdown/MarkdownLayoutAction.tsx'
import { createMarkdownStore } from '../src/client/markdown/store.ts'
import type { DocumentEditorOwner } from '../src/client/document/contract.ts'

afterEach(cleanup)

function setup() {
  const instance = createMarkdownStore().create()
  const useStore: MarkdownLayoutActionProps['useStore'] = selector => selector(
    useSyncExternalStore(listener => instance.subscribe(listener), () => instance.getSnapshot()),
  )
  return {
    instance,
    props: { useStore, actions: instance.actions, t: (key: string) => key } as MarkdownLayoutActionProps,
  }
}

it('closes on Escape and applies a later width choice', () => {
  const { instance, props } = setup()
  render(<MarkdownLayoutAction {...props} />)

  fireEvent.click(screen.getByRole('button', { name: 'layout.aria' }))
  expect(screen.getByRole('menuitem', { name: 'layout.full' })).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'layout.aria' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'layout.full' }))
  expect(instance.getSnapshot().layout).toBe('full')
  expect(screen.getByRole('button', { name: 'layout.aria' }).textContent).toBe('layout.full')
})

it('starts editing and switches between editing and reading without a save action', () => {
  const { props: base } = setup()
  const begin = vi.fn()
  const setMode = vi.fn()
  const idle: DocumentEditorOwner = {
    phase: 'idle', mode: 'edit', text: '', savedText: '', saving: false,
    failure: undefined, saveFailure: undefined, begin, setMode, update: vi.fn(),
  }
  const view = render(<MarkdownLayoutAction {...base} editor={idle} />)
  fireEvent.click(screen.getByRole('button', { name: 'edit.edit' }))
  expect(begin).toHaveBeenCalledOnce()

  view.rerender(<MarkdownLayoutAction {...base} editor={{ ...idle, phase: 'loading' }} />)
  expect(screen.getByRole('button', { name: 'edit.loading' }).hasAttribute('disabled')).toBe(true)

  const ready: DocumentEditorOwner = { ...idle, phase: 'ready', text: 'draft', savedText: 'before' }
  view.rerender(<MarkdownLayoutAction {...base} editor={ready} />)
  const toggle = screen.getByRole('button', { name: 'edit.edit' })
  expect(toggle.getAttribute('data-document-editor-dirty')).toBe('true')
  view.rerender(<MarkdownLayoutAction {...base} editor={{ ...ready, saving: true }} />)
  expect(screen.getByRole('button', { name: 'edit.edit' }).getAttribute('data-document-editor-saving')).toBe('true')
  fireEvent.click(toggle)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole('menuitem', { name: 'edit.read' }))
  expect(setMode).toHaveBeenCalledExactlyOnceWith('read')

  view.rerender(<MarkdownLayoutAction {...base} editor={{ ...ready, mode: 'read' }} />)
  fireEvent.click(screen.getByRole('button', { name: 'edit.read' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'edit.source' }))
  expect(setMode).toHaveBeenLastCalledWith('source')
  view.rerender(<MarkdownLayoutAction {...base} editor={{ ...ready, mode: 'source' }} />)
  fireEvent.click(screen.getByRole('button', { name: 'edit.source' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'edit.edit' }))
  expect(setMode).toHaveBeenLastCalledWith('edit')
  expect(screen.queryByRole('button', { name: 'edit.save' })).toBeNull()
})
