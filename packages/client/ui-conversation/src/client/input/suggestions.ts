/** Per-session suggestion cache. A draft only changes visibility, never the cache key. */
import type { SessionEventSource, SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { NEXT_PATH, safeSuggestion } from '../../suggestions.ts'

export interface SuggestionStore {
  getSnapshot: () => string | null
  subscribe: (listener: () => void) => () => void
  /** Suppress this answer until a newer turn ends. */
  dismiss(): void
}

const bySource = new WeakMap<SessionEventSource, SuggestionStore>()

function isBoundary(entry: SessionEventLikeEntry) {
  return entry.event.type === 'turn/end' || entry.event.type === 'turn/start' || entry.event.type === 'user/message'
}

/** Some CLIs omit the hint. Use the current reply to choose a concrete task
 * without making a decision or accepting a risky action on the user's behalf. */
function localSuggestion(entries: readonly SessionEventLikeEntry[], text: string): string | null {
  const human = entries.findLast(({ event }) => event.type === 'turn/start'
    || (event.type === 'user/message' && event.data.source.kind === 'user'))?.event
  if (human?.type !== 'user/message') return null
  const body = text.trim()
  const lastLine = body.slice(body.lastIndexOf('\n') + 1)
  if (!lastLine || /^(?:>|\x60{3}|~~~)/.test(lastLine) || /密码|密钥|验证码|授权|支付|删除|审批|推送|发送|转账|批准|权限提升/u.test(lastLine)) return null
  const chinese = /[\u4e00-\u9fff]/u.test(body)
  const offer = /^(?:需要我|要不要我|要我|需不需要我|我可以)(?:帮你|帮您)?([^。！？?!\r\n]{2,80}?)吗[？?]/u.exec(lastLine)
  const action = offer?.[1]?.trim()
  if (action && !/还是|或者/u.test(action)) {
    if (!safeSuggestion(action) || /是否|执行|运行|提交|发给|发到|发出|通知|上传|共享|分享|发布|开通|重置|覆盖|移除|确认|同意|[\x60@#\/\\]/u.test(action)) return null
    if (/补齐|补充|补全|整理|总结|汇总|检查|核对|分析|对比|比较|列出|生成|改写|修改|更新|修复|优化|解释|展开|梳理|验证|完善|精简|翻译/u.test(action)) return action + '。'
  }
  // Only use the reply to select the task. Never echo tool data into the draft.
  if (/(?:已更新|已完成|已修改|已修复|已生成|改好了)/u.test(body)) return '逐项验证刚才的改动，列出通过项和仍需修复的问题。'
  if (/链接/u.test(body) && /编辑态|阅读态|编辑模式|阅读模式|实时预览/u.test(body)
    && /不响应|没反应|无反应|不能点|无法点|点不开|不会打开|不可点|不能打开|无法打开|未生效|没有响应/u.test(body)) {
    return '检查链接在编辑态和阅读态的点击行为，修复后逐个验证。'
  }
  if (/还是|或者|两种|哪个|哪种|\bor\b/iu.test(lastLine) || /对比|区别|比较/u.test(body)) {
    return chinese ? '对比这几个方案的改动范围和风险，给出推荐方案和实施步骤。'
      : 'Compare the options and outline the steps for the recommended approach.'
  }
  if (body.length < 20 || /^[{[]/.test(body)) return null
  if (/报错|异常|故障|失败/u.test(body)) return '复现这个问题，检查相关日志并定位根因。'
  if (body.includes('\n|')) return chinese ? '核对表格里的数据，标出缺失或不一致的项。' : 'Check the table for missing or inconsistent entries.'
  return chinese ? '按优先级整理下一步的执行清单，标明每一项的验收标准。'
    : 'Turn the findings into a prioritized checklist with acceptance criteria.'
}

/** Retain only the current suggestion. Listen while at least one composer is mounted. */
export function sessionSuggestions(id: string, source: SessionEventSource, enabled: ObservableSnapshot<boolean>): SuggestionStore {
  const cached = bySource.get(source)
  if (cached) return cached
  const value = createSnapshotStore<string | null>(null)
  let request: AbortController | undefined
  let key: string | undefined
  let dismissed: string | undefined
  let stop: (() => void) | undefined
  let count = 0
  const refresh = () => {
    const entries = source.getSnapshot().entries
    const last = entries.findLast(isBoundary)?.event
    const answer = last?.type === 'turn/end' && last.data.reason.kind === 'completed' && enabled.getSnapshot()
      ? entries.findLast(item => item.event.type === 'assistant/message')?.event : undefined
    const current = last && answer?.type === 'assistant/message' && !answer.data.interrupted
      && last.type === 'turn/end' && answer.data.turn === last.data.turn
      ? { end: last.seq, answer: answer.data.message.id } : undefined
    const next = current && JSON.stringify(current)
    if (next === key) return
    request?.abort()
    key = next
    value.set(null)
    if (!current || key === dismissed) return
    const controller = new AbortController()
    request = controller
    void fetch(NEXT_PATH, {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: id, ...current }),
    }).then(async (response) => {
      if (response.status !== 200 && response.status !== 204) return
      const data: unknown = response.status === 200 ? await response.json() : null
      if (controller.signal.aborted) return
      if (data && typeof data === 'object' && 'text' in data && safeSuggestion(data.text)) {
        value.set(data.text)
      } else if (answer?.type === 'assistant/message') {
        const block = answer.data.message.content.at(-1)
        if (block?.type === 'text') value.set(localSuggestion(entries, block.text))
      }
    }).catch(() => { /* Older hosts and offline sessions keep the normal placeholder. */ })
      .finally(() => { if (request === controller) request = undefined })
  }
  const store = {
    getSnapshot: () => value.getSnapshot(),
    subscribe(listener: () => void) {
      const unsub = value.subscribe(listener)
      if (++count === 1) {
        const events = source.subscribe(() => {
          const { change } = source.getSnapshot()
          if (change.kind === 'replace' || (change.kind === 'append' && change.entries.some(isBoundary))) refresh()
        })
        const preference = enabled.subscribe(refresh)
        stop = () => { events(); preference() }
        refresh()
      }
      return () => {
        unsub()
        if (--count === 0) {
          stop?.()
          if (request) {
            request.abort()
            key = undefined
          }
        }
      }
    },
    dismiss() {
      dismissed = key
      request?.abort()
      value.set(null)
    },
  }
  bySource.set(source, store)
  return store
}
