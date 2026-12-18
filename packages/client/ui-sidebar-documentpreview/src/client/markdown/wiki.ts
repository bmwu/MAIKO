/** Markdown-only Wiki syntax shared by the live editor and the reading view. */
import { GFM, parser, type MarkdownConfig } from '@lezer/markdown'
import { splitFrontmatter } from './frontmatter.ts'

export interface WikiTarget { path: string; heading: string; label: string }

/** Parse the inside of a link. Embeds and block references have separate semantics. */
export function wikiTarget(raw: string): WikiTarget | undefined {
  const [destination, ...alias] = raw.replace(/\\\|/g, '|').split('|')
  const [name, ...parts] = (destination as string).split('#')
  const path = (name as string).trim()
  const heading = parts.join('#').trim()
  if ((!path && !heading) || heading.startsWith('^') || /[\[\]\r\n]/.test(raw)) return
  const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.(md|markdown)$/i, '')
  return { path, heading, label: alias.join('|').trim() || [title, heading].filter(Boolean).join(' › ') }
}

/** Let the Markdown parser handle code, escaping and fence boundaries before decorating anything. */
export const wikiSyntax: MarkdownConfig = {
  defineNodes: ['WikiLink'],
  parseInline: [{
    name: 'WikiLink', before: 'Link',
    parse(cx, ch, pos) {
      if (ch !== 91 || cx.char(pos + 1) !== 91 || cx.char(pos - 1) === 33) return -1
      const end = cx.text.indexOf(']]', pos + 2 - cx.offset)
      if (end === -1) return -1
      const to = cx.offset + end
      if (!wikiTarget(cx.slice(pos + 2, to))) return -1
      return cx.addElement(cx.elt('WikiLink', pos, to + 2))
    },
  }],
}

const markdown = parser.configure([GFM, wikiSyntax])

/** Source offsets are CodeMirror offsets: normalize CRLF before counting them. */
export function wikiHeadings(text: string) {
  const source = text.replace(/\r\n?/g, '\n')
  const body = splitFrontmatter(source)?.body ?? source
  const result: { name: string; offset: number }[] = []
  markdown.parse(body).iterate({ enter(node) {
    if (!/^(ATX|Setext)Heading/.test(node.name)) return
    const name = (body.slice(node.from, node.to).split('\n')[0] as string).replace(/^#+\s*/, '').replace(/\s+#+$/, '').trim()
    if (name) result.push({ name, offset: node.from + source.length - body.length })
  } })
  return result
}

/** Only explicit ./ and ../ paths are relative to the originating note. */
export function wikiPath(input: string, folder: string): string | undefined {
  if (!input || /[\\:\x00-\x1f]/.test(input) || input.startsWith('/') || input.endsWith('/')) return
  const parts = /^\.\.?\//.test(input) && folder ? folder.split('/') : []
  for (const segment of input.split('/')) {
    if (segment === '.') continue
    if (segment === '..') {
      if (!parts.pop()) return
    } else if (!segment || segment.startsWith('.')) return
    else parts.push(segment)
  }
  const path = parts.join('/')
  if (path && !/(?:^|\/)\.{1,2}$/.test(input)) return /\.(md|markdown)$/i.test(path) ? path : path + '.md'
}

export function wikiStem(path: string): string {
  return path.replace(/\.(?:md|markdown)$/i, '')
}

export function wikiName(path: string): string {
  return wikiStem(path.slice(path.lastIndexOf('/') + 1))
}

/** A real button keeps keyboard activation available inside a live preview. */
export function wikiButton(raw: string): HTMLButtonElement {
  const link = document.createElement('button')
  link.type = 'button'
  link.dataset.wikiLink = raw
  link.textContent = (wikiTarget(raw) as WikiTarget).label
  link.title = raw
  return link
}
