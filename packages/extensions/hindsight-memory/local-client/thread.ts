import type { Agent } from '@deepseek-ai/dsh-agent'
import { tokens } from './manager.ts'
import { validText } from './preferences.ts'

type Session = Agent['session']
export interface Focus {
  id: string
  topic: string
  until: number
  remaining: number
  target?: string
  sources?: Array<{ source: string; draft: boolean }>
}

// Only a subject-free history question can reuse a prior subject. Ordinary
// continuations ("继续", "好") and questions with a new subject start fresh.
const follow = /(?:那么|那|这个|它|所以|后来|当时|之前|上次|原来|以前|当初|最后|又|再|是|呢|的|为什么|怎么|如何|为啥|原因|这么|这样|决定|定|做|处理|说|考虑|结论|方案|结果|然后|依据|什么|[，？?。 ])/gu
const temporal = /当时|之前|上次|原来|以前|当初|后来|依据|原因|为什么|为啥|怎么定|如何决定/
const unsuitable = /不要|不用|别查|别记|不查|不参考|仅看|只看|仅这次|这次不用|翻译|改写|润色|举例|示例|[“”「」]|@|https?:|\d{7}|密钥|手机号|身份证|银行卡|邮箱|授权|权限|接手|新话题|换个话题/
const generic = new Set((
  '关于|这个|那个|之前|之前的|上次|上回|当时|帮我|一下|介绍|看看|分析|聊聊|讨论|说说|继续|结论|问题|方案|为什么|怎么|如何|什么|决定|处理|原因|结果|历史|查询|搜索|好的|谢谢|可以|文档|整理|写个'
  + '|定的|需要|按照|一下子|回忆|请问|还有|后来|然后|相关|还是|知道|以前|这样|这么|目前|现在|记忆|话题|刚才|那次|事情'
).split('|'))

export function threads() {
  const recent = new WeakMap<Session, Focus>()
  return {
    clear(session: Session) { recent.delete(session) },
    start(session: Session, prompt: string, id: string) {
      const prior = recent.get(session)
      recent.delete(session)
      if (!validText(prompt)) return {}
      const previous = prior && prior.until > Date.now() ? prior : undefined
      if (unsuitable.test(prompt)) return { previous }
      if (!prompt.replace(follow, '')) {
        if (!previous?.remaining || !temporal.test(prompt)) return { skip: true }
        previous.remaining--
        recent.set(session, previous)
        return { current: previous, inherited: true }
      }
      const terms = tokens(prompt.replace(/^(?:那|请|帮我|聊聊|说说|介绍一下|上次|之前|查一下|关于)+/, '')).filter(t => !generic.has(t)).slice(0, 8)
      const area = /生活目录|生活[/区]|个人生活|我的投资|我的持仓|家庭理财/.test(prompt) ? ' 生活区' : ''
      const current: Focus = { id, topic: terms.join(' ').slice(0, 100) + area, until: Date.now() + 10 * 60000, remaining: 3 }
      if (terms.length && prompt.length <= 120) recent.set(session, current)
      return { previous, current }
    },
  }
}
