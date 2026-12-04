/** Browser-local shell width preferences; responsive and presentation state stays transient. */
import { RIGHTBAR_MIN, SIDEBAR_MAX, SIDEBAR_MIN } from './columns.ts'

export const LAYOUT_PREFERENCES_KEY = 'dsh.layout.preferences.v1'

export interface LayoutPreferences {
  readonly sidebar: number
  readonly rightbar: number | null
}

function validSidebar(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
    && (value === 0 || (value >= SIDEBAR_MIN && value <= SIDEBAR_MAX))
}

function validRightbar(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= RIGHTBAR_MIN)
}

/** Read a validated width preference without allowing storage failure to block the shell. */
export function readLayoutPreferences(): LayoutPreferences | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(LAYOUT_PREFERENCES_KEY)
    if (raw === null) return undefined
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null || !('sidebar' in value) || !('rightbar' in value)) return undefined
    if (!validSidebar(value.sidebar) || !validRightbar(value.rightbar)) return undefined
    return { sidebar: value.sidebar, rightbar: value.rightbar }
  } catch (_storageUnavailable) {
    return undefined
  }
}

/** Persist only user-sized columns, not viewport, fullscreen, visibility, or animation state. */
export function writeLayoutPreferences(preferences: LayoutPreferences): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.setItem(LAYOUT_PREFERENCES_KEY, JSON.stringify(preferences)) }
  catch (error) { console.error('Layout preference persistence failed:', error) }
}

export function clearLayoutPreferences(): void {
  if (typeof localStorage === 'undefined') return
  try { localStorage.removeItem(LAYOUT_PREFERENCES_KEY) }
  catch (_storageUnavailable) { /* Persistence is optional. */ }
}
