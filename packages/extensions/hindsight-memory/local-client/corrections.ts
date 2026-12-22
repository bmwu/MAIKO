import type { Manager } from './manager.ts'
import { MemoryError, normalized, validText, type Action } from './preferences.ts'

type Snapshot = Awaited<ReturnType<Manager['list']>>
const unclear = '未能唯一确定要修改的记忆，请在「记忆 → 管理」选择原记录。'
const time = /(?:(?:星期|周)[一二三四五六日天] *)?(?:(?:凌晨|上午|中午|下午|晚上) *)?(?:\d{1,2}[:：]\d\d|[零一二两三四五六七八九十\d]{1,3}点(?:半|\d{1,2}分)?)/g
const week = /(?:星期|周)[一二三四五六日天]/g
const correction = /^(?:(?:之前|刚才|上次|前面)?(?:说错了?|记错了?|弄错了?|不对|搞错了?)[，,。 ]*|以后|今后|现在|把|请把)?(.{0,48}?)(?:改成|改为|换成|调整为|更正为)(.+)$/

// Only literal substitutions are applied without confirmation. A bare new
// value needs one recent, still-active memory in the very same session.
export function correctionFor(prompt: string, recent?: string) {
  if (!validText(prompt)
    || /[?？“”「」"'‘’]|这次|本次|临时|示例|举例|引用|不要|别改|不改|不保存|不要保存|文档|文件|脚本|定时任务|执行命令|权限|审批|https?:|@|\d{7}/i.test(prompt)) return
  const line = prompt.replace(/[。！]$/, '').replace(/^(?:之前|上次|刚才)记错了[，, ]*/, '说错了，')
  const negation = /^(?:之前|刚才)?(?:说错了[，, ]*)?不是(.+?)[，, ]+而?是(.+)$/.exec(line)
  const match = negation ?? correction.exec(line)
  if (!match) return
  const key = match[1]!.trim()
  const value = match[2]!.trim()
  const explicit = /说错|记错|搞错|弄错|不对|^(?:以后|今后)|记忆|偏好|项目经验/.test(line)
  if (!explicit && !recent) return
  const search = key.replace(/^(?:我的|之前的|原来的|偏好|记忆|项目经验|那个|这个|它)+/, '').replace(/(?:的?时间|的?规则|的?偏好)$/, '')
  return (list: Snapshot): Action => {
    if (/[。；;，,]|(?:2[4-9]|[3-9]\d)[:：点]|[:：][6-9]\d/.test(value) || search.length === 1) throw new MemoryError(unclear)
    const pool = list.items.filter(row => search.length >= 2 ? row.text.includes(search) : row.text === recent)
    if (pool.length !== 1) throw new MemoryError(unclear)
    const row = pool[0]!
    const target = row.text
    if ((!explicit && target !== recent) || /[。；;].+/.test(target)) throw new MemoryError(unclear)
    let old = search
    const clock = value.match(time)
    if (!negation && (clock?.[0] === value || value.match(week)?.[0] === value)) {
      const matches = target.match(clock ? time : week)
      if (matches?.length !== 1) throw new MemoryError(unclear)
      old = matches[0]!
      if (clock && !value.match(week)) old = old.replace(/^(?:星期|周)[一二三四五六日天] */, '')
      if (clock && target.includes('每周') && value.startsWith('星期')) throw new MemoryError(unclear)
    } else if (!negation && !search && row.kind === 'preference' && target.startsWith('以后') && /^(?:写|用|先|默认)/.test(value)) {
      const start = target.indexOf(value[0]!, 2)
      if (start < 0) throw new MemoryError(unclear)
      old = target.slice(start)
    } else if (!negation && !/^(?:把|请把)/.test(line)) throw new MemoryError(unclear)
    if (!old || target.split(old).length !== 2) throw new MemoryError(unclear)
    const text = target.replace(old, () => value)
    if (!validText(text) || normalized(text) === normalized(target)) throw new MemoryError(unclear)
    return { op: 'edit', target, kind: row.kind, text }
  }
}
