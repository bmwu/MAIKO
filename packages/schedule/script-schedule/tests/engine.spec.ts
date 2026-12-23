import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ScriptEngine, type Launch, type StoredTask } from '../src/engine.ts'
import { registry } from '../src/registry.ts'
import { classify } from '../src/runner.ts'

const choices = registry({ host: 'mac', multica: { root: '/tmp/demo', allow: ['T04'] } }, 'mac')!
const id = 'T04'
const items = new Map<string, StoredTask>()
const table = {
  entries: () => items.entries(),
  get: (key: string) => items.get(key),
  put: async (key: string, row: StoredTask) => {
    items.set(key, row)
  },
  delete: async (key: string) => items.delete(key),
}
const task = () => items.get(id)!
let engine: ScriptEngine
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-18T00:39:59Z'))
  items.clear()
})
afterEach(async () => {
  await engine?.close()
  vi.useRealTimers()
})
async function setup(run: Launch) {
  engine = new ScriptEngine(table, choices, run)
  await engine.start()
  await engine.command({ action: 'create', id })
}
const enable = () => engine.command({ id, action: 'resume' })
const runNow = () => engine.command({ id, action: 'run' })
const tick = async (ms: number) => vi.advanceTimersByTimeAsync(ms)

it('creates paused, ignores unknown ids and rejects invalid edits without changing the next Shanghai occurrence', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  expect(task().enabled).toBe(false)
  expect(task().next).toBe(Date.parse('2026-12-18T00:40:00Z'))
  expect((await engine.command({ id, action: 'edit', cron: 'bad' })).error).toBe('invalid')
  expect((await engine.command({ id: 'other', action: 'create' })).error).toBe('invalid')
  await tick(2000)
  expect(launch).not.toHaveBeenCalled()
  expect(JSON.stringify(engine.snapshot())).not.toContain('/tmp/demo')
  await engine.command({ id, action: 'delete' })
  expect(items.size).toBe(0)
})
it('persists admission before spawn and refuses a second manual launch while the first is active', async () => {
  const launch = vi.fn<Launch>(async (_, signal) => {
    expect(task().history[0]?.status).toBe('running')
    return new Promise((resolve) => { signal.addEventListener('abort', () => { resolve({ status: 'failed' }) }) })
  })
  await setup(launch)
  const both = await Promise.all([runNow(), runNow()])
  expect(both[1]?.error).toBe('busy')
  expect(launch).toHaveBeenCalledTimes(1)
  await engine.command({ id, action: 'cancel' })
  await tick(0)
  expect(task().history[0]?.status).toBe('cancelled')
})
it('aborts on the registered timeout and does not automatically duplicate uncertain side effects', async () => {
  await setup(
    async (_, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { resolve({ status: 'failed' }) }) }),
  )
  await engine.command({ id, action: 'edit', policy: { retryMinutes: [1] } })
  await enable()
  await tick(841000)
  expect(task().history[0]?.status).toBe('timeout')
  expect(task().retry).toBeUndefined()
})
it('retries only transient results after 1, 5 and 15 minutes, preserving the original occurrence across restart', async () => {
  const launch = vi.fn<Launch>(async () => ({ status: 'transient' }))
  await setup(launch)
  await enable()
  await tick(1000)
  const occurrence = task().history[0]?.scheduled
  await engine.close()
  engine = new ScriptEngine(table, choices, launch)
  await engine.start()
  for (const delay of [60000, 300000, 900000]) {
    const count = launch.mock.calls.length
    await tick(delay - 1)
    expect(launch).toHaveBeenCalledTimes(count)
    await tick(1)
  }
  expect(task().history.map(h => h.attempt)).toEqual([4, 3, 2, 1])
  expect(task().history.every(h => h.scheduled === occurrence)).toBe(true)
  expect(task().retry).toBeUndefined()
})
it('recovers a crashed scheduled run, drops stale retries and launches only the next occurrence', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  await engine.close()
  task().history.push({ id: 'lost', source: 'scheduled', start: 1, scheduled: 1, attempt: 1, status: 'running' })
  engine = new ScriptEngine(table, choices, launch)
  task().retry = Date.now()
  launch.mockResolvedValue({ status: 'success' })
  await engine.start()
  await tick(999)
  expect(task().enabled).toBe(true)
  expect(task().retry).toBeUndefined()
  expect(task().history[0]?.status).toBe('interrupted')
  expect(engine.snapshot().interruptedTitles).toEqual([task().title])
  expect(launch).not.toHaveBeenCalled()
  await tick(1)
  expect(launch).toHaveBeenCalledOnce()
  expect(task().history[0]).toMatchObject({ source: 'scheduled', status: 'success', scheduled: Date.now() })
})
it('skips stale occurrences on wake and advances to the next day without a backlog', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  vi.setSystemTime(new Date('2026-12-20T01:39:59Z'))
  await tick(1000)
  expect(task().history.map(h => h.status)).toEqual(['skipped'])
  expect(task().next).toBe(Date.parse('2026-12-21T00:40:00Z'))
  expect(launch).not.toHaveBeenCalled()
})
it('pauses changed argv on restart, refusing a previously enabled script under a new command', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  await engine.close()
  engine = new ScriptEngine(table, registry({ host: 'mac', multica: { root: '/new', allow: ['T04'] } }, 'mac')!, launch)
  await engine.start()
  expect(task().enabled).toBe(false)
  expect((await runNow()).error).toBe('invalid')
  expect(launch).not.toHaveBeenCalled()
})
it('keeps no-op, business failure, and a transient error distinct without persisting raw output', () => {
  expect(classify(0, '{"ok":true,"quiet":true}', '', true).status).toBe('unchanged')
  expect(classify(0, '{"ok":false,"error":"secret"}', '', true)).toEqual({ status: 'failed', exitCode: 0 })
  expect(classify(1, '', 'HTTP 503', true).status).toBe('transient')
  expect(classify(1, '', 'HTTP 403', true).status).toBe('failed')
  expect(classify(0, '', '', true).status).toBe('failed')
})

it('edits timing in a different zone, pauses a pending retry and blocks execution after shutdown', async () => {
  await setup(async () => ({ status: 'transient' }))
  expect(
    (await engine.command({ id, action: 'edit', title: 'New', zone: 'UTC', cron: '40 0 * * *' })).error,
  ).toBeUndefined()
  expect(task().title).toBe('New')
  await enable()
  await tick(1000)
  expect((await runNow()).error).toBe('busy')
  expect((await engine.command({ id, action: 'edit' })).error).toBe('busy')
  await engine.command({ id, action: 'pause' })
  expect(task().retry).toBeUndefined()
  await tick(61000)
  expect(task().history).toHaveLength(1)
  await engine.close()
  expect((await runNow()).error).toBe('unavailable')
})

it('refuses duplicate registration, missing tasks and untrusted input before scheduling', async () => {
  await setup(async () => ({ status: 'success' }))
  expect((await engine.command({ id, action: 'create' })).error).toBe('invalid')
  expect((await engine.command({ id, action: 'cancel' })).error).toBe('invalid')
  expect((await engine.command({ id: 'missing', action: 'run' })).error).toBe('invalid')
  for (const edit of [
    { title: ' ' },
    { title: 'x'.repeat(101) },
    { zone: '' },
    { zone: 'x'.repeat(81) },
    { cron: 'x'.repeat(129) },
  ]) {
    expect((await engine.command({ id, action: 'edit', ...edit })).error).toBe('invalid')
  }
  expect(() =>
    registry(
      {
        host: 'dev',
        multica: { root: '/tmp', allow: ['T04'] },
        scripts: [
          {
            id: 'check',
            title: 'check',
            cron: '40 8 * * *',
            zone: 'UTC',
            timeoutSeconds: 1,
            cwd: '/tmp',
            executable: '/bin/echo',
            args: [],
          },
          {
            id: 'check',
            title: 'check',
            cron: '40 8 * * *',
            zone: 'UTC',
            timeoutSeconds: 1,
            cwd: '/tmp',
            executable: '/bin/echo',
            args: [],
          },
        ],
      },
      'dev',
    ),
  ).toThrow('duplicate')
})

it('stops scheduling after a failed durable admission and never spawns without its receipt', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  const bad = vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('write failed'))
  try {
    await tick(1000)
    expect(launch).not.toHaveBeenCalled()
    expect(engine.snapshot().state).toBe('unavailable')
  } finally {
    bad.mockRestore()
  }
})
it('bounds manual history even when an executable disappeared', async () => {
  await setup(async () => {
    throw new Error('not found')
  })
  for (let i = 0; i < 51; i++) {
    await runNow()
    await tick(0)
  }
  expect(task().history).toHaveLength(50)
  expect(task().history[0]?.status).toBe('failed')
})
it('shutdown interrupts an active manual run without disabling the next scheduled occurrence', async () => {
  await setup(
    async (_, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { resolve({ status: 'failed' }) }) }),
  )
  await enable()
  await runNow()
  await engine.close()
  expect(task().history[0]?.status).toBe('interrupted')
  expect(task().enabled).toBe(true)
  expect(task().pendingInterruption).toBe(true)
})
it('keeps the running marker when result persistence fails and disables new launches', async () => {
  const done = Promise.withResolvers<{ status: 'success' }>()
  await setup(async () => done.promise)
  await runNow()
  const bad = vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('out of space'))
  try {
    done.resolve({ status: 'success' })
    await tick(0)
    expect(task().history[0]?.status).toBe('running')
    expect(engine.snapshot().state).toBe('unavailable')
  } finally {
    bad.mockRestore()
  }
})
it('does not execute a stored schedule that no longer parses or has a mismatched key', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  task().cron = 'bad'
  await tick(1000)
  expect(launch).not.toHaveBeenCalled()
  expect(task().enabled).toBe(false)
  task().id = 'wrong'
  await expect(engine.start()).rejects.toThrow('mismatched')
})
it('treats duplicate reports as unchanged and retries only exact transient HTTP errors', () => {
  expect(classify(0, '{"ok":true,"deduplicated":true}', '', true).status).toBe('unchanged')
  expect(classify(0, '{"ok":true,"skipped":true}', '', true).status).toBe('skipped')
  expect(classify(1, 'HTTP 429', '', true).status).toBe('transient')
  expect(classify(1, 'record 503', '', true).status).toBe('failed')
  expect(classify(75, '', '', false).status).toBe('transient')
  expect(classify(null, 'null', '', false).status).toBe('failed')
})

it('rejects an unexpected operation even when invoked outside the typed gateway', async () => {
  await setup(async () => ({ status: 'success' }))
  const request = JSON.parse('{"id":"T04","action":"shell"}') as Parameters<ScriptEngine['command']>[0]
  expect((await engine.command(request)).error).toBe('invalid')
})
it('does not start a child if shutdown begins during the durable admission', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  const gate = Promise.withResolvers<undefined>()
  const entered = Promise.withResolvers<undefined>()
  const put = vi.spyOn(table, 'put').mockImplementationOnce(async (key, row) => {
    items.set(key, row)
    entered.resolve(undefined)
    await gate.promise
  })
  try {
    const admission = runNow()
    await entered.promise
    const stop = engine.close()
    gate.resolve(undefined)
    await Promise.all([admission, stop])
    expect(launch).not.toHaveBeenCalled()
    expect(task().history[0]?.status).toBe('interrupted')
  } finally {
    put.mockRestore()
  }
})
it('skips a due callback already queued when the Host begins closing', async () => {
  const launch = vi.fn<Launch>()
  await setup(launch)
  await enable()
  vi.advanceTimersByTime(1000)
  await engine.close()
  expect(launch).not.toHaveBeenCalled()
})
it('advances beyond a missed tick after a long run, pausing when the next date is unrepresentable', async () => {
  const done = Promise.withResolvers<{ status: 'success' }>()
  await setup(async () => done.promise)
  await enable()
  await runNow()
  vi.setSystemTime(new Date('9999-12-31T23:59:59Z'))
  done.resolve({ status: 'success' })
  await tick(0)
  expect(task().enabled).toBe(false)
})

it('holds AI until the retry budget is exhausted and records delivery failure without repeating the script', async () => {
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'transient', exitCode: 75 })
  const deliver = vi.fn().mockRejectedValue(new Error('no session'))
  engine = new ScriptEngine(table, choices, launch, deliver)
  await engine.start()
  const program = { executable: '/bin/check', cwd: '/tmp', args: [], timeoutSeconds: 10,
    ai: { when: 'failure' as const, prompt: 'Diagnose the failure' } }
  const local = 'local-12345678-1234-4321-8321-123456789012'
  const request = { id: local, action: 'create' as const, title: 'Check', cron: '40 8 * * *', zone: 'Asia/Shanghai', program }
  expect((await engine.command({ ...request, id })).error).toBe('invalid')
  expect((await engine.command(request)).error).toBeUndefined()
  const reserved = items.get(local)?.reservation
  await engine.command({ id: local, action: 'resume' })
  expect(items.get(local)?.reservation).toBe(reserved)
  await tick(1000)
  await tick(60000)
  await tick(300000)
  expect(deliver).not.toHaveBeenCalled()
  await tick(900000)
  expect(launch).toHaveBeenCalledTimes(4)
  expect(deliver).toHaveBeenCalledTimes(1)
  expect(items.get(local)?.history[0]).toMatchObject({ status: 'transient', delivery: 'failed' })
  expect(items.get(local)?.retry).toBeUndefined()
  await engine.command({ id: local, action: 'edit', program: { ...program, cwd: '/different' } })
  expect(items.get(local)?.reservation).not.toBe(reserved)
  expect(items.get(local)?.enabled).toBe(false)
})

it('records unavailable AI delivery separately from the successful script and does not repeat it', async () => {
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'success' })
  await setup(launch)
  const local = 'local-12345678-1234-4321-8321-123456789013'
  await engine.command({ id: local, action: 'create', policy: { retryMinutes: [1] }, title: 'Check', cron: '0 9 * * *', zone: 'UTC',
    program: { executable: '/bin/check', cwd: '/tmp', args: [], timeoutSeconds: 10,
      ai: { when: 'success', prompt: 'Summarize' } } })
  await engine.command({ id: local, action: 'run' })
  await tick(5000)
  expect(launch).toHaveBeenCalledTimes(1)
  expect(items.get(local)?.history[0]).toMatchObject({ status: 'success', delivery: 'failed' })
})

it('retries scheduled failures only at selected intervals, deduplicates and reports the first recovery', async () => {
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'failed', exitCode: 1 })
  const notify = vi.fn(async () => {})
  engine = new ScriptEngine(table, choices, launch, undefined, notify)
  await engine.start()
  await engine.command({ id, action: 'create', policy: {
    retryMinutes: [2], reportChatId: 'oc_report', scriptReports: true,
    alerts: { chatId: 'oc_alert', events: ['failure', 'recovery'], repeat: false },
  } })
  await enable()
  await tick(1000)
  expect(launch.mock.calls[0]?.[0].reportChatId).toBe('oc_report')
  await tick(119999)
  expect(notify).not.toHaveBeenCalled()
  await tick(1)
  expect(task().history[0]?.attempt).toBe(2)
  expect(notify).toHaveBeenCalledWith('oc_alert', expect.stringContaining('退出码 1'))
  await runNow()
  await tick(0)
  expect(notify).toHaveBeenCalledTimes(1)
  launch.mockResolvedValue({ status: 'unchanged' })
  await runNow()
  await tick(0)
  expect(notify).toHaveBeenLastCalledWith('oc_alert', expect.stringContaining('执行恢复'))
  expect(task().incident).toBeUndefined()
  expect(task().retry).toBeUndefined()
})

it('treats startup failures separately and records a failed notification without retrying a disabled policy', async () => {
  const notify = vi.fn(async () => { throw new Error('network') })
  engine = new ScriptEngine(table, choices, async () => { throw Object.assign(new Error('secret'), { code: 'ENOENT' }) },
    undefined, notify)
  await engine.start()
  await engine.command({ id, action: 'create', policy: {
    retryMinutes: [], alerts: { chatId: 'oc_alert', events: ['startup'], repeat: false },
  } })
  await enable()
  await tick(1000)
  expect(task().history[0]).toMatchObject({ status: 'startup', reason: 'missing' })
  expect(task().retry).toBeUndefined()
  expect(task().notificationFailed).toBe(true)
  expect(JSON.stringify(task())).not.toContain('secret')
  await runNow()
  await tick(0)
  expect(notify).toHaveBeenCalledTimes(2)
})

it('rejects malformed routes and retry schedules before storage', async () => {
  await setup(async () => ({ status: 'success' }))
  for (const policy of [{ retryMinutes: [0] }, { retryMinutes: [1441] }, { reportChatId: 'webhook' }]) {
    expect((await engine.command({ id, action: 'edit', policy })).error).toBe('invalid')
  }
  expect(task().policy).toBeUndefined()
})

it('stores distinct CLI models on the task, rejects duplicate or malformed choices and lets the user clear them', async () => {
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'success' })
  engine = new ScriptEngine(table, choices, launch)
  await engine.start()
  const primary = { provider: 'maiko-claude', model: 'MiniMax-M3.1-Flash[1M]' } as const
  const models = { primary, backup: { provider: 'maiko-codex', model: 'default' } } as const
  await engine.command({ id, action: 'create', policy: { models } })
  for (const backup of [primary, { ...primary, model: '--token' }]) {
    expect((await engine.command({ id, action: 'edit', policy: { models: { primary, backup } } })).error).toBe('invalid')
  }
  await enable()
  await tick(1000)
  expect(launch.mock.calls[0]?.[0].models).toEqual(models)
  await engine.command({ id, action: 'edit', policy: {} })
  expect(task().policy?.models).toBeUndefined()
})

it('records the selected backup in history and never replays a script when its AI routes are exhausted', async () => {
  const launch = vi.fn<Launch>()
    .mockResolvedValueOnce({ status: 'transient', aiStatus: 'failed' })
    .mockResolvedValueOnce({ status: 'success', aiStatus: 'backup' })
  await setup(launch)
  const models = {
    primary: { provider: 'maiko-codex', model: 'default' },
    backup: { provider: 'maiko-claude', model: 'MiniMax' },
  } as const
  await engine.command({ id, action: 'edit', policy: { models } })
  await enable()
  await tick(1000)
  expect(task().retry).toBeUndefined()
  expect(task().history[0]?.aiStatus).toBe('failed')
  await runNow()
  await tick(0)
  expect(task().history[0]).toMatchObject({ aiStatus: 'backup', aiModel: models.backup })
})

it('keeps a launch permission error separate from a missing model and records no AI invocation', async () => {
  await setup(async () => { throw Object.assign(new Error(), { code: 'EACCES' }) })
  await runNow()
  await tick(0)
  expect(task().history[0]).toMatchObject({ reason: 'spawn', status: 'startup' })
  expect(task().history[0]?.aiStatus).toBeUndefined()
})

it('rejects script routes on hybrid tasks and preserves successful delivery through the reserved session', async () => {
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'success' })
  engine = new ScriptEngine(table, choices, launch, async () => {})
  await engine.start()
  const local = 'local-12345678-1234-4321-8321-123456789014'
  const program = { executable: '/bin/check', cwd: '/tmp', args: [], timeoutSeconds: 10,
    ai: { when: 'success' as const, prompt: 'Summarize' } }
  const create = { id: local, action: 'create' as const, title: 'Check', cron: '0 9 * * *', zone: 'UTC', program }
  const primary = { provider: 'maiko-codex', model: 'default' } as const
  expect((await engine.command({ ...create, policy: { models: { primary } } })).error).toBe('invalid')
  await engine.command({ ...create, policy: { retryMinutes: [] } })
  await engine.command({ id: local, action: 'run' })
  await tick(0)
  expect(items.get(local)?.history[0]?.delivery).toBe('sent')
  expect(launch.mock.calls[0]?.[0].models).toBeUndefined()
})

const untilShutdown: Launch = async (_, signal) => new Promise((resolve) => {
  signal.addEventListener('abort', () => { resolve({ status: 'failed' }) })
})
const interruptionPolicy = {
  retryMinutes: [1], alerts: { chatId: 'oc_alert', events: ['failure' as const, 'recovery' as const], repeat: true },
}

it('restarts a quarter-hour schedule without replay or duplicate interruption alerts and reports recovery', async () => {
  const notify = vi.fn(async () => {})
  engine = new ScriptEngine(table, choices, untilShutdown, undefined, notify)
  await engine.start()
  await engine.command({ id, action: 'create', cron: '*/15 * * * *', policy: interruptionPolicy })
  await enable()
  await tick(task().next - Date.now())
  const due = task().next
  await engine.close()
  expect(task()).toMatchObject({ enabled: true, next: due, pendingInterruption: true })
  expect(task().retry).toBeUndefined()
  expect(notify).not.toHaveBeenCalled()
  const launch = vi.fn<Launch>().mockResolvedValue({ status: 'unchanged' })
  engine = new ScriptEngine(table, choices, launch, undefined, notify)
  await engine.start()
  await tick(0)
  expect(engine.snapshot().interruptedTitles).toEqual([task().title])
  expect(notify).toHaveBeenCalledWith('oc_alert', expect.stringContaining('后续按计划执行'))
  await engine.close()
  engine = new ScriptEngine(table, choices, launch, undefined, notify)
  await engine.start()
  expect(engine.snapshot().interruptedTitles).toEqual([])
  await tick(899999)
  expect(notify).toHaveBeenCalledOnce()
  expect(launch).not.toHaveBeenCalled()
  await tick(1)
  expect(launch).toHaveBeenCalledOnce()
  expect(task().history.map(run => run.status)).toEqual(['unchanged', 'interrupted'])
  expect(notify).toHaveBeenLastCalledWith('oc_alert', expect.stringContaining('执行恢复'))
})

it('keeps a paused trial paused and records a failed interruption alert without retrying the script', async () => {
  await setup(untilShutdown)
  await engine.command({ id, action: 'edit', policy: interruptionPolicy })
  await runNow()
  await engine.close()
  const launch = vi.fn<Launch>()
  const notify = vi.fn(async () => { throw new Error('offline') })
  engine = new ScriptEngine(table, choices, launch, undefined, notify)
  await engine.start()
  await tick(2000)
  expect(notify).toHaveBeenCalledWith('oc_alert', expect.stringContaining('已暂停'))
  expect(task()).toMatchObject({ enabled: false, notificationFailed: true })
  expect(launch).not.toHaveBeenCalled()
})

it('does not resume a changed command after a crash or re-enable a previously paused interrupted record', async () => {
  await setup(untilShutdown)
  await enable()
  await engine.close()
  task().history.push({ id: 'lost', source: 'retry', attempt: 2, scheduled: 1, start: 2, status: 'running' })
  engine = new ScriptEngine(table, [], untilShutdown)
  await engine.start()
  expect(task().enabled).toBe(false)
  expect(task().history[0]?.status).toBe('interrupted')
  await engine.close()
  engine = new ScriptEngine(table, choices, untilShutdown)
  await engine.start()
  expect(task().enabled).toBe(false)
  expect(engine.snapshot().interruptedTitles).toEqual([])
})

it('ignores an old interruption receipt if another occurrence finishes while Feishu is unavailable', async () => {
  await setup(untilShutdown)
  await engine.command({ id, action: 'edit', policy: interruptionPolicy })
  await enable()
  await runNow()
  await engine.close()
  const slow = Promise.withResolvers<undefined>()
  engine = new ScriptEngine(table, choices, async () => ({ status: 'success' }), undefined, () => slow.promise)
  await engine.start()
  await tick(1000)
  expect(task().history[0]?.status).toBe('success')
  slow.reject(new Error('late error'))
  await tick(0)
  expect(task().notificationFailed).toBeUndefined()
})

it('records an interruption during AI handoff without resubmitting the script or pausing its schedule', async () => {
  const started = Promise.withResolvers<undefined>()
  engine = new ScriptEngine(table, choices, async () => ({ status: 'success' }),
    async (_, _text, signal) => new Promise((_, reject) => {
      started.resolve(undefined)
      signal.addEventListener('abort', () => { reject(new Error('closing')) })
    }))
  const local = 'local-12345678-1234-4321-8321-123456789012'
  await engine.start()
  await engine.command({ id: local, action: 'create', title: 'AI', cron: '40 8 * * *', zone: 'Asia/Shanghai',
    program: { cwd: '/tmp', executable: '/bin/check', timeoutSeconds: 10, args: [], ai: { when: 'success', prompt: 'Report' } } })
  await engine.command({ id: local, action: 'resume' })
  await tick(1000)
  await started.promise
  await engine.close()
  expect(items.get(local)?.history[0]).toMatchObject({ status: 'interrupted', delivery: 'skipped' })
  expect(items.get(local)?.enabled).toBe(true)
})

it('does not wait for a slow alert or write to closed storage when the desktop exits again', async () => {
  await setup(untilShutdown)
  await engine.command({ id, action: 'edit', policy: interruptionPolicy })
  await runNow()
  await engine.close()
  const slow = Promise.withResolvers<undefined>()
  engine = new ScriptEngine(table, choices, untilShutdown, undefined, () => slow.promise)
  await engine.start()
  await engine.close()
  slow.resolve(undefined)
  await tick(0)
  expect(task().incident).toBeUndefined()
})

it('stops scheduling if the interruption receipt cannot be persisted', async () => {
  await setup(untilShutdown)
  await engine.command({ id, action: 'edit', policy: interruptionPolicy })
  await runNow()
  await engine.close()
  const receipt = Promise.withResolvers<undefined>()
  engine = new ScriptEngine(table, choices, untilShutdown, undefined, () => receipt.promise)
  await engine.start()
  const write = vi.spyOn(table, 'put').mockRejectedValueOnce(new Error('disk full'))
  try {
    receipt.resolve(undefined)
    await tick(0)
    expect(engine.snapshot().state).toBe('unavailable')
  } finally {
    write.mockRestore()
  }
})
