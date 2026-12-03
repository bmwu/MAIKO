import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveDesktopPaths } from '../src/paths.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('MAIKO Desktop data-root scenarios', () => {
  it('uses ~/.maiko when the user launches MAIKO without any data-root override', () => {
    vi.stubEnv('MAIKO_HOME', undefined)
    vi.stubEnv('DSH_HOME', '/tmp/existing-dsh-home')

    expect(resolveDesktopPaths()).toEqual({
      home: join(homedir(), '.maiko'),
      profile: join(homedir(), '.maiko', 'profiles', 'desktop'),
      lock: join(homedir(), '.maiko', 'profiles', 'desktop', 'lock'),
    })
  })

  it('keeps every Desktop runtime path under MAIKO_HOME instead of an inherited DSH_HOME', () => {
    vi.stubEnv('MAIKO_HOME', '~/personal-maiko')
    vi.stubEnv('DSH_HOME', '~/unrelated-dsh')

    expect(resolveDesktopPaths()).toEqual({
      home: join(homedir(), 'personal-maiko'),
      profile: join(homedir(), 'personal-maiko', 'profiles', 'desktop'),
      lock: join(homedir(), 'personal-maiko', 'profiles', 'desktop', 'lock'),
    })
  })

  it('uses an explicit test or portable root before the process environment', () => {
    vi.stubEnv('MAIKO_HOME', '~/ignored-maiko')
    const root = resolve('./portable-maiko')

    expect(resolveDesktopPaths(root)).toEqual({
      home: root,
      profile: join(root, 'profiles', 'desktop'),
      lock: join(root, 'profiles', 'desktop', 'lock'),
    })
  })
})
