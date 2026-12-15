/** Run with pnpm exec tsx and the local SoloMD repository as the only argument.
 * Default CI tests stay independent of a second checkout. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as table from '../src/client/markdown/table-model.ts'
import { formatSelection } from '../src/client/markdown/format-selection.ts'
import { clipboardTableToMarkdown } from '../src/client/markdown/table-paste.ts'

const revision = '55e996f5c980724e69eaa6eff1c76c490795cab7'
const repo = process.argv[2]
assert.ok(repo, 'Pass the SoloMD checkout path')
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), revision, 'Review the upstream changes before updating the pinned revision')
assert.equal(git('status', '--porcelain', '--', 'app/src/lib'), '', 'SoloMD library sources must be clean')
const load = name => import(pathToFileURL(resolve(repo, 'app/src/lib', name + '.ts')).href)
const model = await load('markdown-table')
const toolbar = await load('table-toolbar')
const navigation = await load('table-cell-edit')
const clipboard = await load('table-paste')
const format = await load('md-format')

const counts = new Map()
function compare(group, scenario, actual, expected) {
  assert.deepEqual(actual, expected, group + ' / ' + scenario)
  counts.set(group, (counts.get(group) ?? 0) + 1)
}

const actions = [
  'row-above', 'row-below', 'row-delete', 'row-up', 'row-down',
  'col-left', 'col-right', 'col-delete', 'col-move-left', 'col-move-right',
  'align-left', 'align-center', 'align-right', 'align-all-left', 'align-all-center', 'align-all-right',
]
const examples = {
  single: '| 标题 |\n| --- |\n| 唯一 |',
  empty: '| A | B |\n| :--- | ---: |',
  borderless: 'A | B | C\n--- | :---: | ---\n甲 | 乙 | 丙\n1 | 2 | 3',
  escaped: '| A | B |\r\n| --- | --- |\r\n| **甲\\|乙** | `code` |\r\n| 中文 | ✅ |\r\n',
  ragged: '| A | B |\n| --- | --- |\n| x |',
}
for (const [name, source] of Object.entries(examples)) {
  const expected = model.parseTable(source)
  const actual = table.parseTable(source)
  assert.ok(expected)
  compare('parse', name, actual, expected)
  compare('serialize', name, table.serializeTable(actual), model.serializeTable(expected))
  for (let row = -1; row < expected.rows.length; row++) {
    for (let col = 0; col < expected.header.length; col++) {
      const cell = [name, row, col].join('/')
      for (const direction of [-1, 1]) {
        for (const key of ['stepCell', 'stepCellVertical']) {
          compare(key, cell + '/' + direction, table[key](actual, row, col, direction), navigation[key](expected, row, col, direction))
        }
      }
      for (const action of actions) {
        const args = [action, row, col]
        const scenario = cell + '/' + action
        const next = table.applyTableAction(actual, ...args)
        const original = toolbar.applyTableAction(expected, ...args)
        compare('enabled', scenario, table.tableActionEnabled(actual, ...args), toolbar.tableActionEnabled(expected, ...args))
        compare('action', scenario, next, original)
        compare('row', scenario, table.rowAfterAction(action, row, next), toolbar.rowAfterAction(action, row, original))
        compare('column', scenario, table.colAfterAction(action, col, next), toolbar.colAfterAction(action, col, original))
      }
    }
  }
}
for (const text of ['重点', '*重点*', '**重点**', '***重点***', '中文**重点**正文', 'https://example.test']) {
  const from = Math.max(0, text.indexOf('重点'))
  const to = from ? from + 2 : text.length
  for (const kind of ['bold', 'italic', 'inline', 'strike', 'link']) {
    compare('format', text + '/' + kind, formatSelection(text, from, to, kind),
      format.applyFormat(text, from, to, kind === 'inline' ? 'code' : kind))
  }
}
for (const [html, text] of [
  ['', '标题\t状态\nA|B\t完成'], ['', 'plain text'], ['', 'A\tB\n1\t2\t3'],
  ['<table><tr><td>A<br>B</td><td>状态</td></tr></table>', ''],
  ['<p>intro</p><table><tr><td>A</td><td>B</td></tr></table>', ''],
]) {
  compare('paste', html || text, clipboardTableToMarkdown(html, text), clipboard.clipboardTableToMarkdown(html, text))
}
console.log('SoloMD', revision, Object.fromEntries(counts))
