/** Edit the machine-local Whisper dictionary without reloading the speech engine. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { requestVoice, type DictionarySettings } from './vocabulary.ts'
import css from './VoiceInput.module.css'

const zh = {
  title: '热词与个人纠错词典', dynamic: '动态热词', description: '从当前文档名、工作区名和会话标题提取短词，仅用于本次本机听写。',
  words: '个人热词 · 每行一个，优先提示排在前面的词', rules: '个人纠错 · 每行一条，按原文替换',
  note: '本机 Whisper 使用。Web 和客户端共享，保存后下次听写生效。清空后保存即可删除。',
  save: '保存词典', reload: '重新读取', saved: '已保存', busy: '处理中…',
  invalid: '请检查词典内容和长度。', unavailable: '词典读写失败，请检查本机语音插件。',
  term: '热词限 20 个字符，以文字或数字开头，可含空格及 . + # _ -',
  limit: '热词和纠错规则各限 100 条。', rule: '请按「错词 => 正确写法」填写，两侧各限 64 个字符。',
  conflict: '另一端已修改，请先复制编辑内容，再重新读取。', duplicate: '同一错词只能设置一次。',
}
const en: typeof zh = {
  title: 'Hotwords and personal corrections', dynamic: 'Dynamic hotwords', description: 'Use short terms from the current document name, workspace and conversation title for this local recording.',
  words: 'Personal hotwords · one per line, most important first', rules: 'Literal corrections · one per line',
  note: 'Local Whisper on Web and desktop shares these settings. Save to apply on the next recording. Clear and save to remove entries.',
  save: 'Save dictionary', reload: 'Reload', saved: 'Saved', busy: 'Working…',
  invalid: 'Check the dictionary content and length.', unavailable: 'Cannot access the local Whisper dictionary.',
  term: 'Use up to 20 characters starting with a letter or digit. Spaces and . + # _ - are allowed.',
  limit: 'Up to 100 hotwords and 100 corrections.', rule: 'Use wrong => correct with up to 64 characters per side.',
  conflict: 'The dictionary changed elsewhere. Copy your edits before reloading.', duplicate: 'Remove duplicate source phrases.',
}

export function VocabularyPanel({ chinese }: { chinese: boolean }) {
  const t = chinese ? zh : en
  const [draft, setDraft] = useState<DictionarySettings>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  async function sync(settings?: DictionarySettings) {
    setBusy(true); setError(''); setStatus('')
    try {
      setDraft(await requestVoice<DictionarySettings>(settings ? { action: 'save', settings } : { action: 'read' }))
      if (settings) setStatus(t.saved)
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : ''
      setError(Object.hasOwn(t, code) ? t[code as keyof typeof t] : t.unavailable)
    } finally { setBusy(false) }
  }
  function edit(current: DictionarySettings, patch: Partial<DictionarySettings>) {
    setDraft({ ...current, ...patch })
    setError(''); setStatus('')
  }
  return <details className={css.vocabulary} onToggle={(event) => {
    if (event.currentTarget.open && !draft && !busy) void sync()
  }}>
    <summary>{t.title}</summary>
    {draft && <fieldset disabled={busy}>
      <label><input type="checkbox" checked={draft.dynamic} onChange={(e) => { edit(draft, { dynamic: e.target.checked }) }} /> {t.dynamic}</label>
      <small>{t.description}</small>
      <label>{t.words}<textarea rows={3} spellCheck={false} value={draft.hotwords} placeholder={'MAIKO\ndsphereAI'}
        onChange={(e) => { edit(draft, { hotwords: e.target.value }) }} /></label>
      <label>{t.rules}<textarea rows={4} spellCheck={false} value={draft.corrections}
        placeholder={chinese ? '上成一个 => 生成一个\nMacron格式 => Markdown格式' : 'Mark down file => Markdown file'}
        onChange={(e) => { edit(draft, { corrections: e.target.value }) }} /></label>
      <small>{t.note}</small>
    </fieldset>}
    <div>
      {draft && <Button variant="outline" size="sm" disabled={busy} onClick={() => { void sync(draft) }}>{t.save}</Button>}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void sync() }}>{t.reload}</Button>
      <span role="status">{busy ? t.busy : status}</span>
    </div>
    {error && <p role="alert">{error}</p>}
  </details>
}
