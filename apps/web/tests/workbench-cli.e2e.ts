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
  await writeFile(join(root, 'cursor-agent'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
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

it.skipIf(process.platform === 'win32')('shows Auto and ten Grok Build picks in both menus and preserves history across model switches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-grok-'))
  onTestFinished(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })
  vi.stubEnv('PATH', root + delimiter + (process.env.PATH ?? ''))
  vi.stubEnv('CLAUDE_CONFIG_DIR', root)
  vi.stubEnv('CODEX_HOME', root)
  for (const tool of ['claude', 'codex']) await writeFile(join(root, tool), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  await writeFile(join(root, 'cursor-agent'), `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args[0] === 'models') {
  console.log('auto - Auto')
  console.log('composer-2.5 - Composer 2.5')
  console.log('composer-2.5-fast - Composer 2.5 Fast')
  console.log('claude-opus-5-6-high - Claude Opus 5.6 High')
  console.log('gpt-6.3-astra-high - GPT-6.3 Astra High')
  console.log('muse-wonder-1.0-minimal - Muse Wonder Minimal')
  console.log('muse-wonder-1.0-high - Muse Wonder High')
  console.log('glm-5p3-high - GLM 5.3 High')
  console.log('glm-5p3-flash-high - GLM 5.3 Flash High')
  console.log('aws-bedrock-ergo-1-0-medium - Amazon Ergo 300K Medium')
  console.log('grok-4.7-high - Grok 4.7 High')
  console.log('grok-4.7-low - Grok 4.7 Low')
  console.log('gemini-4-neon - Gemini Neon')
  console.log('kimi-k3-high - Kimi K3 High')
  console.log('kimi-k2.7-code - Kimi K2.7 Code')
  console.log('deepseek-v41-flash-1017-high - DeepSeek V4.1 Flash 1017 High')
} else if (args.includes('--print')) {
  const prompt = require('node:fs').readFileSync(0, 'utf8')
  const model = args[args.indexOf('--model') + 1]
  const result = !prompt.includes('user: first-question') ? 'missing-history'
    : model !== 'grok-4.7-low' ? 'selected-' + model
    : prompt.includes('assistant: grok-answer') && prompt.includes('user: follow-up') ? 'grok-followed-up' : 'grok-answer'
  console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: 'fixture', result }))
}
`, { mode: 0o755 })
  const scaffold = await launchWebScaffold({ workbenchCli: true })
  onTestFinished(() => scaffold.close())
  const quota = vi.spyOn(scaffold.ctx.sessionController, 'modelQuota').mockImplementation(async (provider, model) => {
    if (provider === 'maiko-grok') {
      const own = { label: 'Grok Models', minutes: null, usedPercent: 2, resetsAt: null, resetDay: '2027-01-09' }
      const other = { ...own, label: 'Other Models', usedPercent: 72 }
      return model === 'auto' || model.startsWith('grok-') || model.startsWith('composer-') ? [own, other] : [other, own]
    }
    return [{ minutes: 300, usedPercent: provider === 'maiko-claude' ? 95 : 35, resetsAt: Date.now() + 4500000 }]
  })
  onTestFinished(() => { quota.mockRestore() })
  const browser = await chromium.launch(process.env.DSH_TEST_SYSTEM_CHROME === '1' ? { channel: 'chrome' } : {})
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: ZH_BROWSER_LOCALE })
  page.setDefaultTimeout(7500)
  await page.goto(scaffold.authenticatedUrl)
  await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  await openSettings(page, 'zh')
  await page.getByRole('button', { name: '模型', exact: true }).click()
  await page.getByLabel('默认 AI 工具').selectOption('maiko-grok')
  const models = page.getByLabel('默认模型')
  const picks = [
    'Auto', 'Grok 4.7', 'Claude Opus 5.6', 'GPT-6.3 Astra', 'Gemini Neon', 'DeepSeek V4.1 Flash 1017',
    'Kimi K3', 'Muse Wonder', 'GLM 5.3', 'Composer 2.5', 'Amazon Ergo 300K',
  ]
  expect(await models.locator('option').allTextContents()).toEqual(picks)
  await models.selectOption('grok-4.7-high')
  await page.getByLabel('默认推理等级').selectOption('low')
  await page.getByRole('button', { name: '保存', exact: true }).first().click()
  await expect.poll(() => scaffold.ctx.agentDefaultModel.currentSelection()).toEqual({
    provider: 'maiko-grok', model: 'grok-4.7-high', reasoningEffort: 'low',
  })
  await page.keyboard.press('Escape')
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-input][contenteditable="true"]').first()
  await page.getByRole('button', { name: /选择模型.*Grok Build.*Grok 4.7/ }).first().waitFor()
  const balances = page.locator('[data-workspace-quota]')
  const grokBalance = balances.locator('[data-quota-provider="maiko-grok"]')
  await page.setViewportSize({ width: 1100, height: 640 })
  await expect.poll(() => balances.getByRole('button').count()).toBe(3)
  await expect.poll(() => grokBalance.getAttribute('aria-label')).toContain('剩余 98%')
  await expect.poll(() => balances.evaluate((el) => {
    const avatar = document.querySelector('[data-slot="sidebar.settings"] button')?.getBoundingClientRect()
    const rings = Array.from(el.querySelectorAll('button'), button => button.getBoundingClientRect())
    return avatar && avatar.bottom <= innerHeight && rings.every((ring, index) =>
      ring.left >= 0 && ring.right <= 56 && ring.bottom <= avatar.top &&
      Math.abs(ring.left + ring.right - avatar.left - avatar.right) < 2 &&
      ring.top >= (rings[index - 1]?.bottom ?? 0))
  })).toBe(true)
  await grokBalance.click()
  await page.getByRole('tooltip').filter({ hasText: 'Other Models' }).waitFor()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await composer.fill('first-question')
  await composer.press('Enter')
  await page.getByText('grok-answer', { exact: true }).first().waitFor()
  await composer.fill('follow-up')
  await composer.press('Enter')
  await page.getByText('grok-followed-up', { exact: true }).first().waitFor()
  for (const [name, id] of [
    ['DeepSeek V4.1 Flash 1017', 'deepseek-v41-flash-1017-high'], ['Kimi K3', 'kimi-k3-high'],
    ['Muse Wonder', 'muse-wonder-1.0-high'], ['GLM 5.3', 'glm-5p3-high'],
    ['Composer 2.5', 'composer-2.5'], ['Amazon Ergo 300K', 'aws-bedrock-ergo-1-0-medium'],
  ] as const) {
    await page.getByRole('button', { name: /选择模型.*Grok Build/ }).first().click()
    await page.getByRole('menuitem', { name: /^模型/ }).click()
    const menu = page.getByRole('menu', { name: '模型', exact: true })
    const target = menu.getByRole('menuitemradio', { name, exact: true })
    await target.waitFor()
    expect(await menu.getByRole('menuitemradio').allTextContents()).toEqual(picks)
    await target.click()
    await expect.poll(() => page.getByRole('button', { name: /选择模型.*Grok Build/ }).first().textContent()).toContain(name)
    await expect.poll(async () => (await grokBalance.getAttribute('aria-label'))?.split('\n')[1])
      .toContain(id === 'composer-2.5' ? 'Grok Models' : 'Other Models')
    await composer.fill('check-model')
    await composer.press('Enter')
    await page.getByText('selected-' + id, { exact: true }).first().waitFor()
  }
})
