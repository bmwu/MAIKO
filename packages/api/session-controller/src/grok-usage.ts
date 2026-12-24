/** Read the local CLI's interactive usage panel without submitting a prompt. */
import { rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { grokDirectory } from './grok-build.ts'
import type { ModelQuotaWindow } from './types.ts'

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/**
 * Decode the two monthly allowances from the usage panel.
 * @param panel - Terminal output without control sequences.
 * @param now - Date used to infer the UTC reset year.
 * @returns Both quota windows or null for incomplete output.
 */
export function grokWindows(panel: string, now: Date): ModelQuotaWindow[] | null {
  const match = /Resets ([A-Z][a-z]{2}) (\d{1,2})\b/.exec(panel)
  const month = months.indexOf(match?.[1] ?? '')
  if (!match || month < 0) return null
  const day = Number(match[2])
  const year = now.getUTCFullYear() + (month < now.getUTCMonth() ? 1 : 0)
  const date = new Date(Date.UTC(year, month, day))
  if (date.getUTCMonth() !== month) return null
  const resetDay = date.toISOString().slice(0, 10)
  const windows: ModelQuotaWindow[] = []
  for (const [name, label] of [['Auto', 'Grok Models'], ['API', 'Other Models']] as const) {
    const value = new RegExp('\\b' + name + '\\b[^%\\r\\n]{0,90}?([0-9]+(?:\\.[0-9]+)?)% used').exec(panel)
    if (!value || Number(value[1]) > 100) return null
    windows.push({ label, minutes: null, resetsAt: null, resetDay, usedPercent: Number(value[1]) })
  }
  return windows
}

/**
 * Confirm only a recognized built-in usage command.
 * @param subprocess - Terminal launcher.
 * @param executable - Local Grok Build CLI executable.
 * @param parent - Cancellation signal for the quota request.
 * @returns The two monthly allowances reported by the CLI.
 */
export async function readGrokUsage(subprocess: Pick<SubprocessRuntime, 'spawnTerminal'>, executable: string, parent: AbortSignal): Promise<ModelQuotaWindow[]> {
  const cwd = await grokDirectory()
  // A cold CLI can spend several seconds signing in before /usage is available.
  const phase = new AbortController()
  const signal = AbortSignal.any([parent, phase.signal])
  const deadline = setTimeout(() => { phase.abort() }, 10_000)
  try {
    const terminal = await subprocess.spawnTerminal({
      argv: [executable, '--trust'], cwd, rows: 42, cols: 130, terminalType: 'xterm-256color',
      env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', CURSOR_API_KEY: '' }, graceMs: 500, signal,
    })
    void terminal.done.catch(() => {})
    const stop = () => {
      terminal.output.destroy()
      void terminal.terminate().catch(() => {})
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      signal.throwIfAborted()
      terminal.output.setEncoding('utf8')
      let stage = 0
      let buffer = ''
      for await (const chunk of terminal.output) {
        signal.throwIfAborted()
        buffer = (buffer + String(chunk)).slice(-32_768)
        if (buffer.includes('\x1b[6n')) {
          await terminal.write('\x1b[1;1R')
          buffer = buffer.replaceAll('\x1b[6n', '')
        }
        const screen = stripVTControlCharacters(buffer)
        if (/log in|not logged in|failed to load usage|usage details are not available/i.test(screen)) break
        if (stage === 0 && screen.includes('Plan, search, build')) {
          stage++
          buffer = ''
          // Cursor treats a full slash command sent in one write as pasted prompt text.
          for (const key of '/usage') {
            await delay(70, undefined, { signal })
            await terminal.write(key)
          }
        } else if (stage === 1 && screen.includes('Show plan and on-demand usage') && screen.includes('/usage')) {
          stage++
          buffer = ''
          deadline.refresh()
          await terminal.write('\r')
        } else if (stage === 2) {
          const windows = grokWindows(screen, new Date())
          if (windows) return windows
        }
      }
      throw new Error('Grok Build quota unavailable')
    } finally {
      signal.removeEventListener('abort', stop)
      await terminal.terminate()
    }
  } finally {
    clearTimeout(deadline)
    await rm(cwd, { recursive: true, force: true })
  }
}
