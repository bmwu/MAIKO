// @vitest-environment jsdom
/** Use the desktop dispatcher even when CI has no native macOS window. */
import { afterEach, expect, it, vi } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { createDictationShortcuts } from '../src/client/dictation-shortcuts.ts'

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks() })

function scenario() {
  const registry = new ShortcutRegistry('desktop', 'macos')
  const owner = createDictationShortcuts()
  const dispose = owner.mount(registry, () => '听写')
  const card = document.createElement('div')
  card.dataset.composerCard = ''
  document.body.append(card)
  const element = document.createElement('span')
  card.append(element)
  vi.spyOn(element, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
  const start = vi.fn()
  const detach = owner.bind(element, start)
  const gesture = { code: 'KeyD', control: false, meta: true, shift: true, alt: false, repeat: false, composing: false, defaultPrevented: false }
  const focused = { target: card, modal: null, region: 'editable' as const }
  return { registry, owner, dispose, card, element, start, detach, gesture, focused }
}

it('routes ⇧⌘D once to a foreground composer and releases the command on unload', () => {
  const b = scenario()
  try {
    const consume = vi.fn()
    expect(b.owner.keycaps.getSnapshot()).toContain('D')
    b.registry.dispatch(b.gesture, b.focused, consume)
    b.registry.dispatch({ ...b.gesture, repeat: true }, b.focused, consume)
    expect(b.start).toHaveBeenCalledOnce()
    expect(consume).toHaveBeenCalled()
    b.detach()
    b.registry.dispatch(b.gesture, b.focused, consume)
    expect(b.start).toHaveBeenCalledOnce()
  } finally { b.dispose() }
  expect(b.owner.keycaps.getSnapshot()).toBeUndefined()
  expect(b.registry.catalog.getSnapshot()).toHaveLength(0)
})

it('does not start the microphone during IME input, a modal, terminal use, editing outside chat or ambiguous focus', () => {
  const b = scenario()
  try {
    const consume = vi.fn()
    const { registry, gesture, focused } = b
    document.dispatchEvent(new Event('compositionstart'))
    registry.dispatch(gesture, focused, consume)
    document.dispatchEvent(new Event('compositionend'))
    registry.dispatch(gesture, { ...focused, modal: 'other' }, consume)
    registry.dispatch(gesture, { ...focused, region: 'terminal' }, consume)
    registry.dispatch(gesture, { ...focused, target: document.body }, consume)
    registry.dispatch(gesture, { ...focused, source: 'iframe' }, consume)
    registry.dispatch({ ...gesture, composing: true }, focused, consume)
    b.card.setAttribute('inert', '')
    registry.dispatch(gesture, focused, consume)
    b.card.removeAttribute('inert')
    const second = document.createElement('span')
    document.body.append(second)
    vi.spyOn(second, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList)
    const remove = b.owner.bind(second, b.start)
    const page = { ...focused, region: 'page' as const, target: document.body }
    registry.dispatch(gesture, page, consume)
    expect(b.start).not.toHaveBeenCalled()
    remove()
    registry.dispatch(gesture, page, consume)
    expect(b.start).toHaveBeenCalledOnce()
  } finally { b.dispose() }
})

it('notifies the tooltip on unload and ignores a composer removed while consuming the shortcut', () => {
  const b = scenario()
  const update = vi.fn()
  const unsubscribe = b.owner.keycaps.subscribe(update)
  try {
    b.registry.dispatch(b.gesture, b.focused, b.detach)
    expect(b.start).not.toHaveBeenCalled()
  } finally { b.dispose(); unsubscribe() }
  expect(update).toHaveBeenCalled()
  expect(b.owner.keycaps.getSnapshot()).toBeUndefined()
})
