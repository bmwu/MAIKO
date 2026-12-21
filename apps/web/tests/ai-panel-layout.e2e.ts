// Use the shipped Plugins page as the layout reference for the AI destination.
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'

const widths = [1440, 2560, 1050, 390]

async function measure(page: Page, panel: 'Plugins' | 'AI') {
  await page.setViewportSize({ width: 1440, height: 900 })
  const nav = page.getByRole('navigation').filter({ has: page.getByRole('button', { name: 'Workbench', exact: true }) })
  await nav.getByRole('button', { name: panel, exact: true }).click({ timeout: 8000 })
  const root = page.locator(panel === 'Plugins' ? '[data-plugin-body]' : '[data-ai-panel]')
  await root.locator(panel === 'Plugins' ? '[data-plugin-group]' : '[data-agent-preset-id]').first().waitFor({ timeout: 10000 })
  await page.evaluate(() => document.fonts.ready)
  const dimensions = []
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => { requestAnimationFrame(() => { resolve() }) })))
    const result = await root.evaluate((el) => {
      const area = el.getBoundingClientRect()
      const title = el.querySelector('h1')!
      const style = getComputedStyle(title)
      const position = (node: Element) => {
        const rect = node.getBoundingClientRect()
        return [rect.left - area.left, area.right - rect.right, rect.width].map(Math.round)
      }
      const sections = el.matches('[data-ai-panel]')
        ? Array.from(el.querySelectorAll('h2'), heading => heading.closest('section')!)
        : Array.from(el.querySelectorAll('[data-plugin-group]'))
      const header = title.closest('header')!
      return {
        column: position(header),
        title: [style.fontSize, style.fontWeight, style.lineHeight, title.getBoundingClientRect().top],
        sections: sections.map(position),
        overflow: el.scrollWidth - el.clientWidth,
      }
    })
    expect(result.overflow, `${panel} at ${width}`).toBe(0)
    if (panel === 'AI') expect(result.sections).toHaveLength(6)
    for (const section of result.sections) expect(section, `${panel} at ${width}`).toEqual(result.column)
    dimensions.push({ width, column: result.column, title: result.title })
  }
  return dimensions
}

it('aligns the AI heading and every section with Plugins on wide, narrow and phone screens', async () => {
  const host = await launchWebScaffold()
  try {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' })
      const consoleWatch = watchConsole(page)
      await page.goto(host.authenticatedUrl, { waitUntil: 'load' })
      const plugins = await measure(page, 'Plugins')
      const ai = await measure(page, 'AI')
      expect(ai).toEqual(plugins)
      expect(ai[0]?.column[2]).toBe(960)
      expect(consoleWatch.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await host.close() }
})
