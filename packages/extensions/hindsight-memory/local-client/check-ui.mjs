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
