/** Built workbench + real Host, using isolated CLI fixtures and no network model calls. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it, onTestFinished, vi } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, openSettings, ZH_BROWSER_LOCALE } from './support.ts'

it.skipIf(process.platform === 'win32')('refreshes workspace preferences, resumes Claude Code with per-chat effort and opens the generated Markdown, its Changes diff and matching tree entry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-cli-'))
  onTestFinished(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })
  vi.stubEnv('PATH', root + delimiter + (process.env.PATH ?? ''))
  vi.stubEnv('CLAUDE_CONFIG_DIR', root)
  vi.stubEnv('CODEX_HOME', root)
  await writeFile(join(root, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_MODEL: 'MiniMax-Test' } }))
  await writeFile(join(root, 'claude'), `#!/usr/bin/env node
const send = frame => console.log(JSON.stringify(frame))
const finish = result => send({ type: 'result', subtype: 'success', result, session_id: 'test-native', usage: { input_tokens: 10, output_tokens: 5 } })
const args = process.argv.slice(2).join(' ')
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const frame = JSON.parse(line)
  if (frame.type === 'control_request') {
    send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: {} } })
  } else if (frame.type === 'user') {
    const input = frame.message.content
    if (input.includes('Current DeepSeek Harness implementation checkout:')) finish('unexpected development context')
    else if (input.includes('write-test-note')) {
      send({ type: 'control_request', request_id: 'file', request: { subtype: 'mcp_message', server_name: 'vault',
        message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write',
          arguments: { file_path: 'fixture.md', content: 'from-dsh' } } } } })
    } else if (args.includes('--effort high') && /--resume[ =]test-native/.test(args) && input.includes('updated-workflow')) {
      finish('continued-test-answer')
    } else if (args.includes('--effort medium') && input.includes('initial-workflow')) {
      finish('first-test-answer')
    } else finish('incorrect-effort-or-context')
  } else if (frame.response?.request_id === 'file') {
    finish(frame.response.response?.mcp_response?.result?.isError ? 'write denied' : 'file written')
  }
})
`, { mode: 0o755 })
  await writeFile(join(root, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const scaffold = await launchWebScaffold({ workbenchCli: true, developerTools: true })
  onTestFinished(() => scaffold.close())
  const catalog = await scaffold.ctx.sessionController.modelCatalog()
  expect(catalog.groups.map(group => group.id)).toEqual(expect.arrayContaining(['maiko-claude', 'maiko-codex']))
  const browser = await chromium.launch(process.env.DSH_TEST_SYSTEM_CHROME === '1' ? { channel: 'chrome' } : {})
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 2560, height: 1300 }, locale: ZH_BROWSER_LOCALE })
  page.setDefaultTimeout(7500)
  await page.goto(scaffold.authenticatedUrl)
  await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  await openSettings(page, 'zh')
  await page.getByRole('button', { name: '模型', exact: true }).click()
  await page.getByLabel('默认 AI 工具').selectOption('maiko-claude')
  await page.getByLabel('默认模型').selectOption('MiniMax-Test')
  await page.getByLabel('默认推理等级').selectOption('medium')
  await page.getByRole('button', { name: '保存', exact: true }).first().click()
  await expect.poll(() => scaffold.ctx.agentDefaultModel.currentSelection()).toEqual({
    provider: 'maiko-claude', model: 'MiniMax-Test', reasoningEffort: 'medium',
  })
  await page.keyboard.press('Escape')
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input][contenteditable="true"]').first()
  await page.getByRole('button', { name: /选择模型.*Claude Code.*MiniMax-Test/ }).first().waitFor()
  const memory = join(scaffold.workspaceCwd, 'workspace', '_memory')
  await mkdir(memory)
  await writeFile(join(memory, '_preferences.md'), '## Active\n- initial-workflow')
  await composer.fill('hello')
  await composer.press('Enter')
  await page.getByText('first-test-answer', { exact: true }).first().waitFor()
  const trigger = page.getByRole('button', { name: /选择模型.*Claude Code.*MiniMax-Test/ }).first()
  await trigger.click()
  await page.getByRole('menuitem', { name: /推理等级.*Medium/ }).click()
  await page.getByRole('menuitemradio', { name: 'High', exact: true }).click()
  await expect.poll(() => trigger.textContent()).toContain('High')
  await page.reload()
  await page.getByText('first-test-answer', { exact: true }).first().waitFor()
  await expect.poll(() => trigger.textContent()).toContain('High')
  expect(scaffold.ctx.agentDefaultModel.currentSelection().reasoningEffort).toBe('medium')
  await writeFile(join(memory, '_preferences.md'), '## Active\n- updated-workflow')
  await composer.fill('again')
  await composer.press('Enter')
  await page.getByText('continued-test-answer', { exact: true }).first().waitFor()
  const sibling = join(scaffold.workspaceCwd, 'workspace', 'other')
  await mkdir(sibling)
  await writeFile(join(sibling, 'fixture.md'), 'another-file')
  await composer.fill('write-test-note')
  await composer.press('Enter')
  await expect.poll(() => readFile(join(scaffold.workspaceCwd, 'workspace', 'fixture.md'), 'utf8').catch(() => ''),
    { timeout: 9000 }).toBe('from-dsh')
  const changes = page.locator('[data-changes-catalog-trigger]').first()
  const editor = page.locator('[data-document-markdown-editor]:visible .cm-content')
  const treeToggle = page.locator('[data-files-navigator-toggle]:visible')
  const tree = page.locator('[data-files-navigator-shell]:visible')
  const openFile = page.locator('[data-review-tool="open-file"]:visible')
  const dialog = page.getByRole('dialog', { name: 'Changes' })
  await page.locator('[data-changed-files]').first().getByRole('button').first().click()
  await expect.poll(() => editor.allTextContents()).toEqual(['from-dsh'])
  const openReview = async (): Promise<void> => {
    await changes.click()
    await dialog.waitFor()
    const trigger = (await changes.boundingBox())!
    const popup = (await dialog.boundingBox())!
    expect(popup.x).toBeGreaterThanOrEqual(16)
    expect(popup.x + popup.width).toBeCloseTo(trigger.x + trigger.width, 0)
    expect(popup.y).toBeGreaterThanOrEqual(trigger.y + trigger.height)
    await dialog.getByRole('button', { name: /查看 .*fixture\.md 的改动/ }).click()
    await openFile.waitFor()
    expect(await dialog.count()).toBe(0)
    expect(await page.locator('[data-review-file]:visible').getAttribute('data-review-file')).toBe('fixture.md')
  }
  await openReview()
  if (await treeToggle.getAttribute('aria-expanded') === 'true') await treeToggle.click()
  await openFile.click()
  await expect.poll(() => editor.allTextContents()).toEqual(['from-dsh'])
  expect(await tree.count()).toBe(0)
  await treeToggle.click()
  await tree.locator('[data-files-path$="/other"] button').first().click()
  await tree.locator('[data-files-path$="/other/fixture.md"] button').first().click()
  await expect.poll(() => editor.allTextContents()).toEqual(['another-file'])
  await page.setViewportSize({ width: 1540, height: 980 })
  await openReview()
  const current = tree.locator('[data-files-path$="/fixture.md"]:not([data-files-path$="/other/fixture.md"]) [aria-current="true"]')
  await current.waitFor()
  await openFile.click()
  await expect.poll(() => editor.allTextContents()).toEqual(['from-dsh'])
  await current.waitFor()
})
