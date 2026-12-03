/** Development launches choose the MAIKO home and keep browser data where repository cleaning does not remove it. */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { prepareDevelopmentState } from '../scripts/development-state.ts'

interface FilesystemFaults {
  crossDevice: boolean
  failCopy: boolean
  readlinkFailure: unknown
  readdirFailure: unknown
  renameFailure: unknown
}

const filesystem = vi.hoisted<FilesystemFaults>(() => ({
  crossDevice: false,
  failCopy: false,
  readlinkFailure: undefined,
  readdirFailure: undefined,
  renameFailure: undefined,
}))
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    readlinkSync: (...args: Parameters<typeof actual.readlinkSync>) => {
      if (filesystem.readlinkFailure !== undefined) {
        const failure = filesystem.readlinkFailure
        filesystem.readlinkFailure = undefined
        throw failure
      }
      return actual.readlinkSync(...args)
    },
    readdirSync: (...args: Parameters<typeof actual.readdirSync>) => {
      if (filesystem.readdirFailure !== undefined) {
        const failure = filesystem.readdirFailure
        filesystem.readdirFailure = undefined
        throw failure
      }
      return actual.readdirSync(...args)
    },
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      if (filesystem.renameFailure !== undefined) {
        const failure = filesystem.renameFailure
        filesystem.renameFailure = undefined
        throw failure
      }
      // A staged copy already sits on the default home's volume.
      if (filesystem.crossDevice && !String(args[0]).includes('-move-')) {
        throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' })
      }
      actual.renameSync(...args)
    },
    cpSync: (...args: Parameters<typeof actual.cpSync>) => {
      actual.cpSync(...args)
      if (filesystem.failCopy) throw new Error('copy interrupted')
    },
  }
})

function fixture(): { root: string; home: string; local: string; userData: string } {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const root = mkdtempSync(join(tmpdir(), 'dsh-development-state-'))
  onTestFinished(() => {
    Object.assign(filesystem, {
      crossDevice: false,
      failCopy: false,
      readlinkFailure: undefined,
      readdirFailure: undefined,
      renameFailure: undefined,
    })
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })
  return { root, home: join(root, 'dsh-home'), local: join(root, '.desktop-dev', 'home'), userData: join(root, '.desktop-dev', 'electron-user-data') }
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

it('uses the default home without local development state', () => {
  const { root, home, userData } = fixture()
  expect(prepareDevelopmentState(root, {}, home)).toEqual({ home, userData })
  expect(existsSync(home)).toBe(false)
})

it('uses the default home when the local development home is empty', () => {
  const { root, home, local } = fixture()
  mkdirSync(local, { recursive: true })
  write(join(home, 'settings.json'), 'home')
  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
  expect(existsSync(local)).toBe(true)
})

it.each([['missing', false], ['empty', true]])('moves the local development home into a %s default home', (_name, create) => {
  const { root, home, local } = fixture()
  write(join(local, 'sessions', 'a.jsonl'), 'session')
  if (create) mkdirSync(home)

  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
  expect(readFileSync(join(home, 'sessions', 'a.jsonl'), 'utf8')).toBe('session')
  expect(existsSync(local)).toBe(false)
})

it('keeps using the local development home when both homes hold data', () => {
  const { root, home, local } = fixture()
  write(join(local, 'sessions', 'a.jsonl'), 'local session')
  write(join(home, 'sessions', 'b.jsonl'), 'home session')

  expect(prepareDevelopmentState(root, {}, home).home).toBe(local)
  expect(readFileSync(join(local, 'sessions', 'a.jsonl'), 'utf8')).toBe('local session')
  expect(existsSync(join(home, 'sessions', 'a.jsonl'))).toBe(false)
})

it('moves state from .desktop-build through the local development home', () => {
  const { root, home, userData } = fixture()
  const legacy = join(root, '.desktop-build', 'development')
  write(join(legacy, 'home', 'session.jsonl'), 'session')
  mkdirSync(join(legacy, 'electron-user-data'))

  expect(prepareDevelopmentState(root, {}, home)).toEqual({ home, userData })
  expect(readFileSync(join(home, 'session.jsonl'), 'utf8')).toBe('session')
  expect(existsSync(userData)).toBe(true)
  expect(existsSync(join(legacy, 'home'))).toBe(false)
})

it('uses explicit locations without moving any state', () => {
  const { root, home, local } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(join(root, '.desktop-build', 'development', 'electron-user-data'), { recursive: true })

  expect(prepareDevelopmentState(root, { MAIKO_HOME: join(root, 'h'), DSH_DESKTOP_USER_DATA_DIR: join(root, 'u') }, home))
    .toEqual({ home: join(root, 'h'), userData: join(root, 'u') })
  expect(existsSync(join(local, 'settings.json'))).toBe(true)
  expect(existsSync(home)).toBe(false)
  expect(existsSync(join(root, '.desktop-build', 'development', 'electron-user-data'))).toBe(true)
})

it.skipIf(process.platform === 'win32')('does not move state that a running MAIKO Dev still owns', () => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(userData, { recursive: true })
  symlinkSync(`host-${String(process.pid)}`, join(userData, 'SingletonLock'))

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('a running MAIKO Dev still uses')
  expect(existsSync(join(local, 'settings.json'))).toBe(true)
  expect(existsSync(home)).toBe(false)
})

it.each(['', '  '])('treats MAIKO_HOME %j as unset', (value) => {
  const { root, home, local } = fixture()
  write(join(local, 'settings.json'), 'local')
  expect(prepareDevelopmentState(root, { MAIKO_HOME: value }, home).home).toBe(home)
  expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('local')
})

it('expands ~ in an explicit MAIKO_HOME', () => {
  const { root, home } = fixture()
  expect(prepareDevelopmentState(root, { MAIKO_HOME: '~/maiko-development-home' }, home).home)
    .toBe(join(homedir(), 'maiko-development-home'))
})

it.skipIf(process.platform === 'win32')('keeps the local home when the default home is a symbolic link', () => {
  const { root, home, local } = fixture()
  write(join(local, 'settings.json'), 'local')
  symlinkSync(join(root, 'unmounted'), home)

  expect(prepareDevelopmentState(root, {}, home).home).toBe(local)
  expect(lstatSync(home).isSymbolicLink()).toBe(true)
  expect(existsSync(join(local, 'settings.json'))).toBe(true)
})

it('copies across volumes into a sibling before the default home appears', () => {
  const { root, home, local } = fixture()
  write(join(local, 'sessions', 'a.jsonl'), 'session')
  Object.assign(filesystem, { crossDevice: true, failCopy: true })

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('copy interrupted')
  expect(existsSync(home)).toBe(false)
  expect(readdirSync(root).filter(name => name.includes('-move-'))).toEqual([])
  expect(readFileSync(join(local, 'sessions', 'a.jsonl'), 'utf8')).toBe('session')

  filesystem.failCopy = false
  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
  expect(readFileSync(join(home, 'sessions', 'a.jsonl'), 'utf8')).toBe('session')
  expect(existsSync(local)).toBe(false)
})

it.skipIf(process.platform === 'win32')('checks the default browser data even when another one is selected', () => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(userData, { recursive: true })
  symlinkSync(`host-${String(process.pid)}`, join(userData, 'SingletonLock'))

  expect(() => prepareDevelopmentState(root, { DSH_DESKTOP_USER_DATA_DIR: join(root, 'u') }, home))
    .toThrow('a running MAIKO Dev still uses')
  expect(existsSync(join(local, 'settings.json'))).toBe(true)
})

it.skipIf(process.platform === 'win32')('treats a stale browser-profile pid as unused and completes the home move', () => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(userData, { recursive: true })
  symlinkSync('host-999999999', join(userData, 'SingletonLock'))
  vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('missing process'), { code: 'ESRCH' })
  })

  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
  expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('local')
})

it.skipIf(process.platform === 'win32')('treats an EPERM process probe as a live MAIKO Dev owner', () => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(userData, { recursive: true })
  symlinkSync('host-42', join(userData, 'SingletonLock'))
  vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
  })

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('a running MAIKO Dev still uses')
  expect(readFileSync(join(local, 'settings.json'), 'utf8')).toBe('local')
})

it.each([
  ['a non-Error process failure', 'process failure'],
  ['an Error without a code', new Error('process failure')],
] as const)('treats %s as a non-live browser-profile owner', (_scenario, failure) => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  mkdirSync(userData, { recursive: true })
  symlinkSync('host-42', join(userData, 'SingletonLock'))
  vi.spyOn(process, 'kill').mockImplementation(() => { throw failure })

  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
})

it.skipIf(process.platform === 'win32')('ignores a SingletonLock file that is not a symbolic link', () => {
  const { root, home, local, userData } = fixture()
  write(join(local, 'settings.json'), 'local')
  write(join(userData, 'SingletonLock'), 'not a link')

  expect(prepareDevelopmentState(root, {}, home).home).toBe(home)
})

it.each([
  ['a non-Error lock read failure', 'readlink failure'],
  ['an Error without a code', new Error('readlink failure')],
  ['an unexpected filesystem error', Object.assign(new Error('readlink failure'), { code: 'EACCES' })],
] as const)('surfaces %s instead of assuming the browser profile is unused', (_scenario, failure) => {
  const { root, home, local } = fixture()
  write(join(local, 'settings.json'), 'local')
  filesystem.readlinkFailure = failure

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow()
  expect(readFileSync(join(local, 'settings.json'), 'utf8')).toBe('local')
})

it.each([
  ['a non-Error directory read failure', 'readdir failure'],
  ['an Error without a code', new Error('readdir failure')],
  ['an unexpected filesystem error', Object.assign(new Error('readdir failure'), { code: 'EACCES' })],
] as const)('surfaces %s instead of treating the development home as empty', (_scenario, failure) => {
  const { root, home } = fixture()
  filesystem.readdirFailure = failure

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow()
})

it('surfaces a development-home path that is a file instead of treating it as empty', () => {
  const { root, home, local } = fixture()
  write(local, 'not a directory')

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow()
})

it.each([
  ['a non-Error rename failure', 'rename failure'],
  ['an Error without a code', new Error('rename failure')],
  ['a non-EXDEV filesystem error', Object.assign(new Error('rename failure'), { code: 'EACCES' })],
] as const)('preserves local state and reports %s during the final home move', (_scenario, failure) => {
  const { root, home, local } = fixture()
  write(join(local, 'settings.json'), 'local')
  filesystem.renameFailure = failure

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('cannot move')
  expect(readFileSync(join(local, 'settings.json'), 'utf8')).toBe('local')
})

it.skipIf(process.platform === 'win32')('does not migrate legacy state while a running MAIKO Dev owns its browser profile', () => {
  const { root, home } = fixture()
  const legacy = join(root, '.desktop-build', 'development')
  write(join(legacy, 'home', 'settings.json'), 'legacy')
  mkdirSync(join(legacy, 'electron-user-data'), { recursive: true })
  symlinkSync(`host-${String(process.pid)}`, join(legacy, 'electron-user-data', 'SingletonLock'))

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('a running MAIKO Dev still uses')
  expect(readFileSync(join(legacy, 'home', 'settings.json'), 'utf8')).toBe('legacy')
})

it.each([
  ['a non-Error legacy rename failure', 'legacy rename failure'],
  ['an Error legacy rename failure', new Error('legacy rename failure')],
] as const)('preserves legacy state and reports %s', (_scenario, failure) => {
  const { root, home } = fixture()
  const legacyHome = join(root, '.desktop-build', 'development', 'home')
  write(join(legacyHome, 'settings.json'), 'legacy')
  filesystem.renameFailure = failure

  expect(() => prepareDevelopmentState(root, {}, home)).toThrow('cannot move')
  expect(readFileSync(join(legacyHome, 'settings.json'), 'utf8')).toBe('legacy')
})
