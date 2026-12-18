import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { Launch, Result } from './engine.ts'

const transient = [
  'timeout',
  'timed out',
  'deadline exceeded',
  'connection refused',
  'connection reset',
  'remote end closed',
  'service unavailable',
  'bad gateway',
  'database system is in recovery mode',
  'query incomplete',
  'result is incomplete',
  'incomplete or inaccurate',
  'mysql connection failed',
  'mysql lookup failed',
  'mysql 只读数据源不可达',
  'temporarily unavailable',
  'another executor run is active',
  'http 429',
  'http 502',
  'http 503',
  'http 504',
]

/** Never persist stdout, stderr, notification cards or secrets. Only classify bounded output. */
export function classify(exit: number | null, stdout: string, stderr: string, controller: boolean): Result {
  const code = exit === null ? {} : { exitCode: exit }
  let data: Record<string, unknown> = {}
  try {
    const value: unknown = JSON.parse(stdout)
    if (value && typeof value === 'object' && !Array.isArray(value)) data = value as Record<string, unknown>
  } catch {
    /* plain output is allowed for locally registered commands */
  }
  if (exit !== 0 || data.ok === false || data.business_outcome === 'failed') {
    const error = typeof data.error === 'string' ? data.error : stderr || stdout
    return {
      ...code,
      status:
        exit === 75 || (controller && transient.some(marker => error.toLowerCase().includes(marker)))
          ? 'transient'
          : 'failed',
    }
  }
  if (controller && data.ok !== true) return { ...code, status: 'failed' }
  if (data.skipped === true || data.business_outcome === 'skipped') return { ...code, status: 'skipped' }
  if (data.deduplicated === true || data.quiet === true || data.business_outcome === 'no_op' || data.changed === false)
    return { ...code, status: 'unchanged' }
  return { ...code, status: 'success' }
}

export function runner(subprocess: Context['subprocess']): Launch {
  return async ({ argv, cwd, controller }, signal) => {
    const handle = subprocess.spawn({
      argv,
      cwd,
      signal,
      graceMs: 1500,
      env: controller ? { MULTICA_CONTROLLER_ACTIVITY: '1' } : {},
      stdio: { stdin: 'ignore', stdout: { maxBytes: 65536 }, stderr: { maxBytes: 8192 } },
    })
    const { exitCode } = await handle.done
    if (!(await handle.waitForExit(signal))) {
      handle.terminate()
      await handle.waitForExit()
    }
    const { stdout, stderr } = handle.collected
    if (!stdout || !stderr) return { status: 'failed' }
    const out = stdout.readFrom(0)
    if (out.lossy) return { status: 'failed' }
    return classify(exitCode, out.text, stderr.readFrom(0).text, controller)
  }
}
