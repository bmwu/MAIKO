import * as React from 'react'
import { fileAddressFor } from '../../../util/workspace-path/src/index.ts'
import { sessionDirectory } from '../../../api/session-controller/src/client/sessions/directories.ts'
import { turnMemories } from './turns.ts'
import { Controls, requestMemory } from './controls.jsx'
import css from './memory.css'

const ns = 'maikoRecall'
const slot = 'conversation.chat.assistant-actions'
const zh = {
  review: '待确认忘记', forget: '确认忘记', forgotten: '已忘记',
  modify: '建议更新', replace: '确认替换', updated: '已纠正', before: '原记录', after: '新内容',
  suggest: '建议记住', saved: '已记住', unchanged: '无变化', dismiss: '忽略', accept: '确认记住', failed: '未保存', preference: '个人偏好',
  manage: '管理', back: '返回', exclude: '不再召回', experience: '项目经验', receipt: '记忆操作',
  memory: '记忆', title: '本轮记忆', none: '本轮没有附加历史记忆。', draft: '草稿',
  context: '上下文', unit: '字符', close: '关闭', count: '条', open: '打开原文',
  sessions: '历史会话', unavailable: '未取得正文', copy: '复制接手指令', copied: '已复制', noSession: '当前范围未找到匹配的会话。',
  moved: '当前工作目录已改变，无法打开原文。',
}
const en = {
  review: 'Review removal', forget: 'Confirm removal', forgotten: 'Forgotten',
  modify: 'Review update', replace: 'Replace', updated: 'Corrected', before: 'Before', after: 'After',
  suggest: 'Suggested', saved: 'Remembered', unchanged: 'Unchanged', dismiss: 'Dismiss', accept: 'Remember', failed: 'Not saved', preference: 'Preference',
  manage: 'Manage', back: 'Back', exclude: 'Exclude source', experience: 'Experience', receipt: 'Memory action',
  memory: 'Memory', title: 'Turn memory', none: 'No memories were attached to this turn.', draft: 'Draft',
  context: 'Context', unit: 'characters', close: 'Close', count: '', open: 'Open source',
  sessions: 'Conversation history', unavailable: 'Transcript unavailable', copy: 'Copy handover command', copied: 'Copied',
  noSession: 'No matching conversations in this scope.',
  moved: 'The working directory changed. Cannot open the source.',
}

function Book() {
  return <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor"
    strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 5c-2-1.6-4.8-2-8-1v12c3.2-1 6-.6 8 1 2-1.6 4.8-2 8-1V4c-3.2-1-6-.6-8 1Zm0 0v12"/>
  </svg>
}

function Conversation({ item: { source, conversation, excerpt }, t }) {
  const [copied, setCopied] = React.useState(false)
  const command = (conversation.personal ? '接手生活区会话 ' : '接手会话 ') + conversation.code
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return <span className="mr-entry">
    <span className="mr-history-info">{source} · {new Date(conversation.time).toLocaleString()}</span>
    <strong>{conversation.title}</strong>
    {excerpt && <span className="mr-excerpt">{excerpt}</span>}
    <span className="mr-history-info">
      <span>{conversation.code}</span>
      {conversation.missing ? <span>{t('unavailable')}</span>
        : <button type="button" title={command} onClick={copy}>{copied ? t('copied') : t('copy')}</button>}
    </span>
  </span>
}

// Native popover keeps focus, Escape and outside dismissal consistent with the
// desktop browser. Position in the top layer, even inside a clipped chat column.
function Memory({ messageId, useMemories, useLatest, openSource, manage, t }) {
  const result = useMemories(records => records.get(messageId))
  const human = useLatest(last => last?.answer === messageId ? last.human : null)
  const [notice, setNotice] = React.useState(null)
  const [saving, setSaving] = React.useState(false)
  React.useEffect(() => {
    if (!human) return
    let active = true
    manage(undefined, undefined, human).then(({ notice }) => {
      if (active) setNotice(notice)
    }).catch(() => {})
    return () => { active = false }
  }, [human])
  const current = human && notice?.id === human ? notice : null
  async function choose(choice) {
    setSaving(true)
    try {
      const { notice, error } = await manage(undefined, undefined, human, choice)
      setNotice(error ? { ...current, error } : notice)
    } catch { setNotice({ ...current, error: t('failed') }) }
    finally { setSaving(false) }
  }
  const [open, setOpen] = React.useState(false)
  const [controls, setControls] = React.useState(null)
  const [moved, setMoved] = React.useState(false)
  const button = React.useRef(null)
  const panel = React.useRef(null)
  const id = React.useId()
  const count = result ? [result.items.length, t('count')].filter(Boolean).join(' ') : ''
  const elapsed = result?.elapsedMs === undefined ? '' : result.elapsedMs + ' ms'
  const receipt = result?.items.find(item => item.receipt)?.excerpt
  const review = current?.forget ? 'review' : current?.target ? 'modify' : 'suggest'
  const status = current?.error ? 'failed' : !current?.receipt ? review
    : current.receipt.startsWith('已忘记') ? 'forgotten'
    : current.receipt.startsWith('已纠正') ? 'updated'
    : current.receipt.startsWith('已记住') ? 'saved' : 'unchanged'
  const label = current ? t('memory') + ' · ' + t(status)
    : receipt ? t('memory') + ' · ' + (receipt.match(/^已(?:记住|纠正|忘记|撤销)/)?.[0] || t('receipt'))
    : [t('memory'), count].filter(Boolean).join(' ')

  React.useLayoutEffect(() => {
    if (!open) return
    const target = button.current
    const dialog = panel.current
    const place = () => {
      const r = target.getBoundingClientRect()
      const top = Math.max(12, parseFloat(getComputedStyle(dialog).getPropertyValue('--dsh-frame-overlay-top')) || 0)
      const above = r.top - top - 8
      const below = innerHeight - r.bottom - 20
      const up = above >= Math.min(440, dialog.scrollHeight) || above >= below
      dialog.style.maxHeight = Math.min(440, Math.max(80, up ? above : below)) + 'px'
      dialog.style.left = Math.max(12, Math.min(r.left, innerWidth - dialog.offsetWidth - 12)) + 'px'
      dialog.style.top = Math.max(top, up ? r.top - dialog.offsetHeight - 8 : r.bottom + 8) + 'px'
    }
    const scrolled = event => { if (!dialog.contains(event.target)) dialog.hidePopover() }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(dialog)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', scrolled, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', scrolled, true)
    }
  }, [open, result])

  return <span data-maiko-memory={result ? "hit" : "empty"} data-action-ongoing={open || undefined}>
    <button type="button" ref={button} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}
      aria-label={label} title={[label, elapsed].filter(Boolean).join(' · ')}>
      <Book/><span>{label}</span>{elapsed && <span>· {elapsed}</span>}
    </button>
    <span id={id} ref={panel} role="dialog" aria-label={t('title')} popover="auto" data-maiko-recall-panel=""
      onToggle={e => {
        setOpen(e.newState === 'open')
        setMoved(false)
        setControls(null)
      }}>
      {open && <>
        <span className="mr-heading"><strong>{controls ? t('memory') : t('title')}</strong>
          <span>{!controls && [count, elapsed].filter(Boolean).join(' · ')}</span>
          <button className="mr-manage" type="button" onClick={() => setControls(controls ? null : {})}>{controls ? t('back') : t('manage')}</button>
          <button type="button" aria-label={t('close')} popoverTarget={id} popoverTargetAction="hide">×</button>
        </span>
        {!controls && current && <span className="mr-entry">
          <strong>{t(current.kind)}</strong>
          {current.target && <span>{t('before')} · {current.target}</span>}
          <span>{current.target && t('after') + ' · '}{current.text}</span>
          {current.error ? <span role="alert">{current.error}</span> : current.receipt
            ? <span role="status">{current.receipt}</span>
            : <span className="mr-tools">
              <button type="button" disabled={saving} onClick={() => choose('accept')}>{t(current.forget ? 'forget' : current.target ? 'replace' : 'accept')}</button>
              <button type="button" disabled={saving} onClick={() => choose('dismiss')}>{t('dismiss')}</button>
            </span>}
        </span>}
        {controls ? <Controls manage={manage} initial={controls} t={t}/> : !result ? !current && <span>{t('none')}</span> : <>
          {!result.items.length && <span>{t('noSession')}</span>}
          {result.items.map(({ source, excerpt, draft, conversation, receipt, experience }, index) => conversation
            ? <Conversation key={conversation.code} item={{ source, conversation, excerpt }} t={t}/>
            : receipt || experience ? <span className="mr-entry" key={index}>
              <strong>{t(receipt ? 'receipt' : 'experience')}</strong><span>{excerpt}</span>
              <button type="button" onClick={() => setControls({ page: experience ? 1 : 2 })}>{t('manage')}</button>
            </span> : <span className="mr-entry" key={index}>
              <button type="button" title={source} aria-label={t('open') + ' ' + source}
                onClick={() => {
                  if (openSource(source)) panel.current.hidePopover()
                  else setMoved(true)
                }}>
                <Book/><span>{source.split('/').pop()}</span>{draft && <small>{t('draft')}</small>}
              </button>
              <span>{excerpt}</span>
              <button type="button" onClick={() => setControls({ page: 3, source })}>{t('exclude')}…</button>
            </span>)}
          {moved && <span role="alert">{t('moved')}</span>}
          <span className="mr-meta"><span>{result.bank === 'session-history' ? t('sessions') : result.bank}</span><span>{t('context')} {result.chars} {t('unit')}</span></span>
        </>}
      </>}
    </span>
  </span>
}

export const inject = ['slots', 'locale', 'sessions', 'sidebarRight']
export function apply(ctx) {
  const views = new WeakMap()
  ctx.effect(() => ctx.locale.register(ns, { zh, en }), 'maiko-recall: text')
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  }, 'maiko-recall: styles')
  ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({
    name: slot, id: 'maiko-recall', order: 100, locale: ns,
    inject(sessionId) {
      const binding = ctx.sessions.binding(sessionId)
      const directory = () => sessionDirectory(ctx.sessions, sessionId)
      if (!binding || directory() !== MAIKO_RECALL_ROOT) return { hooks: { memories: empty, latest: empty }, openSource: null }
      if (!views.has(binding)) views.set(binding, turnMemories(binding.eventSource))
      return {
        hooks: { memories: views.get(binding), latest: views.get(binding).latest },
        manage(action, revision, autoId, choice) {
          if (directory() !== MAIKO_RECALL_ROOT) throw new Error('Workspace changed')
          return requestMemory(sessionId, action, revision, autoId, choice)
        },
        openSource(path) {
          const cwd = directory()
          if (cwd !== MAIKO_RECALL_ROOT) return false
          ctx.sidebarRight.openResource(fileAddressFor(sessionId, cwd, path))
          return true
        },
      }
    },
  }, props => props.openSource && <Memory {...props} key={props.messageId}/>)), 'maiko-recall: action')
}
const empty = { getSnapshot: () => null, subscribe: () => () => {} }
