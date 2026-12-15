/** Compact document controls placed in the pane's tab strip. */
import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import type {
  InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  IconNowrapFillRegular, IconPauseOutlineRegular, IconPlayOutlineRegular,
  IconRefreshOutlineRegular, IconWrapFillRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TextStore } from './store.ts'
import type { DocumentContent, DocumentEditorOwner } from './document/contract.ts'
import { binaryDocumentPath, matchingDocumentPreviews } from './document/registry.ts'
import type { DocumentPreviewDefinition } from './document/registry.ts'
import { unviewableBinaryPath } from './document/unviewable.ts'
import { hostFileOf } from './rpc.ts'
import { PLAIN_BODY_ID } from './text/index.ts'
import { loadedPages } from './text/lines.ts'
import type { TextPreviewInjected } from './TextPreview.tsx'
import css from './TextPreview.module.css'

/** The trailing strip seat shares the preview store, readers, and renderer registry. */
export type DocumentToolbarProps =
  & PropsRuntime<'sidebar.right.pane.tab.trailing'>
  & PropsRenderSlots<'sidebar.right.tab.document.action' | 'sidebar.right.tab.document.actions'>
  & PropsStore<TextStore>
  & InjectFace<TextPreviewInjected>
  & PropsLocale<'sidebarDocumentPreview'>

/** Render viewer, layout, reload, and Host handoff actions before the panel controls. */
export function DocumentToolbar({
  useTabInfo, useResource, useStore, actions, reloadPages, reloadAll, prepareRenderer,
  useDocumentPreviews, renderSlot, t, beginEdit, setEditMode, updateEdit,
}: DocumentToolbarProps): ReactNode {
  const { tab } = useTabInfo()
  const { signal } = tab
  const meta = useResource<'file'>(tab.contentId)
  const canRead = meta.status !== 'none'
  const file = useMemo(() => hostFileOf(tab.contentId), [tab.contentId])
  const state = useStore(value => value.byTab[tab.id])
  const definitions = useDocumentPreviews(value => value)
  const candidates = useMemo(() => {
    const matched = matchingDocumentPreviews(definitions, file.path)
    if (matched.length > 0 && binaryDocumentPath(definitions, file.path)) return matched
    if (matched.length === 0 && unviewableBinaryPath(file.path)) return matched
    const fallback = definitions.find(definition => definition.id === PLAIN_BODY_ID)
    return fallback === undefined ? matched : [...matched, fallback]
  }, [definitions, file.path])
  const selected = candidates.find(candidate => candidate.id === state?.rendererId) ?? candidates[0]
  const mode = selected?.loading
  const contentRendererId = mode === 'renderer' ? selected?.id : undefined
  const current = (state?.mode ?? 'text-pages') === mode && state?.contentRendererId === contentRendererId ? state : undefined
  const loaded = useMemo(() => loadedPages(current?.pages ?? {}), [current?.pages])
  const [menuOpen, setMenuOpen] = useState(false)

  const rendererReload = useCallback((): void => {
    if (canRead && selected !== undefined) prepareRenderer(tab.id, signal, selected.id, meta.value?.version, true)
  }, [canRead, prepareRenderer, tab.id, signal, selected?.id, meta.value?.version])
  const observedVersion = meta.value?.version
  const reload = useCallback((): void => {
    if (!canRead) return
    if (mode === 'text-pages') reloadPages(tab.id, file, signal, observedVersion)
    else if (mode === 'bytes-complete') reloadAll(tab.id, file, signal, observedVersion)
    else rendererReload()
  }, [canRead, mode, reloadPages, reloadAll, rendererReload, tab.id, file, signal, observedVersion])
  const content = useMemo((): DocumentContent | undefined => {
    if (mode === 'renderer') {
      if (current === undefined) return undefined
      const revision = current.loadRevision
      return {
        kind: 'renderer', revision, reload: rendererReload,
        failed: () => { actions.rendererFailed(tab.id, revision) },
        loaded: (version) => { actions.rendered(tab.id, revision, version) },
      }
    }
    if (mode === 'bytes-complete') {
      return current?.complete === undefined ? undefined : { kind: 'bytes', data: current.complete.data }
    }
    if (current === undefined || loaded.length === 0) return undefined
    return {
      kind: 'text', pages: loaded,
      text: loaded.filter(page => page.lines > 0).map(page => page.text).join('\n'),
      eof: current.eof,
    }
  }, [mode, loaded, current?.complete, current?.eof, current?.loadRevision, rendererReload, actions, tab.id])
  const absolutePath = meta.value?.absolutePath ?? current?.complete?.absolutePath
  const editor = state?.editor
  const editorOwner = useMemo((): DocumentEditorOwner | undefined => {
    if (mode !== 'text-pages') return undefined
    return {
      phase: editor?.phase ?? 'idle', mode: editor?.mode ?? 'edit',
      text: editor?.text ?? '', savedText: editor?.savedText ?? '', saving: editor?.saving ?? false,
      failure: editor?.failure, saveFailure: editor?.saveFailure,
      begin: () => { beginEdit(tab.id, file, signal) },
      setMode: (next) => { setEditMode(tab.id, next) },
      update: (text) => { updateEdit(tab.id, text) },
    }
  }, [mode, editor, beginEdit, setEditMode, updateEdit, tab.id, file, signal])

  return (
    <div className={css.toolbar} data-document-toolbar>
      {state !== undefined && selected !== undefined && (
        <>
          {candidates.length > 1 && (
            <Menu
              open={menuOpen}
              anchor={(
                <button type="button" className={clsx(css.tool, css.viewerTool)} aria-label={t('openWith')}
                  title={selected.title()} data-document-viewer-menu onClick={() => { setMenuOpen(value => !value) }}>
                  {selected.title()}
                </button>
              )}
              items={candidates.map((candidate: DocumentPreviewDefinition) => ({ id: candidate.id, label: candidate.title() }))}
              selectedId={selected.id}
              onSelect={(id) => { actions.selected(tab.id, id); setMenuOpen(false) }}
              onClose={() => { setMenuOpen(false) }}
              align="end"
              portal
              dense
            />
          )}
          {selected.wrap === true && (
            <Tooltip label={t(state.wrap ? 'wrap.disable' : 'wrap.enable')} side="bottom" delayMs={500}>
              <button type="button" className={css.tool} aria-pressed={state.wrap} aria-label={t('wrap.aria')}
                data-textpreview-tool="wrap" onClick={() => { actions.toggledWrap(tab.id) }}>
                {state.wrap ? <IconNowrapFillRegular /> : <IconWrapFillRegular />}
              </button>
            </Tooltip>
          )}
          {content !== undefined && renderSlot('sidebar.right.tab.document.action', {
            content, ...(editorOwner === undefined ? {} : { editor: editorOwner }),
          }, {
            entryKey: selected.id, hookContext: useTabInfo,
          })}
          <span hidden>
            <Tooltip label={t(state.autoRefresh ? 'autoRefresh.disable' : 'autoRefresh.enable')} side="bottom" delayMs={500}>
              <button type="button" className={css.tool} aria-label={t('autoRefresh')} aria-pressed={state.autoRefresh}
                data-textpreview-tool="auto-refresh" onClick={() => { actions.toggledAutoRefresh(tab.id) }}>
                {state.autoRefresh ? <IconPauseOutlineRegular /> : <IconPlayOutlineRegular />}
              </button>
            </Tooltip>
          </span>
          <Tooltip label={t('reload')} shortcutKeys={tab.refreshShortcut?.keys} side="bottom" delayMs={500}>
            <button type="button" className={css.tool} aria-label={t('reload')} data-textpreview-tool="reload"
              aria-keyshortcuts={tab.refreshShortcut?.aria} onClick={reload}>
              <IconRefreshOutlineRegular />
            </button>
          </Tooltip>
        </>
      )}
      {absolutePath !== undefined && (
        <div className={css.externalActions}>
          {renderSlot('sidebar.right.tab.document.actions', { absolutePath })}
        </div>
      )}
    </div>
  )
}
