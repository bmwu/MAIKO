import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { ScriptEngine, type StoredTask } from './engine.ts'
import { programSchema, readRegistry, scriptPolicySchema, scriptModelSchema } from './registry.ts'
import { resultDocumentSchema } from './result-document.ts'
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
  pendingInterruption: z.boolean().optional(),
  policy: scriptPolicySchema.optional(),
  incident: z.string().optional(),
  notificationFailed: z.boolean().optional(),
  reservation: z.uuid().optional(),
  program: programSchema.optional(),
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
        aiStatus: z.enum(['primary', 'backup', 'failed']).optional(),
        aiModel: scriptModelSchema.optional(),
        reason: z.string().max(64).optional(),
        resultDocument: resultDocumentSchema.optional(),
        exitCode: z.int().optional(),
        delivery: z.enum(['sent', 'failed', 'skipped']).optional(),
        source: z.enum(['manual', 'scheduled', 'retry']),
        status: z.enum([
          'running',
          'success',
          'failed',
          'timeout',
          'startup',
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
/** Local storage schema for script task definitions and execution history. */
export const scriptDomain = defineDomain({
  name: 'script_schedule',
  version: 1,
  tables: { tasks: domainTable<string, StoredTask>(taskSchema) },
})

/**
 * SQLite releases the exclusive lock on process death, without a stale pid-file race.
 * @param home - MAIKO directory shared by local scheduler instances.
 * @returns Callback that releases the exclusive lock.
 */
export async function claim(home: string): Promise<() => void> {
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(join(home, 'script-schedule.lock.sqlite'))
  try {
    database.exec('BEGIN EXCLUSIVE')
  } catch (error) {
    database.close()
    throw error
  }
  return () => { database.close() }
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
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.state = 'invalid'
          return () => undefined
        }
        definitions = []
      }
      if (!definitions) {
        this.state = 'otherHost'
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
          const engine = new ScriptEngine(domain.table('tasks'), definitions, runner(ctx.subprocess),
            async (task, text, signal) => {
              const schedule = ctx.get('schedule')
              if (!schedule || !task.program || !task.reservation) throw new Error('Schedule is unavailable')
              await schedule.submitScript(task.reservation, task.title, task.program.cwd, text, signal)
            })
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

  private authorized(access?: string): boolean {
    const hash = process.env.MAIKO_SCRIPT_ACCESS_HASH
    if (!hash) return !this.ctx.invocation
    return !principalOf(this.ctx.invocation) && !!access && createHash('sha256').update(access).digest('hex') === hash
  }

  /**
   * List tasks for the authorized desktop.
   * @param access - Local desktop capability.
   * @returns Scheduler snapshot with no tasks for unauthorized callers.
   */
  @Remote('list')
  async list(access?: string): Promise<ScriptSnapshot> {
    if (!this.authorized(access)) return { state: 'otherHost', choices: [], tasks: [] }
    await this.initialized
    return this.engine?.snapshot() ?? { state: this.state, choices: [], tasks: [] }
  }

  /**
   * Manage a task from the authorized desktop.
   * @param input - Task operation.
   * @param access - Local desktop capability.
   * @returns Current snapshot and any command error.
   */
  @Remote('manage')
  async manage(input: ScriptCommand, access?: string): Promise<ScriptResponse> {
    if (!this.authorized(access)) return { snapshot: await this.list(access), error: 'unavailable' }
    await this.initialized
    if (this.engine) return this.engine.command(input)
    return { snapshot: await this.list(access), error: 'unavailable' }
  }
}
export default ScriptSchedule
