/** Persisted navigator visibility and width; directory listings and search stay transient. */
import type { PaneId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DEFAULT_NAVIGATOR_WIDTH, type FilesState } from './store.ts'

/** Storage key prefix for per-session file navigator preferences. */
export const FILES_VIEW_PREFERENCES_KEY = 'dsh.sidebar-files.view.v1'

interface PanePreference {
  readonly open?: boolean
  readonly width: number
}

/** Navigator visibility and width indexed by pane. */
export interface FilesViewPreferences {
  readonly byPane: Readonly<Record<string, PanePreference>>
}

function keyOf(sessionId: SessionId): string {
  return `${FILES_VIEW_PREFERENCES_KEY}.${sessionId}`
}

function validPanePreference(value: unknown): value is PanePreference {
  if (typeof value !== 'object' || value === null || !('width' in value)) return false
  if (typeof value.width !== 'number' || !Number.isFinite(value.width) || value.width < 0) return false
  return !('open' in value) || value.open === undefined || typeof value.open === 'boolean'
}

/**
 * Load the stored navigator sizes and visibility for a session.
 * @param sessionId - Session owning the file panes.
 * @returns Validated pane preferences or undefined when missing or unreadable.
 */
export function readFilesViewPreferences(sessionId: SessionId): FilesViewPreferences | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(keyOf(sessionId))
    if (raw === null) return undefined
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null || !('byPane' in value)
      || typeof value.byPane !== 'object' || value.byPane === null) return undefined
    const entries = Object.entries(value.byPane)
    if (!entries.every(([, preference]) => validPanePreference(preference))) return undefined
    return { byPane: Object.fromEntries(entries) as Record<string, PanePreference> }
  } catch (_storageUnavailable) {
    return undefined
  }
}

/**
 * Restore pane layout with empty tree and search state.
 * @param state - File view state to populate.
 * @param preferences - Validated pane settings.
 */
export function restoreFilesViewPreferences(state: FilesState, preferences: FilesViewPreferences): void {
  for (const [id, preference] of Object.entries(preferences.byPane)) {
    state.byPane[id as PaneId] = {
      open: preference.open,
      width: preference.width,
      tree: undefined,
      query: '',
      searchBarOpen: false,
      search: undefined,
    }
  }
}

function viewPreferences(state: FilesState): FilesViewPreferences {
  const entries = Object.entries(state.byPane)
    .filter(([, pane]) => pane.open !== undefined || pane.width !== DEFAULT_NAVIGATOR_WIDTH)
    .map(([id, pane]) => [id, { ...(pane.open === undefined ? {} : { open: pane.open }), width: pane.width }])
  return { byPane: Object.fromEntries(entries) as Record<string, PanePreference> }
}

/**
 * Persist navigator layout for panes with explicit preferences.
 * @param sessionId - Session owning the file panes.
 * @param state - Current file navigator state.
 */
export function writeFilesViewPreferences(sessionId: SessionId, state: FilesState): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(keyOf(sessionId), JSON.stringify(viewPreferences(state))) }
  catch (error) { console.error('File tree preference persistence failed:', error) }
}

/**
 * Remove stored file navigator settings for one session.
 * @param sessionId - Session owning the file panes.
 */
export function clearFilesViewPreferences(sessionId: SessionId): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.removeItem(keyOf(sessionId)) }
  catch (_storageUnavailable) { /* Persistence is optional. */ }
}
