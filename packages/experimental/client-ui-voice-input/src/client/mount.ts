/** Source-safe lifecycle for the optional speech Remote and browser UI. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-experimental-api-speech-to-text/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { VoiceInput, type VoiceInputInjected } from './VoiceInput.tsx'
import { captureTerms, transcribeWithTerms, whisper } from './vocabulary.ts'
import { Recording } from './audio.ts'
import { createMicrophoneDeviceStore } from './microphone-device.ts'
import { en, ja, es, fr, de, ru, pt, NS, zh } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import { observeReadiness } from './readiness.ts'
import { VoicePreparation } from './PreparationCard.tsx'
import { VoiceSetupPrompt } from './VoiceSetupPrompt.tsx'

export const inject = ['remote', 'slots', 'locale']

interface VoiceOptions {
  bundle: string
  dictation?: NonNullable<VoiceInputInjected['dictation']>
}

function registerUi(ctx: Context, options: VoiceOptions): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }))
  const recordings = new Set<Recording>()
  const microphone = createMicrophoneDeviceStore()
  const readiness = observeReadiness(ctx)
  ctx.effect(() => readiness.dispose)
  ctx.effect(() => async () => { await Promise.all([...recordings].map(recording => recording.dispose())) })
  // The Plugins page provides its navigation only while the current Peer may use it.
  const pluginNavigation = createSnapshotStore(false)
  ctx.inject(['pluginNavigation'], (scope: Context) => {
    scope.effect(() => {
      pluginNavigation.set(true)
      return () => { pluginNavigation.set(false) }
    }, 'voice-input: plugin navigation presence')
  })
  // The account UI provides sign-in only while the current Peer may watch the account.
  const accountSignIn = createSnapshotStore(false)
  ctx.inject(['accountSignIn'], (scope: Context) => {
    scope.effect(() => {
      accountSignIn.set(true)
      return () => { accountSignIn.set(false) }
    }, 'voice-input: account sign-in presence')
  })
  const actions: VoiceInputInjected = {
    ...(options.dictation && { dictation: options.dictation, captureTerms: id => captureTerms(ctx, id) }),
    openSettings: () => { ctx.get('pluginNavigation')?.openBundle(options.bundle) },
    signIn: () => { ctx.get('accountSignIn')?.open() },
    hooks: { speechReadiness: readiness.state, microphoneDevice: microphone, pluginNavigation, accountSignIn },
    selectMicrophone: (device) => { microphone.set(device) },
    createRecording: () => {
      // Chromium may route an unconstrained request to a pinned browser device instead of macOS.
      const deviceId = microphone.getSnapshot().id || (options.dictation ? 'default' : '')
      const recording = new Recording(() => { recordings.delete(recording) }, deviceId)
      recordings.add(recording)
      return recording
    },
    transcribe: async (request, signal, terms) => {
      if (terms?.length && request.providerId === whisper) {
        return { ok: true, value: await transcribeWithTerms(request, terms, signal) }
      }
      return await ctx.remote.speech.transcribe(request, signal)
    },
    configure: async (patch) => { const result = await ctx.remote.speech.configure(patch); if (!result.ok) throw result.error },
    prepare: async (providerId, options) => {
      const result = await ctx.remote.speech.prepare(providerId, options); if (!result.ok) throw result.error
    },
    cancelPreparation: async (providerId) => {
      const result = await ctx.remote.speech.cancelPreparation(providerId); if (!result.ok) throw result.error
    },
  }
  ctx.slots.inject('conversation.input.activity', () => ctx.slots.register({
    name: 'conversation.input.activity', locale: NS, inject: () => actions,
  }, VoiceInput))
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config',
    key: options.bundle, locale: NS, inject: () => actions,
  }, VoicePreparation))
  ctx.slots.inject('plugins.bundle.activation', () => ctx.slots.register({ name: 'plugins.bundle.activation',
    key: options.bundle, locale: NS, inject: () => actions,
  }, VoiceSetupPrompt))

}

/**
 * Mount this experimental namespace without adding it to stable API Remotes.
 * @param ctx - Client runtime owning the Remote, dictionaries and slots.
 * @param contribution - generated speech Remote definitions.
 * @param options - Bundle owning the controls and optional window shortcut.
 * @returns disposer joining UI and Remote withdrawal.
 */
export async function mountVoiceInput(ctx: Context, contribution: TypertRemoteContribution,
  options: VoiceOptions = { bundle: '@deepseek-ai/dsh-experimental-voice-input-bundle' }): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.speech', 'slots', 'locale'], (scope) => { registerUi(scope, options) })
  try { await ui } catch (error) { await ui.dispose(); await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
