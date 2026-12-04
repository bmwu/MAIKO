/** Shared document state and I/O for the knowledge tree and its editor tabs. */
import type { ClientRemote, RemoteFailure } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { readKnowledgeTabs, writeKnowledgeTabs } from './persistence.ts'

/** Per-document presentation retained while switching Knowledge tabs. */
export type KnowledgeTabMode = 'edit' | 'preview'

/** One open Markdown document. */
export interface KnowledgeTab {
  id: string
  sessionId: SessionId
  path: string
  absolutePath: string
  title: string
  mode: KnowledgeTabMode
  phase: 'draft' | 'loading' | 'ready' | 'failed'
  text: string
  savedText: string
  version: string | undefined
  failure: KnowledgeFailure | undefined
  saving: boolean
  saveFailure: KnowledgeFailure | undefined
  renaming: boolean
  renameFailure: KnowledgeFailure | undefined
  moving: boolean
  moveFailure: KnowledgeFailure | undefined
  deleting: boolean
  deleteFailure: KnowledgeFailure | undefined
}

/** Serializable failure facts displayed by the editor. */
export interface KnowledgeFailure {
  readonly code: string
  readonly message: string
}

/** Root-owned tab state shared by the sidebar context and main panel. */
export interface KnowledgeState {
  tabs: KnowledgeTab[]
  activeId: string | undefined
}

/** File operations the knowledge editor performs. */
export type KnowledgeFilesRemote = Pick<ClientRemote['workspaceFiles'], 'createText' | 'createUntitledText' | 'deleteText' | 'moveText' | 'readBytes' | 'renameText' | 'writeText'>

/** Input from a Session-backed file tree. */
export interface OpenKnowledgeDocument {
  readonly sessionId: SessionId
  readonly cwd: string
  readonly path: string
}

/** Selected Session workspace whose durable Knowledge tabs should be restored once. */
export interface RestoreKnowledgeDocuments {
  readonly sessionId: SessionId
  readonly cwd: string
}

/** Input for an in-memory Untitled tab that materializes on first content. */
export interface NewKnowledgeDraft {
  readonly sessionId: SessionId
  readonly cwd: string
}

/** Input for one collision-safe Markdown document creation. */
export interface CreateKnowledgeDocument extends OpenKnowledgeDocument {
  /** Complete initial document text. */
  readonly text: string
}

/** Input for moving one Markdown document to an existing workspace directory. */
export interface MoveKnowledgeDocument extends OpenKnowledgeDocument {
  /** Workspace-relative destination directory; empty selects the workspace root. */
  readonly directory: string
}

/** Business face injected into both knowledge components. */
export interface KnowledgeInjected {
  readonly open: (input: OpenKnowledgeDocument) => void
  readonly restore: (input: RestoreKnowledgeDocuments) => void
  readonly newDraft: (input: NewKnowledgeDraft) => void
  readonly create: (input: CreateKnowledgeDocument) => Promise<KnowledgeFailure | undefined>
  readonly select: (id: string) => void
  readonly setMode: (id: string, mode: KnowledgeTabMode) => void
  readonly update: (id: string, text: string) => void
  readonly save: (id: string) => void
  readonly rename: (id: string, name: string) => Promise<KnowledgeFailure | undefined>
  readonly move: (input: MoveKnowledgeDocument) => Promise<KnowledgeFailure | undefined>
  readonly deleteDocument: (id: string) => Promise<KnowledgeFailure | undefined>
  readonly close: (id: string) => void
  readonly retry: (id: string) => void
  readonly hooks: { readonly knowledge: SnapshotStore<KnowledgeState> }
}

const decoder = new TextDecoder('utf-8', { fatal: true })

/**
 * Stable identity for one Session file tab.
 * @param sessionId Session that owns the workspace file.
 * @param absolutePath Canonical path of the workspace file.
 * @returns Stable tab identity scoped to the Session and path.
 */
export function knowledgeTabId(sessionId: SessionId, absolutePath: string): string {
  return `${sessionId}\u0000${absolutePath}`
}

/**
 * Whether a tree file belongs in the Markdown editor.
 * @param path Workspace-relative or absolute file path.
 * @returns Whether the path has a supported Markdown extension.
 */
export function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown)$/iu.test(path)
}

/**
 * Normalize a user-entered workspace-relative Markdown path.
 * A bare filename gains `.md`; absolute paths, traversal and other extensions are refused.
 * @param input - User-entered workspace-relative path or bare document name.
 * @returns Normalized Markdown path, or undefined when the input is unsafe or unsupported.
 */
export function normalizeKnowledgeDocumentPath(input: string): string | undefined {
  const path = input.trim().replaceAll('\\', '/')
  if (path.length === 0 || path.includes('\u0000') || path.startsWith('/') || /^[a-z][a-z\d+.-]*:/iu.test(path)) return undefined
  const segments = path.split('/')
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..' || segment === '~')) return undefined
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (isMarkdownPath(name)) return path
  if (name.includes('.')) return undefined
  return `${path}.md`
}

/**
 * Normalize the filename entered by the inline Knowledge rename control.
 * A bare base name keeps the document's current Markdown extension.
 * @param input - User-entered filename or bare base name.
 * @param currentTitle - Current filename, including its Markdown extension.
 * @returns Complete Markdown filename, or undefined when invalid.
 */
export function normalizeKnowledgeDocumentName(input: string, currentTitle: string): string | undefined {
  const name = input.trim()
  if (name.length === 0 || name.includes('\u0000') || /[\\/]/u.test(name) || name === '.' || name === '..' || name === '~') {
    return undefined
  }
  if (isMarkdownPath(name)) return name
  if (name.includes('.')) return undefined
  const extension = /\.(?:md|markdown)$/iu.exec(currentTitle)?.[0]
  return extension === undefined ? undefined : `${name}${extension}`
}

function titleOf(path: string): string {
  const normalized = path.replace(/\\/gu, '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1) || path
}

function replaceFileName(path: string, name: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator < 0 ? name : `${path.slice(0, separator + 1)}${name}`
}

function failureOf(failure: RemoteFailure): KnowledgeFailure {
  return { code: failure.code, message: failure.message }
}

function unexpectedFailure(error: unknown): KnowledgeFailure {
  return { code: 'unexpected', message: error instanceof Error ? error.message : String(error) }
}

/** Owns tab lifecycle, guarded saves and cancellation for one plugin instance. */
export class KnowledgeController implements KnowledgeInjected {
  /** Observable document-tab state shared by the knowledge surfaces. */
  readonly state = createSnapshotStore<KnowledgeState>({ tabs: [], activeId: undefined })
  readonly hooks = { knowledge: this.state }
  private readonly requests = new Map<string, AbortController>()
  private readonly createRequests = new Map<string, AbortController>()
  private readonly draftRequests = new Map<string, AbortController>()
  private readonly renameRequests = new Map<string, AbortController>()
  private readonly moveRequests = new Map<string, AbortController>()
  private readonly deleteRequests = new Map<string, AbortController>()
  private readonly knownSessions = new Set<SessionId>()
  private readonly restoredSessions = new Set<SessionId>()
  private readonly unsubscribePersistence: () => void
  private draftSequence = 0

  constructor(private readonly remote: KnowledgeFilesRemote) {
    this.unsubscribePersistence = this.state.subscribe(() => {
      const state = this.state.getSnapshot()
      for (const sessionId of this.knownSessions) writeKnowledgeTabs(sessionId, state)
    })
  }

  /**
   * Stable public face passed to rendered components without exposing controller internals.
   * @returns Commands and hooks consumed by the knowledge surfaces.
   */
  face(): KnowledgeInjected {
    return {
      open: this.open, restore: this.restore, newDraft: this.newDraft, create: this.create, select: this.select,
      setMode: this.setMode, update: this.update, save: this.save,
      rename: this.rename, move: this.move, deleteDocument: this.deleteDocument,
      close: this.close, retry: this.retry, hooks: this.hooks,
    }
  }

  open = (input: OpenKnowledgeDocument): void => {
    this.knownSessions.add(input.sessionId)
    const absolutePath = resolveWorkspacePath(input.cwd, input.path)
    const id = knowledgeTabId(input.sessionId, absolutePath)
    const existing = this.state.getSnapshot().tabs.find(tab => tab.id === id)
    if (existing !== undefined) {
      this.state.update((draft) => { draft.activeId = id })
      return
    }
    this.state.update((draft) => {
      draft.tabs.push({
        id, sessionId: input.sessionId, path: input.path, absolutePath, title: titleOf(input.path),
        mode: 'edit', phase: 'loading', text: '', savedText: '', version: undefined, failure: undefined,
        saving: false, saveFailure: undefined, renaming: false, renameFailure: undefined,
        moving: false, moveFailure: undefined,
        deleting: false, deleteFailure: undefined,
      })
      draft.activeId = id
    })
    this.load(id, input.sessionId, absolutePath)
  }

  restore = (input: RestoreKnowledgeDocuments): void => {
    if (this.restoredSessions.has(input.sessionId)) return
    this.restoredSessions.add(input.sessionId)
    this.knownSessions.add(input.sessionId)
    const stored = readKnowledgeTabs(input.sessionId)
    if (stored === undefined) return
    for (const tab of stored.tabs) {
      this.open({ ...input, path: tab.path })
      const id = knowledgeTabId(input.sessionId, resolveWorkspacePath(input.cwd, tab.path))
      this.state.update((draft) => {
        draft.tabs.filter(candidate => candidate.id === id).forEach((current) => { current.mode = tab.mode })
      })
    }
    const activeId = knowledgeTabId(input.sessionId, resolveWorkspacePath(input.cwd, stored.activePath))
    this.state.update((draft) => { draft.activeId = activeId })
  }

  newDraft = (input: NewKnowledgeDraft): void => {
    this.knownSessions.add(input.sessionId)
    const id = `${input.sessionId}\u0000knowledge-draft:${++this.draftSequence}`
    this.state.update((draft) => {
      draft.tabs.push({
        id, sessionId: input.sessionId, path: '', absolutePath: input.cwd, title: 'Untitled',
        mode: 'edit', phase: 'draft', text: '', savedText: '', version: undefined, failure: undefined,
        saving: false, saveFailure: undefined, renaming: false, renameFailure: undefined,
        moving: false, moveFailure: undefined, deleting: false, deleteFailure: undefined,
      })
      draft.activeId = id
    })
  }

  create = async (input: CreateKnowledgeDocument): Promise<KnowledgeFailure | undefined> => {
    this.knownSessions.add(input.sessionId)
    const absolutePath = resolveWorkspacePath(input.cwd, input.path)
    const id = knowledgeTabId(input.sessionId, absolutePath)
    const request = new AbortController()
    this.createRequests.get(id)?.abort()
    this.createRequests.set(id, request)
    try {
      const result = await this.remote.createText(input.sessionId, absolutePath, { text: input.text }, request.signal)
      if (this.createRequests.get(id) !== request) return undefined
      if (!result.ok) return failureOf(result.error)
      this.state.update((draft) => {
        const existing = draft.tabs.find(tab => tab.id === id)
        if (existing !== undefined) { draft.activeId = id; return }
        draft.tabs.push({
          id, sessionId: input.sessionId, path: input.path, absolutePath, title: titleOf(input.path),
          mode: 'edit', phase: 'ready', text: input.text, savedText: input.text, version: result.value.version,
          failure: undefined, saving: false, saveFailure: undefined,
          renaming: false, renameFailure: undefined, moving: false, moveFailure: undefined,
          deleting: false, deleteFailure: undefined,
        })
        draft.activeId = id
      })
      return undefined
    } catch (error: unknown) {
      if (this.createRequests.get(id) !== request) return undefined
      return unexpectedFailure(error)
    } finally {
      if (this.createRequests.get(id) === request) this.createRequests.delete(id)
    }
  }

  select = (id: string): void => {
    if (!this.state.getSnapshot().tabs.some(tab => tab.id === id)) return
    this.state.update((draft) => { draft.activeId = id })
  }

  setMode = (id: string, mode: KnowledgeTabMode): void => {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if (tab?.phase === 'ready' && !tab.renaming && !tab.moving && !tab.deleting) tab.mode = mode
    })
  }

  update = (id: string, text: string): void => {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if ((tab?.phase !== 'ready' && tab?.phase !== 'draft') || tab.renaming || tab.moving || tab.deleting) return
      tab.text = text
      tab.saveFailure = undefined
      tab.renameFailure = undefined
      tab.moveFailure = undefined
      tab.deleteFailure = undefined
    })
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab?.phase === 'draft' && text.length > 0 && !tab.saving) this.materializeDraft(tab)
  }

  save = (id: string): void => {
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab?.phase === 'draft') {
      if (tab.text.length > 0 && !tab.saving) this.materializeDraft(tab)
      return
    }
    if (tab?.phase !== 'ready' || tab.version === undefined || tab.saving || tab.renaming || tab.moving || tab.deleting
      || tab.text === tab.savedText) return
    const { sessionId, absolutePath, text, version } = tab
    this.state.update((draft) => {
      draft.tabs.filter(candidate => candidate.id === id).forEach((current) => {
        current.saving = true
        current.saveFailure = undefined
      })
    })
    void this.remote.writeText(sessionId, absolutePath, { text, version }).then((result) => {
      this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        if (current === undefined) return
        current.saving = false
        if (!result.ok) { current.saveFailure = failureOf(result.error); return }
        current.savedText = text
        current.version = result.value.version
      })
    }).catch((error: unknown) => {
      this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        if (current !== undefined) { current.saving = false; current.saveFailure = unexpectedFailure(error) }
      })
    })
  }

  rename = async (id: string, name: string): Promise<KnowledgeFailure | undefined> => {
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab?.phase !== 'ready' || tab.version === undefined || tab.saving || tab.renaming || tab.moving || tab.deleting) return undefined
    const nextAbsolutePath = replaceFileName(tab.absolutePath, name)
    const nextId = knowledgeTabId(tab.sessionId, nextAbsolutePath)
    if (nextId !== id && this.state.getSnapshot().tabs.some(candidate => candidate.id === nextId)) {
      const failure = { code: 'knowledge/rename-tab-open', message: 'the destination document is already open' }
      this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        /* v8 ignore next -- the tab was found in the same synchronous command and no callback runs before this update. */
        if (current !== undefined) current.renameFailure = failure
      })
      return failure
    }

    const request = new AbortController()
    this.renameRequests.set(id, request)
    const { sessionId, absolutePath, text } = tab
    let version = tab.version
    this.state.update((draft) => {
      const current = draft.tabs.find(candidate => candidate.id === id)
      /* v8 ignore next -- the tab was found above and this synchronous update precedes the first await. */
      if (current !== undefined) {
        current.renaming = true; current.renameFailure = undefined; current.moveFailure = undefined
        current.saveFailure = undefined; current.deleteFailure = undefined
      }
    })
    try {
      if (tab.text !== tab.savedText) {
        const saved = await this.remote.writeText(sessionId, absolutePath, { text, version }, request.signal)
        if (this.renameRequests.get(id) !== request) return undefined
        if (!saved.ok) return this.failRename(id, failureOf(saved.error))
        version = saved.value.version
        this.state.update((draft) => {
          const current = draft.tabs.find(candidate => candidate.id === id)
          if (current !== undefined) { current.savedText = text; current.version = version }
        })
      }
      const result = await this.remote.renameText(sessionId, absolutePath, { name, version }, request.signal)
      if (this.renameRequests.get(id) !== request) return undefined
      if (!result.ok) return this.failRename(id, failureOf(result.error))
      const nextPath = replaceFileName(tab.path, name)
      const actualId = knowledgeTabId(sessionId, result.value.absolutePath)
      this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        if (current === undefined) return
        current.id = actualId
        current.path = nextPath
        current.absolutePath = result.value.absolutePath
        current.title = name
        current.version = result.value.version
        current.renaming = false
        current.renameFailure = undefined
        if (draft.activeId === id) draft.activeId = actualId
      })
      return undefined
    } catch (error: unknown) {
      if (this.renameRequests.get(id) !== request) return undefined
      return this.failRename(id, unexpectedFailure(error))
    } finally {
      if (this.renameRequests.get(id) === request) this.renameRequests.delete(id)
    }
  }

  move = async (input: MoveKnowledgeDocument): Promise<KnowledgeFailure | undefined> => {
    const absolutePath = resolveWorkspacePath(input.cwd, input.path)
    const id = knowledgeTabId(input.sessionId, absolutePath)
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab !== undefined) {
      if (tab.phase !== 'ready' || tab.saving || tab.renaming || tab.moving || tab.deleting) return undefined
      if (tab.version === undefined) return undefined
    }

    const title = tab?.title ?? titleOf(input.path)
    const nextPath = input.directory.length === 0 ? title : `${input.directory}/${title}`
    const nextAbsolutePath = resolveWorkspacePath(input.cwd, nextPath)
    const nextId = knowledgeTabId(input.sessionId, nextAbsolutePath)
    if (nextId !== id && this.state.getSnapshot().tabs.some(candidate => candidate.id === nextId)) {
      const failure = { code: 'knowledge/move-tab-open', message: 'the destination document is already open' }
      if (tab !== undefined) this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        /* v8 ignore next -- the destination check found this tab synchronously and no callback runs before this update. */
        if (current !== undefined) current.moveFailure = failure
      })
      return failure
    }

    const request = new AbortController()
    this.moveRequests.get(id)?.abort()
    this.moveRequests.set(id, request)
    let version = tab?.version
    if (tab !== undefined) this.state.update((draft) => {
      const current = draft.tabs.find(candidate => candidate.id === id)
      /* v8 ignore next -- the tab was found above and this update precedes the first await. */
      if (current !== undefined) {
        current.moving = true; current.moveFailure = undefined; current.saveFailure = undefined
        current.renameFailure = undefined; current.deleteFailure = undefined
      }
    })
    try {
      if (tab !== undefined && tab.text !== tab.savedText) {
        const saved = await this.remote.writeText(
          input.sessionId, absolutePath, { text: tab.text, version: tab.version as string }, request.signal,
        )
        if (this.moveRequests.get(id) !== request) return undefined
        if (!saved.ok) return this.failMove(id, failureOf(saved.error))
        version = saved.value.version
        this.state.update((draft) => {
          const current = draft.tabs.find(candidate => candidate.id === id)
          if (current !== undefined) { current.savedText = tab.text; current.version = version }
        })
      }
      const result = await this.remote.moveText(
        input.sessionId,
        absolutePath,
        { directory: input.directory, ...(version === undefined ? {} : { version }) },
        request.signal,
      )
      if (this.moveRequests.get(id) !== request) return undefined
      if (!result.ok) return this.failMove(id, failureOf(result.error))
      if (tab !== undefined) this.state.update((draft) => {
        const current = draft.tabs.find(candidate => candidate.id === id)
        if (current === undefined) return
        const actualId = knowledgeTabId(input.sessionId, result.value.absolutePath)
        current.id = actualId
        current.path = nextPath
        current.absolutePath = result.value.absolutePath
        current.version = result.value.version
        current.moving = false
        current.moveFailure = undefined
        if (draft.activeId === id) draft.activeId = actualId
      })
      return undefined
    } catch (error: unknown) {
      if (this.moveRequests.get(id) !== request) return undefined
      return this.failMove(id, unexpectedFailure(error))
    } finally {
      if (this.moveRequests.get(id) === request) this.moveRequests.delete(id)
    }
  }

  deleteDocument = async (id: string): Promise<KnowledgeFailure | undefined> => {
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab?.phase !== 'ready' || tab.version === undefined || tab.saving || tab.renaming || tab.moving || tab.deleting) return undefined
    const request = new AbortController()
    this.deleteRequests.set(id, request)
    const { sessionId, absolutePath, version } = tab
    this.state.update((draft) => {
      const current = draft.tabs.find(candidate => candidate.id === id)
      /* v8 ignore next -- the tab was found above and this synchronous update precedes the first await. */
      if (current !== undefined) {
        current.deleting = true; current.deleteFailure = undefined; current.saveFailure = undefined
        current.renameFailure = undefined; current.moveFailure = undefined
      }
    })
    try {
      const result = await this.remote.deleteText(sessionId, absolutePath, { version }, request.signal)
      if (this.deleteRequests.get(id) !== request) return undefined
      if (!result.ok) return this.failDelete(id, failureOf(result.error))
      this.removeTab(id)
      return undefined
    } catch (error: unknown) {
      if (this.deleteRequests.get(id) !== request) return undefined
      return this.failDelete(id, unexpectedFailure(error))
    } finally {
      if (this.deleteRequests.get(id) === request) this.deleteRequests.delete(id)
    }
  }

  close = (id: string): void => {
    this.requests.get(id)?.abort()
    this.requests.delete(id)
    this.draftRequests.get(id)?.abort()
    this.draftRequests.delete(id)
    this.renameRequests.get(id)?.abort()
    this.renameRequests.delete(id)
    this.moveRequests.get(id)?.abort()
    this.moveRequests.delete(id)
    this.deleteRequests.get(id)?.abort()
    this.deleteRequests.delete(id)
    this.removeTab(id)
  }

  retry = (id: string): void => {
    const tab = this.state.getSnapshot().tabs.find(candidate => candidate.id === id)
    if (tab === undefined || tab.phase !== 'failed') return
    this.state.update((draft) => {
      draft.tabs.filter(candidate => candidate.id === id).forEach((current) => {
        current.phase = 'loading'
        current.failure = undefined
      })
    })
    this.load(id, tab.sessionId, tab.absolutePath)
  }

  /** Abort outstanding reads and release controller-owned request state. */
  dispose(): void {
    this.unsubscribePersistence()
    for (const request of this.requests.values()) request.abort()
    for (const request of this.createRequests.values()) request.abort()
    for (const request of this.draftRequests.values()) request.abort()
    for (const request of this.renameRequests.values()) request.abort()
    for (const request of this.moveRequests.values()) request.abort()
    for (const request of this.deleteRequests.values()) request.abort()
    this.requests.clear()
    this.createRequests.clear()
    this.draftRequests.clear()
    this.renameRequests.clear()
    this.moveRequests.clear()
    this.deleteRequests.clear()
  }

  private materializeDraft(tab: KnowledgeTab): void {
    const { id } = tab
    const request = new AbortController()
    const initialText = tab.text
    this.draftRequests.set(id, request)
    this.state.update((draft) => {
      draft.tabs.filter(candidate => candidate.id === id).forEach((current) => {
        current.saving = true
        current.saveFailure = undefined
      })
    })
    void this.remote.createUntitledText(
      tab.sessionId, { directory: '', text: initialText }, request.signal,
    ).then((result) => {
      if (this.draftRequests.get(id) !== request) return
      if (!result.ok) { this.failDraft(id, failureOf(result.error)); return }
      const actualId = knowledgeTabId(tab.sessionId, result.value.absolutePath)
      this.state.update((draft) => {
        draft.tabs.filter(candidate => candidate.id === id).forEach((current) => {
          current.id = actualId
          current.path = result.value.relativePath
          current.absolutePath = result.value.absolutePath
          current.title = titleOf(result.value.relativePath)
          current.phase = 'ready'
          current.savedText = initialText
          current.version = result.value.version
          current.saving = false
          current.saveFailure = undefined
        })
        if (draft.activeId === id) draft.activeId = actualId
      })
      const saveLatest = this.state.getSnapshot().tabs
        .some(candidate => candidate.id === actualId && candidate.text !== initialText)
      if (saveLatest) this.save(actualId)
    }).catch((error: unknown) => {
      if (this.draftRequests.get(id) === request) this.failDraft(id, unexpectedFailure(error))
    }).finally(() => {
      if (this.draftRequests.get(id) === request) this.draftRequests.delete(id)
    })
  }

  private load(id: string, sessionId: SessionId, absolutePath: string): void {
    const request = new AbortController()
    this.requests.get(id)?.abort()
    this.requests.set(id, request)
    void this.remote.readBytes(sessionId, absolutePath, {}, request.signal).then((result) => {
      if (this.requests.get(id) !== request) return
      this.requests.delete(id)
      if (!result.ok) { this.failLoad(id, failureOf(result.error)); return }
      let text: string
      try {
        text = decoder.decode(result.value.data)
        if (text.includes('\u0000')) throw new Error('The file contains NUL bytes.')
      } catch (error: unknown) {
        this.failLoad(id, { code: 'workspace-file/not-text', message: unexpectedFailure(error).message })
        return
      }
      this.state.update((draft) => {
        const tab = draft.tabs.find(candidate => candidate.id === id)
        if (tab === undefined) return
        tab.phase = 'ready'
        tab.text = text
        tab.savedText = text
        tab.version = result.value.version
        tab.failure = undefined
      })
    }).catch((error: unknown) => {
      if (this.requests.get(id) !== request) return
      this.requests.delete(id)
      this.failLoad(id, unexpectedFailure(error))
    })
  }

  private failLoad(id: string, failure: KnowledgeFailure): void {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if (tab !== undefined) { tab.phase = 'failed'; tab.failure = failure }
    })
  }

  private failDraft(id: string, failure: KnowledgeFailure): void {
    this.state.update((draft) => {
      draft.tabs.filter(candidate => candidate.id === id).forEach((tab) => {
        tab.saving = false
        tab.saveFailure = failure
      })
    })
  }

  private failRename(id: string, failure: KnowledgeFailure): KnowledgeFailure {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if (tab !== undefined) { tab.renaming = false; tab.renameFailure = failure }
    })
    return failure
  }

  private failDelete(id: string, failure: KnowledgeFailure): KnowledgeFailure {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if (tab !== undefined) { tab.deleting = false; tab.deleteFailure = failure }
    })
    return failure
  }

  private failMove(id: string, failure: KnowledgeFailure): KnowledgeFailure {
    this.state.update((draft) => {
      const tab = draft.tabs.find(candidate => candidate.id === id)
      if (tab !== undefined) { tab.moving = false; tab.moveFailure = failure }
    })
    return failure
  }

  private removeTab(id: string): void {
    this.state.update((draft) => {
      const index = draft.tabs.findIndex(tab => tab.id === id)
      if (index < 0) return
      const wasActive = draft.activeId === id
      draft.tabs.splice(index, 1)
      if (wasActive) draft.activeId = draft.tabs[Math.min(index, draft.tabs.length - 1)]?.id
    })
  }
}
