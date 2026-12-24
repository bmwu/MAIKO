/** MAIKO-only vocabulary for a single recording. No draft, message or document body is read. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { TranscriptionRequest } from '@deepseek-ai/dsh-experimental-api-speech-to-text/types'
import type { SpeechProviderId, Transcript } from '@deepseek-ai/dsh-experimental-speech-to-text/types'
import type { VoiceInputProps } from './VoiceInput.tsx'

/** Provider that accepts local context hints. */
export const whisper = 'whisper-large-v3-turbo' as SpeechProviderId
/** Shared settings and the revision needed to prevent stale saves. */
export interface DictionarySettings {
  dynamic: boolean
  hotwords: string
  corrections: string
  revision: string
}

type Session = VoiceInputProps['sessionId']
interface DocumentPanel {
  mounted: { getSnapshot(): Session }
  active(): { kind: string; title: string } | undefined
}

/**
 * Freeze a few distinctive names from the active session at microphone start.
 * @param ctx - Client services for the active window.
 * @param id - Session owning the recording.
 * @returns Bounded context terms without document contents.
 */
export function captureTerms(ctx: Context, id: Session): string[] {
  if (!id) return []
  const terms = new Map<string, string>()
  function collect(name: string | undefined): void {
    if (!name || name.length > 160 || /[:/\\@=]|(?:sk|ghp|token|secret|password)[-_]|密钥|密码/i.test(name)) return
    for (const [word] of name.matchAll(/[a-zA-Z0-9+#._-]+|\p{Script=Han}+/gu)) {
      if (word.length < 2 || word.length > 20 || !/^\p{L}/u.test(word) || /^[a-f\d]{8,}$/i.test(word)
        || /^(?:新会话|新聊天|default-workspace|README|Untitled|New|Chat)$/i.test(word)) continue
      if (!terms.has(word.toLowerCase())) terms.set(word.toLowerCase(), word)
    }
  }
  const panel: DocumentPanel | undefined = ctx.get('sidebarRight')
  const tab = panel?.mounted.getSnapshot() === id ? panel.active() : undefined
  if (tab?.kind === 'text') collect(tab.title.replace(/\.[a-z\d]+$/i, ''))
  const sessions = ctx.get('sessions')
  if (sessions) {
    collect(sessionDirectory(sessions, id)?.split(/[/\\]/).pop())
    collect(sessions.list.getSnapshot().byId[id]?.title)
  }
  return [...terms.values()].slice(0, 8)
}

/**
 * Send a request to the authenticated local voice plugin.
 * @param body - Dictionary or transcription request.
 * @param signal - Optional caller cancellation.
 * @returns The decoded response for the requested operation.
 */
export async function requestVoice<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/maiko/voice', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Maiko-Voice': '1' },
    body: JSON.stringify(body), signal: signal ?? null,
  })
  const result = await response.json() as { error?: string }
  if (!response.ok) throw new Error(result.error ?? 'unavailable')
  return result as T
}

/**
 * Submit a local recording with contextual terms.
 * @param request - The recorded WAV and recognition preferences.
 * @param terms - Terms captured when recording started.
 * @param signal - Recording lifetime.
 * @returns The corrected transcript for draft insertion.
 */
export function transcribeWithTerms(request: TranscriptionRequest, terms: string[], signal: AbortSignal): Promise<Transcript> {
  return requestVoice({ action: 'transcribe', ...request, terms }, signal)
}
