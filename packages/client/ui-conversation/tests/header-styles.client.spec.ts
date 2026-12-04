/** Conversation navigation spacing preserves the right-pane header alignment. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/skeleton/ConversationRoot.module.css', import.meta.url), 'utf8')

describe('conversation header geometry', () => {
  it('keeps tabs and controls in one 38px toolbar', () => {
    expect(css.match(/\.header\s*\{([^}]*)\}/)?.[1]).toContain('min-height: 38px')
    expect(css.match(/\.titleRow\s*\{([^}]*)\}/)?.[1]).toContain('min-height: 28px')
    expect(css.match(/\.viewTabs\s*\{([^}]*)\}/)?.[1]).toContain('min-height: 28px')
    expect(css.match(/\.tab\s*\{([^}]*)\}/)?.[1]).toContain('min-height: 28px')
  })

  it('uses a lighter horizontal rule than the shared vertical divider', () => {
    const header = css.match(/\.header\s*\{([^}]*)\}/)?.[1]
    expect(header).toContain('--dsh-workbench-row-divider')
    expect(header).toContain('color-mix(in srgb, var(--dsw-alias-border-l1) 75%, transparent)')
  })

  it('keeps mode and utilities compact after the view labels', () => {
    expect(css.match(/\.viewTabs\s*\{([^}]*)\}/)?.[1]).toContain('gap: 24px')
    expect(css.match(/^\.headerActions\s*\{([^}]*)\}/m)?.[1]).toContain('margin-left: auto')
    expect(css.match(/^\.headerUtilities\s*\{([^}]*)\}/m)?.[1]).toContain('margin-left: 8px')
    expect(css.match(/^\.headerCorner\s*\{([^}]*)\}/m)?.[1]).toContain('margin-left: 8px')
  })
})
