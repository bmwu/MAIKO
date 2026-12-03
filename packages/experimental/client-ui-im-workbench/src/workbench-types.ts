/** Browser-safe Workbench wire values for durable IM-backed Sessions. */
import type { SessionId } from '@deepseek-ai/dsh-session'

/** Platform family safe to expose without chat, bot, sender, or tenant identifiers. */
export type ImWorkbenchPlatform = 'feishu' | 'qq' | 'other'

/** Browser-safe identity of one durable IM-backed Session. */
export interface ImWorkbenchSession {
  /** Real Session opened by the ordinary Workbench conversation surface. */
  sessionId: SessionId
  /** Distinct platform families among its bindings; no platform identifiers cross the wire. */
  platforms: ImWorkbenchPlatform[]
  /** Number of bound external chats, without their ids or metadata. */
  chatCount: number
}

/** Complete replaceable Workbench projection emitted at the start of every Remote stream generation. */
export interface ImWorkbenchFrame {
  type: 'snapshot'
  sessions: ImWorkbenchSession[]
}
