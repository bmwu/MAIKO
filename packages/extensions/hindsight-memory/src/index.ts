/**
 * MAIKO's optional Hindsight bundle. It mounts Hindsight's native DSH adapter
 * unchanged and supplies a local-daemon default only when the person has not
 * already chosen Cloud, a self-hosted endpoint, an opt-out, or a config file.
 * @module @deepseek-ai/dsh-hindsight-memory
 */

import { installLocalRecall, type LocalRecall } from './local-recall.ts'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'
import { apply as applyHindsight, hasMemory } from '@vectorize-io/hindsight-coding-agents/dsh'

export const name = 'maiko-hindsight-memory'
export const inject = ['agents']

const CONFIG_ENV = 'HINDSIGHT_CONFIG'
const EXPLICIT_RUNTIME_ENV = [
  'HINDSIGHT_SERVER_MODE',
  'HINDSIGHT_API_URL',
  'HINDSIGHT_API_TOKEN',
  'HINDSIGHT_DISABLED',
] as const

/** Result of choosing whether MAIKO should supply its on-device default. */
export interface HindsightBootstrapResult {
  /** Effective config path inspected before defaulting. */
  readonly configPath: string
  /** Whether this process was pointed at Hindsight's local daemon. */
  readonly defaultedToLocalDaemon: boolean
}

/**
 * Resolve the same default config path as Hindsight's coding-agent runtime.
 * @param env Process environment that may override the config path.
 * @param home Home directory used for Hindsight's default config path.
 * @returns Effective Hindsight coding-agent config path.
 */
export function hindsightConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  return env[CONFIG_ENV]?.trim() || join(home, '.hindsight', 'coding-agent.json')
}

/**
 * Supply local-daemon mode only for a genuinely unconfigured installation.
 * Existing files and environment choices remain authoritative and are never
 * read, copied, or rewritten by MAIKO.
 * @param env Process environment inspected and optionally defaulted.
 * @param fileExists File-existence seam for the effective config path.
 * @param home Home directory used when the config path is not overridden.
 * @returns The inspected path and whether local-daemon mode was selected.
 */
export function configureHindsightBootstrap(
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (path: string) => boolean = existsSync,
  home: string = homedir(),
): HindsightBootstrapResult {
  const configPath = hindsightConfigPath(env, home)
  const configuredByEnvironment = EXPLICIT_RUNTIME_ENV.some(key => Boolean(env[key]?.trim()))
  if (configuredByEnvironment || fileExists(configPath)) {
    return { configPath, defaultedToLocalDaemon: false }
  }
  env.HINDSIGHT_SERVER_MODE = 'daemon'
  return { configPath, defaultedToLocalDaemon: true }
}

/** Options for the Hindsight plugin. */
type Config = {
  /** Bind read-only recall to an existing workspace and bank. Omit to use the upstream Hindsight plugin. */
  localRecall?: LocalRecall
}

/**
 * Select one lifecycle. Local recall never starts the upstream daemon or writer.
 * @param ctx Cordis context that owns the Hindsight lifecycle and tools.
 * @param config Optional explicit read-only binding for one local workspace.
 */
export function apply(ctx: Context, config: Config = {}): void {
  if ('localRecall' in config) {
    installLocalRecall(ctx, config.localRecall)
    return
  }
  const bootstrap = configureHindsightBootstrap()
  if (bootstrap.defaultedToLocalDaemon) {
    ctx.logger.info('Hindsight memory will use the local daemon because no endpoint is configured')
  }
  applyHindsight(ctx)
  // This DSH version ignores the upstream register(tool, { when }) argument.
  // Reuse the native workspace decision for inherited tools, including already-open chats.
  ctx.inject(['tools'], (scoped) => {
    const deny = [
      'hindsight_search_pages', 'hindsight_read_page', 'hindsight_list_pages', 'hindsight_reflect',
      'hindsight_capture_initiative', 'hindsight_ingest_document', 'hindsight_diagnose', 'hindsight_sync_status',
    ]
    const masks = new Map<Agent, () => void>()
    const attach = (agent: Agent) => {
      if (!hasMemory(agent) && !masks.has(agent)) masks.set(agent, agent.ctx.tools.restrict({ deny }))
    }
    scoped.on('agent/created', ({ agent }) => {
      attach(agent)
      return undefined
    }, { global: true })
    scoped.on('agent/disposed', ({ agent }) => {
      masks.get(agent)?.()
      masks.delete(agent)
    }, { global: true })
    scoped.effect(() => () => {
      for (const dispose of masks.values()) dispose()
      masks.clear()
    }, 'hindsight: workspace tool visibility')
    for (const agent of scoped.agents.list()) attach(agent)
  })
}
