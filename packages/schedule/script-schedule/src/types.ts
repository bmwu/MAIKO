/** The wire never accepts a command, cwd, environment, or process identifier. */
export interface ScriptChoice {
  id: string
  title: string
  cron: string
  zone: string
  timeoutSeconds: number
}
export type RunStatus =
  | 'running'
  | 'success'
  | 'unchanged'
  | 'failed'
  | 'timeout'
  | 'cancelled'
  | 'interrupted'
  | 'skipped'
  | 'transient'
export interface ScriptRun {
  id: string
  source: 'manual' | 'scheduled' | 'retry'
  scheduled: number
  attempt: number
  start: number
  end?: number | undefined
  status: RunStatus
  exitCode?: number | undefined
}
export interface ScriptTask extends ScriptChoice {
  enabled: boolean
  next: number
  retry?: number | undefined
  history: ScriptRun[]
}
export interface ScriptSnapshot {
  state: 'ready' | 'unconfigured' | 'otherHost' | 'invalid' | 'busy' | 'unavailable'
  choices: ScriptChoice[]
  tasks: ScriptTask[]
}
export interface ScriptCommand {
  action: 'create' | 'edit' | 'pause' | 'resume' | 'run' | 'cancel' | 'delete'
  id: string
  title?: string
  cron?: string
  zone?: string
}
export interface ScriptResponse {
  snapshot: ScriptSnapshot
  error?: 'invalid' | 'busy' | 'unavailable'
}
