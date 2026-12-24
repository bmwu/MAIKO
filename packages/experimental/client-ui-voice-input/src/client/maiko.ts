/** Standalone MAIKO client. Reuse the speech plugin's controls and Remote exactly once. */
import type { Context } from '@deepseek-ai/cordis'
import speechRemote from '@deepseek-ai/dsh-experimental-api-speech-to-text/remote'
import { mountVoiceInput } from './mount.ts'
import { NS } from './locales.ts'
import { createDictationShortcuts } from './dictation-shortcuts.ts'

export { inject } from './mount.ts'

export async function apply(ctx: Context) {
  const dictation = createDictationShortcuts()
  const unmount = await mountVoiceInput(ctx, speechRemote, {
    bundle: '@local/maiko-voice',
    dictation,
  })
  ctx.inject(['shortcuts'], (scope) => {
    const t = scope.locale.bind(NS)
    scope.effect(() => dictation.mount(scope.shortcuts, () => t('dictate')))
  })
  return unmount
}
