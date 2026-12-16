/** Real Loader composition of MAIKO's wrapper and Hindsight's native DSH tool bridge. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { afterEach, expect, it } from 'vitest'
import { apply } from '../src/index.ts'

const roots: string[] = []
const originalMode = process.env.HINDSIGHT_SERVER_MODE
const originalConfig = process.env.HINDSIGHT_CONFIG
const originalDisabled = process.env.HINDSIGHT_DISABLED

afterEach(async () => {
  if (originalMode === undefined) delete process.env.HINDSIGHT_SERVER_MODE
  else process.env.HINDSIGHT_SERVER_MODE = originalMode
  if (originalConfig === undefined) delete process.env.HINDSIGHT_CONFIG
  else process.env.HINDSIGHT_CONFIG = originalConfig
  if (originalDisabled === undefined) delete process.env.HINDSIGHT_DISABLED
  else process.env.HINDSIGHT_DISABLED = originalDisabled
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

it('preserves an explicit Hindsight opt-out when the Bundle mounts', async () => {
  process.env.HINDSIGHT_DISABLED = 'true'
  delete process.env.HINDSIGHT_SERVER_MODE
  const ctx = new Context()
  ctx.provide('agents', { list: () => [] } as never)

  apply(ctx)

  expect(process.env.HINDSIGHT_SERVER_MODE).toBeUndefined()
  await ctx.fiber.dispose()
})

it('loads the native Hindsight DSH tools through a real Loader tree', async () => {
  const root = await mkdtemp(join(tmpdir(), 'maiko-hindsight-loader-'))
  roots.push(root)
  const configPath = join(root, 'missing-memory-config.json')
  process.env.HINDSIGHT_CONFIG = configPath
  delete process.env.HINDSIGHT_SERVER_MODE
  const registered: string[] = []
  const ctx = new Context()
  ctx.provide('agents', { list: () => [] } as never)
  ctx.provide('tools', {
    register(definition: { name: string }) { registered.push(definition.name) },
    schemas: () => registered.map(name => ({ name })),
  } as never)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include

  const delegate = pathToFileURL(join(root, 'hindsight.mjs')).href
  const config = pathToFileURL(join(root, 'cordis.yml')).href
  const globals = globalThis as typeof globalThis & { __maikoHindsightApply?: typeof apply }
  globals.__maikoHindsightApply = apply
  await writeFile(join(root, 'hindsight.mjs'), [
    "export const name = 'maiko-hindsight-memory'",
    "export const inject = ['agents']",
    'export const apply = ctx => globalThis.__maikoHindsightApply(ctx)',
    '',
  ].join('\n'))
  await writeFile(join(root, 'cordis.yml'), `- id: memory\n  name: ${JSON.stringify(delegate)}\n`)

  await ctx.loader.create({ name: 'cordis:include', config: { path: config } })
  await ctx.loader.await()

  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  expect(process.env.HINDSIGHT_SERVER_MODE).toBe('daemon')
  expect(registered).toEqual(expect.arrayContaining([
    'hindsight_search_pages',
    'hindsight_list_pages',
    'hindsight_read_page',
  ]))

  delete globals.__maikoHindsightApply
  await ctx.fiber.dispose()
})
