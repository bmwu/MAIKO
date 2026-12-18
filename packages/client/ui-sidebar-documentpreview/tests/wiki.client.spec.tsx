// @vitest-environment jsdom
/** Exercise both Markdown modes, the session-bound file resolver and guarded asynchronous navigation. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { MarkdownBody, type MarkdownBodyProps } from '../src/client/markdown/MarkdownBody.tsx'
import { en } from '../src/client/markdown/locales.ts'
import { wikiFiles } from '../src/client/markdown/wiki-files.ts'
import { wikiHeadings, wikiPath, wikiTarget } from '../src/client/markdown/wiki.ts'
import { hostFileOf } from '../src/client/rpc.ts'

const address = 'dsh-resource://file/session/wiki//vault/src/Start.md'
const file = hostFileOf(address)
const signal = new AbortController().signal
const ok = (value: unknown) => ({ ok: true, value })
const fail = (code: string) => ({ ok: false, error: { code } })
const note = (path: string) => ({ type: 'file', path })
const hits = (...paths: string[]) => ok({ matches: paths.map(note), incomplete: false, truncated: false })
const encoded = (text: string) => ok({ data: new TextEncoder().encode(text), offset: 0, eof: true })
const scroll = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  scroll.mockClear()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

function backend() {
  const search = vi.fn().mockResolvedValue(hits('src/Alpha.md'))
  const stat = vi.fn().mockResolvedValue(ok({ absolutePath: '/vault/src/Alpha.md' }))
  const createText = vi.fn().mockResolvedValue(ok({ absolutePath: '/vault/New.md' }))
  const readBytes = vi.fn().mockResolvedValue(encoded('# Intro\n\n## Details'))
  const list = vi.fn().mockResolvedValue(ok({ path: 'src' }))
  return { search, stat, createText, readBytes, list, wiki: wikiFiles({ search, stat, createText, readBytes, list }) }
}

function mount(text: string, mode = 'edit', heading?: string) {
  const api = backend()
  const openResource = vi.fn()
  const update = vi.fn()
  const props = {
    wiki: api.wiki, resourceAddress: address, t: makeTranslate(en), scrollportRef: vi.fn(),
    fileDrag: { prepare: vi.fn(), reportFailure: vi.fn() },
    useResource: () => ({ status: 'loading', value: undefined }),
    useStore: (select: (state: { layout: string }) => string) => select({ layout: 'centered' }),
    useTabInfo: () => ({ tab: { actions: { openResource }, visible: true, signal, navigation: { revision: 1, params: { heading } } } }),
    content: { kind: 'text', text, pages: [], eof: true },
    editor: { phase: 'ready', text, mode, update },
  } as unknown as MarkdownBodyProps
  const ui = render(<MarkdownBody {...props} />)
  const cm = EditorView.findFromDOM(ui.container.querySelector<HTMLElement>('.cm-editor')!)!
  const surface = ui.container.querySelector(mode === 'read' ? '[data-document-markdown]' : '[data-document-markdown-editor]')!
  const link = (raw: string) => surface.querySelector<HTMLElement>('[data-wiki-link="' + raw + '"]')!
  return { ...api, ...ui, props, surface, openResource, update, link, cm }
}

const advance = async (ms = 10) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const click = async (el: Element) => {
  fireEvent.mouseDown(el)
  fireEvent.click(el)
  await advance()
}

it('accepts aliases, table escapes and heading-only links without parsing embeds, blocks or invalid paths', () => {
  expect(wikiTarget('dir/Note.md#Topic')).toEqual({ path: 'dir/Note.md', heading: 'Topic', label: 'Note › Topic' })
  expect(wikiTarget('dir/Note\\|Alias')?.label).toBe('Alias')
  expect(wikiTarget('#Topic')?.label).toBe('Topic')
  for (const raw of ['', '  ', 'Bad\nname', 'a[b', 'note#^id']) expect(wikiTarget(raw)).toBeUndefined()
  for (const path of ['', '../A', 'a/../../b', '/private/file', 'a//b', '.hidden/a', 'x/', 'x/..', 'C:\\x', 'https://x']) {
    expect(wikiPath(path, '')).toBeUndefined()
  }
  expect(wikiPath('a/./b', '')).toBe('a/b.md')
  expect(wikiPath('../B.markdown', 'folder')).toBe('B.markdown')
  expect(wikiHeadings('---\r\n# Skip\r\n---\r\n# Title ##\r\n\r\nSub\r\n---\r\n\r\n~~~\n# Code\n~~~\n\n# '))
    .toEqual([{ name: 'Title', offset: 15 }, { name: 'Sub', offset: 27 }])
})

it('confines relative paths, checks exact filenames and never creates after an incomplete search', async () => {
  const api = backend()
  const { wiki } = api
  api.search.mockResolvedValueOnce(ok({ matches: [note('X/Alpha.md'), note('Alpha.md'), note('A.markdown'),
    note('Alpha.pdf'), { type: 'directory', path: 'Alpha.md' }], incomplete: true }))
  expect(await wiki.resolve(file, 'Alpha.md', signal)).toEqual({ paths: ['X/Alpha.md', 'Alpha.md'], partial: true, path: 'Alpha.md' })
  await wiki.resolve(file, './Alpha', signal)
  expect(api.stat).toHaveBeenCalledWith('wiki', 'src/Alpha.md', signal)
  await wiki.resolve({ ...file, path: 'Start.md' }, './A', signal)
  expect(api.stat).toHaveBeenCalledWith('wiki', 'A.md', signal)
  api.stat.mockResolvedValueOnce(fail('workspace-file/not-found'))
  expect(await wiki.resolve(file, 'folder/New', signal)).toEqual({ paths: [], partial: false, path: 'folder/New.md' })
  await expect(wiki.resolve(file, '../../Outside', signal)).rejects.toThrow()
  api.search.mockResolvedValueOnce(fail('timeout'))
  api.stat.mockResolvedValue(fail('forbidden'))
  api.list.mockResolvedValueOnce(fail('forbidden'))
  api.readBytes.mockResolvedValueOnce(fail('denied')).mockResolvedValueOnce(ok({ eof: false }))
  for (const operation of [() => wiki.resolve(file, 'Alpha', signal), () => wiki.resolve(file, 'x/Alpha', signal),
    () => wiki.resolve(file, '../Alpha', signal), () => wiki.open(file, 'Alpha.md', false, signal),
    () => wiki.read(file, 'Alpha.md', signal), () => wiki.read(file, 'Alpha.md', signal)]) await expect(operation()).rejects.toBeDefined()
  expect(api.createText).not.toHaveBeenCalled()
})

it.each(['read', 'edit'])('renders aliases only in prose and opens the addressed session in %s mode', async (mode) => {
  const h = mount('[[Alpha#Details|Go]] [[#Intro]] [[Alpha#^id]] ![[Image]]\n\n~\\~\n\n~~~\n[[Code]]\n~~~\n\n' +
    '| A | B |\n|---|---|\n| [[Alpha\\|Alias]] | text |', mode)
  expect(h.surface.querySelectorAll('[data-wiki-link]')).toHaveLength(3)
  const link = h.link('Alpha#Details|Go')
  expect(link.textContent).toBe('Go')
  await click(link)
  expect(h.openResource).toHaveBeenCalledWith('dsh-resource://file/session/wiki//vault/src/Alpha.md',
    { revealIfOpened: true, params: { heading: 'Details' } })
  await click(h.link('#Intro'))
  expect(h.openResource).toHaveBeenLastCalledWith(address, { revealIfOpened: true, params: { heading: 'Intro' } })
  expect(h.update).not.toHaveBeenCalled()
})

it('reveals raw syntax at the caret and never displays widgets in source mode', () => {
  const h = mount('a [[Alpha]]')
  act(() => { h.cm.dispatch({ selection: { anchor: 5 } }) })
  expect(h.cm.contentDOM.textContent).toContain('[[Alpha]]')
  act(() => { h.cm.dispatch({ selection: { anchor: 0 } }) })
  expect(h.link('Alpha').textContent).toBe('Alpha')
  h.unmount()
  expect(mount('[[Alpha]]', 'source').link('Alpha')).toBeNull()
})

it('asks before creating a note and refuses a failed or truncated lookup', async () => {
  const h = mount('[[New]]')
  h.search.mockResolvedValueOnce(ok({ matches: [], truncated: true })).mockResolvedValueOnce(fail('unavailable')).mockResolvedValueOnce(hits())
  await click(h.link('New'))
  expect(screen.getByRole('listbox').textContent).toContain('Incomplete')
  fireEvent.keyDown(document, { key: 'Escape' })
  await click(h.link('New'))
  expect(screen.getByRole('listbox').textContent).toContain('Could not')
  fireEvent.pointerDown(document.body)
  await click(h.link('New'))
  expect(h.createText).not.toHaveBeenCalled()
  await click(screen.getByRole('option'))
  expect(h.createText).toHaveBeenCalledWith('wiki', 'New.md', { text: '' }, expect.any(AbortSignal))
  expect(h.openResource).toHaveBeenCalledOnce()
})

it('lets the user choose a duplicate path and cancels stale navigation on unmount', async () => {
  const h = mount('[[Alpha]]')
  h.search.mockResolvedValueOnce(hits('Alpha.md', 'src/Alpha.md'))
  await click(h.link('Alpha'))
  fireEvent.keyDown(h.cm.contentDOM, { key: 'ArrowUp' })
  fireEvent.keyDown(h.cm.contentDOM, { key: 'Enter' })
  await advance()
  expect(h.stat).toHaveBeenCalledWith('wiki', 'src/Alpha.md', expect.any(AbortSignal))
  const pending = Promise.withResolvers<unknown>()
  h.search.mockReturnValueOnce(pending.promise)
  await click(h.link('Alpha'))
  h.unmount()
  pending.resolve(hits('later/Alpha.md'))
  await advance()
  expect(h.openResource).toHaveBeenCalledOnce()
})

it.each(['edit', 'read'])('locates a heading in the live draft in %s mode and reports missing headings', (mode) => {
  const h = mount('# One\n\n## Two', mode, 'two')
  if (mode === 'edit') expect(h.cm.state.selection.main.head).toBe(7)
  else expect(scroll).toHaveBeenCalledWith({ block: 'center' })
  h.unmount()
  mount('# One', mode, 'Two')
  expect(screen.getByRole('listbox').textContent).toContain('Heading not found')
})


async function typeAtEnd(cm: EditorView, insert: string) {
  act(() => {
    cm.focus()
    const from = cm.state.doc.length
    cm.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.type' })
  })
  await advance(180)
}

it('completes a qualified Markdown path, ranks by name, and dismisses suggestions without changing the draft', async () => {
  const h = mount('Draft ')
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue({ left: 180, top: 700, bottom: 720, right: 181 })
  h.search.mockResolvedValueOnce(hits('src/Other.md', 'src/Alpha.md'))
  await typeAtEnd(h.cm, '[[A')
  expect(screen.getAllByRole('option')[0]?.textContent).toContain('Alpha')
  fireEvent.keyDown(h.cm.contentDOM, { key: 'ArrowDown' })
  fireEvent.keyDown(h.cm.contentDOM, { key: 'Enter' })
  await advance()
  expect(h.cm.state.doc.toString()).toBe('Draft [[src/Other]]')
  await typeAtEnd(h.cm, ' [[')
  expect(h.search).toHaveBeenLastCalledWith('wiki', expect.objectContaining({ query: '.md' }), expect.any(AbortSignal))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  h.search.mockResolvedValueOnce(hits())
  await typeAtEnd(h.cm, 'Z')
  expect(screen.getByRole('listbox').textContent).toBe('No matches')
  fireEvent.keyDown(h.cm.contentDOM, { key: 'Escape' })
})

it('completes same-document and cross-document headings, preserving the path', async () => {
  const h = mount('# Start\n\n')
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue(null)
  await typeAtEnd(h.cm, '[[#St')
  await click(screen.getByRole('option', { name: 'Start' }))
  expect(h.cm.state.doc.toString()).toContain('[[#Start]]')
  await typeAtEnd(h.cm, ' [[Alpha#De')
  await click(screen.getByRole('option', { name: 'Details' }))
  expect(h.cm.state.doc.toString()).toContain('[[src/Alpha#Details]]')
  await typeAtEnd(h.cm, ' [[src/Alpha#X')
  expect(screen.getByRole('listbox').textContent).toBe('No matches')
  await typeAtEnd(h.cm, ']] [[src/Alpha#')
  fireEvent.keyDown(h.cm.contentDOM, { key: 'Enter' })
  expect(h.cm.state.doc.toString()).toContain('[[src/Alpha#Intro]]')
})

it('never queries for a fenced example, an embed or a block reference', async () => {
  const h = mount('~~~\n')
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue(null)
  await typeAtEnd(h.cm, '[[Alpha')
  await typeAtEnd(h.cm, ']]\n~~~\n![[image')
  await typeAtEnd(h.cm, ']] [[file#^')
  expect(h.search).not.toHaveBeenCalled()
  expect(screen.queryByRole('listbox')).toBeNull()
})


it('does not apply a stale completion after a synchronized file change or a newer editor transaction', async () => {
  const h = mount('Draft ]]')
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue(null)
  act(() => {
    h.cm.focus()
    h.cm.dispatch({ changes: { from: 6, insert: '[[A' }, selection: { anchor: 9 } })
    h.cm.dispatch({ changes: { from: 9, insert: 'l' }, selection: { anchor: 10 } })
  })
  await advance(180)
  expect(h.search).toHaveBeenCalledOnce()
  fireEvent.pointerDown(screen.getByRole('option'))
  fireEvent.keyDown(document, { key: 'Shift' })
  h.rerender(<MarkdownBody {...h.props} editor={{ ...h.props.editor!, text: 'Modified externally' }} />)
  await click(screen.getByRole('option'))
  expect(h.cm.state.doc.toString()).toBe('Modified externally')
})

it('replaces the existing brackets once and leaves a stable absolute document path', async () => {
  const h = mount('Draft ]]')
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue(null)
  act(() => {
    h.cm.focus()
    h.cm.dispatch({ changes: { from: 6, insert: '[[A' }, selection: { anchor: 9 } })
  })
  await advance(180)
  await click(screen.getByRole('option'))
  expect(h.cm.state.doc.toString()).toBe('Draft [[src/Alpha]]')
})

it.each(['search', 'readBytes', 'stat', 'rejection'])('discards late %s results after leaving the document', async (operation) => {
  const h = mount('[[Alpha]]\n\nDraft ')
  const pending = Promise.withResolvers<unknown>()
  vi.spyOn(h.cm, 'coordsAtPos').mockReturnValue(null)
  if (operation === 'stat') {
    h.stat.mockReturnValueOnce(pending.promise)
    await click(h.link('Alpha'))
  } else if (operation === 'readBytes') {
    h.readBytes.mockReturnValueOnce(pending.promise)
    await typeAtEnd(h.cm, '[[Alpha#')
  } else {
    h.search.mockReturnValueOnce(pending.promise)
    await typeAtEnd(h.cm, '[[A')
  }
  h.unmount()
  if (operation === 'rejection') pending.reject(new Error('cancelled'))
  else pending.resolve(operation === 'stat' ? ok({ absolutePath: '/vault/src/Alpha.md' }) :
    operation === 'readBytes' ? encoded('# Title') : hits('src/Alpha.md'))
  await advance()
  expect(h.openResource).not.toHaveBeenCalled()
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('does not dispatch a malformed link after its target becomes invalid', async () => {
  const h = mount('[[Alpha]]')
  const link = h.link('Alpha')
  link.dataset.wikiLink = ''
  await click(link)
  expect(h.search).not.toHaveBeenCalled()
})
