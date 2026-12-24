import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import type { ScriptRun } from './types.ts'

/** The approved --vault directory and a Markdown path relative to it, never raw process output. */
export const resultDocumentSchema = z.strictObject({
  workspace: z.string().max(4096).refine(root => isAbsolute(root) && resolve(root) === root),
  path: z.string().max(4096).regex(/\.md$/i).refine(path =>
    !/[\\:\x00-\x1f]/.test(path) && path.split('/').every(part => part !== '' && !part.startsWith('.'))),
})

/**
 * Only accept an explicit result under the vault supplied to this invocation.
 * @param argv - Approved command vector, including the program.
 * @param stdout - Bounded JSON from a completed script.
 * @returns A verified file reference or no link for absent, invalid or redirected output.
 */
export async function resultDocument(argv: string[], stdout: string): Promise<ScriptRun['resultDocument']> {
  const flag = argv.indexOf('--vault')
  if (flag < 1 || flag !== argv.lastIndexOf('--vault')) return undefined
  try {
    const body = JSON.parse(stdout) as { resultDocument?: unknown } | null
    const parsed = resultDocumentSchema.safeParse({ workspace: argv[flag + 1], path: body?.resultDocument })
    if (!parsed.success) return undefined
    const file = resolve(parsed.data.workspace, parsed.data.path)
    if (await realpath(file) !== file || !(await stat(file)).isFile()) return undefined
    return parsed.data
  } catch {
    return undefined
  }
}
