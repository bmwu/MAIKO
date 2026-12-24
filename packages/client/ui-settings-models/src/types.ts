/** Models settings plugin configuration shared by the Host and Client faces; types only. */
import type { Volatile } from '@deepseek-ai/cordis'

/** Credential-onboarding choice; the browser receives it through its synced Config. */
export interface ModelsConfig {
  /** Offer the browser API-key step automatically when no native shell owns credential onboarding. */
  credentialOnboarding: Volatile<boolean>
  /** Make the locally installed Claude Code available in the workbench. */
  claudeEnabled?: Volatile<boolean>
  /** Make the locally installed Codex CLI available in the workbench. */
  codexEnabled?: Volatile<boolean>
  /** Enable the local Grok Build CLI. */
  grokEnabled?: Volatile<boolean>
  /** Extra Claude Code model IDs separated by commas or spaces. */
  claudeModels?: Volatile<string>
  /** Extra Codex model IDs separated by commas or spaces. */
  codexModels?: Volatile<string>
  /** Additional Grok Build model IDs. */
  grokModels?: Volatile<string>
}
