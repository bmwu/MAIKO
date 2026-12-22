/** Only the local desktop profile enables explicit conversation handovers. */
import type { Context } from '@deepseek-ai/cordis'
import { installLocalRecall, type LocalRecall } from '../src/local-recall.ts'
import { historyLookup } from './history.ts'

export const name = 'maiko-local-recall'
export const inject = ['agents', 'sessions', 'sessionQuery', 'sessionProjections', 'workspaceRegistry']

/**
 * Bind local conversation reads to the same workspace as Wiki recall.
 * @param ctx Desktop plugin scope.
 * @param binding Trusted desktop profile.
 */
export function apply(ctx: Context, binding: LocalRecall) {
  installLocalRecall(ctx, binding, (scope, root, session, prompt) => {
    const directory = scope.get('workingDirectory')?.get(session)
    if (directory && directory !== root) return
    return historyLookup(scope, root, session.id, prompt)
  })
}
