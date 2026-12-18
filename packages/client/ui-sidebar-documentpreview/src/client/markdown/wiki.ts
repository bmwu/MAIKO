/** Markdown-only Wiki syntax shared by the live editor and the reading view. */
import { GFM, parser, type MarkdownConfig } from '@lezer/markdown'
import { splitFrontmatter } from './frontmatter.ts'

/** A parsed note destination and its display label. */
export interface WikiTarget { path: string; heading: string; label: string }

/**
 * Parse a note link without interpreting embeds or block references.
 * @param raw - Text inside the double brackets.
 * @returns The destination and label, or undefined for unsupported syntax.
 */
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

/**
 * Find headings outside frontmatter and code.
 * @param text - Complete Markdown source.
 * @returns Heading names and CodeMirror offsets after line ending normalization.
 */
export function wikiHeadings(text: string): { name: string; offset: number }[] {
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

/**
 * Resolve explicit relative paths from the originating note.
 * @param input - Link path without an alias or heading.
 * @param folder - Workspace-relative folder of the originating note.
 * @returns A workspace-relative Markdown path, or undefined for invalid paths.
 */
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

/**
 * Strip a Markdown extension.
 * @param path - Note path.
 * @returns The path with its directory preserved and extension removed.
 */
export function wikiStem(path: string): string {
  return path.replace(/\.(?:md|markdown)$/i, '')
}

/**
 * Extract a note name.
 * @param path - Note path.
 * @returns The final path component without its Markdown extension.
 */
export function wikiName(path: string): string {
  return wikiStem(path.slice(path.lastIndexOf('/') + 1))
}

/**
 * Keep keyboard activation available inside live preview.
 * @param raw - Validated link text inside the double brackets.
 * @returns A button with the resolved display label and original link text.
 */
export function wikiButton(raw: string): HTMLButtonElement {
  const link = document.createElement('button')
  link.type = 'button'
  link.dataset.wikiLink = raw
  link.textContent = (wikiTarget(raw) as WikiTarget).label
  link.title = raw
  return link
}
