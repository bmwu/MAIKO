import { hostname } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { ScriptEngine, type StoredTask } from './engine.ts'
import { readRegistry } from './registry.ts'
import { runner } from './runner.ts'
import type { ScriptCommand, ScriptResponse, ScriptSnapshot } from './types.ts'

export type * from './types.ts'
const taskSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  cron: z.string(),
  zone: z.string(),
  timeoutSeconds: z.int().positive(),
  fingerprint: z.string(),
  enabled: z.boolean(),
  next: z.int(),
  retry: z.int().optional(),
  history: z
    .array(
      z.strictObject({
        id: z.string(),
        scheduled: z.int(),
        start: z.int(),
        end: z.int().optional(),
        attempt: z.int(),
        exitCode: z.int().optional(),
        source: z.enum(['manual', 'scheduled', 'retry']),
        status: z.enum([
          'running',
          'success',
          'failed',
          'timeout',
          'transient',
          'unchanged',
          'cancelled',
          'interrupted',
          'skipped',
        ]),
      }),
    )
    .max(50),
})
export const scriptDomain = defineDomain({
  name: 'script_schedule',
  version: 1,
  tables: { tasks: domainTable<string, StoredTask>(taskSchema) },
})

/** SQLite releases the exclusive lock on process death, without a stale pid-file race. */
export async function claim(home: string): Promise<() => void> {
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(join(home, 'script-schedule.lock.sqlite'))
  try {
    database.exec('BEGIN EXCLUSIVE')
  } catch (error) {
    database.close()
    throw error
  }
  return () => database.close()
}

/** No Agent tools or command-line RPC. The registered namespace is global to the Host. */
export class ScriptSchedule extends TypertRemoteService {
  static inject = ['storageDomain', 'subprocess']
  private engine?: ScriptEngine
  private state: ScriptSnapshot['state'] = 'unavailable'
  private readonly initialized: PromiseLike<unknown>

  constructor(ctx: Context) {
    super(ctx, 'scriptSchedule')
    this.initialized = ctx.effect(async () => {
      const home = process.env.MAIKO_HOME
      if (!home || process.env.MAIKO_SCRIPT_DESKTOP !== '1') {
        this.state = 'otherHost'
        return () => undefined
      }
      let definitions: ReturnType<typeof readRegistry>
      try {
        definitions = readRegistry(home, hostname())
      } catch (error) {
        this.state = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'unconfigured' : 'invalid'
        return () => undefined
      }
      if (!definitions?.length) {
        this.state = definitions ? 'unconfigured' : 'otherHost'
        return () => undefined
      }
      let release
      try {
        release = await claim(home)
      } catch {
        this.state = 'busy'
        return () => undefined
      }
      try {
        const domain = await ctx.storageDomain.open(scriptDomain)
        try {
          const engine = new ScriptEngine(domain.table('tasks'), definitions, runner(ctx.subprocess))
          await engine.start()
          this.engine = engine
          return async () => {
            try {
              await engine.close()
            } finally {
              try {
                await domain.close()
              } finally {
                release()
              }
            }
          }
        } catch (error) {
          await domain.close()
          throw error
        }
      } catch {
        release()
        this.state = 'unavailable'
        return () => undefined
      }
    })
  }

  @Remote('list')
  async list(): Promise<ScriptSnapshot> {
    await this.initialized
    return this.engine?.snapshot() ?? { state: this.state, choices: [], tasks: [] }
  }

  @Remote('manage')
  async manage(input: ScriptCommand): Promise<ScriptResponse> {
    await this.initialized
    if (this.engine) return this.engine.command(input)
    return { snapshot: await this.list(), error: 'unavailable' }
  }
}
export default ScriptSchedule
