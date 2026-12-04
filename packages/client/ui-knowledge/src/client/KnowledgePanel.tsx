/** Multi-tab Markdown editor and preview backed by the guarded Workspace file Remote. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import {
  Button, IconCloseOutlineRegular, MarkdownText, Modal, type MarkdownLabels, type MarkdownPathImages,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { markdownFileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import {
  normalizeKnowledgeDocumentName, type KnowledgeFailure, type KnowledgeInjected, type KnowledgeTab,
} from './controller.ts'
import css from './KnowledgePanel.module.css'

export type KnowledgePanelProps = PropsRuntime<'main'> & InjectFace<KnowledgeInjected> & PropsLocale<'knowledge'>

function dirty(tab: KnowledgeTab): boolean { return tab.text !== tab.savedText }

function displayTitle(tab: KnowledgeTab, t: KnowledgePanelProps['t']): string {
  return tab.phase === 'draft' ? t('untitled') : tab.title
}

function renameBase(title: string): string { return title.replace(/\.(?:md|markdown)$/iu, '') }

function renameFailureText(failure: KnowledgeFailure, t: KnowledgePanelProps['t']): string {
  if (failure.code === 'workspace-file/already-exists') return t('renameExists')
  if (failure.code === 'workspace-file/stale-version') return t('stale')
  if (failure.code === 'workspace-file/rename-incomplete') return t('renameIncomplete')
  if (failure.code === 'knowledge/rename-tab-open') return t('renameTabOpen')
  return t('renameFailed', { message: failure.message })
}

function deleteFailureText(failure: KnowledgeFailure, t: KnowledgePanelProps['t']): string {
  if (failure.code === 'workspace-file/stale-version') return t('stale')
  if (failure.code === 'workspace-file/not-found') return t('deleteMissing')
  return t('deleteFailed', { message: failure.message })
}

function moveFailureText(failure: KnowledgeFailure, t: KnowledgePanelProps['t']): string {
  if (failure.code === 'workspace-file/already-exists') return t('moveExists')
  if (failure.code === 'workspace-file/stale-version') return t('stale')
  if (failure.code === 'workspace-file/move-incomplete') return t('moveIncomplete')
  if (failure.code === 'knowledge/move-tab-open') return t('moveTabOpen')
  return t('moveFailed', { message: failure.message })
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
export function KnowledgePanel({
  useKnowledge, select, setMode, update, save, rename, deleteDocument, close, retry, t,
}: KnowledgePanelProps): ReactNode {
  const state = useKnowledge(value => value)
  const active = state.tabs.find(tab => tab.id === state.activeId)
  const [renameId, setRenameId] = useState<string>()
  const [renameValue, setRenameValue] = useState('')
  const [renameInputFailure, setRenameInputFailure] = useState<string>()
  const renameInput = useRef<HTMLInputElement>(null)
  const renameSubmitting = useRef(false)
  const [deleteId, setDeleteId] = useState<string>()
  const deleteSubmitting = useRef(false)
  const deleteTarget = state.tabs.find(tab => tab.id === deleteId)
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
  useEffect(() => {
    if (deleteId !== undefined && deleteTarget === undefined) {
      setDeleteId(undefined)
      deleteSubmitting.current = false
    }
  }, [deleteId, deleteTarget])
  const cancelRename = (): void => {
    if (active?.renaming || active?.moving || active?.deleting) return
    setRenameId(undefined)
    setRenameInputFailure(undefined)
    renameSubmitting.current = false
  }
  const beginRename = (tab: KnowledgeTab): void => {
    if (tab.phase !== 'ready' || tab.saving || tab.renaming || tab.moving || tab.deleting) return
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
  const cancelDelete = (): void => {
    if (deleteTarget?.deleting) return
    setDeleteId(undefined)
    deleteSubmitting.current = false
  }
  const beginDelete = (tab: KnowledgeTab): void => {
    setDeleteId(tab.id)
  }
  const confirmDelete = async (tab: KnowledgeTab): Promise<void> => {
    if (deleteSubmitting.current) return
    deleteSubmitting.current = true
    const failure = await deleteDocument(tab.id)
    deleteSubmitting.current = false
    if (failure === undefined) setDeleteId(undefined)
  }
  const closeTab = (event: MouseEvent<HTMLButtonElement>, tab: KnowledgeTab): void => {
    event.stopPropagation()
    if (dirty(tab) && !window.confirm(t('discardConfirm', { title: displayTitle(tab, t) }))) return
    close(tab.id)
  }
  const shortcut = (event: KeyboardEvent<HTMLTextAreaElement>, tab: KnowledgeTab): void => {
    if (event.key.toLowerCase() !== 's' || (!event.metaKey && !event.ctrlKey)) return
    event.preventDefault()
    save(tab.id)
  }

  return <>
    <main className={css.page}>
      {state.tabs.length > 0 && <div className={css.tabs} role="tablist" aria-label={t('panel')}>
        {state.tabs.map(tab => <div key={tab.id} className={css.tab}>
          <button type="button" role="tab" aria-selected={tab.id === state.activeId}
            className={css.tabAction} onClick={() => { cancelRename(); select(tab.id) }}>
            <span className={css.tabTitle}>{displayTitle(tab, t)}</span>
            {dirty(tab) && <span className={css.dirty} aria-label={t('unsaved')}>●</span>}
          </button>
          <button type="button" className={css.close} aria-label={t('closeTab', { title: displayTitle(tab, t) })}
            disabled={tab.moving || tab.deleting}
            onClick={(event) => { closeTab(event, tab) }}><IconCloseOutlineRegular size={13} /></button>
        </div>)}
      </div>}
      {active === undefined ? <section className={css.empty}>
        <h1>{t('emptyTitle')}</h1><p>{t('emptyDescription')}</p>
      </section> : <section className={css.document} aria-label={displayTitle(active, t)}>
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
              </span> : <span className={css.path} title={active.phase === 'draft' ? undefined : active.absolutePath}
                onDoubleClick={() => { beginRename(active) }}>
                {active.phase === 'draft' ? displayTitle(active, t) : active.path}
              </span>}
              {active.phase === 'ready' && <button type="button" className={css.renameAction}
                disabled={active.saving || active.renaming || active.moving || active.deleting}
                onClick={() => { beginRename(active) }}>{t('rename')}</button>}
              {active.phase === 'ready' && <button type="button" className={css.deleteAction}
                disabled={active.saving || active.renaming || active.moving || active.deleting || editingName}
                onClick={() => { beginDelete(active) }}>{t('deleteDocument')}</button>}
              {active.phase === 'ready' && <span className={css.modes} role="group" aria-label={t('mode')}>
                {(['edit', 'preview'] as const).map(mode => <button key={mode} type="button"
                  className={`${css.mode} ${active.mode === mode ? css.modeActive : ''}`}
                  disabled={active.renaming || active.moving || active.deleting} aria-pressed={active.mode === mode}
                  onClick={() => { setMode(active.id, mode) }}>
                  {t(mode)}
                </button>)}
              </span>}
              <span className={active.saveFailure === undefined && active.renameFailure === undefined
                && active.moveFailure === undefined && active.deleteFailure === undefined
                ? css.status : `${css.status} ${css.errorStatus}`}
              {...(active.saveFailure === undefined && active.renameFailure === undefined
                && active.moveFailure === undefined && active.deleteFailure === undefined
                ? {} : { role: 'alert' as const })}>
                {active.deleting ? t('deleting') : active.deleteFailure !== undefined ? deleteFailureText(active.deleteFailure, t)
                  : active.moving ? t('moving') : active.moveFailure !== undefined ? moveFailureText(active.moveFailure, t)
                    : active.renaming ? t('renaming') : active.renameFailure !== undefined ? renameFailureText(active.renameFailure, t)
                      : active.saving ? t(active.phase === 'draft' ? 'creating' : 'saving')
                        : active.saveFailure?.code === 'workspace-file/stale-version' ? t('stale')
                          : active.saveFailure !== undefined ? t('writeFailed', { message: active.saveFailure.message })
                            : active.phase === 'draft' ? t('draftStatus') : dirty(active) ? t('unsaved') : t('saved')}
              </span>
              <Button className={css.save} variant="primary" size="sm"
                disabled={!dirty(active) || active.saving || active.renaming || active.moving || active.deleting}
                onClick={() => { save(active.id) }}>
                {active.saving ? t(active.phase === 'draft' ? 'creating' : 'saving') : t('save')}
              </Button>
            </div>
            {active.mode === 'edit'
              ? <textarea autoFocus className={css.editor} value={active.text}
                disabled={active.renaming || active.moving || active.deleting}
                aria-label={t('editorLabel', { title: displayTitle(active, t) })}
                spellCheck={false} onKeyDown={(event) => { shortcut(event, active) }}
                onChange={(event) => { update(active.id, event.target.value) }} />
              : <KnowledgePreview tab={active} t={t} />}
          </>}
      </section>}
    </main>
    {deleteTarget !== undefined && <Modal open tone="warning" title={t('deleteTitle', { title: deleteTarget.title })}
      closeLabel={t('deleteClose')} description={t('deleteDescription')} onClose={cancelDelete}
      footer={<>
        <Button variant="outline" disabled={deleteTarget.deleting} data-modal-autofocus onClick={cancelDelete}>{t('deleteCancel')}</Button>
        <Button variant="primary" className={css.dangerButton} disabled={deleteTarget.deleting}
          onClick={() => { void confirmDelete(deleteTarget) }}>
          {deleteTarget.deleting ? t('deleting') : t('deleteConfirm')}
        </Button>
      </>}>
      <div className={css.deleteDialogCopy}>
        <p>{t('deletePath', { path: deleteTarget.path })}</p>
        {dirty(deleteTarget) && <p className={css.deleteDialogWarning}>{t('deleteUnsaved')}</p>}
        {deleteTarget.deleteFailure !== undefined
          && <p className={css.deleteDialogError} role="alert">{deleteFailureText(deleteTarget.deleteFailure, t)}</p>}
      </div>
    </Modal>}
  </>
}
