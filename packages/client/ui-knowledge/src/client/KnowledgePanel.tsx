/** Multi-tab Markdown editor and preview backed by the guarded Workspace file Remote. */
import { useMemo } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import {
  Button, IconCloseOutlineRegular, MarkdownText, type MarkdownLabels, type MarkdownPathImages,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { markdownFileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import type { KnowledgeInjected, KnowledgeTab } from './controller.ts'
import css from './KnowledgePanel.module.css'

export type KnowledgePanelProps = PropsRuntime<'main'> & InjectFace<KnowledgeInjected> & PropsLocale<'knowledge'>

function dirty(tab: KnowledgeTab): boolean { return tab.text !== tab.savedText }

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
export function KnowledgePanel({ useKnowledge, select, setMode, update, save, close, retry, t }: KnowledgePanelProps): ReactNode {
  const state = useKnowledge(value => value)
  const active = state.tabs.find(tab => tab.id === state.activeId)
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
          className={css.tabAction} onClick={() => { select(tab.id) }}>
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
            <span className={css.path} title={active.absolutePath}>{active.path}</span>
            <span className={css.modes} role="group" aria-label={t('mode')}>
              {(['edit', 'preview'] as const).map(mode => <button key={mode} type="button"
                className={`${css.mode} ${active.mode === mode ? css.modeActive : ''}`}
                aria-pressed={active.mode === mode} onClick={() => { setMode(active.id, mode) }}>
                {t(mode)}
              </button>)}
            </span>
            <span className={active.saveFailure === undefined ? css.status : `${css.status} ${css.errorStatus}`}
              {...(active.saveFailure === undefined ? {} : { role: 'alert' as const })}>
              {active.saving ? t('saving') : active.saveFailure?.code === 'workspace-file/stale-version' ? t('stale')
                : active.saveFailure !== undefined ? t('writeFailed', { message: active.saveFailure.message })
                  : dirty(active) ? t('unsaved') : t('saved')}
            </span>
            <Button className={css.save} variant="primary" size="sm" disabled={!dirty(active) || active.saving} onClick={() => { save(active.id) }}>
              {active.saving ? t('saving') : t('save')}
            </Button>
          </div>
          {active.mode === 'edit'
            ? <textarea autoFocus className={css.editor} value={active.text} aria-label={t('editorLabel', { title: active.title })}
              spellCheck={false} onKeyDown={(event) => { shortcut(event, active) }}
              onChange={(event) => { update(active.id, event.target.value) }} />
            : <KnowledgePreview tab={active} t={t} />}
        </>}
    </section>}
  </main>
}
