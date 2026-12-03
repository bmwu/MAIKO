/** MAIKO chooses a local Hindsight daemon only for an unconfigured installation. */

import { describe, expect, it } from 'vitest'
import { configureHindsightBootstrap, hindsightConfigPath } from '../src/index.ts'

describe('Hindsight bootstrap', () => {
  it('defaults a first-run installation to the on-device daemon without writing a config file', () => {
    const env: NodeJS.ProcessEnv = {}
    const result = configureHindsightBootstrap(env, () => false, '/users/maiko')

    expect(result).toEqual({
      configPath: '/users/maiko/.hindsight/coding-agent.json',
      defaultedToLocalDaemon: true,
    })
    expect(env.HINDSIGHT_SERVER_MODE).toBe('daemon')
  })

  it.each([
    ['server mode', { HINDSIGHT_SERVER_MODE: 'self-hosted' }],
    ['server URL', { HINDSIGHT_API_URL: 'http://127.0.0.1:8888' }],
    ['Cloud token', { HINDSIGHT_API_TOKEN: 'configured' }],
    ['explicit opt-out', { HINDSIGHT_DISABLED: 'true' }],
  ])('preserves an explicit %s environment choice', (_scenario, initial) => {
    const env: NodeJS.ProcessEnv = { ...initial }
    expect(configureHindsightBootstrap(env, () => false, '/users/maiko'))
      .toMatchObject({ defaultedToLocalDaemon: false })
    expect(env).toEqual(initial)
  })

  it('preserves a user-owned config file and honors HINDSIGHT_CONFIG', () => {
    const env: NodeJS.ProcessEnv = { HINDSIGHT_CONFIG: '/private/memory.json' }
    const inspected: string[] = []
    const result = configureHindsightBootstrap(env, (path) => {
      inspected.push(path)
      return true
    }, '/ignored')

    expect(result).toEqual({ configPath: '/private/memory.json', defaultedToLocalDaemon: false })
    expect(inspected).toEqual(['/private/memory.json'])
    expect(env.HINDSIGHT_SERVER_MODE).toBeUndefined()
    expect(hindsightConfigPath(env, '/ignored')).toBe('/private/memory.json')
  })
})
