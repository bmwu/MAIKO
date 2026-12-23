/** Link interaction belongs to the document tab. No conversation or global navigator state is changed. */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { hostFileOf } from '../rpc.ts'
import type { MarkdownPreviewKey } from './locales.ts'
import { wikiHeadings, wikiName, wikiStem, wikiTarget } from './wiki.ts'
import type { WikiFiles } from './wiki-files.ts'
import css from './MarkdownBody.module.css'

type Option = { label: string; path?: string; choose: () => void }
type Popup = { rows: Option[]; title: string; selected: number; x: number; y: number; above: boolean }

/** This renderer only runs on settled prose nodes. Markdown owns code and normal links. */
export function readingLinks(text: string): ReactNode {
  if (text.includes('\u2028')) return text.split('\u2028').flatMap((part, index) =>
    index === 0 ? [readingLinks(part)] : [<br key={index} />, readingLinks(part)])
  const parts: ReactNode[] = []
  let at = 0
  for (const match of text.matchAll(/(?<!!)\[\[([^\[\]\n]+)\]\]/g)) {
    const raw = match[1] as string
    const target = wikiTarget(raw)
    if (!target) continue
    parts.push(text.slice(at, match.index), <button type="button" data-wiki-link={raw} title={raw}
      key={match.index}>{target.label}</button>)
    at = match.index + match[0].length
  }
  return [...parts, text.slice(at)]
}

type Anchor = { left: number; top: number; bottom: number }

/** Match only a live input prefix, outside examples, embed syntax and ordinary link destinations. */
export function completionAt(update: ViewUpdate) {
  const state = update.state
  const { head, empty } = state.selection.main
  if (!empty || !update.docChanged) return
  const line = state.doc.lineAt(head)
  const match = /(?<!!)\[\[([^\[\]|]*)$/.exec(line.text.slice(0, head - line.from))
  if (!match || (match[1] as string).includes('#^')) return
  const from = line.from + match.index + 2
  for (let node = syntaxTree(state).resolveInner(from - 1, -1); ; ) {
    if (/^(?:InlineCode|FencedCode|CodeBlock|Link|Image|URL|HTMLBlock|CommentBlock|Escape)$/.test(node.name)) return
    if (!node.parent) break
    node = node.parent
  }
  const suffix = state.sliceDoc(head, head + 2)
  return { from, to: head + (suffix === ']]' ? 2 : 0), query: match[1] as string }
}

/** Keep requests tied to the original tab and the latest query. */
export function useWiki(
  wiki: WikiFiles, tab: SidebarRightTabInfo['tab'], address: string, text: string, ready: boolean, editing: boolean,
  t: (key: MarkdownPreviewKey) => string,
) {
  const [popup, setPopup] = useState<Popup>()
  const request = useRef<AbortController | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const reader = useRef<HTMLDivElement>(null)
  const handled = useRef<number | undefined>(undefined)
  const close = () => {
    request.current?.abort()
    request.current = null
    setPopup(undefined)
  }
  useEffect(() => {
    close()
    return () => { request.current?.abort() }
  }, [address, editing, tab.visible])
  useEffect(() => {
    if (!popup) return
    menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    const outside = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close()
    }
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [popup])

  const show = (anchor: Anchor, title: string, rows: Option[]) => {
    const above = anchor.bottom + 260 > window.innerHeight && anchor.top > 260
    setPopup({ rows, title, selected: 0, above, x: Math.max(8, Math.min(anchor.left, window.innerWidth - 344)),
      y: above ? anchor.top - 6 : anchor.bottom + 6 })
  }
  const run = (anchor: Anchor, work: (signal: AbortSignal) => Promise<void>, wait = 0) => {
    close()
    const owner = new AbortController()
    request.current = owner
    const signal = AbortSignal.any([owner.signal, tab.signal])
    const timer = window.setTimeout(() => {
      void work(signal).catch(() => { if (!signal.aborted) show(anchor, t('wiki.failed'), []) })
    }, wait)
    signal.addEventListener('abort', () => { window.clearTimeout(timer) }, { once: true })
  }
  const pickPath = async (anchor: Anchor, target: string, signal: AbortSignal, pick: (path: string, create: boolean) => void,
    allowCreate: boolean) => {
    const { paths, partial, path } = await wiki.resolve(hostFileOf(address), target, signal)
    if (signal.aborted) return
    if (paths.length === 1 && !partial) { pick(paths[0] as string, false); return }
    const rows: Option[] = paths.map(value => ({ label: wikiName(value), path: value, choose: () => { pick(value, false) } }))
    if (!paths.length && !partial && allowCreate) {
      rows.push({ label: t('wiki.create'), path, choose: () => { pick(path, true) } })
    }
    show(anchor, partial ? t('wiki.partial') : paths.length ? t('wiki.choose') : t('wiki.missing'), rows)
  }

  const onClickCapture = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>('[data-wiki-link]')
    if (!link) return
    event.preventDefault()
    event.stopPropagation()
    const target = wikiTarget(link.dataset.wikiLink as string)
    if (!target) return
    const { path, heading } = target
    const anchor = link.getBoundingClientRect()
    const navigate = (destination: string) => {
      close()
      tab.actions.openResource(destination, { revealIfOpened: true, params: heading ? { heading } : undefined })
    }
    if (!path) { navigate(address); return }
    const file = hostFileOf(address)
    run(anchor, signal => pickPath(anchor, path, signal, (value, create) => {
      run(anchor, async (next) => {
        const absolute = await wiki.open(file, value, create, next)
        if (!next.aborted) navigate(sessionFileAddress(file.sessionId, absolute))
      })
    }, true))
  }
  const onMouseDownCapture = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest('[data-wiki-link]')) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (!popup || event.nativeEvent.isComposing) return
    const count = popup.rows.length
    if (!count || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') (popup.rows[popup.selected] as Option).choose()
    else setPopup({ ...popup, selected: (popup.selected + (event.key === 'ArrowDown' ? 1 : -1) + count) % count })
  }
  const update = (change: ViewUpdate) => {
    if (!change.docChanged && !change.selectionSet) return
    const input = completionAt(change)
    if (!input) { close(); return }
    const cm = change.view
    const { query, from, to } = input
    const file = hostFileOf(address)
    const finish = (value: string) => {
      close()
      if (cm.state.doc !== change.state.doc) return
      cm.dispatch({ changes: { from, to, insert: value + ']]' },
        selection: { anchor: from + value.length + 2 }, scrollIntoView: true, userEvent: 'input.complete' })
      cm.focus()
    }
    const { head } = change.state.selection.main
    // CodeMirror prohibits layout measurements inside update listeners.
    queueMicrotask(() => {
      if (cm.state.doc !== change.state.doc || !cm.hasFocus) return
      const anchor = cm.coordsAtPos(head) ?? cm.dom.getBoundingClientRect()
      const hash = query.indexOf('#')
      const titles = (path: string, content: string) => {
        const filter = query.slice(hash + 1).toLowerCase()
        const rows = wikiHeadings(content).filter(item => item.name.toLowerCase().includes(filter))
          .map(({ name }) => ({ label: name, choose: () => { finish(path + '#' + name) } }))
        show(anchor, rows.length ? t('wiki.headings') : t('wiki.empty'), rows)
      }
      if (hash === 0) { close(); titles('', cm.state.doc.toString()); return }
      if (hash > 0) {
        run(anchor, signal => pickPath(anchor, query.slice(0, hash), signal, (path) => {
          run(anchor, async (next) => {
            const data = await wiki.read(file, path, next)
            if (!next.aborted) titles(path.startsWith('/') ? query.slice(0, hash) : wikiStem(path), data)
          })
        }, false), 160)
        return
      }
      run(anchor, async (signal) => {
        const result = await wiki.find(file, query, signal)
        if (signal.aborted) return
        const rank = (path: string) => wikiName(path).toLowerCase().startsWith(query.toLowerCase()) ? 0 : 1
        const rows = result.paths.sort((a, b) => rank(a) - rank(b)).slice(0, 40).map(path => ({
          label: wikiName(path), path, choose: () => { finish(path.replace(/\.md$/i, '')) },
        }))
        show(anchor, rows.length ? t('wiki.notes') : t('wiki.empty'), rows)
      }, 160)
    })
  }
  const { revision, params } = tab.navigation
  const heading = params && 'heading' in params ? params.heading : undefined
  useEffect(() => {
    if (!ready || !tab.visible || !heading || handled.current === revision) return
    handled.current = revision
    const headings = wikiHeadings(text)
    const index = headings.findIndex(h => h.name.toLowerCase() === heading.toLowerCase())
    const item = headings[index]
    if (!item) {
      show({ left: window.innerWidth / 2 - 166, top: 80, bottom: 80 }, t('wiki.noHeading') + ' · ' + heading, [])
    } else if (editing) {
      view.current?.focus()
      view.current?.dispatch({ selection: { anchor: item.offset }, effects: EditorView.scrollIntoView(item.offset, { y: 'center' }) })
    } else {
      reader.current?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({ block: 'center' })
    }
  }, [revision, heading, ready, tab.visible, text, editing, t])

  const overlay = popup && createPortal(
    <MenuSurface ref={menu} className={css.wikiMenu} compact role="listbox" aria-label={popup.title}
      style={{ left: popup.x, top: popup.y, transform: popup.above ? 'translateY(-100%)' : 'none' }}
      onMouseDown={(event) => { event.preventDefault() }}>
      <span className={css.wikiTitle}>{popup.title}</span>
      {popup.rows.map((row, i) => (
        <button key={i} type="button" role="option" aria-selected={i === popup.selected} onClick={row.choose}>
          <span>{row.label}</span>{row.path && <small>{row.path}</small>}
        </button>
      ))}
    </MenuSurface>, document.body)
  return { handlers: { onMouseDownCapture, onClickCapture, onKeyDownCapture }, update, view, reader, overlay }
}
