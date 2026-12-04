/** Session-scoped Knowledge tab persistence; document bytes always reload from the workspace. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { KnowledgeState, KnowledgeTabMode } from './controller.ts'

/** Storage namespace for validated Knowledge tab identities. */
export const knowledgePersistence = 'maiko.knowledge-tabs.v1'

/** Hylo's source cap: only the ten newest materialized tabs survive a restart. */
export const MAX_PERSISTED_KNOWLEDGE_TABS = 10

/** One durable tab identity; drafts, bytes, versions and operation state are deliberately absent. */
export interface StoredKnowledgeTab {
  readonly path: string
  readonly mode: KnowledgeTabMode
}

/** Restorable order and selection for one Session workspace. */
export interface StoredKnowledgeTabs {
  readonly tabs: readonly StoredKnowledgeTab[]
  readonly activePath: string
}

function keyOf(sessionId: SessionId): string { return `${knowledgePersistence}.${sessionId}` }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafeMarkdownPath(path: string): boolean {
  if (path.length === 0 || path.includes('\0') || path.startsWith('/') || path.includes('\\')) return false
  const segments = path.split('/')
  return segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..')
    && /\.(?:md|markdown)$/iu.test(path)
}

/**
 * Remove one Session's saved tab inventory without letting browser storage break the editor.
 * @param sessionId - Session whose saved tab inventory should be removed.
 */
export function clearKnowledgeTabs(sessionId: SessionId): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.removeItem(keyOf(sessionId)) }
  catch (_storageUnavailable) { /* The invalid snapshot stays excluded from this window. */ }
}

/**
 * Read and validate one Session's materialized tab inventory.
 * @param sessionId - Session whose workspace owns every stored relative path.
 * @returns bounded tab order and selection, or undefined when absent or unusable.
 */
export function readKnowledgeTabs(sessionId: SessionId): StoredKnowledgeTabs | undefined {
  if (typeof localStorage === 'undefined') return undefined
  let raw: string | null
  try { raw = localStorage.getItem(keyOf(sessionId)) }
  catch (_storageUnavailable) { return undefined }
  if (raw === null) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (!isRecord(value) || !Array.isArray(value.tabs)) throw new Error('invalid Knowledge tab snapshot')
    if ('activePath' in value && typeof value.activePath !== 'string') throw new Error('invalid active Knowledge path')
    const tabs: StoredKnowledgeTab[] = []
    const paths = new Set<string>()
    for (const item of value.tabs) {
      if (!isRecord(item) || typeof item.path !== 'string' || !isSafeMarkdownPath(item.path)
        || (item.mode !== 'edit' && item.mode !== 'preview') || paths.has(item.path)) {
        throw new Error('invalid stored Knowledge tab')
      }
      paths.add(item.path)
      tabs.push({ path: item.path, mode: item.mode })
    }
    if (tabs.length === 0) { clearKnowledgeTabs(sessionId); return undefined }
    const bounded = tabs.slice(-MAX_PERSISTED_KNOWLEDGE_TABS)
    const requested = typeof value.activePath === 'string' ? value.activePath : undefined
    const activePath = bounded.find(tab => tab.path === requested)?.path ?? bounded.reduce((_previous, tab) => tab).path
    return { tabs: bounded, activePath }
  } catch (_invalidSnapshot) {
    clearKnowledgeTabs(sessionId)
    return undefined
  }
}

/**
 * Persist only materialized identities and presentation mode for one Session.
 * Current text, saved text, version and failures reload from the authoritative file.
 * @param sessionId - Session storage partition.
 * @param state - current cross-Session controller state.
 */
export function writeKnowledgeTabs(sessionId: SessionId, state: KnowledgeState): void {
  if (typeof localStorage === 'undefined') return
  const materialized = state.tabs.filter(tab => tab.sessionId === sessionId && tab.path.length > 0)
    .slice(-MAX_PERSISTED_KNOWLEDGE_TABS)
  if (materialized.length === 0) { clearKnowledgeTabs(sessionId); return }
  const active = materialized.find(tab => tab.id === state.activeId)
  const saved = {
    tabs: materialized.map(tab => ({ path: tab.path, mode: tab.mode })),
    activePath: active?.path ?? materialized.reduce((_previous, tab) => tab).path,
  }
  try { localStorage.setItem(keyOf(sessionId), JSON.stringify(saved)) }
  catch (error: unknown) { console.error('Knowledge tab persistence failed:', error) }
}
