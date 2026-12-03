/** Host-to-Client projection for the IM-backed Workbench Chat project. */
import type { Context } from '@deepseek-ai/cordis'
import type { ImSessionRecord } from '@deepseek-ai/dsh-im'
import type {} from '@deepseek-ai/dsh-im'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ImWorkbenchFrame, ImWorkbenchPlatform, ImWorkbenchSession,
} from './workbench-types.ts'

export type * from './workbench-types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Remote owner for the browser-safe external-chat Session roster. */
    imWorkbench: ImWorkbenchService
  }
}

/**
 * Project one private IM record to the only facts the browser needs.
 * @param record - Host-owned IM Session record containing private bindings.
 * @returns the browser-safe Session id, coarse platforms, and binding count.
 */
export function workbenchSession(record: ImSessionRecord): ImWorkbenchSession {
  const platforms = new Set<ImWorkbenchPlatform>()
  for (const binding of record.bindings) {
    const key = String(binding.chat)
    const divider = key.indexOf('|')
    const bot = divider < 0 ? '' : key.slice(0, divider)
    const prefix = bot.split(':', 1)[0]
    platforms.add(prefix === 'lark' ? 'feishu' : prefix === 'qq' ? 'qq' : 'other')
  }
  return {
    sessionId: record.sessionId,
    platforms: [...platforms].sort(),
    chatCount: record.bindings.length,
  }
}

/** Remote owner that follows the IM Host's catalog signal and publishes complete privacy-filtered replacements. */
export default class ImWorkbenchService extends TypertRemoteService {
  static inject = ['im']

  constructor(ctx: Context) {
    super(ctx, 'imWorkbench', { namespace: 'imWorkbench' })
  }

  /**
   * Follow durable IM Sessions without exposing their platform identities or runtime configuration.
   * @param signal - Remote generation lifetime.
   * @returns a complete initial snapshot followed by coalesced replacements.
   */
  @Remote({ mode: 'stream' })
  async *watchWorkbench(signal: AbortSignal): AsyncIterable<ImWorkbenchFrame> {
    let next = Promise.withResolvers<void>()
    const notify = (): void => { next.resolve() }
    const stop = this.ctx.on('im/session/catalog-changed', notify)
    signal.addEventListener('abort', notify, { once: true })
    try {
      while (!signal.aborted) {
        const sessions = this.ctx.im.sessions.list().map(workbenchSession)
          .sort((left, right) => String(left.sessionId).localeCompare(String(right.sessionId)))
        yield { type: 'snapshot', sessions }
        await next.promise
        next = Promise.withResolvers<void>()
      }
    } finally {
      stop()
      signal.removeEventListener('abort', notify)
    }
  }
}
