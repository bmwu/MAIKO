import { createHash, randomUUID } from 'node:crypto'
import { ScriptEngine } from '../src/engine.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import Storage from '../../../storage/storage/src/index.ts'
import { JsonStorageBackend } from '../../../storage/storage-json/src/index.ts'
import LocalSubprocessRuntime from '../../../subprocess/subprocess-local/src/index.ts'
import { claim, ScriptSchedule } from '../src/index.ts'
import { readRegistry, registry } from '../src/registry.ts'

let home: string
const hosts: Array<() => Promise<void>> = []
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maiko-scripts-'))
  vi.stubEnv('MAIKO_HOME', home)
  vi.stubEnv('MAIKO_SCRIPT_DESKTOP', '1')
})
afterEach(async () => {
  for (const close of hosts.splice(0)) await close()
  vi.unstubAllEnvs()
  rmSync(home, { force: true, recursive: true })
})

function configure(executable: string, args: string[], timeoutSeconds = 10, host = hostname()) {
  writeFileSync(
    join(home, 'script-schedule.json'),
    JSON.stringify({
      host,
      scripts: [
        {
          id: 'check',
          title: 'Isolated check',
          cron: '0 8 * * *',
          zone: 'Asia/Shanghai',
          timeoutSeconds,
          executable,
          args,
          cwd: home,
        },
      ],
    }),
    { mode: 0o600 },
  )
}

async function open(submitScript?: () => Promise<void>) {
  const ctx = new Context()
  await ctx.plugin(Storage)
  const backend = new JsonStorageBackend(home)
  ctx.storage.backend.register('json', backend)
  ctx.provide('storageDomain', new DomainFacility(ctx, { backend: 'json' }))
  await ctx.plugin(LocalSubprocessRuntime)
  if (submitScript) ctx.provide('schedule', { submitScript } as never)
  const service = new ScriptSchedule(ctx)
  hosts.push(async () => {
    await ctx.fiber.dispose()
    await backend.close()
  })
  return service
}
async function run(service: ScriptSchedule) {
  const create = await service.manage({ id: 'check', action: 'create' })
  expect(create.snapshot.state).toBe('ready')
  expect(create.error).toBeUndefined()
  const admission = await service.manage({ id: 'check', action: 'run' })
  expect(admission.error).toBeUndefined()
  await vi.waitFor(
    async () => {
      expect((await service.list()).tasks[0]?.history[0]?.end).toBeDefined()
    },
    { timeout: 6000 },
  )
  return (await service.list()).tasks[0]?.history[0]
}

it('runs a real child through DSH without an Agent and reopens the saved result without leaking stdout', async () => {
  configure(process.execPath, ['-e', 'console.log(JSON.stringify({ok:true,quiet:true,private:"private-sample"}))'])
  const service = await open()
  expect(await run(service)).toMatchObject({ status: 'unchanged', exitCode: 0 })
  await hosts.shift()!()
  const reopened = await open()
  const snapshot = await reopened.list()
  expect(snapshot.tasks[0]?.history[0]?.status).toBe('unchanged')
  expect(JSON.stringify(snapshot)).not.toContain('private-sample')
})

it('terminates the actual process group at timeout before a delayed file write', async () => {
  configure(process.execPath, ['-e', 'setTimeout(()=>require("node:fs").writeFileSync("late","bad"),1600)'], 1)
  expect(await run(await open())).toMatchObject({ status: 'timeout' })
  await new Promise(resolve => setTimeout(resolve, 800))
  expect(existsSync(join(home, 'late'))).toBe(false)
})

it('keeps the Web Host inert even with a valid local registry', async () => {
  configure(process.execPath, ['-v'])
  vi.stubEnv('MAIKO_SCRIPT_DESKTOP', '0')
  const service = await open()
  expect((await service.list()).state).toBe('otherHost')
  expect((await service.manage({ action: 'run', id: 'check' })).error).toBe('unavailable')
})
it('ignores other machines and refuses group-readable registration files', () => {
  configure(process.execPath, ['-v'], 5, 'another-host')
  expect(readRegistry(home, hostname())).toBeUndefined()
  chmodSync(join(home, 'script-schedule.json'), 0o644)
  expect(() => readRegistry(home, hostname())).toThrow()
})
it('admits only one executor for the same home and releases its lease on close', async () => {
  const release = await claim(home)
  try {
    await expect(claim(home)).rejects.toThrow()
  } finally {
    release()
  }
  const second = await claim(home)
  second()
})
it('matches six fixed Multica operations and cannot register an arbitrary activity key', () => {
  const allow = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06']
  const defs = registry({ host: 'dev', multica: { root: home, allow } }, 'dev')!
  expect(defs.map(x => x.choice.timeoutSeconds)).toEqual([240, 540, 1740, 840, 840, 1740])
  expect(defs[3]?.argv).toEqual([join(home, 'bin', 'multica-license-capacity-monitor'), 'growth'])
  expect(defs[5]?.argv.slice(1)).toEqual(['briefing', '--slot', 'weekly'])
  expect(() => registry({ host: 'dev', multica: { root: home, allow: ['T07'] } }, 'dev')).toThrow()
})

const fixtureRoot = process.env.MAIKO_MULTICA_FIXTURE_ROOT
it.skipIf(!fixtureRoot)(
  'T04 pilot reads the Multica test fixture in dry-run mode with a disposable, separate database',
  async () => {
    if (!fixtureRoot) throw new Error('fixture root is missing')
    const database = join(home, 'dry-run.sqlite3')
    configure(join(fixtureRoot, 'bin', 'multica-license-capacity-monitor'), [
      'growth',
      '--source-file',
      join(fixtureRoot, 'tests', 'fixtures', 'license_department_growth.json'),
      '--dry-run',
      '--state',
      database,
    ])
    const result = await run(await open())
    expect(result).toMatchObject({ status: 'success', exitCode: 0 })
    expect(existsSync(database)).toBe(true)
  },
)

it('keeps the desktop available without a registry or when the file cannot be validated', async () => {
  expect((await (await open()).list()).state).toBe('ready')
  await hosts.pop()!()
  writeFileSync(join(home, 'script-schedule.json'), '{', { mode: 0o600 })
  expect((await (await open()).list()).state).toBe('invalid')
  writeFileSync(join(home, 'script-schedule.json'), JSON.stringify({ host: hostname() }))
  expect((await (await open()).list()).state).toBe('ready')
  configure(process.execPath, ['-v'], 5, 'another-host')
  expect((await (await open()).list()).state).toBe('otherHost')
})
it('refuses a second running desktop and fails closed on oversized process output', async () => {
  configure(process.execPath, ['-e', 'console.log("x".repeat(80000))'])
  const first = await open()
  expect((await first.list()).state).toBe('ready')
  expect((await (await open()).list()).state).toBe('busy')
  expect((await run(first))?.status).toBe('failed')
})
it('releases the executor lock when domain initialization fails', async () => {
  configure(process.execPath, ['-v'])
  const error = vi.spyOn(DomainFacility.prototype, 'open').mockRejectedValueOnce(new Error('no storage'))
  try {
    expect((await (await open()).list()).state).toBe('unavailable')
  } finally {
    error.mockRestore()
  }
  expect((await (await open()).list()).state).toBe('ready')
})

it('cleans up both storage and the exclusive lease when the scheduler cannot open its records', async () => {
  configure(process.execPath, ['-v'])
  const failure = vi.spyOn(ScriptEngine.prototype, 'start').mockRejectedValueOnce(new Error('corrupt record'))
  try {
    expect((await (await open()).list()).state).toBe('unavailable')
  } finally {
    failure.mockRestore()
  }
  expect((await (await open()).list()).state).toBe('ready')
})
it('supplies the controller flag and fails closed when a registered operation returns no structured result', async () => {
  const root = join(home, 'bin')
  mkdirSync(root)
  writeFileSync(
    join(root, 'multica-license-capacity-monitor'),
    '#!/bin/sh\n[ "$MULTICA_CONTROLLER_ACTIVITY" = 1 ] || exit 2\nexit 0\n',
    { mode: 0o700 },
  )
  writeFileSync(
    join(home, 'script-schedule.json'),
    JSON.stringify({ host: hostname(), multica: { root: home, allow: ['T04'] } }),
    { mode: 0o600 },
  )
  const service = await open()
  await service.manage({ id: 'T04', action: 'create' })
  await service.manage({ id: 'T04', action: 'run' })
  await vi.waitFor(
    async () => { expect((await service.list()).tasks[0]?.history[0]).toMatchObject({ status: 'failed', exitCode: 0 }) },
    { timeout: 6000 },
  )
})

it('reports failure if the subprocess provider cannot return its requested output streams', async () => {
  configure(process.execPath, ['-v'])
  const original = Object.getOwnPropertyDescriptor(LocalSubprocessRuntime.prototype, 'spawn')?.value as LocalSubprocessRuntime['spawn']
  const stub = vi.spyOn(LocalSubprocessRuntime.prototype, 'spawn').mockImplementationOnce(function (
    this: LocalSubprocessRuntime,
    spec,
  ) {
    return original.call(this, { ...spec, stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' } })
  })
  try {
    expect((await run(await open()))?.status).toBe('failed')
  } finally {
    stub.mockRestore()
  }
})

it('creates and edits a local script without a registry, persists through restart, and never evaluates args as shell', async () => {
  const service = await open()
  const id = 'local-' + randomUUID()
  const program = { executable: '/usr/bin/printf', cwd: home, args: ['%s', '$(touch unsafe)'], timeoutSeconds: 10 }
  const create = { id, action: 'create' as const, program, title: 'Report', cron: '0 9 * * *', zone: 'UTC' }
  expect((await service.manage({ ...create, program: { ...program, executable: 'printf' } })).error).toBe('invalid')
  expect((await service.manage({ ...create, program: { ...program, cwd: '.' } })).error).toBe('invalid')
  expect((await service.manage({ ...create, program: { ...program, timeoutSeconds: 0 } })).error).toBe('invalid')
  expect((await service.manage(create)).snapshot.tasks[0]).toMatchObject({ enabled: false, program })
  expect((await service.manage({ id, action: 'resume' })).snapshot.tasks[0]?.enabled).toBe(true)
  await hosts.pop()!()
  const reopened = await open()
  expect((await reopened.list()).tasks[0]).toMatchObject({ enabled: true, program })
  expect((await reopened.manage({ id, action: 'run' })).error).toBeUndefined()
  await vi.waitFor(async () => { expect((await reopened.list()).tasks[0]?.history[0]?.status).toBe('success') })
  expect(existsSync(join(home, 'unsafe'))).toBe(false)
  const edit = { ...program, args: ['next'] }
  expect((await reopened.manage({ id, action: 'edit', program: edit })).snapshot.tasks[0])
    .toMatchObject({ enabled: false, program: edit })
  expect((await reopened.manage({ id, action: 'delete' })).snapshot.tasks).toEqual([])
})

it.each([
  ['changed', '{"changed":true,"note":"sample"}', 0, 'sent'],
  ['changed', '{"requires_agent":true}', 0, 'sent'],
  ['changed', '{"changed":false}', 0, 'skipped'],
  ['changed', '{"changed":true,"quiet":true}', 0, 'skipped'],
  ['changed', 'plain text', 0, 'skipped'],
  ['changed', '{"changed":true}', 1, 'skipped'],
  ['success', 'plain text', 0, 'sent'],
  ['success', '{"business_outcome":"no_op"}', 0, 'skipped'],
  ['failure', '{"ok":false}', 0, 'sent'],
  ['failure', 'failed', 1, 'sent'],
  ['failure', 'ok', 0, 'skipped'],
] as const)('hybrid gate %s, stdout %s, exit %i records AI as %s without saving process output', async (when, stdout, code, delivery) => {
  const submitScript = vi.fn().mockResolvedValue(undefined)
  const service = await open(submitScript)
  const id = 'local-' + randomUUID()
  const program = { executable: process.execPath, cwd: home, timeoutSeconds: 10, ai: { when, prompt: 'Review' },
    args: ['-e', 'console.error("stderr-only"); console.log(process.argv[1]); process.exitCode=Number(process.argv[2])', stdout, String(code)] }
  expect((await service.manage({ id, action: 'create', title: 'Check', program, cron: '0 9 * * *', zone: 'UTC' })).error)
    .toBeUndefined()
  await service.manage({ id, action: 'run' })
  await vi.waitFor(async () => { expect((await service.list()).tasks[0]?.history[0]?.delivery).toBe(delivery) })
  expect(submitScript).toHaveBeenCalledTimes(delivery === 'sent' ? 1 : 0)
  if (delivery === 'sent') {
    const text = submitScript.mock.calls[0]![3] as string
    expect(text).toContain('Review')
    expect(text).not.toContain('stderr-only')
    expect(JSON.parse(text.split('source_input_json: ')[1]!)).toMatchObject({ stdout: stdout + '\n' })
  }
  expect((await service.list()).tasks[0]?.history[0]).not.toHaveProperty('output')
})

it('denies paired clients both the saved arguments and command execution without this desktop launch capability', async () => {
  const access = randomUUID()
  vi.stubEnv('MAIKO_SCRIPT_ACCESS_HASH', createHash('sha256').update(access).digest('hex'))
  const service = await open()
  const id = 'local-' + randomUUID()
  const program = { executable: '/usr/bin/printf', cwd: home, args: ['private'], timeoutSeconds: 10 }
  const request = { id, action: 'create' as const, program, title: 'Audit', cron: '0 9 * * *', zone: 'UTC' }
  expect((await service.manage(request, 'invalid')).error).toBe('unavailable')
  expect((await service.manage(request, access)).snapshot.tasks).toHaveLength(1)
  expect(await service.list()).toEqual({ state: 'otherHost', choices: [], tasks: [] })
  expect((await service.manage({ id, action: 'run' }, 'invalid')).error).toBe('unavailable')
  expect((await service.list(access)).tasks[0]?.history).toEqual([])
})

it('reports missing Schedule service when a successful script has an AI instruction', async () => {
  const service = await open()
  const id = 'local-' + randomUUID()
  const program = { executable: process.execPath, args: ['-v'], cwd: home, timeoutSeconds: 10,
    ai: { when: 'success' as const, prompt: 'Summarize' } }
  await service.manage({ id, action: 'create', title: 'Check', program, cron: '0 9 * * *', zone: 'UTC' })
  await service.manage({ id, action: 'run' })
  await vi.waitFor(async () => {
    expect((await service.list()).tasks[0]?.history[0]).toMatchObject({ status: 'success', delivery: 'failed' })
  })
})

it('persists only the recognized reason for a real failing process and never its output', async () => {
  configure(process.execPath, ['-e', 'console.error("ModuleNotFoundError: private-sample");process.exit(1)'])
  const service = await open()
  expect(await run(service)).toMatchObject({ status: 'failed', exitCode: 1, reason: 'dependency' })
  await hosts.shift()!()
  const snapshot = await (await open()).list()
  expect(snapshot.tasks[0]?.history[0]?.reason).toBe('dependency')
  expect(JSON.stringify(snapshot)).not.toContain('private-sample')
})

it('passes model choices and the report chat to the child, and records the backup used without collecting output', async () => {
  configure(process.execPath, ['-e', 'console.error("MAIKO_AI_STATUS=backup"); process.exit(process.env.MAIKO_FEISHU_CHAT_ID === "oc_report" && JSON.parse(process.env.MAIKO_AI_ROUTE).backup.provider === "maiko-codex" ? 0 : 1)'])
  const service = await open()
  const id = 'check'
  await service.manage({ id, action: 'create', policy: {
    models: { primary: { provider: 'maiko-claude', model: 'default' }, backup: { provider: 'maiko-codex', model: 'default' } },
    reportChatId: 'oc_report', scriptReports: true, alerts: { chatId: 'oc_alert', events: ['recovery'], repeat: false },
  } })
  await service.manage({ id, action: 'run' })
  await vi.waitFor(async () => { expect((await service.list()).tasks[0]?.history[0]?.status).toBe('success') })
  expect((await service.list()).tasks[0]?.history[0]).toMatchObject({
    aiStatus: 'backup', aiModel: { provider: 'maiko-codex', model: 'default' },
  })
})

it.each([
  ['MAIKO_AI_STATUS=primary', 'primary'],
  ['MAIKO_AI_STATUS=primary\nMAIKO_AI_STATUS=failed', 'failed'],
  ['MAIKO_AI_STATUS=backup', undefined],
  ['log MAIKO_AI_STATUS=primary', undefined],
] as const)('uses only exact configured model markers and prioritizes failures for %s', async (line, status) => {
  configure(process.execPath, ['-e', 'console.error(' + JSON.stringify(line) + ')'])
  const service = await open()
  const id = 'check'
  await service.manage({ id, action: 'create', policy: { models: { primary: { provider: 'maiko-codex', model: 'default' } } } })
  await service.manage({ id, action: 'run' })
  await vi.waitFor(async () => { expect((await service.list()).tasks[0]?.history[0]?.status).toBe('success') })
  expect((await service.list()).tasks[0]?.history[0]?.aiStatus).toBe(status)
})

it('closes a real running script and restores its schedule and a single startup notice from disk', async () => {
  configure(process.execPath, ['-e', 'require("node:fs").writeFileSync("started","1"); setInterval(()=>{},1000)'])
  const service = await open()
  await service.manage({ id: 'check', action: 'create' })
  await service.manage({ id: 'check', action: 'resume' })
  await service.manage({ id: 'check', action: 'run' })
  await vi.waitFor(() => { expect(existsSync(join(home, 'started'))).toBe(true) }, { timeout: 4000 })
  await hosts.shift()!()
  const next = await open()
  const snapshot = await next.list()
  expect(snapshot.interruptedTitles).toEqual(['Isolated check'])
  expect(snapshot.tasks[0]).toMatchObject({ enabled: true, history: [{ status: 'interrupted' }] })
  expect(snapshot.tasks[0]).not.toHaveProperty('pendingInterruption')
  await hosts.shift()!()
  expect((await (await open()).list()).interruptedTitles).toEqual([])
})

it('persists only the vault-relative report of a completed run, including a review with no changes', async () => {
  const vault = await import('node:fs/promises').then(fs => fs.realpath(home))
  const path = '工作/03-输出/工作文档整理/2026-12-24/批次一.md'
  mkdirSync(join(vault, '工作/03-输出/工作文档整理/2026-12-24'), { recursive: true })
  writeFileSync(join(vault, path), '# 修改前后对比')
  const report = { changed: false, resultDocument: path, private: 'must-not-persist' }
  configure(process.execPath, ['-e', 'console.log(' + JSON.stringify(JSON.stringify(report)) + ')', '--', '--vault', vault])
  const service = await open()
  const first = await run(service)
  expect(first).toMatchObject({ status: 'unchanged', resultDocument: { workspace: vault, path } })
  await hosts.shift()!()
  const snapshot = await (await open()).list()
  expect(snapshot.tasks[0]?.history[0]).toEqual(first)
  expect(JSON.stringify(snapshot)).not.toContain('must-not-persist')
})
