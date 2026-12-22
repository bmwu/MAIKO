import assert from 'node:assert/strict'

// Browser regression for the packaged Host with a two-turn fixture. First turn
// has no recall. Second has two files (one draft), 682 ms and a local source.
export async function verifyTurnMemory(page, output) {
  const buttons = page.locator('[data-maiko-memory] > button')
  const popup = page.locator('[data-maiko-recall-panel]:popover-open')
  const last = buttons.last()
  const usage = page.locator('[data-clock="end"] > span:last-child').last()
  assert.equal(await buttons.count(), 2)
  assert.match(await usage.innerText(), /用量/)
  const assertPosition = async () => {
    const trigger = await last.boundingBox()
    const next = await usage.boundingBox()
    assert.ok(trigger.x + trigger.width <= next.x + 1)
    assert.ok(await usage.evaluate(el => [...el.querySelectorAll('span')].every(label => label.scrollWidth <= label.clientWidth || !label.clientWidth)))
    assert.ok(Math.abs(trigger.y - next.y) <= 3)
  }
  await assertPosition()
  await last.click()
  await popup.getByText('草稿').waitFor({ timeout: 2500 })
  assert.match(await popup.innerText(), /2 条 · 682 ms/)
  assert.match(await popup.innerText(), /上下文 .* 字符/)
  assert.equal(await popup.locator('.mr-entry').count(), 2)
  await page.screenshot({ path: output + '/stage.png' })
  await page.keyboard.press('Escape')
  assert.equal(await popup.count(), 0)
  await buttons.first().click()
  await popup.getByText('本轮没有附加历史记忆。').waitFor({ timeout: 2000 })
  await page.mouse.click(395, 35)
  assert.equal(await popup.count(), 0)
  await last.click()
  await popup.getByText('工作区布局.md').click({ timeout: 2500 })
  await page.getByText('测试原文已打开', { exact: false }).first().waitFor({ timeout: 4500 })
  assert.equal(await popup.count(), 0)
  await page.setViewportSize({ width: 1100, height: 720 })
  await page.waitForTimeout(300)
  await assertPosition()
  await last.click()
  await popup.getByText('草稿').waitFor({ timeout: 2500 })
  const box = await popup.boundingBox()
  assert.ok(box.x >= 10 && box.x + box.width <= 1090 && box.y >= 10 && box.y + box.height <= 710)
  await page.screenshot({ path: output + '/split.png' })
  await popup.getByRole('button', { name: '关闭' }).click()
  assert.equal(await popup.count(), 0)
  console.log('PASS: order, recall, empty, Escape, outside, document, split, viewport, close')
}

// Packaged Host fixture with an earlier handover and two later search results.
// Only the first result has a local transcript. Use an isolated clipboard.
export async function verifySessionHandover(page, output) {
  const buttons = page.locator('[data-maiko-memory] > button')
  const popup = page.locator('[data-maiko-recall-panel]:popover-open')
  assert.equal(await buttons.count(), 2)
  await buttons.last().click({ timeout: 2500 })
  const copy = popup.getByText('复制接手指令')
  await copy.first().waitFor({ timeout: 2000 })
  assert.equal(await copy.count(), 1)
  assert.match(await popup.innerText(), /未取得正文/)
  await page.screenshot({ path: output + '/history.png' })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await copy.click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '接手会话 CL-1234567890')
  await page.keyboard.press('Escape')
  await buttons.first().click()
  await popup.getByText('末次要求', { exact: false }).first().waitFor({ timeout: 1500 })
  assert.match(await popup.innerText(), /末次回复/)
  console.log('PASS: search results, missing transcript, copy handover, previous turn')
}

// Isolated desktop only. This fixture edits one synthetic preference and restores it.
export async function verifyMemoryControls(page, output) {
  const popup = page.locator('[data-maiko-recall-panel]:popover-open')
  const click = name => popup.getByRole('button', { name, exact: true }).first().click({ timeout: 3500 })
  const expectText = text => popup.getByText(text, { exact: true }).first().waitFor({ timeout: 3000 })
  await click('管理')
  await expectText('测试偏好先给结论。')
  await click('编辑')
  await popup.locator('textarea').fill('测试偏好按步骤说明。')
  await click('保存')
  await expectText('测试偏好按步骤说明。')
  await click('忘记')
  await click('确认忘记')
  await expectText('暂无记录')
  await click('最近变更')
  await click('撤销上次操作')
  await expectText('已撤销工作区偏好')
  await page.screenshot({ path: output + '/memory-changes.png' })
  await click('个人偏好')
  await click('编辑')
  await popup.locator('textarea').fill('测试偏好先给结论。')
  await click('保存')
  await expectText('测试偏好先给结论。')
  await click('项目经验')
  await click('新增')
  await popup.locator('textarea').fill('蓝莓测试项目的周报在周三下午发布。')
  await click('保存')
  await expectText('蓝莓测试项目的周报在周三下午发布。')
  await page.screenshot({ path: output + '/memory-panel.png' })
  await page.keyboard.press('Escape')
  assert.equal(await popup.count(), 0)
  console.log('PASS: edit, forget, undo, history and project experience')
}

// Feed the latest turn a suggestion, then confirm via the actual workspace route.
export async function verifyAutomaticMemory(page, output) {
  const button = page.locator('[data-maiko-memory] > button').last()
  const popup = page.locator('[data-maiko-recall-panel]:popover-open')
  await page.getByText('记忆 · 建议记住').waitFor({ timeout: 3500 })
  assert.equal(await page.getByText('记忆 · 建议记住').count(), 1)
  await button.click()
  await popup.getByText('每次周报先给结论').waitFor({ timeout: 2000 })
  await page.screenshot({ path: output + '/suggest.png' })
  await popup.getByText('确认记住').click({ timeout: 2000 })
  await popup.getByText('已记住工作区偏好').waitFor({ timeout: 2000 })
  await page.keyboard.press('Escape')
  assert.match(await button.innerText(), /已记住/)
  console.log('PASS automatic suggestion, confirmation, receipt')
}

// A similar preference must show both versions and require an explicit replacement.
export async function verifyMemoryReplacement(page, output) {
  const button = page.locator('[data-maiko-memory] > button').last()
  const panel = page.locator('[data-maiko-recall-panel]:popover-open')
  await page.getByText('记忆 · 建议更新').waitFor({ timeout: 5000 })
  await button.click()
  await panel.getByText('原记录 · 每次周报先给背景').waitFor({ timeout: 3000 })
  await panel.getByText('新内容 · 每次周报先给结论').waitFor({ timeout: 3000 })
  await page.screenshot({ path: output + '/update.png' })
  await panel.getByText('确认替换').click({ timeout: 3000 })
  await panel.getByText('已纠正工作区偏好').waitFor({ timeout: 3000 })
  await page.keyboard.press('Escape')
  assert.match(await button.innerText(), /已纠正/)
  console.log('PASS memory diff, confirmation and correction receipt')
}

// A fresh desktop fixture starts with no new notes. Only synthetic files are changed.
export async function verifyWikiIndex(page, root) {
  const { mkdir, rm, writeFile } = await import('node:fs/promises')
  const panel = page.locator('[data-maiko-recall-panel]:popover-open')
  const click = name => panel.getByRole('button', { name, exact: true }).first().click({ timeout: 3500 })
  await page.locator('[data-maiko-memory] > button').last().click({ timeout: 3500 })
  await click('管理')
  const count = n => panel.getByText('Wiki 本地索引 · ' + String(n) + ' 篇 · 监听中', { exact: true }).waitFor({ timeout: 2500 })
  await count(0)
  const folder = root + '/工作/02-wiki'
  const file = folder + '/临时索引验收.md'
  await mkdir(folder, { recursive: true })
  await writeFile(file, '运营周报周五发布', { flag: 'wx' })
  try {
    await page.waitForTimeout(1350)
    await click('刷新')
    await count(1)
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.screenshot({ path: root + '/../index.png' })
  } finally { await rm(file) }
  await page.waitForTimeout(1350)
  await click('刷新')
  await count(0)
  console.log('PASS desktop Wiki index, refresh, addition and removal')
}
