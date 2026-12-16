/** Missing subpath declaration in @vectorize-io/hindsight-coding-agents 0.9.1. */
declare module '@vectorize-io/hindsight-coding-agents/dsh' {
  import type { Context } from '@deepseek-ai/cordis'
  import type { Agent } from '@deepseek-ai/dsh-agent'

  /** Whether the upstream plugin enables memory for this agent's workspace. */
  export function hasMemory(agent: Agent): boolean

  /** Mount Hindsight's native DeepSeek Harness lifecycle on a Cordis context. */
  export function apply(ctx: Context): void
}
