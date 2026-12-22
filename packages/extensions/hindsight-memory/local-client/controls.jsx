import * as React from 'react'

const copy = {
  zh: ['个人偏好','项目经验','最近变更','排除来源','新增','编辑','忘记','撤销上次操作','保存','取消','恢复召回','重试','暂无记录','正在同步','已入库','同步失败','请输入一条简短的记忆','无法读取，请刷新后再试','刷新','确认忘记','旧版本失效','当前工作区','已删除','本地已保存','Wiki 本地索引','篇','监听中','更新中','异常，自动重试中'],
  en: ['Preferences','Experience','Changes','Excluded','Add','Edit','Forget','Undo last change','Save','Cancel','Restore','Retry','No entries','Syncing','Indexed','Sync failed','Enter one short memory','Refresh and try again','Refresh','Confirm forget','Retiring old version','Current workspace','Removed','Saved locally','Local Wiki index','docs','Watching','Updating','Retrying'],
}

export async function requestMemory(sessionId, action, revision, autoId, choice) {
  const response = await fetch('/api/maiko/recall', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Maiko-Memory': '1' },
    body: JSON.stringify({ sessionId, action, revision, autoId, choice }),
  })
  return response.json()
}

export function Controls({ manage, initial, t }) {
  const [pref, exp, changes, excluded, add, edit, forget, undo, save, cancel, restore, retry, empty, pending,
    done, failed, placeholder, error, refresh, confirm, retiring, scope, removed, local, wiki, docs, ready, updating, retrying] = copy[t('memory') === '记忆' ? 'zh' : 'en']
  const [page, setPage] = React.useState(initial?.page ?? 0)
  const [list, setList] = React.useState(null)
  const [draft, setDraft] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState('')
  const [failure, setFailure] = React.useState(false)
  const kind = page === 0 ? 'preference' : 'experience'
  async function load(action) {
    setBusy(true)
    try {
      const result = await manage(action, list?.revision)
      setFailure(!!result.error)
      setNote(result.error || result.receipt)
      if (!result.error) {
        setDraft(null)
        setList(result)
      }
    } catch {
      setFailure(true)
      setNote(error)
    } finally { setBusy(false) }
  }
  React.useEffect(() => { void load() }, [])
  const rows = list?.items.filter(row => row.kind === kind) ?? []
  const syncing = list && [...list.items, ...list.retired].some(row => ['queued','pending'].includes(row.status))
  React.useEffect(() => {
    if (!syncing || busy || draft || failure || page !== 1) return
    const timer = setTimeout(() => void load(), 3500)
    return () => clearTimeout(timer)
  }, [list, busy, draft, failure, page])
  function status(row) {
    if (row.status === 'failed') return <span className="mr-tools">
      <small role="alert">{failed} · {row.reason}</small>
      <button type="button" disabled={busy} onClick={() => load({ op: 'retry', target: row.id })}>{retry}</button>
    </span>
    return <small>{row.status === 'saved' ? done : ['local', 'queued'].includes(row.status) ? local : pending}</small>
  }
  return <span className="mr-controls">
    <span className="mr-tabs">{[pref, exp, changes, excluded].map((name, n) =>
      <button key={n} type="button" aria-pressed={page === n} disabled={busy || !!draft}
        onClick={() => { setPage(n); setNote('') }}>{name}</button>)}</span>
    {note && <span role={failure ? 'alert' : 'status'}>{note}</span>}
    <span className="mr-tools"><small>{scope}</small>
      <button type="button" disabled={busy} onClick={() => load()}>{refresh}</button>
      {list && page < 2 && !draft && <button type="button" disabled={busy} onClick={() => setDraft({ op: 'add', kind, text: '' })} aria-label={add}>＋ {add}</button>}
      {list?.changes.length > 0 && page === 2 && !draft && <button type="button" disabled={busy} onClick={() => load({ op: 'undo' })}>{undo}</button>}
    </span>
    {list?.wiki && !draft && <small role="status">{wiki} · {list.wiki.count} {docs} · {
      { ready, busy: updating, retry: retrying }[list.wiki.state]
    }</small>}
    {draft && <span className="mr-entry">
      {draft.target && <span>{draft.target}</span>}
      {draft.op !== 'forget' && <textarea autoFocus rows={4} aria-label={placeholder} placeholder={placeholder} maxLength={400}
        value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })}/>}
      <span className="mr-tools">
        <button type="button" disabled={busy || (draft.op !== 'forget' && !draft.text.trim())}
          onClick={() => load(draft)}>{draft.op === 'forget' ? confirm : save}</button>
        <button type="button" disabled={busy} onClick={() => setDraft(null)}>{cancel}</button>
      </span>
    </span>}
    {list && !draft && page < 2 && rows.map(({ text, ...row }, i) => <span key={i} className="mr-entry">
      <span>{text}</span><span className="mr-tools">
        {row.status && status(row)}
        <button type="button" disabled={busy} onClick={() => setDraft({ op: 'edit', kind, target: text, text })}>{edit}</button>
        <button type="button" disabled={busy} onClick={() => setDraft({ op: 'forget', kind, target: text })}>{forget}</button>
      </span>
    </span>)}
    {list && !draft && page === 1 && list.retired.map(row => <span key={row.id} className="mr-entry">{retiring}{status(row)}</span>)}
    {list && page === 2 && list.changes.map(({ at, before, after, kind }, i) => <span key={i} className="mr-entry">
      <small>{kind === 'preference' ? pref : kind === 'experience' ? exp : excluded} · {new Date(at).toLocaleString()}</small>
      {before && <del>{before}</del>}<span>{after || removed}</span>
    </span>)}
    {list && page === 3 && initial?.source && !list.excluded.includes(initial.source) && !note && <span className="mr-entry">
      {initial.source}<button type="button" disabled={busy} onClick={() => load({ op: 'exclude', target: initial.source })}>{t('exclude')}</button>
    </span>}
    {list && page === 3 && list.excluded.map(source => <span key={source} className="mr-entry">
      {source}<button type="button" disabled={busy} onClick={() => load({ op: 'restore', target: source })}>{restore}</button>
    </span>)}
    {list && !draft && !(page < 2 ? rows : page === 2 ? list.changes : list.excluded).length && !initial?.source && <small>{empty}</small>}
  </span>
}
