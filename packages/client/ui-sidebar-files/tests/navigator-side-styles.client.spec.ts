/** File navigator left-side style contracts. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/FilesBody.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')

describe('FileNavigator side placement', () => {
  it('draws and resizes from its right edge when placed before document content', () => {
    expect(css).toMatch(/\.navigator\s*\{[^{}]*\bborder-right: 0\.5px solid/)
    expect(css).toMatch(/\.separator\s*\{[^{}]*\bright: -4px;/)
  })

  it('anchors overlay mode to the document row\'s left inset', () => {
    expect(css).toMatch(/\.overlay\s*\{[^{}]*\bposition: absolute;[^{}]*\bleft: 8px;/)
  })

  it('turns the document shell into a flat full-height rail with one continuous right divider', () => {
    expect(css).toMatch(/\.navigator\.shell\s*\{[^{}]*\bheight: 100%;[^{}]*\bmargin: 0;[^{}]*\bborder-right: 0\.5px solid/)
    expect(css).toMatch(/\.navigator\.shell\s*\{[^{}]*\bborder-radius: 0;[^{}]*\bbox-shadow: none;/)
  })
})
