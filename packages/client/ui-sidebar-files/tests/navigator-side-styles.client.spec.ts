/** File navigator left-side style contracts. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/FilesBody.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')

describe('FileNavigator side placement', () => {
  it('reveals the reserved tree scrollbar only while the tree is scrolling', () => {
    expect(css).toMatch(/\.body\s*\{[^{}]*--dsh-scrollbar-thumb: transparent;/)
    expect(css).toMatch(/\.body\[data-scrollbars-active\]\s*\{[^{}]*--dsh-scrollbar-thumb: var\(--dsw-alias-scrollbar-bg-l2\);/)
  })

  it('draws and resizes from its right edge when placed before document content', () => {
    expect(css).toMatch(/\.navigator\s*\{[^{}]*\bborder-right: 0\.5px solid var\(--dsh-workbench-divider, var\(--dsw-alias-border-l1\)\);/)
    expect(css).toMatch(/\.separator\s*\{[^{}]*\bright: -4px;/)
  })

  it('anchors overlay mode to the document row\'s left inset', () => {
    expect(css).toMatch(/\.overlay\s*\{[^{}]*\bposition: absolute;[^{}]*\bleft: 8px;/)
  })

  it('turns the document shell into a flat full-height rail with one continuous right divider', () => {
    expect(css).toMatch(new RegExp(
      String.raw`\.navigator\.shell\s*\{[^{}]*\bheight: 100%;[^{}]*\bmargin: 0;`
      + String.raw`[^{}]*\bborder-right: 0\.5px solid var\(--dsh-workbench-divider, var\(--dsw-alias-border-l1\)\);`,
    ))
    expect(css).toMatch(/\.navigator\.shell\s*\{[^{}]*\bborder-radius: 0;[^{}]*\bbox-shadow: none;/)
  })
})
