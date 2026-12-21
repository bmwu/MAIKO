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
  delivery?: 'sent' | 'failed' | 'skipped' | undefined
  exitCode?: number | undefined
}
export interface ScriptTask extends ScriptChoice {
  program?: ScriptProgram | undefined
  enabled: boolean
  next: number
  retry?: number | undefined
  history: ScriptRun[]
}
export interface ScriptSnapshot {
  state: 'ready' | 'otherHost' | 'invalid' | 'busy' | 'unavailable'
  choices: ScriptChoice[]
  tasks: ScriptTask[]
}
export interface ScriptCommand {
  action: 'create' | 'edit' | 'pause' | 'resume' | 'run' | 'cancel' | 'delete'
  id: string
  program?: ScriptProgram | undefined
  title?: string
  cron?: string
  zone?: string
}
export interface ScriptResponse {
  snapshot: ScriptSnapshot
  error?: 'invalid' | 'busy' | 'unavailable'
}
