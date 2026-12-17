/**
 * The preview's asynchronous half: reading pages into the store.
 *
 * The component never awaits anything. It asks for a page and this face performs
 * the read and writes the outcome through the store's own actions — the
 * Slot-standard `inject` form, so the write set stays the store's. The session
 * the read runs under comes from the file's address, not from the slot's
 * session: the address is the read's whole authority.
 *
 * A tab's pages are one file version walked from the first line. Dropping them
 * — a reload, or a page of a newer version arriving past the first line, which
 * restarts the walk — retires every read still in flight for the tab: a
 * settlement from before the drop writes nothing. Cleanup rides the owner's
 * `signal`, armed once per tab by its first read: the abort forgets the tab's
 * bucket and this bookkeeping, a request is not made for a record that already
 * ended, and a settlement arriving after the record is gone has nothing left to
 * write to. A tab that never read has no bucket to forget.
 */
import type { BoundActions } from '@deepseek-ai/dsh-client-store'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DocumentFileBytes, ReadDocumentBytes, ReadWorkspaceFilePage, SessionFile, WriteDocumentText } from './rpc.ts'
import type { DocumentEditMode, TextStore } from './store.ts'
import type { DocumentLoadMode } from './document/registry.ts'
import type { Resources } from '@deepseek-ai/dsh-client-resources/client'
import { ResourceGroup } from './document/resource-group.ts'

/** The preview's injected business face, as the body receives it. */
export interface TextInjected {
  /** Observe one renderer dependency. @param tabId - owning tab. @param address - resource address. @param signal - tab lifetime. */
  readonly addResource: (tabId: TabId, address: string, signal: AbortSignal) => void
  /** Replace dependency membership. @param tabId - owning tab. @param addresses - resource addresses. @param signal - tab lifetime. */
  readonly setResources: (tabId: TabId, addresses: readonly string[], signal: AbortSignal) => void
  /**
   * Read one page into the store. A page of a newer file version than the pages
   * held, arriving past the first line, is not kept: the tab's pages are dropped
   * and the first page read again. The tab's first read arms the abort listener
   * that forgets its bucket when the record ends.
   * @param tabId - the tab being drawn.
   * @param file - the session and workspace path the tab's address names.
   * @param offset - 1-based line the page starts at.
   * @param signal - the tab record's lifetime.
   * @param observedVersion - metadata version observed at read start.
   */
  readonly loadPage: (tabId: TabId, file: SessionFile, offset: number, signal: AbortSignal, observedVersion?: string) => void
  /**
   * Drop every page and read the first one again, for a file the Host reports
   * changed. The view is kept, so the reader stays where they were; a page read
   * still in flight writes nothing when it settles.
   * @param tabId - the tab being drawn.
   * @param file - the session and workspace path the tab's address names.
   * @param signal - the tab record's lifetime.
   * @param observedVersion - metadata version observed at read start.
   */
  readonly reloadPages: (tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string) => void
  /**
   * Read the complete file for a whole-file renderer.
   * @param tabId - owning tab.
   * @param file - the session and workspace path the tab's address names.
   * @param signal - tab lifetime.
   * @param observedVersion - metadata version observed at read start.
   */
  readonly loadAll: (
    tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string,
  ) => void
  /**
   * Discard the old complete result and read again.
   * @param tabId - owning tab.
   * @param file - the session and workspace path the tab's address names.
   * @param signal - tab lifetime.
   * @param observedVersion - metadata version observed at read start.
   */
  readonly reloadAll: (
    tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string,
  ) => void
  /**
   * Begin a renderer-owned load without reading source bytes.
   * @param tabId - owning tab.
   * @param signal - tab lifetime.
   * @param rendererId - selected implementation.
   * @param observedVersion - metadata version observed at request start.
   * @param reload - discard the previous content revision.
   */
  readonly prepareRenderer: (tabId: TabId, signal: AbortSignal, rendererId: string, observedVersion?: string, reload?: boolean) => void
  /**
   * Read the complete UTF-8 file before enabling Markdown source editing.
   * @param tabId - owning tab.
   * @param file - addressed Session file.
   * @param signal - tab lifetime.
   */
  readonly beginEdit: (tabId: TabId, file: SessionFile, signal: AbortSignal) => void
  /** Change the document between editing and reading views. Reading flushes a pending draft. */
  readonly setEditMode: (tabId: TabId, mode: DocumentEditMode) => void
  /** Replace one tab's in-memory draft and schedule its guarded automatic save. */
  readonly updateEdit: (tabId: TabId, text: string) => void
}

/** Hylo-compatible idle window before a draft is automatically written. */
const AUTOSAVE_DELAY_MS = 800

function markdownText(file: DocumentFileBytes): string {
  if (!file.eof || file.offset !== 0) throw new Error('Incomplete Markdown file')
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.data)
}

/** Treat each side's first through last changed line as one range. Never guess inside an overlap. */
function mergeDraft(base: string, local: string, disk: string): string | null {
  if (local === disk || local === base) return disk
  if (base === disk) return local
  const lines = base.split('\n')
  function range(value: string) {
    const next = value.split('\n')
    let start = 0
    while (start < lines.length && lines[start] === next[start]) start++
    let end = lines.length
    let tail = next.length
    while (end > start && tail > start && lines[end - 1] === next[tail - 1]) { end--; tail-- }
    return { start, end, insert: next.slice(start, tail) }
  }
  const ours = range(local)
  const theirs = range(disk)
  const [first, last] = ours.start < theirs.start ? [ours, theirs] : [theirs, ours]
  if (first.start === last.start || first.end > last.start) return null
  return lines.slice(0, first.start).concat(first.insert, lines.slice(first.end, last.start),
    last.insert, lines.slice(last.end)).join('\n')
}

/** Full-file editing data kept beside, but outside, the serializable view store. */
interface TabEdit {
  readonly file: SessionFile
  readonly signal: AbortSignal
  text: string
  savedText: string
  version: string
  /** Stale writes stay blocked until the editor is reloaded; other failures retry after the next edit. */
  blocked?: 'stale' | 'failure'
}

/**
 * What the face remembers of one tab: the read generation a settlement must
 * match, and the version of the pages held. Created by the tab's first read,
 * which also arms the one abort listener that forgets the tab.
 */
interface TabReads {
  group: ResourceGroup
  generation: number
  version: string | undefined
  mode: DocumentLoadMode
  rendererId?: string
  controller?: AbortController
  editorController?: AbortController
  edit?: TabEdit
  saveTimer?: ReturnType<typeof setTimeout>
  saveController?: AbortController
  pendingWrite?: Promise<void>
  saveQueued?: boolean
}

/** Convert an unexpected rejected Client call into the Remote failure form the store owns. */
function unexpectedFailure(error: unknown) {
  return Object.assign(
    new Error(error instanceof Error ? error.message : String(error), { cause: error }),
    { name: 'RemoteError', isDSHRemoteError: true as const, code: 'gateway/internal' as const, details: {} },
  )
}

/** Per-plugin registry shared between document owners and the explicit close hook. */
export type DocumentGuards = Map<SessionId, Map<TabId, () => Promise<boolean> | undefined>>

/**
 * Bind the preview's face to one paged read and one complete-byte read.
 * @param read - the bound `workspaceFiles.read` call.
 * @param readAll - complete-byte workspace Remote read.
 * @param write - guarded complete-text replacement.
 * @param resources - shared metadata sources for the document and its dependencies.
 * @param guards - pending write checks indexed by session and tab for explicit close.
 * @returns the Slot `inject` factory: bound actions in, face out. The slot's session id is unused because the address carries its own.
 */
export function textFace(
  read: ReadWorkspaceFilePage,
  readAll: ReadDocumentBytes,
  write: WriteDocumentText,
  resources: Resources,
  guards?: DocumentGuards,
): (sessionId: SessionId, actions: BoundActions<TextStore>) => TextInjected {
  return (_sessionId: SessionId, actions: BoundActions<TextStore>): TextInjected => {
    const tabs = new Map<TabId, TabReads>()
    // Reached with a live signal only: the record's end forgets the tab's
    // bucket and this bookkeeping in one listener, however often its body mounts.
    const readsOf = (tabId: TabId, signal: AbortSignal): TabReads => {
      const held = tabs.get(tabId)
      if (held !== undefined) return held
      const created: TabReads = {
        generation: 0, version: undefined, mode: 'text-pages',
        group: new ResourceGroup(resources, () => { actions.resourceChanged(tabId) }),
      }
      tabs.set(tabId, created)
      const sessionGuards = guards?.get(_sessionId) ?? new Map<TabId, () => Promise<boolean> | undefined>()
      const guard = () => flush(tabId, created)
      sessionGuards.set(tabId, guard)
      guards?.set(_sessionId, sessionGuards)
      signal.addEventListener('abort', () => {
        if (sessionGuards.get(tabId) === guard) sessionGuards.delete(tabId)
        if (sessionGuards.size === 0 && guards?.get(_sessionId) === sessionGuards) guards.delete(_sessionId)
        created.controller?.abort()
        created.editorController?.abort()
        created.saveController?.abort()
        if (created.saveTimer !== undefined) clearTimeout(created.saveTimer)
        created.group.close()
        tabs.delete(tabId)
        actions.forget(tabId)
      }, { once: true })
      return created
    }
    const modeOf = (tabId: TabId, signal: AbortSignal, mode: DocumentLoadMode, rendererId?: string): TabReads => {
      const reads = readsOf(tabId, signal)
      if (reads.mode !== mode || reads.rendererId !== rendererId) {
        reads.controller?.abort()
        if (rendererId === undefined) delete reads.rendererId
        else reads.rendererId = rendererId
        reads.mode = mode
        reads.generation++
        reads.version = undefined
        actions.reset(tabId)
      }
      return reads
    }
    const loadPage = (tabId: TabId, file: SessionFile, offset: number, signal: AbortSignal, observedVersion?: string): void => {
      if (signal.aborted) return
      const reads = modeOf(tabId, signal, 'text-pages')
      const { generation } = reads
      actions.loading(tabId, 'text-pages', observedVersion)
      void read(file.sessionId, file.path, offset, signal).then((result) => {
        if (signal.aborted || reads.generation !== generation) return
        if (!result.ok) {
          actions.failed(tabId, result.error)
          return
        }
        // Pages of two versions never meet: a newer file past the first line
        // restarts the walk from line 1, where the store adopts the new version.
        if (offset !== 1 && reads.version !== undefined && result.value.version !== reads.version) {
          restart(tabId, file, signal, observedVersion)
          return
        }
        reads.version = result.value.version
        actions.page(tabId, result.value)
      })
    }
    const loadAll = (
      tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string,
    ): void => {
      if (signal.aborted) return
      const reads = modeOf(tabId, signal, 'bytes-complete')
      reads.controller?.abort()
      const controller = new AbortController()
      reads.controller = controller
      const lifetime = AbortSignal.any([signal, controller.signal])
      actions.loading(tabId, 'bytes-complete', observedVersion)
      void readAll(file, lifetime).then((result) => {
        if (lifetime.aborted) return
        if (!result.ok) {
          actions.failed(tabId, result.error)
          return
        }
        const file = result.value
        reads.version = file.version
        actions.complete(tabId, file)
      }, (error: unknown) => {
        if (lifetime.aborted) return
        actions.failed(tabId, unexpectedFailure(error))
      })
    }
    const restart = (
      tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string, mode: DocumentLoadMode = 'text-pages',
    ): void => {
      if (signal.aborted) return
      const reads = readsOf(tabId, signal)
      const pending = flush(tabId, reads)
      if (pending) {
        void pending.then((ok) => { if (ok) restart(tabId, file, signal, observedVersion, mode) })
        return
      }
      if (mode === 'text-pages' && reads.edit) {
        beginEdit(tabId, file, signal, observedVersion)
        return
      }
      reads.controller?.abort()
      reads.generation += 1
      reads.version = undefined
      actions.reset(tabId)
      if (mode === 'text-pages') loadPage(tabId, file, 1, signal, observedVersion)
      else loadAll(tabId, file, signal, observedVersion)
    }
    const clearSaveTimer = (reads: TabReads): void => {
      if (reads.saveTimer === undefined) return
      clearTimeout(reads.saveTimer)
      delete reads.saveTimer
    }
    const saveEdit = (tabId: TabId, reads: TabReads): void => {
      clearSaveTimer(reads)
      const edit = reads.edit
      if (edit === undefined || edit.signal.aborted || edit.text === edit.savedText || edit.blocked !== undefined) return
      if (reads.saveController !== undefined) {
        reads.saveQueued = true
        return
      }
      const controller = new AbortController()
      reads.saveController = controller
      reads.saveQueued = false
      const lifetime = AbortSignal.any([edit.signal, controller.signal])
      let text = edit.text
      const persist = async () => {
        const result = await write(edit.file, text, edit.version, lifetime)
        if (result.ok || result.error.code !== 'workspace-file/stale-version'
          || lifetime.aborted || !edit.savedText.includes('\n')) return result
        // Only retry once, against a complete fresh snapshot. Include keystrokes made during the read.
        const fresh = await readAll(edit.file, lifetime)
        lifetime.throwIfAborted()
        if (!fresh.ok) return result
        const disk = markdownText(fresh.value)
        const merged = mergeDraft(edit.savedText, edit.text, disk)
        if (merged === null) return result
        text = merged
        edit.text = merged
        edit.savedText = disk
        edit.version = fresh.value.version
        actions.editorReady(tabId, disk, edit.version, edit.version, merged)
        if (merged === disk) return { ok: true as const, value: { version: edit.version } }
        return write(edit.file, merged, edit.version, lifetime)
      }
      actions.editorSaving(tabId)
      reads.pendingWrite = persist().then((result) => {
        if (lifetime.aborted || reads.saveController !== controller || reads.edit !== edit) return
        delete reads.saveController
        if (!result.ok) {
          clearSaveTimer(reads)
          reads.saveQueued = false
          edit.blocked = result.error.code === 'workspace-file/stale-version' ? 'stale' : 'failure'
          actions.editorSaveFailed(tabId, result.error)
          return
        }
        edit.savedText = text
        edit.version = result.value.version
        delete edit.blocked
        actions.editorSaved(tabId, text, result.value.version)
        const queued = reads.saveQueued === true || edit.text !== edit.savedText
        reads.saveQueued = false
        if (queued && edit.text !== edit.savedText) scheduleSave(tabId, reads, 0)
      }, (error: unknown) => {
        if (lifetime.aborted || reads.saveController !== controller || reads.edit !== edit) return
        delete reads.saveController
        clearSaveTimer(reads)
        reads.saveQueued = false
        edit.blocked = 'failure'
        actions.editorSaveFailed(tabId, unexpectedFailure(error))
      })
    }
    const scheduleSave = (tabId: TabId, reads: TabReads, delay = AUTOSAVE_DELAY_MS): void => {
      clearSaveTimer(reads)
      if (reads.edit?.blocked !== undefined) return
      reads.saveTimer = setTimeout(() => {
        delete reads.saveTimer
        saveEdit(tabId, reads)
      }, delay)
    }
    // Explicit close and reload must drain edits made while the previous write was in flight.
    function flush(tabId: TabId, reads: TabReads): Promise<boolean> | undefined {
      const edit = reads.edit
      if (!edit || (!reads.saveController && edit.text === edit.savedText)) return
      if (edit.blocked === 'stale') return Promise.resolve(false)
      if (edit.blocked === 'failure') delete edit.blocked
      async function drain(active: NonNullable<TabReads['edit']>): Promise<boolean> {
        while (reads.edit === active && !active.signal.aborted && !active.blocked) {
          if (!reads.saveController && active.text === active.savedText) return true
          if (!reads.saveController) saveEdit(tabId, reads)
          await reads.pendingWrite
        }
        return false
      }
      return drain(edit)
    }
    const beginEdit = (tabId: TabId, file: SessionFile, signal: AbortSignal, observedVersion?: string): void => {
      if (signal.aborted) return
      const reads = readsOf(tabId, signal)
      // A refresh must leave the live editor mounted and its guarded writer usable.
      // A new local keystroke cancels this read before its result can replace the draft.
      if (reads.saveController || (reads.edit && reads.edit.text !== reads.edit.savedText)) return
      reads.editorController?.abort()
      clearSaveTimer(reads)
      reads.saveQueued = false
      const controller = new AbortController()
      reads.editorController = controller
      const lifetime = AbortSignal.any([signal, controller.signal])
      if (!reads.edit) actions.editorLoading(tabId)
      void readAll(file, lifetime).then((result) => {
        if (lifetime.aborted || reads.editorController !== controller) return
        delete reads.editorController
        if (!result.ok) {
          actions.editorFailed(tabId, result.error, observedVersion)
          return
        }
        try {
          const text = markdownText(result.value)
          reads.edit = { file, signal, text, savedText: text, version: result.value.version }
          actions.editorReady(tabId, text, result.value.version, observedVersion)
        } catch (error: unknown) {
          actions.editorFailed(tabId, unexpectedFailure(error), observedVersion)
        }
      }, (error: unknown) => {
        if (lifetime.aborted || reads.editorController !== controller) return
        delete reads.editorController
        actions.editorFailed(tabId, unexpectedFailure(error), observedVersion)
      })
    }
    return {
      addResource: (tabId, address, signal) => {
        if (!signal.aborted) readsOf(tabId, signal).group.add(address)
      },
      setResources: (tabId, addresses, signal) => {
        if (!signal.aborted) readsOf(tabId, signal).group.set(addresses)
      },
      loadPage, reloadPages: restart, loadAll,
      prepareRenderer: (tabId, signal, rendererId, observedVersion, reload = false) => {
        if (signal.aborted) return
        modeOf(tabId, signal, 'renderer', rendererId)
        if (reload) actions.reset(tabId)
        actions.loading(tabId, 'renderer', observedVersion, rendererId)
      },
      reloadAll: (tabId, file, signal, observedVersion) => { restart(tabId, file, signal, observedVersion, 'bytes-complete') },
      beginEdit,
      setEditMode: (tabId, mode) => {
        actions.editorMode(tabId, mode)
        const reads = tabs.get(tabId)
        if (mode === 'read' && reads !== undefined) saveEdit(tabId, reads)
      },
      updateEdit: (tabId, text) => {
        actions.editorChanged(tabId, text)
        const reads = tabs.get(tabId)
        const edit = reads?.edit
        if (reads === undefined || edit === undefined) return
        reads.editorController?.abort()
        delete reads.editorController
        edit.text = text
        if (edit.blocked === 'failure') delete edit.blocked
        scheduleSave(tabId, reads)
      },
    }
  }
}
