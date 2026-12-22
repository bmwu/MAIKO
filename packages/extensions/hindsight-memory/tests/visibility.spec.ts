/** Native workspace masks must be disposed even when the optional local mode is off. */
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { expect, it, vi } from 'vitest'
import { apply } from '../src/index.ts'

vi.mock('@vectorize-io/hindsight-coding-agents/dsh', () => ({
  apply: vi.fn(),
  hasMemory: (agent: Agent) => agent.session.header.cwd === '/enabled',
}))

it('keeps enabled workspaces visible and removes each disabled tool mask once on session or plugin disposal', async () => {
  const ctx = new Context()
  const release = vi.fn()
  const restrict = vi.fn(() => release)
  const agent = (cwd: string) => ({ session: { header: { cwd } }, ctx: { tools: { restrict } } } as unknown as Agent)
  const live = agent('/disabled')
  const enabled = agent('/enabled')
  ctx.provide('agents', { list: () => [live, enabled] } as never)
  ctx.provide('tools', {} as never)
  vi.stubEnv('HINDSIGHT_DISABLED', 'true')
  try {
    apply(ctx)
    await agentEvents(ctx, live).serial('agent/created', { source: 'resume' })
    await agentEvents(ctx, agent('/another')).serial('agent/created', { source: 'startup' })
    expect(restrict).toHaveBeenCalledTimes(2)
    agentEvents(ctx, live).emit('agent/disposed', {})
    agentEvents(ctx, enabled).emit('agent/disposed', {})
    expect(release).toHaveBeenCalledTimes(1)
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
  }
  expect(release).toHaveBeenCalledTimes(2)
})
