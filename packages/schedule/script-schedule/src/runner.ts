import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import { resultDocument } from './result-document.ts'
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

/** Only explicit positive evidence enables the change gate. Suppression always wins.
 * @param text - Bounded JSON stdout.
 * @returns Whether a script requested analysis.
 */
export function changed(text: string): boolean {
  try {
    const value = JSON.parse(text) as Record<string, unknown> | null
    return value?.requires_agent !== false && (value?.changed === true || value?.requires_agent === true)
  } catch {
    return false
  }
}

/**
 * Never persist stdout or stderr in the script run history.
 * @param exit - Process exit code or null after a signal.
 * @param stdout - Bounded standard output.
 * @param stderr - Bounded diagnostics.
 * @param controller - Whether the Multica result contract is required.
 * @returns Run outcome for the scheduler.
 */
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
  if (data.deduplicated === true || data.quiet === true || data.business_outcome === 'no_op' || data.changed === false || data.requires_agent === false)
    return { ...code, status: 'unchanged' }
  return { ...code, status: 'success' }
}

/** Match known failures without recording arbitrary stdout, paths or secrets. */
function diagnostic(text: string): string {
  const rules: [RegExp, string][] = [
    [/capacity totals are inconsistent/i, 'capacityTotals'],
    [/capacity status counts are inconsistent/i, 'capacityCounts'],
    [/baseline/i, 'baseline'],
    [/network_timeout|timed? ?out|TimeoutExpired/i, 'networkTimeout'],
    [/network_unavailable|connection refused|connection reset/i, 'network'],
    [/incomplete_result|incomplete or inaccurate/i, 'incomplete'],
    [/FeishuError/i, 'feishu'],
    [/login_required|session_expired|token expired/i, 'login'],
    [/client_update_required/i, 'update'],
    [/unauthorized|authentication|forbidden|access.denied|credential|permission_denied|HTTP 40[13]/i, 'access'],
    [/SLS query/i, 'source'],
    [/ModuleNotFoundError|ImportError|cannot find module/i, 'dependency'],
    [/No such file|FileNotFoundError|ENOENT|can't open file/i, 'missing'],
    [/PermissionError|permission denied|EACCES/i, 'permission'],
    [/SyntaxError|syntax error/i, 'syntax'],
    [/disk is full|no space left/i, 'disk'],
    [/database is locked/i, 'locked'],
    [/invalid.*config|configuration|KeyError/i, 'config'],
    [/HTTP 429|rate.limit/i, 'limit'],
    [/upstream_unavailable|HTTP 50[234]/i, 'upstream'],
  ]
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? 'unknown'
}

/**
 * Create a local script launcher.
 * @param subprocess - Host process service.
 * @returns Launcher with bounded output and cancellation support.
 */
export function runner(subprocess: Context['subprocess']): Launch {
  return async ({ argv, cwd, controller, ai, reportChatId, models }, signal) => {
    const handle = subprocess.spawn({
      argv,
      cwd,
      signal,
      graceMs: 1500,
      env: {
        ...(controller ? { MULTICA_CONTROLLER_ACTIVITY: '1' } : {}),
        ...(models ? { MAIKO_AI_ROUTE: JSON.stringify(models) } : {}),
        ...(reportChatId ? { MAIKO_FEISHU_CHAT_ID: reportChatId } : {}),
      },
      stdio: { stdin: 'ignore', stdout: { maxBytes: 65536 }, stderr: { maxBytes: 8192 } },
    })
    const { exitCode } = await handle.done
    if (!(await handle.waitForExit(signal))) {
      handle.terminate()
      await handle.waitForExit()
    }
    const { stdout, stderr } = handle.collected
    if (!stdout || !stderr) return { status: 'failed', reason: 'process' }
    const out = stdout.readFrom(0)
    if (out.lossy) return { status: 'failed', reason: 'overflow' }
    const err = stderr.readFrom(0).text
    const result = classify(exitCode, out.text, err, controller)
    if (result.status === 'failed' || result.status === 'transient') result.reason = diagnostic(err + '\n' + out.text)
    if (models) {
      const markers = err.split(/\r?\n/)
      if (markers.includes('MAIKO_AI_STATUS=failed')) result.aiStatus = 'failed'
      else if (models.backup && markers.includes('MAIKO_AI_STATUS=backup')) result.aiStatus = 'backup'
      else if (markers.includes('MAIKO_AI_STATUS=primary')) result.aiStatus = 'primary'
    }
    if (result.status === 'success' || result.status === 'unchanged') {
      const document = await resultDocument(argv, out.text)
      if (document) result.resultDocument = document
    }
    if (!ai) return result
    if (ai.when === 'changed' && result.status === 'success' && !changed(out.text)) {
      return { ...result, status: 'unchanged' }
    }
    return { ...result, output: out.text }
  }
}
