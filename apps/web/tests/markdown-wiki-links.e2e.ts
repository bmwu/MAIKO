import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { it, expect } from 'vitest'
import { launchWebScaffold, seedSession } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

it('opens Wiki links in the same session, disambiguates files and completes notes without rewriting source', async () => {
  const scaffold = await launchWebScaffold({})
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {})
  const page = await newEnglishPage(browser)
  page.setDefaultTimeout(9000)
  try {
    await mkdir(join(scaffold.workspaceCwd, 'src'))
    const path = join(scaffold.workspaceCwd, 'src/example.md')
    const text = '# Start\n\n[[方案#验收|看方案]] · [[重复]] · [[新笔记]] · [[#结尾]]\n\n## 结尾\n\nWrite here'
    await writeFile(path, text)
    await writeFile(join(scaffold.workspaceCwd, 'src/方案.md'), '# Intro\n\n' + 'body\n\n'.repeat(100) + '## 验收\n\nDone')
    await writeFile(join(scaffold.workspaceCwd, '重复.md'), 'Root')
    await writeFile(join(scaffold.workspaceCwd, 'src/重复.md'), 'Nested')
    const fixture = await readFile(new URL('../../../snapshots/web/markdown-file-links/session.v3.jsonl',import.meta.url), 'utf8')
    await seedSession(scaffold, fixture.replaceAll('example.txt','example.md').replaceAll(':24–30','').replaceAll('#L24-L30',''), 'markdown-file-links')
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    const source = page.getByRole('button', { name: 'src/example.md', exact: true })
    await page.locator('[role="treeitem"]').first().waitFor()
    if (!await page.locator('[data-row-key^="session:"]').count()) await page.locator('[role="treeitem"]').first().click()
    await page.locator('[data-row-key^="session:"]').first().click()
    await source.click()
    const editor = page.locator('[data-document-markdown-editor] .cm-content:visible').first()
    await editor.waitFor()
    const tabs = page.locator('[data-dockkit-tab-title]')
    const home = async () => { await tabs.filter({ hasText: 'example.md' }).first().click() }
    const link = (name: string) => page.locator('[data-wiki-link]:visible').filter({ hasText: name }).first()
    await link('结尾').click()
    await expect.poll(() => editor.evaluate(() => {
      const anchor = window.getSelection()?.anchorNode
      return (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest('.cm-line')?.textContent ?? ''
    })).toContain('结尾')
    await link('看方案').click()
    await page.getByText('验收', { exact: true }).first().waitFor()
    await home()
    await link('看方案').click()
    await expect.poll(() => tabs.filter({ hasText: '方案.md' }).count()).toBe(1)
    await home()
    await link('重复').click()
    await page.getByRole('option').filter({ hasText: 'src/重复.md' }).click()
    await page.getByText('Nested', { exact: true }).first().waitFor()
    await home()
    await link('新笔记').click()
    await page.getByRole('option').filter({ hasText: 'Create note' }).click()
    await expect.poll(async () => readFile(join(scaffold.workspaceCwd, '新笔记.md'), 'utf8').catch(() => null)).toBe('')
    await home()
    expect(await readFile(path, 'utf8')).toBe(text)
    await page.getByText('Write here', { exact: true }).first().click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' [[方')
    await page.getByRole('option').filter({ hasText: 'src/方案.md' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => readFile(path, 'utf8')).toBe(text + ' [[src/方案]]')
    await page.keyboard.insertText(' [[方案#')
    await page.getByRole('option', { name: '验收' }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(() => readFile(path, 'utf8')).toBe(text + ' [[src/方案]] [[src/方案#验收]]')
    await page.locator('[data-document-edit-toggle]:visible').click()
    await page.getByText('Reading view', { exact: true }).click()
    await page.locator('[data-document-markdown] [data-wiki-link]').filter({ hasText: '看方案' }).click()
    await page.getByText('验收', { exact: true }).first().waitFor()
    expect(await page.locator('[data-files-navigator]:visible').count()).toBe(0)
  } finally { await browser.close(); await scaffold.close() }
}, 110_000)
