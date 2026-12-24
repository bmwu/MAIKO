import type { ShortcutCommandId, Shortcuts } from '../../../../client/shortcuts/src/client/index.js'
import type { VoiceInputActions } from './VoiceInput.tsx'

type DictationShortcuts = NonNullable<VoiceInputActions['dictation']> & {
  mount(shortcuts: Pick<Shortcuts, 'register' | 'catalog'>, label: () => string): () => void
}

/**
 * Scope commands to one window. Never let a delayed shortcut target a new composer.
 * @returns Composer bindings and a window-level shortcut registration.
 */
export function createDictationShortcuts(): DictationShortcuts {
  const controls = new Map<HTMLElement, () => void>()
  const id = 'maiko.dictate' as ShortcutCommandId
  const listeners = new Set<() => void>()
  let keys: readonly string[] | undefined

  return {
    bind(element: HTMLElement, start: () => void) {
      controls.set(element, start)
      return () => { controls.delete(element) }
    },
    keycaps: {
      getSnapshot: () => keys,
      subscribe(refresh: () => void) {
        listeners.add(refresh)
        return () => { listeners.delete(refresh) }
      },
    },
    mount(shortcuts: Pick<Shortcuts, 'register' | 'catalog'>, label: () => string) {
      let composing = false
      const begin = () => { composing = true }
      const end = () => { composing = false }
      const remove = shortcuts.register({
        id, label, aliases: ['dictation', 'speech'],
        defaults: { 'desktop:macos': { code: 'KeyD', modifiers: ['primary', 'shift'] } },
        regions: ['page', 'editable'], modals: [],
        resolve({ target, region, modal, source }) {
          if (composing || modal || document.hidden || region === 'terminal' || source === 'iframe' || source === 'webview') {
            return { status: 'pass' }
          }
          const visible = [...controls].filter(([element]) =>
            element.isConnected && element.getClientRects().length && !element.closest('[inert],[aria-hidden=true]'))
          const focused = visible.find(([element]) => element.closest('[data-composer-card]')?.contains(target))
          const owner = focused ?? (region === 'page' && visible.length === 1 ? visible[0] : undefined)
          if (!owner) return { status: 'pass' }
          return { status: 'handled', run: () => { if (controls.get(owner[0]) === owner[1]) owner[1]() } }
        },
      })
      const update = () => {
        const item = shortcuts.catalog.getSnapshot().find(entry => entry.id === id)
        keys = item && !item.issue && !item.conflicts.length ? item.keys : undefined
        for (const refresh of listeners) refresh()
      }
      const unsubscribe = shortcuts.catalog.subscribe(update)
      update()
      document.addEventListener('compositionstart', begin, true)
      document.addEventListener('compositionend', end, true)
      window.addEventListener('blur', end)
      return () => {
        document.removeEventListener('compositionstart', begin, true)
        document.removeEventListener('compositionend', end, true)
        window.removeEventListener('blur', end)
        unsubscribe()
        remove()
        update()
      }
    },
  }
}
