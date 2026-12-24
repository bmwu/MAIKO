// @vitest-environment jsdom
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { preset } from '../src/scope.ts'
import { expect, onTestFinished, vi } from 'vitest'

usePinnedBrowserLanguages('en-US')
const it = createClientTest({ roster: webApp.without(['@deepseek-ai/dsh-client-ui-settings-models']) }, { mount: true })

it('opens document sync from the settings navigation and binds changes to the selected workspace only', async ({ start }) => {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value() {} })
  onTestFinished(() => {
    if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    else Object.defineProperty(Element.prototype, 'scrollIntoView', descriptor)
    vi.unstubAllGlobals()
  })
  await start()
  const calls: Record<string, unknown>[] = []
  const rows = ['A', 'B'].map(id => ({ id, path: '/' + id, title: id, rules: preset(), enabled: false, minutes: 5, remote: '', conflicts: [] }))
  let reply: () => Response | Promise<Response> = () => Response.json(rows)
  const original = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url !== '/api/maiko.document-sync') return original(url, init)
    if (typeof init.body !== 'string') throw new Error('expected JSON')
    const body = JSON.parse(init.body) as Record<string, unknown>
    if (body.action === 'tree') {
      if (body.path === '错误') return new Response(null, { status: 400 })
      if (body.path === '工作') return Response.json([{ path: '工作/手册.md', folder: false }])
      return Response.json(body.path ? [] : [{ path: '工作', folder: true }, { path: '错误', folder: true }, { path: '空', folder: true }, { path: 'CLAUDE.md', folder: false }])
    }
    calls.push(body)
    return reply()
  })
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
  // Neither a slow response nor an abort from a previous page can replace current state.
  for (const status of [200, 403]) {
    const held = Promise.withResolvers<Response>()
    reply = () => held.promise
    fireEvent.click(screen.getByRole('button', { name: 'Document sync' }))
    fireEvent.click(screen.getByRole('button', { name: 'General' }))
    held.resolve(Response.json(rows, { status }))
  }
  reply = () => new Response(null, { status: 403 })
  fireEvent.click(screen.getByRole('button', { name: 'Document sync' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Check the repository')
  fireEvent.click(screen.getByRole('button', { name: 'General' }))
  reply = () => Response.json(rows)
  fireEvent.click(screen.getByRole('button', { name: 'Document sync' }))
  const input = await screen.findByLabelText('Remote Git repository')
  fireEvent.change(input, { target: { value: 'git@example.org:team/one.git' } })
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name })
  await screen.findByRole('button', { name: '工作' })
  click('工作')
  fireEvent.click(await screen.findByRole('checkbox', { name: '工作/手册.md' }))
  expect(box('工作').indeterminate).toBe(true)
  click('Clear selection')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save and enable' }).disabled).toBe(true)
  click('Documents and preferences')
  expect(box('CLAUDE.md').checked).toBe(true)
  click('Documents only')
  expect(box('CLAUDE.md').checked).toBe(false)
  click('错误')
  await screen.findByRole('alert')
  click('错误')
  click('空')
  await screen.findByText(/No local items/)
  reply = () => new Response(null, { status: 400 })
  click('Browse remote')
  await screen.findByRole('alert')
  reply = () => Response.json([])
  click('Browse remote')
  await screen.findByText('No remote documents yet.')
  reply = () => Response.json(['工作/手册.md', '远端/新.md'])
  click('Browse remote')
  fireEvent.click(await screen.findByRole('button', { name: '远端' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: '远端/新.md' }))
  reply = () => Response.json(rows)
  click('Save without syncing')
  await waitFor(() => { expect(calls.at(-1)).toMatchObject({ action: 'configure', rules: { '远端/新.md': true } }) })
  await waitFor(() => { expect((input as HTMLInputElement).disabled).toBe(false) })
  fireEvent.change(screen.getByRole('combobox', { name: /Workspace/ }), { target: { value: 'B' } })
  const remote = screen.getByLabelText('Remote Git repository') as HTMLInputElement
  expect(remote.value).toBe('')
  fireEvent.change(remote, { target: { value: 'git@example.org:team/two.git' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save and enable' }))
  await waitFor(() => { expect(calls.at(-1)).toMatchObject({ action: 'save', id: 'B', remote: 'git@example.org:team/two.git', minutes: 5 }) })
  await waitFor(() => { expect((remote).disabled).toBe(false) })
  const interval = screen.getByLabelText('Sync interval')
  fireEvent.change(interval, { target: { value: '15' } })
  const enabled = { ...rows[1], enabled: true, minutes: 15, remote: remote.value, last: Date.now(), uploaded: 1, downloaded: 0 }
  reply = () => {
    reply = () => Response.json([rows[0], enabled])
    return Response.json([rows[0], { ...enabled, running: true }])
  }
  fireEvent.click(screen.getByRole('button', { name: 'Save and enable' }))
  const sync = await screen.findByRole('button', { name: 'Sync now' })
  expect(calls.findLast(c => c.action === 'save')).toMatchObject({ minutes: 15 })
  await waitFor(() => { expect((sync as HTMLButtonElement).disabled).toBe(false) })
  const interrupted = Promise.withResolvers<Response>()
  reply = () => interrupted.promise
  fireEvent.click(sync)
  interrupted.reject()
  expect((await screen.findByRole('alert')).textContent).toContain('Check the repository')
  reply = () => new Response(null, { status: 409 })
  fireEvent.click(sync)
  expect((await screen.findByRole('alert')).textContent).toContain('Sync in progress')
  reply = () => new Response(null, { status: 400 })
  fireEvent.click(sync)
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('Check the repository') })
  const id = 'a'.repeat(64)
  reply = () => Response.json([{ ...enabled, conflicts: [{ id, path: '工作/报告.md', local: true, remote: false }] }])
  fireEvent.click(sync)
  const resolve = await screen.findByRole('button', { name: 'Apply choices and sync' }) as HTMLButtonElement
  expect(resolve.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Use remote (delete)' }))
  expect(resolve.disabled).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Use local' }))
  reply = () => Response.json([{ ...enabled, error: 'auth' }])
  fireEvent.click(resolve)
  expect((await screen.findByRole('alert')).textContent).toContain('Git credentials')
  expect(calls.at(-1)).toMatchObject({ action: 'run', choices: { [id]: 'local' } })
  reply = () => Response.json([])
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  await screen.findByText('Add a local workspace first.')
  expect(calls.at(-1)).toMatchObject({ action: 'pause' })
}, 60000)
