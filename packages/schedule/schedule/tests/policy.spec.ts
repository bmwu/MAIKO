import { expect, it, vi } from 'vitest'
import { notifyOutcome, type Notify } from '../src/policy.ts'
import type { TaskPolicy } from '../src/types.ts'

const policy: TaskPolicy = {
  reportChatId: 'oc_reports',
  alerts: { chatId: 'oc_ops', events: ['timeout', 'recovery'], repeat: false },
}

it('routes timeouts, recoveries and formal status to the selected destinations without duplicating script cards', async () => {
  const send = vi.fn<Notify>().mockResolvedValue(undefined)
  const timeout = { title: 'Review', problem: 'timeout' as const, detail: '30 s' }
  const state = await notifyOutcome({ policy }, timeout, send)
  await notifyOutcome({ policy, ...state }, timeout, send)
  expect(send).toHaveBeenCalledTimes(1)
  const result = await notifyOutcome({ policy, ...state }, { title: 'Review', detail: '', success: 'OK' }, send)
  expect(result.incident).toBeUndefined()
  expect(send.mock.calls.map(([chat]) => chat)).toEqual(['oc_ops', 'oc_ops', 'oc_reports'])
  await notifyOutcome({ policy: { ...policy, scriptReports: true } }, { title: 'Review', detail: '', success: 'OK' }, send)
  expect(send).toHaveBeenCalledTimes(3)
})

it('keeps the incident across a failed recovery and allows explicitly repeated alerts', async () => {
  const send = vi.fn<Notify>().mockResolvedValue(undefined)
  const state = { policy: { alerts: { ...policy.alerts!, repeat: true } }, incident: 'timeout:30 s' }
  await notifyOutcome(state, { title: 'Review', problem: 'timeout', detail: '30 s' }, send)
  expect(send).toHaveBeenCalledOnce()
  send.mockRejectedValueOnce(new Error('offline'))
  const recovery = await notifyOutcome(state, { title: 'Review', detail: '' }, send)
  expect(recovery).toMatchObject({ notificationFailed: true, incident: state.incident })
})

it('records a missing formal notification receipt separately from recovery', async () => {
  const send = vi.fn<Notify>().mockRejectedValue(new Error('no receipt'))
  const state = await notifyOutcome({ policy }, { title: 'Review', detail: '', success: 'OK' }, send)
  expect(state.notificationFailed).toBe(true)
  expect(state.incident).toBeUndefined()
  expect(send).toHaveBeenCalledWith('oc_reports', 'OK · Review')
})
