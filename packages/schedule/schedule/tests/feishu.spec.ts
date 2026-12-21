/** Isolated Feishu tests. No real Keychain or network access. */
import { afterEach, expect, it, vi } from 'vitest'
import { notifyFeishu } from '../src/policy.ts'

const { read, secret, stat, close } = vi.hoisted(() => ({
  read: vi.fn(), secret: vi.fn(), stat: vi.fn(), close: vi.fn(),
}))
vi.mock('node:fs/promises', () => ({
  open: () => ({ readFile: read, stat, close }),
}))
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: secret }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

function setup() {
  vi.stubEnv('MAIKO_SCRIPT_DESKTOP', '1')
  read.mockResolvedValue(JSON.stringify({ app_id: 'cli_mock', service: 'maiko-automations.license.feishu' }))
  stat.mockResolvedValue({ uid: process.getuid?.(), mode: 0o600, size: 160, isFile: () => true })
  secret.mockResolvedValue({ stdout: 'fixture' })
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  request.mockResolvedValueOnce(Response.json({ code: 0, tenant_access_token: 'fixture' }))
  return request
}

it('requires a bound bot and a real Feishu message receipt for the selected chat', async () => {
  const request = setup()
  request.mockResolvedValueOnce(Response.json({ code: 0, bot: { app_name: 'MAIKO总助' } }))
  request.mockResolvedValueOnce(Response.json({ code: 0, data: { message_id: 'fixture' } }))
  await notifyFeishu('oc_report', 'Weekly')
  expect(request).toHaveBeenCalledTimes(3)
  expect(request.mock.calls[2]?.[1]?.redirect).toBe('error')
  expect(request.mock.calls[2]?.[1]?.body).toContain('"receive_id":"oc_report"')
  expect(close).toHaveBeenCalledOnce()
})

it('rejects missing receipts without retrying the business task', async () => {
  const request = setup()
  request.mockResolvedValueOnce(Response.json({ code: 0, bot: { app_name: 'MAIKO总助' } }))
  request.mockResolvedValueOnce(Response.json({ code: 0, data: {} }))
  await expect(notifyFeishu('oc_report', 'Weekly')).rejects.toThrow()
})

it('rejects unsafe bindings, non-desktop use and invalid IDs before reading the Keychain', async () => {
  const request = setup()
  stat.mockResolvedValue({ uid: process.getuid?.(), mode: 0o644, isFile: () => true })
  await expect(notifyFeishu('oc_chat', 'Review')).rejects.toThrow('Invalid binding')
  await expect(notifyFeishu('bad', 'Review')).rejects.toThrow()
  vi.stubEnv('MAIKO_SCRIPT_DESKTOP', undefined)
  await expect(notifyFeishu('oc_chat', 'Review')).rejects.toThrow('Desktop required')
  expect(secret).not.toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
})

it('never posts to another bot or after a failed API request', async () => {
  const request = setup()
  request.mockResolvedValueOnce(Response.json({ code: 0, bot: { app_name: 'other' } }))
  await expect(notifyFeishu('oc_chat', 'Review')).rejects.toThrow()
  request.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(notifyFeishu('oc_chat', 'Review')).rejects.toThrow('Feishu unavailable')
  expect(request).toHaveBeenCalledTimes(3)
})
