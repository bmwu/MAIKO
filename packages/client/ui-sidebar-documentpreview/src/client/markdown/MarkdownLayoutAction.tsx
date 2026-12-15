/** Markdown page-width picker in the shared document toolbar. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MarkdownLayout, MarkdownStore } from './store.ts'
import toolbar from '../TextPreview.module.css'

/** Toolbar props bound to the same store as the Markdown body. */
export type MarkdownLayoutActionProps = PropsRuntime<'sidebar.right.tab.document.action'>
  & PropsStore<MarkdownStore> & PropsLocale<'documentMarkdown'>

const layouts: readonly MarkdownLayout[] = ['full', 'centered', 'narrow']

/**
 * Select the Markdown canvas width between the viewer selector and Reload.
 * @param props - shared Markdown state and localized labels.
 * @returns a compact menu trigger whose text always states the current width.
 */
export function MarkdownLayoutAction({ editor, useStore, actions, t }: MarkdownLayoutActionProps): ReactNode {
  const layout = useStore(state => state.layout)
  const [open, setOpen] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const label = t(`layout.${layout}`)
  const ready = editor?.phase === 'ready'
  const dirty = ready && editor.text !== editor.savedText
  const editLabel = editor?.phase === 'loading' ? t('edit.loading')
    : ready ? t(`edit.${editor.mode}`) : t('edit.edit')
  return <>
    <Menu
      open={open}
      anchor={(
        <button
          type="button"
          className={`${toolbar.tool} ${toolbar.viewerTool}`}
          aria-label={t('layout.aria', { mode: label })}
          data-markdown-layout-menu
          onClick={() => { setOpen(value => !value) }}
        >
          {label}
        </button>
      )}
      items={layouts.map(id => ({ id, label: t(`layout.${id}`) }))}
      selectedId={layout}
      onSelect={(id) => { actions.setLayout(id as MarkdownLayout); setOpen(false) }}
      onClose={() => { setOpen(false) }}
      align="end"
      portal
      dense
    />
    {editor !== undefined && <Menu
      open={modeOpen}
      anchor={(
        <button type="button" className={`${toolbar.tool} ${toolbar.viewerTool}`}
          aria-label={editLabel} disabled={editor.phase === 'loading'}
          data-document-edit-toggle data-document-editor-dirty={dirty || undefined}
          data-document-editor-saving={ready && editor.saving || undefined}
          onClick={() => { if (ready) setModeOpen(value => !value); else editor.begin() }}>
          {editLabel}
        </button>
      )}
      items={(['edit', 'source', 'read'] as const).map(id => ({ id, label: t(`edit.${id}`) }))}
      selectedId={editor.mode}
      onSelect={(id) => {
        editor.setMode(id as typeof editor.mode)
        setModeOpen(false)
      }}
      onClose={() => { setModeOpen(false) }}
      align="end"
      portal
      dense
    />}
  </>
}
