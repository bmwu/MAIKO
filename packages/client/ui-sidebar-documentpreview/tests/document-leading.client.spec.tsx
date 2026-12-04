// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DocumentLeading, type DocumentLeadingProps } from '../src/client/DocumentLeading.tsx'
import type { FileNavigatorInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileNavigator.tsx'

describe('DocumentLeading', () => {
  it('puts the file-tree toggle in the strip before the document tab', () => {
    const renderFactorySlot = vi.fn(() => <button type="button">tree</button>)
    const props = {
      placement: 'strip',
      useTabInfo: () => ({ tab: { actions: { openResource: vi.fn() } } }),
      renderFactorySlot,
    } as unknown as DocumentLeadingProps
    const view = render(<DocumentLeading {...props} />)
    expect(view.getByRole('button', { name: 'tree' })).not.toBeNull()
    expect(renderFactorySlot).toHaveBeenCalledExactlyOnceWith(
      'sidebar.files.navigator.toggle', { useTabInfo: props.useTabInfo },
    )
  })

  it('puts the workspace tree in the pane rail and replaces the current document when a file opens', () => {
    const openResource = vi.fn()
    let input: FileNavigatorInput | undefined
    const renderFactorySlot = vi.fn((name: string, value: unknown) => {
      if (name === 'sidebar.files.navigator') input = value as FileNavigatorInput
      return <aside data-test-tree />
    })
    const props = {
      placement: 'rail',
      useTabInfo: () => ({ tab: { actions: { openResource } } }),
      renderFactorySlot,
    } as unknown as DocumentLeadingProps
    const view = render(<DocumentLeading {...props} />)
    expect(view.container.querySelector('[data-test-tree]')).not.toBeNull()
    expect(input).toMatchObject({ useTabInfo: props.useTabInfo, page: false, shell: true })
    input?.onOpen('dsh-resource://file/session/s-1/next.md')
    expect(openResource).toHaveBeenCalledExactlyOnceWith(
      'dsh-resource://file/session/s-1/next.md', { replaceTab: true },
    )
  })
})
