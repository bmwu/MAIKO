// @vitest-environment jsdom
/** The Markdown width control keeps its menu state and shared preference in sync. */
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MarkdownLayoutAction, type MarkdownLayoutActionProps } from '../src/client/markdown/MarkdownLayoutAction.tsx'
import { createMarkdownStore } from '../src/client/markdown/store.ts'

afterEach(cleanup)

it('closes on Escape and applies a later width choice', () => {
  const instance = createMarkdownStore().create()
  const useStore: MarkdownLayoutActionProps['useStore'] = selector => selector(
    useSyncExternalStore(listener => instance.subscribe(listener), () => instance.getSnapshot()),
  )
  const props = {
    useStore,
    actions: instance.actions,
    t: (key: string) => key,
  } as MarkdownLayoutActionProps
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
