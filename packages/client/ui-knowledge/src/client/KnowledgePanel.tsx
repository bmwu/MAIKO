/** Multi-tab Markdown editor and preview backed by the guarded Workspace file Remote. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import {
  Button, IconCloseOutlineRegular, MarkdownText, type MarkdownLabels, type MarkdownPathImages,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { markdownFileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import {
  normalizeKnowledgeDocumentName, type KnowledgeFailure, type KnowledgeInjected, type KnowledgeTab,
} from './controller.ts'
import css from './KnowledgePanel.module.css'

export type KnowledgePanelProps = PropsRuntime<'main'> & InjectFace<KnowledgeInjected> & PropsLocale<'knowledge'>

function dirty(tab: KnowledgeTab): boolean { return tab.text !== tab.savedText }

function renameBase(title: string): string { return title.replace(/\.(?:md|markdown)$/iu, '') }

function renameFailureText(failure: KnowledgeFailure, t: KnowledgePanelProps['t']): string {
  if (failure.code === 'workspace-file/already-exists') return t('renameExists')
  if (failure.code === 'workspace-file/stale-version') return t('stale')
  if (failure.code === 'workspace-file/rename-incomplete') return t('renameIncomplete')
  if (failure.code === 'knowledge/rename-tab-open') return t('renameTabOpen')
  return t('renameFailed', { message: failure.message })
}

function KnowledgePreview({ tab, t }: Pick<KnowledgePanelProps, 't'> & { readonly tab: KnowledgeTab }): ReactNode {
  const labels = useMemo<MarkdownLabels>(() => ({
    code: {
      copyLabel: t('copy'), copiedLabel: t('copied'),
      toolbarLabels: { codeLabel: t('codeBlockTitle'), wrapLabel: t('codeBlockWrap'), unwrapLabel: t('codeBlockUnwrap') },
    },
    footnotes: t('footnotes'),
  }), [t])
  const pathImages = useMemo<MarkdownPathImages>(() => ({
    resolve: destination => markdownFileMediaUrl(document.baseURI, tab.absolutePath, destination),
  }), [tab.absolutePath])
  return <div className={css.preview} aria-label={t('previewLabel', { title: tab.title })}>
    <div className={css.previewDocument}>
      <MarkdownText text={tab.text} labels={labels} pathImages={pathImages} />
    </div>
  </div>
}

/** Knowledge main panel; an opened document starts in the editable textarea. */
export function KnowledgePanel({ useKnowledge, select, setMode, update, save, rename, close, retry, t }: KnowledgePanelProps): ReactNode {
  const state = useKnowledge(value => value)
  const active = state.tabs.find(tab => tab.id === state.activeId)
  const [renameId, setRenameId] = useState<string>()
  const [renameValue, setRenameValue] = useState('')
  const [renameInputFailure, setRenameInputFailure] = useState<string>()
  const renameInput = useRef<HTMLInputElement>(null)
  const renameSubmitting = useRef(false)
  const editingName = active !== undefined && renameId === active.id
  useEffect(() => {
    if (!editingName) return
    renameInput.current?.focus()
    renameInput.current?.select()
  }, [editingName])
  useEffect(() => {
    if (renameId !== undefined && state.activeId !== renameId) {
      setRenameId(undefined)
      setRenameInputFailure(undefined)
      renameSubmitting.current = false
    }
  }, [renameId, state.activeId])
  const cancelRename = (): void => {
    if (active?.renaming) return
    setRenameId(undefined)
    setRenameInputFailure(undefined)
    renameSubmitting.current = false
  }
  const beginRename = (tab: KnowledgeTab): void => {
    if (tab.saving || tab.renaming) return
    setRenameId(tab.id)
    setRenameValue(renameBase(tab.title))
    setRenameInputFailure(undefined)
  }
  const submitRename = async (tab: KnowledgeTab): Promise<void> => {
    if (renameSubmitting.current) return
    const name = normalizeKnowledgeDocumentName(renameValue, tab.title)
    if (name === undefined) { setRenameInputFailure(t('renameInvalid')); return }
    if (name === tab.title) { cancelRename(); return }
    renameSubmitting.current = true
    setRenameInputFailure(undefined)
    const failure = await rename(tab.id, name)
    renameSubmitting.current = false
    if (failure === undefined) cancelRename()
  }
  const closeTab = (event: MouseEvent<HTMLButtonElement>, tab: KnowledgeTab): void => {
    event.stopPropagation()
    if (dirty(tab) && !window.confirm(t('discardConfirm', { title: tab.title }))) return
    close(tab.id)
  }
  const shortcut = (event: KeyboardEvent<HTMLTextAreaElement>, tab: KnowledgeTab): void => {
    if (event.key.toLowerCase() !== 's' || (!event.metaKey && !event.ctrlKey)) return
    event.preventDefault()
    save(tab.id)
  }

  return <main className={css.page}>
    {state.tabs.length > 0 && <div className={css.tabs} role="tablist" aria-label={t('panel')}>
      {state.tabs.map(tab => <div key={tab.id} className={css.tab}>
        <button type="button" role="tab" aria-selected={tab.id === state.activeId}
          className={css.tabAction} onClick={() => { cancelRename(); select(tab.id) }}>
          <span className={css.tabTitle}>{tab.title}</span>
          {dirty(tab) && <span className={css.dirty} aria-label={t('unsaved')}>●</span>}
        </button>
        <button type="button" className={css.close} aria-label={t('closeTab', { title: tab.title })}
          onClick={(event) => { closeTab(event, tab) }}><IconCloseOutlineRegular size={13} /></button>
      </div>)}
    </div>}
    {active === undefined ? <section className={css.empty}>
      <h1>{t('emptyTitle')}</h1><p>{t('emptyDescription')}</p>
    </section> : <section className={css.document} aria-label={active.title}>
      {active.phase === 'loading' ? <div className={css.loading}>{t('loading')}</div>
        : active.phase === 'failed' ? <div className={css.failure} role="alert">
          <span>{t('readFailed', { message: active.failure?.message ?? '' })}</span>
          <Button className={css.retry} variant="outline" size="sm" onClick={() => { retry(active.id) }}>{t('retry')}</Button>
        </div> : <>
          <div className={css.toolbar}>
            {editingName ? <span className={css.renameArea}>
              <input ref={renameInput} className={css.renameInput} value={renameValue} disabled={active.renaming}
                aria-label={t('renameInput', { title: active.title })} aria-invalid={renameInputFailure !== undefined}
                onChange={(event) => { setRenameValue(event.target.value); setRenameInputFailure(undefined) }}
                onBlur={() => { void submitRename(active) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') { event.preventDefault(); void submitRename(active) }
                  if (event.key === 'Escape') { event.preventDefault(); cancelRename() }
                }} />
              {renameInputFailure !== undefined && <span className={css.renameError} role="alert">{renameInputFailure}</span>}
            </span> : <span className={css.path} title={active.absolutePath}
              onDoubleClick={() => { beginRename(active) }}>{active.path}</span>}
            <button type="button" className={css.renameAction} disabled={active.saving || active.renaming}
              onClick={() => { beginRename(active) }}>{t('rename')}</button>
            <span className={css.modes} role="group" aria-label={t('mode')}>
              {(['edit', 'preview'] as const).map(mode => <button key={mode} type="button"
                className={`${css.mode} ${active.mode === mode ? css.modeActive : ''}`}
                disabled={active.renaming} aria-pressed={active.mode === mode} onClick={() => { setMode(active.id, mode) }}>
                {t(mode)}
              </button>)}
            </span>
            <span className={active.saveFailure === undefined && active.renameFailure === undefined ? css.status : `${css.status} ${css.errorStatus}`}
              {...(active.saveFailure === undefined && active.renameFailure === undefined ? {} : { role: 'alert' as const })}>
              {active.renaming ? t('renaming') : active.renameFailure !== undefined ? renameFailureText(active.renameFailure, t)
                : active.saving ? t('saving') : active.saveFailure?.code === 'workspace-file/stale-version' ? t('stale')
                  : active.saveFailure !== undefined ? t('writeFailed', { message: active.saveFailure.message })
                    : dirty(active) ? t('unsaved') : t('saved')}
            </span>
            <Button className={css.save} variant="primary" size="sm" disabled={!dirty(active) || active.saving || active.renaming} onClick={() => { save(active.id) }}>
              {active.saving ? t('saving') : t('save')}
            </Button>
          </div>
          {active.mode === 'edit'
            ? <textarea autoFocus className={css.editor} value={active.text} disabled={active.renaming}
              aria-label={t('editorLabel', { title: active.title })}
              spellCheck={false} onKeyDown={(event) => { shortcut(event, active) }}
              onChange={(event) => { update(active.id, event.target.value) }} />
            : <KnowledgePreview tab={active} t={t} />}
        </>}
    </section>}
  </main>
}
