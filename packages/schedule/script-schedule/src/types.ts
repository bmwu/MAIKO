import type { TaskPolicy } from '@deepseek-ai/dsh-schedule/client'

/** A command is an executable and an argument vector. No implicit shell or environment overrides. */
export interface ScriptProgram {
  executable: string
  args: string[]
  cwd: string
  timeoutSeconds: number
  ai?: {
    when: 'changed' | 'success' | 'failure'
    prompt: string
  } | undefined
}
/** Public schedule defaults for a locally registered program. */
export interface ScriptChoice {
  id: string
  title: string
  cron: string
  zone: string
  timeoutSeconds: number
}
/** Execution state independent of AI delivery status. */
export type RunStatus =
  | 'running'
  | 'success'
  | 'unchanged'
  | 'failed'
  | 'timeout'
  | 'startup'
  | 'cancelled'
  | 'interrupted'
  | 'skipped'
  | 'transient'
/** One attempt recorded without the process output. */
export interface ScriptRun {
  id: string
  source: 'manual' | 'scheduled' | 'retry'
  scheduled: number
  attempt: number
  start: number
  end?: number | undefined
  status: RunStatus
  delivery?: 'sent' | 'failed' | 'skipped' | undefined
  /** Bounded diagnostic category, never raw subprocess output. */
  reason?: string | undefined
  exitCode?: number | undefined
}
/** Schedule settings and recent attempts visible in the desktop editor. */
export interface ScriptTask extends ScriptChoice {
  policy?: TaskPolicy | undefined
  incident?: string | undefined
  notificationFailed?: boolean | undefined
  program?: ScriptProgram | undefined
  enabled: boolean
  next: number
  retry?: number | undefined
  history: ScriptRun[]
}
/** Scheduler availability, registered choices and configured tasks. */
export interface ScriptSnapshot {
  state: 'ready' | 'otherHost' | 'invalid' | 'busy' | 'unavailable'
  choices: ScriptChoice[]
  tasks: ScriptTask[]
}
/** Requested action and optional configuration for one task. */
export interface ScriptCommand {
  policy?: TaskPolicy | undefined
  action: 'create' | 'edit' | 'pause' | 'resume' | 'run' | 'cancel' | 'delete'
  id: string
  program?: ScriptProgram | undefined
  title?: string
  cron?: string
  zone?: string
}
/** Updated scheduler view and any rejected command reason. */
export interface ScriptResponse {
  snapshot: ScriptSnapshot
  error?: 'invalid' | 'busy' | 'unavailable'
}
