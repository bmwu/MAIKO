/** Filesystem ownership for the Electron-managed desktop installation. */

import { join } from 'node:path'
import { resolveMaikoHome } from '@deepseek-ai/dsh-home-paths'

/** Stable desktop installation paths under the MAIKO-owned home. */
export interface DesktopPaths {
  readonly home: string
  readonly profile: string
  readonly lock: string
}

/**
 * Resolve every runtime path under one MAIKO-owned root.
 * @param maikoHome - explicit MAIKO home; omission uses `$MAIKO_HOME`, then `~/.maiko`.
 * @returns immutable desktop path set.
 */
export function resolveDesktopPaths(maikoHome: string = resolveMaikoHome()): DesktopPaths {
  return {
    home: maikoHome,
    profile: join(maikoHome, 'profiles', 'desktop'),
    lock: join(maikoHome, 'profiles', 'desktop', 'lock'),
  }
}
