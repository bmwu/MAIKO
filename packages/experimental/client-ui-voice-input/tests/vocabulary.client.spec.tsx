// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { captureTerms, transcribeWithTerms, whisper } from '../src/client/vocabulary.ts'
import { VocabularyPanel } from '../src/client/VocabularyPanel.tsx'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('only the matching session contributes a document name and the active workspace basename, never its path', () => {
  const one = 'one' as SessionId, two = 'two' as SessionId
  const sessions = {
    binding: () => undefined,
    list: { getSnapshot: () => ({ byId: {
      one: { cwd: '/Users/private/MAIKO', title: '运营周报 dsphereAI' },
      two: { cwd: '/Users/private/default-workspace', title: 'https://private.test/sk-secret' },
    }, projectionsBySession: {} }) },
  }
  const sidebarRight = { mounted: { getSnapshot: () => one }, active: () => ({ kind: 'text', title: '2026-12-24-运营周报.md' }) }
  const ctx = { get: (name: string) => name === 'sessions' ? sessions : sidebarRight } as unknown as Context
  expect(captureTerms(ctx, one)).toEqual(['运营周报', 'MAIKO', 'dsphereAI'])
  expect(captureTerms(ctx, two)).toEqual([])
  expect(captureTerms({ get: () => undefined } as unknown as Context, one)).toEqual([])
})

it('sends only the captured terms and the current recording on the authenticated local endpoint with cancellation', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: 'OK' }))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  const request = { providerId: whisper, audioBase64: 'test', language: 'zh' }
  expect(await transcribeWithTerms(request, ['会议'], signal)).toEqual({ text: 'OK' })
  expect(fetch).toHaveBeenCalledWith('/api/maiko/voice', expect.objectContaining({
    signal, body: JSON.stringify({ action: 'transcribe', ...request, terms: ['会议'] }),
  }))
})

it('loads only on expansion, preserves edits after a conflict and lets the user save or clear both lists', async () => {
  const defaults = { hotwords: '', corrections: '', revision: 'one', dynamic: true }
  const changed = { hotwords: 'MAIKO', corrections: '上成一个 => 生成一个', revision: 'one', dynamic: false }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(defaults))
    .mockResolvedValueOnce(Response.json({ error: 'conflict' }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ ...changed, revision: 'two' }))
    .mockResolvedValueOnce(Response.json({ ...defaults, revision: 'three' }))
  vi.stubGlobal('fetch', fetch)
  render(<VocabularyPanel chinese />)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('热词与个人纠错词典'))
  fireEvent.click(await screen.findByRole('checkbox'))
  const [words, rules] = screen.getAllByRole('textbox')
  fireEvent.change(words!, { target: { value: changed.hotwords } })
  fireEvent.change(rules!, { target: { value: changed.corrections } })
  const save = screen.getByText('保存词典')
  fireEvent.click(save)
  expect((await screen.findByRole('alert')).textContent).toContain('另一端')
  expect(fetch.mock.calls[1]![1]!.body).toEqual(JSON.stringify({ action: 'save', settings: changed }))
  expect((words as HTMLTextAreaElement).value).toBe('MAIKO')
  fireEvent.click(save)
  await screen.findByText('已保存')
  for (const box of [words, rules]) fireEvent.change(box!, { target: { value: '' } })
  fireEvent.click(save)
  await waitFor(() => { expect(fetch).toHaveBeenCalledTimes(4) })
  expect(fetch.mock.calls[3]![1]!.body).toBe(JSON.stringify({ action: 'save', settings: { ...defaults, dynamic: false, revision: 'two' } }))
})

it('recovers from network and unknown host errors by reloading the dictionary', async () => {
  const fetch = vi.fn().mockRejectedValueOnce('offline')
    .mockResolvedValueOnce(Response.json({}, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ hotwords: 'MAIKO', corrections: '', revision: '', dynamic: true }))
  vi.stubGlobal('fetch', fetch)
  render(<VocabularyPanel chinese={false} />)
  const toggle = screen.getByText('Hotwords and personal corrections')
  fireEvent.click(toggle)
  expect((await screen.findByRole('alert')).textContent).toContain('Cannot access')
  fireEvent.click(screen.getByText('Reload'))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByText('Reload'))
  await screen.findByDisplayValue('MAIKO')
  fireEvent.click(toggle)
  await waitFor(() => { expect(toggle.closest('details')!.open).toBe(false) })
  fireEvent.click(toggle)
  await screen.findByRole('checkbox')
  expect(fetch).toHaveBeenCalledTimes(3)
})
