import { createHash } from 'node:crypto'
import { openSync, constants, fstatSync, readFileSync, closeSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { taskPolicySchema } from '@deepseek-ai/dsh-schedule'
import { hostname } from 'node:os'
import type { ScriptChoice, ScriptProgram, ScriptPolicy } from './types.ts'

/** Restrict process configuration to the two local CLI integrations. */
export const scriptModelSchema = z.strictObject({
  provider: z.enum(['maiko-claude', 'maiko-codex']),
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,159}$/),
})
/** Script-only extension of the shared task policy. */
export const scriptPolicySchema = taskPolicySchema.extend({
  models: z.strictObject({ primary: scriptModelSchema, backup: scriptModelSchema.optional() })
    .refine(({ primary, backup }) => !backup || primary.provider !== backup.provider || primary.model !== backup.model).optional(),
})

/** Resolved launch settings for a registered or desktop-authored task. */
export interface Definition {
  choice: ScriptChoice
  argv: string[]
  cwd: string
  fingerprint: string
  reportChatId?: string
  models?: ScriptPolicy['models']
  controller: boolean
  ai?: ScriptProgram['ai']
}
const path = z
  .string()
  .max(4096)
  .refine(value => isAbsolute(value) && !value.includes('\0'))
const custom = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  title: z.string().trim().min(1).max(100),
  cron: z.string().max(128),
  zone: z.string().max(80),
  timeoutSeconds: z.int().min(1).max(3600),
  executable: path,
  args: z
    .array(
      z
        .string()
        .max(4096)
        .refine(s => !s.includes('\0')),
    )
    .max(32),
  cwd: path,
})
/** Validate a custom local program and its optional AI delivery policy. */
export const programSchema = custom.pick({ executable: true, args: true, cwd: true, timeoutSeconds: true }).extend({
  ai: z.strictObject({
    when: z.enum(['changed', 'success', 'failure']),
    prompt: z.string().trim().min(1).max(8000),
  }).optional(),
})

/** Bind an inline definition to this desktop and its exact launch and delivery settings.
 * @param choice - Saved schedule identity and display fields.
 * @param program - Validated local execution settings.
 * @returns A definition outside the legacy registration namespace.
 */
export function inlineDefinition(choice: ScriptChoice, program: ScriptProgram): Definition {
  const { executable, args, cwd, timeoutSeconds, ai } = program
  const argv = [executable, ...args]
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([hostname(), cwd, argv, timeoutSeconds, ai?.when, ai?.prompt]))
    .digest('hex')
  return { choice: { ...choice, timeoutSeconds }, argv, cwd, controller: false, fingerprint, ai }
}

const schema = z.strictObject({
  host: z.string().min(1),
  multica: z
    .strictObject({ root: path, allow: z.array(z.enum(['T01', 'T02', 'T03', 'T04', 'T05', 'T06'])) })
    .optional(),
  scripts: z.array(custom).max(100).default([]),
})
const templates = [
  ['T01', 'License 容量监控', '*/15 * * * *', 240, 'multica-license-capacity-monitor', 'capacity'],
  ['T02', '多开异常巡检', '*/15 * * * *', 540, 'multica-duokai-operations', 'alerts'],
  ['T03', 'MySQL 资料订正', '30 8 * * *', 1740, 'multica-duokai-source', 'sync'],
  ['T04', '一级部门增长', '40 8 * * *', 840, 'multica-license-capacity-monitor', 'growth'],
  ['T05', '多开健康日报', '20 9 * * *', 840, 'multica-duokai-operations', 'health'],
  ['T06', '多开周报', '0 14 * * 5', 1740, 'multica-duokai-operations', 'briefing', '--slot', 'weekly'],
] as const

/**
 * Bind an enabled schedule to the exact executable and arguments approved at creation.
 * @param input - Parsed registry file contents.
 * @param host - Expected machine identifier.
 * @returns Registered programs or undefined for a different host.
 */
export function registry(input: unknown, host: string): Definition[] | undefined {
  const config = schema.parse(input)
  if (config.host !== host) return undefined
  const definitions = new Map<string, Definition>()
  function add(choice: ScriptChoice, cwd: string, argv: string[], controller: boolean): void {
    if (definitions.has(choice.id)) throw new Error('duplicate script')
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([host, cwd, argv, choice.timeoutSeconds]))
      .digest('hex')
    definitions.set(choice.id, { choice, argv, cwd, controller, fingerprint })
  }
  for (const { executable, args, cwd, ...choice } of config.scripts) add(choice, cwd, [executable, ...args], false)
  if (config.multica) {
    for (const [id, title, cron, timeoutSeconds, program, ...args] of templates) {
      const { root, allow } = config.multica
      if (allow.includes(id))
        add(
          { id, title, cron, zone: 'Asia/Shanghai', timeoutSeconds },
          root,
          [join(root, 'bin', program), ...args],
          true,
        )
    }
  }
  return [...definitions.values()]
}

/**
 * Owner-only file, no symlinks, no workspace-controlled config or remote registration.
 * @param home - Local MAIKO directory.
 * @param host - Expected machine identifier.
 * @returns Registered programs or undefined for a different host.
 */
export function readRegistry(home: string, host: string): Definition[] | undefined {
  const fd = openSync(
    join(home, 'script-schedule.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || stat.size > 131072) {
      throw new Error('unsafe registry')
    }
    return registry(JSON.parse(readFileSync(fd, 'utf8')), host)
  } finally {
    closeSync(fd)
  }
}
