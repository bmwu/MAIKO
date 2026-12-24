/** No network, local account or CLI is used by these provider fixtures. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { claudeSettings, locate } from '../src/cli-chat.ts'
import { ModelQuotaReader } from '../src/model-quota.ts'

vi.mock('../src/cli-chat.ts', () => ({ claudeSettings: vi.fn(), locate: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.resetAllMocks()
})

const claude = 'maiko-claude'
const codex = 'maiko-codex'
const plan = { model_name: 'general', current_interval_remaining_percent: 40, end_time: 1234567890000 }
const route = (token: string, base = 'https://api.minimaxi.com/anthropic') => {
  vi.mocked(claudeSettings).mockResolvedValue({ env: { ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_BASE_URL: base } })
}
function reader(subprocess?: unknown) {
  return new ModelQuotaReader({ get: () => subprocess } as unknown as Context)
}

it('shares one MiniMax plan per active account and rechecks after five minutes or a CC Switch change', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn().mockImplementation(async () => Response.json({
    model_remains: [{ model_name: 'video' }, { ...plan, current_weekly_status: 1, current_weekly_remaining_percent: 82 }],
  }))
  vi.stubGlobal('fetch', fetcher)
  route('first')
  const quota = reader()
  const windows = [{ minutes: 300, usedPercent: 60, resetsAt: plan.end_time }, { minutes: 10080, usedPercent: 18, resetsAt: null }]
  await expect(Promise.all([quota.read(claude, 'Auto'), quota.read(claude, 'M3')])).resolves.toEqual([windows, windows])
  expect(fetcher).toHaveBeenCalledOnce()
  expect(fetcher).toHaveBeenCalledWith('https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains',
    expect.objectContaining({ redirect: 'error' }))
  vi.advanceTimersByTime(300_000)
  await quota.read(claude, 'M3')
  expect(fetcher).toHaveBeenCalledTimes(2)
  route('second')
  await quota.read(claude, 'M3')
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('omits an inactive weekly tier and never forwards credentials to a custom gateway', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ model_remains: [
    { ...plan, current_weekly_status: 3, current_weekly_remaining_percent: 100 },
  ] }))
  vi.stubGlobal('fetch', fetcher)
  const quota = reader()
  route('test', 'https://api.minimaxi.com.example.org')
  expect(await quota.read(claude, 'default')).toEqual([])
  vi.mocked(claudeSettings).mockResolvedValue({})
  expect(await quota.read(claude, 'default')).toEqual([])
  expect(await quota.read('other', 'default')).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  vi.mocked(claudeSettings).mockResolvedValue({ env: { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: 'https://api.minimax.io' } })
  expect(await quota.read(claude, 'default')).toEqual([{ minutes: 300, usedPercent: 60, resetsAt: plan.end_time }])
})

it('aborts the lookup at ten seconds and redacts failures without reporting zero usage', async () => {
  vi.useFakeTimers()
  route('test')
  const fetcher = vi.fn().mockImplementationOnce((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => { reject(new Error('private details')) })
  })).mockResolvedValueOnce(new Response('private details', { status: 403 }))
  vi.stubGlobal('fetch', fetcher)
  const quota = reader()
  const pending = quota.read(claude, 'M3')
  await vi.advanceTimersByTimeAsync(9999)
  expect((fetcher.mock.calls[0]![1] as RequestInit).signal!.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect((fetcher.mock.calls[0]![1] as RequestInit).signal!.aborted).toBe(true)
  await expect(pending).resolves.toBeNull()
  await expect(quota.read(claude, 'M3')).resolves.toBeNull()
})

it.each([{}, { base_resp: { status_code: 99 } }, { model_remains: [] }, { model_remains: [null, { model_name: 'general' }] }])(
  'rejects missing or invalid MiniMax usage %#', async (body) => {
    route('test')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body)))
    await expect(reader().read(claude, 'default')).resolves.toBeNull()
  },
)

it('selects the Codex model bucket without submitting a prompt or starting a thread', async () => {
  vi.stubEnv('CODEX_HOME', '/nonexistent-maiko-test')
  vi.mocked(locate).mockResolvedValue('/fake/codex')
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const terminate = vi.fn()
  const packets: string[] = []
  stdin.on('data', (line: Buffer) => { packets.push((JSON.parse(line.toString()) as { method: string }).method) })
  const result = { rateLimitsByLimitId: {
    codex: { primary: { usedPercent: 7, windowDurationMins: 300, resetsAt: 1234 } },
    special: { normalModelSlug: 'mini', secondary: { usedPercent: 92, windowDurationMins: 10080 } },
  } }
  for (const frame of [{ method: 'notice' }, { id: 1, result: {} }, { id: 2, result }]) stdout.write(JSON.stringify(frame) + '\n')
  stdout.end()
  const quota = reader({ spawn: () => ({ stdin, stdout, terminate, done: Promise.resolve() }) })
  expect(await quota.read(codex, 'mini')).toEqual([{ minutes: 10080, usedPercent: 92, resetsAt: null }])
  expect(await quota.read(codex, 'other')).toEqual([{ minutes: 300, usedPercent: 7, resetsAt: 1234000 }])
  expect(packets).toEqual(['initialize', 'initialized', 'account/rateLimits/read'])
  expect(terminate).toHaveBeenCalledOnce()
})

it('returns no invented quota when Codex is unavailable or its CLI returns no windows', async () => {
  expect(await reader().read(codex, 'default')).toEqual([])
  vi.mocked(locate).mockResolvedValue('/fake/codex')
  vi.stubEnv('CODEX_HOME', import.meta.dirname)
  for (const frame of [{ id: 2, result: {} }, { id: 2, error: { message: 'private' } }]) {
    const stdout = new PassThrough()
    stdout.end(JSON.stringify(frame) + '\n')
    const quota = reader({ spawn: () => ({ stdin: new PassThrough(), stdout, terminate: vi.fn(), done: Promise.resolve() }) })
    expect(await quota.read(codex, 'default')).toBeNull()
  }
})

it('ignores late failures for an old account and keeps the current account cached', async () => {
  const quota = reader()
  vi.mocked(claudeSettings).mockRejectedValueOnce(new Error('unavailable'))
  expect(await quota.read(claude, 'default')).toBeNull()
  const first = Promise.withResolvers<Response>()
  const fetcher = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(Response.json({ model_remains: [plan] }))
  vi.stubGlobal('fetch', fetcher)
  route('old')
  const old = quota.read(claude, 'default')
  await vi.waitFor(() => { expect(fetcher).toHaveBeenCalledOnce() })
  route('new')
  const current = await quota.read(claude, 'default')
  first.reject(new Error('old account unavailable'))
  expect(await old).toBeNull()
  expect(await quota.read(claude, 'default')).toEqual(current)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('uses only file metadata to key the Codex home, including the platform default', async () => {
  const home = await mkdtemp(join(tmpdir(), 'quota-fixture-'))
  try {
    vi.mocked(locate).mockResolvedValue('/fake/codex')
    const spawn = vi.fn(() => { throw new Error('test CLI unavailable') })
    const quota = reader({ spawn })
    vi.stubEnv('CODEX_HOME', home)
    await writeFile(join(home, 'auth.json'), '{}')
    expect(await quota.read(codex, 'default')).toBeNull()
    vi.stubEnv('CODEX_HOME', undefined)
    vi.stubEnv('HOME', home)
    expect(await quota.read(codex, 'default')).toBeNull()
    expect(spawn).toHaveBeenCalledTimes(2)
  } finally { await rm(home, { recursive: true }) }
})

it('uses one confirmed Grok Build usage command for two monthly pools, putting the active one first', async () => {
  vi.mocked(locate).mockResolvedValue('/bin/cursor-agent')
  const output = new PassThrough()
  const terminate = vi.fn(async () => { output.end() })
  const writes: string[] = []
  const write = async (key: string) => {
    writes.push(key)
    if (key === 'e') output.write('/usage Show plan and on-demand usage')
    if (key === '\r') {
      output.write('Loading usage data')
      setImmediate(() => { output.write('Pro Resets Jan 9\r\nIncluded 10% used\r\nAuto ▐░░ 2% used\r\nAPI ▐░░ 28% used') })
    }
  }
  const spawnTerminal = vi.fn(async () => {
    output.write('\x1b[6nPlan, search, build')
    return { output, terminate, write, done: Promise.resolve() }
  })
  const quota = new ModelQuotaReader({ get: () => ({ spawnTerminal }) } as unknown as Context)
  const [own, other] = await Promise.all([quota.read('maiko-grok', 'composer-2.5'), quota.read('maiko-grok', 'gpt-5.6-sol-high')])
  expect(own).toMatchObject([{ label: 'Grok Models', usedPercent: 2 },
    { label: 'Other Models', usedPercent: 28 }])
  expect(own?.[0]?.resetDay).toMatch(/-01-09$/)
  expect(other).toEqual([...(own ?? [])].reverse())
  expect(writes.join('')).toBe('\x1b[1;1R/usage\r')
  expect(spawnTerminal).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
})

it('allows a five-second Grok startup and an eight-second usage query to complete for both consumers', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.mocked(locate).mockResolvedValue('/bin/cursor-agent')
  const output = new PassThrough()
  const started = Promise.withResolvers<undefined>()
  const confirmed = Promise.withResolvers<undefined>()
  const write = async (key: string) => {
    if (key === 'e') output.write('/usage Show plan and on-demand usage')
    if (key === '\r') confirmed.resolve(undefined)
  }
  const spawnTerminal = vi.fn(async () => {
    started.resolve(undefined)
    return { output, write, terminate: async () => { output.end() }, done: Promise.resolve() }
  })
  const quota = reader({ spawnTerminal })
  const both = Promise.all([quota.read('maiko-grok', 'auto'), quota.read('maiko-grok', 'kimi-k3-high')])
  await started.promise
  await vi.advanceTimersByTimeAsync(5000)
  output.write('Plan, search, build')
  await confirmed.promise
  await vi.advanceTimersByTimeAsync(8000)
  output.end('Pro Resets Jan 9\r\nAuto 2% used\r\nAPI 0% used')
  const [own, other] = await both
  expect(own?.[0]?.usedPercent).toBe(2)
  expect(other?.[0]?.usedPercent).toBe(0)
  expect(spawnTerminal).toHaveBeenCalledOnce()
})

it('stops a stalled Grok startup after ten seconds without typing a command', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.mocked(locate).mockResolvedValue('/bin/cursor-agent')
  const output = new PassThrough()
  const started = Promise.withResolvers<undefined>()
  const write = vi.fn()
  const terminate = vi.fn(async () => { output.end() })
  const spawnTerminal = async () => {
    started.resolve(undefined)
    return { output, write, terminate, done: Promise.resolve() }
  }
  const response = reader({ spawnTerminal }).read('maiko-grok', 'auto')
  await started.promise
  await vi.advanceTimersByTimeAsync(9999)
  expect(terminate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await expect(response).resolves.toBeNull()
  expect(terminate).toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

it('never submits text as a model request when the Grok CLI asks for login', async () => {
  vi.mocked(locate).mockResolvedValue('/bin/cursor-agent')
  const output = new PassThrough()
  output.end('Please log in')
  const write = vi.fn()
  const spawnTerminal = async () => ({ output, write, terminate: vi.fn(), done: Promise.resolve() })
  const quota = new ModelQuotaReader({ get: () => ({ spawnTerminal }) } as unknown as Context)
  await expect(quota.read('maiko-grok', 'auto')).resolves.toBeNull()
  expect(write).not.toHaveBeenCalled()
})

it('rejects missing panels, impossible reset days and invalid percentages instead of guessing a quota', async () => {
  const { grokWindows } = await import('../src/grok-usage.ts')
  const now = new Date('2026-02-20T04:00:00Z')
  for (const panel of ['loading', 'Resets Feb 30', 'Resets Dec 31 Auto 199% used', 'Resets Dec 31 Auto 1% used']) {
    expect(grokWindows(panel, now)).toBeNull()
  }
  expect(grokWindows('Resets Mar 1 Auto 5% used API 87% used', now)?.[0]?.resetDay).toBe('2026-03-01')
  expect(grokWindows('Resets Jan 1 Auto 5% used API 87% used', now)?.[0]?.resetDay).toBe('2027-01-01')
})

it('stops the Grok usage terminal on cancellation and tolerates a failed terminal transport', async () => {
  const { readGrokUsage } = await import('../src/grok-usage.ts')
  const controller = new AbortController()
  const output = new PassThrough()
  const terminate = vi.fn(async () => { output.end() }).mockRejectedValueOnce(new Error('closed'))
  const spawnTerminal = async () => {
    setImmediate(() => { controller.abort() })
    output.write('Connecting')
    return { output, terminate, done: Promise.reject(new Error('gone')) }
  }
  await expect(readGrokUsage({ spawnTerminal } as never, '/bin/fixture', controller.signal)).rejects.toThrow()
  expect(terminate).toHaveBeenCalled()
})
