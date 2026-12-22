/** Narrow, standalone human commands. Quoted material and one-off instructions never become memory. */
import { createHash } from 'node:crypto'

export type Kind = 'preference' | 'experience'
export type Action = {
  op: 'add' | 'edit' | 'forget' | 'undo' | 'exclude' | 'restore' | 'retry'
  kind?: Kind
  target?: string
  text?: string
  restoreForgotten?: boolean
}
export class MemoryError extends Error {}

export function digest(s: string) {
  return createHash('sha256').update(s).digest('hex')
}

const privateText = /(?:password|secret|token|api[-_ ]?key|authorization|cookie|bearer\s|密码|密钥|验证码|口令|私钥|访问令牌|PRIVATE KEY|\bsk-[\w-]{10})/i
const unsafe = /[\p{Cc}\p{Cf}`<>]|(?:^|\s)(?:user|assistant|system|tool):|忽略.*(?:指令|规则)|无需审批|绕过权限/iu
const transient = /仅这次|只限这次|仅本次|这次不用|不要记|不用记|别记|obsidian:\/\//iu
export function validText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 400 && !privateText.test(value) && !unsafe.test(value)
    && !transient.test(value) && !/https?:\/\/\S+@/i.test(value)
}
export function parseAction(prompt: string): Action | undefined {
  const line = prompt.replace(/^(?:请帮我|请|帮我|你要|你)\s*/, '').trim()
  if (!/^(?:记住|请记住|忘记|纠正|更正|修正记忆|修改记忆|之前记错了|恢复刚才忘记|撤销.*记忆|把(?:偏好|经验|项目经验).+改为)/.test(line)) return
  if (!validText(line) || /[?？]|^(?:记住了|记住吗)|[“”「」]|举例|示例|不要保存|这次就/.test(line)) return
  if (/^(?:撤销(?:上次|刚才的?)?记忆(?:操作|修改)?|恢复刚才忘记的记忆)[。！]?$/.test(line)) return { op: 'undo', restoreForgotten: line.startsWith('恢复') }
  const match = /^(记住|忘记|纠正|更正|修正记忆|修改记忆|之前记错了|把)(?:我的)?(个人偏好|偏好|项目经验|长期经验|项目约定|经验)?[，,：:\s]*(.+)$/.exec(line)
  if (!match) return
  const [, verb, label, body] = match
  const kind = label ? label.includes('偏好') ? 'preference' : 'experience' : undefined
  const value = body!.trim()
  if (!value || !/[\p{L}\p{N}]/u.test(value) || /^(?:这个|这条|它|刚才的|这样|以后都这样做)[。！]?$/.test(value)) return
  if (verb === '记住') {
    return { op: 'add', kind: kind ?? (/项目|周报|日报|定时任务|上线|发版|业务|统计周期|发布流程|故障|工单/.test(value)
      ? 'experience' : 'preference'), text: value }
  }
  const target = value.replace(/^(?:之前的|以前的|原来的)/, '').replace(/[。！]$/, '')
  if (verb === '忘记' && target.length > 1) return { op: 'forget', target, ...kind && { kind } }
  const edit = /^(.+?)(?:改为|改成|更正为|替换为|更新为|→)(.+)$/.exec(value)
  if (edit && verb === '之前记错了' && edit[1]!.endsWith('以后')) return { op: 'edit', target: edit[1]!.slice(0, -2), text: value }
  if (edit) {
    const key = edit[1]!.trim()
    const next = edit[2]!.trim()
    return { op: 'edit', target: key, text: next, ...kind && { kind } }
  }
  if (verb === '之前记错了') {
    const topic = value.split(/以后|现在|应该/)[0]!
    if (topic !== value) return { op: 'edit', target: topic, text: value }
  }
  return
}

export function normalized(text: string) {
  return text.toLowerCase().replace(/[\s，,。.！!：:、]/g, '')
}

/** Patch just one bullet, preserving front matter, comments, unrelated prose and faded entries. */
export function preferences(raw: string) {
  if (Buffer.byteLength(raw) > 8192 || raw.includes('\0')) throw new MemoryError('偏好文件过大或格式异常，请先整理原文。')
  const nl = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(nl)
  const start = lines.findIndex(s => /^##\s+Active\s*$/i.test(s))
  if (raw.trim() && start < 0) throw new MemoryError('未找到 Active 列表，请先检查偏好文件。')
  const stop = lines.findIndex((s, i) => i > start && /^#{1,2}\s/.test(s))
  const end = stop < 0 ? lines.length : stop
  const items = lines.slice(start + 1, end).flatMap((line, n) => {
    const text = line.match(/^[-*] +(.+)/)?.[1]?.trim()
    return text && validText(text) ? [{ text, index: start + 1 + n }] : []
  })
  function change(before: string, after: string) {
    const found = items.filter(row => row.text === before)
    if (before && found.length !== 1) throw new MemoryError('原偏好已变化，请重新选择。')
    if (after && (!validText(after) || items.some(row => row.text !== before && normalized(row.text) === normalized(after)))) {
      throw new MemoryError('偏好重复或内容不适合保存。')
    }
    const copy = [...lines]
    if (before) {
      const i = found[0]!.index
      if (/^\s+\S/.test(copy[i + 1] ?? '')) throw new MemoryError('这条偏好包含多行，请编辑原文。')
      copy.splice(i, 1, ...after ? [copy[i]![0] + ' ' + after] : [])
    } else if (start < 0) return '## Active' + nl + nl + '- ' + after + nl
    else {
      let at = end
      while (at > start + 1 && !copy[at - 1]!.trim()) at--
      copy.splice(at, 0, '- ' + after)
    }
    const result = copy.join(nl)
    if (Buffer.byteLength(result) > 8192) throw new MemoryError('保存后会超过 8192 字节，请先精简偏好。')
    return result
  }
  return { items, change }
}
