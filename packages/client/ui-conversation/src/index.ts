/** Browser conversation preferences. */
import type {} from '@deepseek-ai/dsh-settings'

import type { Context } from '@deepseek-ai/cordis'
import { registerSuggestions, type SuggestionLimits } from './host/suggestions.ts'
import z from '@deepseek-ai/schemastery'
import type { ConversationConfig } from './types.ts'
import { BUSY_ENTER_FIELD } from './submission-settings.ts'

import { ConversationSettingsFields } from './submission-settings.ts'

export {
  BUSY_ENTER_BEHAVIORS, BUSY_ENTER_FIELD, CONVERSATION_SETTINGS_NAMESPACE,
  DEFAULT_BUSY_ENTER_BEHAVIOR, type BusyEnterBehavior, type ConversationSettings,
} from './submission-settings.ts'

/** Live composer preferences and host-only generation limits. */
export type Config = ConversationConfig & SuggestionLimits

/** Only volatile preferences are projected to the browser. */
export const Config = z.object({
  [BUSY_ENTER_FIELD]: ConversationSettingsFields[BUSY_ENTER_FIELD].volatile(),
  nextMessage: ConversationSettingsFields.nextMessage.volatile(),
  suggestionTimeoutMs: z.natural().min(1).max(2_147_483_647).default(20_000),
  suggestionMaxTokens: z.natural().min(1).default(512),
  suggestionQuestionChars: z.natural().min(3).default(1200),
  suggestionReplyChars: z.natural().min(3).default(4000),
  maxConcurrentFileUploads: z.natural().min(1).default(2).volatile(),
})

/** Register browser conversation preferences.
 * @param ctx Plugin context used for optional settings presentation.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.inject(['connection', 'sessions', 'llm'], (child) => { registerSuggestions(child, () => config.nextMessage.get(), config) })
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
