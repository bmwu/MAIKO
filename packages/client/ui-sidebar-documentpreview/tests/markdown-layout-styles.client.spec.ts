/** Markdown page-width style contracts. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/markdown/MarkdownBody.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')

describe('MarkdownBody page widths', () => {
  it('keeps full width available with page gutters and defaults readable choices to balanced centered canvases', () => {
    expect(css).toMatch(/\.document\[data-markdown-layout='full'\]\s*\{[^{}]*\bpadding: 24px 32px 48px;/)
    expect(css).toMatch(/\.document\[data-markdown-layout='centered'\]\s*\{[^{}]*\bwidth: min\(100%, 900px\);[^{}]*\bmargin-inline: auto;/)
    expect(css).toMatch(/\.document\[data-markdown-layout='narrow'\]\s*\{[^{}]*\bwidth: min\(100%, 720px\);[^{}]*\bmargin-inline: auto;/)
  })

  it('reduces every canvas gutter on narrow windows without changing its selected mode', () => {
    expect(css).toMatch(/@media \(width < 768px\)[\s\S]*data-markdown-layout='full'[\s\S]*padding: 16px 18px 32px;/)
  })
})
