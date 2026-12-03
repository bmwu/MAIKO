/** Missing subpath declaration in @vectorize-io/hindsight-coding-agents 0.9.1. */
declare module '@vectorize-io/hindsight-coding-agents/dsh' {
  import type { Context } from '@deepseek-ai/cordis'

  /** Mount Hindsight's native DeepSeek Harness lifecycle on a Cordis context. */
  export function apply(ctx: Context): void
}
