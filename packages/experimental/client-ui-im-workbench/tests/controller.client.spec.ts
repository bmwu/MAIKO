import { describe, expect, it, vi } from 'vitest'
import {
  RemoteStreamCarrierError, type RemoteStreamItem, type RemoteStreamOptions,
} from '@deepseek-ai/dsh-api-gateway/client'
import type { ImWorkbenchFrame } from '../src/workbench-types.ts'
import {
  ImWorkbenchController, type ImWorkbenchStream, type ImWorkbenchTransport,
} from '../src/client/controller.ts'

class FakeStream implements ImWorkbenchStream {
  readonly restart = vi.fn()
  readonly dispose = vi.fn(async () => { this.finish() })
  private readonly queue: RemoteStreamItem<ImWorkbenchFrame>[] = []
  private wake = Promise.withResolvers<undefined>()
  private done = false

  push(frame: ImWorkbenchFrame, accept = vi.fn()): typeof accept {
    this.queue.push({ value: frame, generation: 1, signal: new AbortController().signal, accept })
    this.wake.resolve(undefined)
    return accept
  }

  finish(): void {
    this.done = true
    this.wake.resolve(undefined)
  }

  async *[Symbol.asyncIterator](): AsyncIterator<RemoteStreamItem<ImWorkbenchFrame>> {
    while (!this.done || this.queue.length > 0) {
      const item = this.queue.shift()
      if (item !== undefined) { yield item; continue }
      await this.wake.promise
      this.wake = Promise.withResolvers<undefined>()
    }
  }
}

function controller() {
  const stream = new FakeStream()
  let options!: RemoteStreamOptions<ImWorkbenchFrame>
  const watchWorkbench = vi.fn()
  const transport = {
    $stream: vi.fn((value: RemoteStreamOptions<ImWorkbenchFrame>) => {
      options = value
      return stream
    }),
    imWorkbench: { watchWorkbench },
  } satisfies ImWorkbenchTransport
  return { stream, options: () => options, watchWorkbench, controller: new ImWorkbenchController(transport) }
}

describe('ImWorkbenchController', () => {
  it('opens the generated Host stream and distinguishes empty from accepted endings', async () => {
    const fixture = controller()
    const signal = new AbortController().signal
    fixture.options().open(signal)
    expect(fixture.watchWorkbench).toHaveBeenCalledWith(signal)
    expect(fixture.options().ended(false)).toEqual(new Error('IM Workbench sessions ended before its snapshot'))
    expect(fixture.options().ended(true)).toBeInstanceOf(RemoteStreamCarrierError)
    await fixture.controller.dispose()
  })

  it('publishes accepted replacements and becomes quiescent on disposal', async () => {
    const fixture = controller()
    const accept = fixture.stream.push({ type: 'snapshot', sessions: [
      { sessionId: 'im-one' as never, platforms: ['feishu'], chatCount: 1 },
    ] })
    await vi.waitFor(() => { expect(fixture.controller.state.getSnapshot().phase).toBe('ready') })
    expect(accept).toHaveBeenCalledOnce()
    await fixture.controller.dispose()
    expect(fixture.stream.dispose).toHaveBeenCalledOnce()
  })

  it('restarts from loading with the last usable snapshot and ignores retry after disposal', async () => {
    const fixture = controller()
    fixture.stream.push({ type: 'snapshot', sessions: [
      { sessionId: 'im-one' as never, platforms: ['qq'], chatCount: 2 },
    ] })
    await vi.waitFor(() => { expect(fixture.controller.state.getSnapshot().phase).toBe('ready') })
    fixture.controller.retry()
    expect(fixture.controller.state.getSnapshot()).toMatchObject({ phase: 'loading', sessions: [{ chatCount: 2 }] })
    expect(fixture.stream.restart).toHaveBeenCalledOnce()
    await fixture.controller.dispose()
    fixture.controller.retry()
    expect(fixture.stream.restart).toHaveBeenCalledOnce()
  })

  it('publishes an error while retaining the last accepted snapshot', async () => {
    const failure = new Error('broken stream')
    const stream = {
      restart: vi.fn(), dispose: vi.fn(async () => {}),
      async *[Symbol.asyncIterator]() {
        yield {
          value: { type: 'snapshot' as const, sessions: [{
            sessionId: 'retained' as never, platforms: ['feishu' as const], chatCount: 1,
          }] },
          generation: 1, signal: new AbortController().signal, accept: vi.fn(),
        }
        throw failure
      },
    } satisfies ImWorkbenchStream
    const transport = {
      $stream: vi.fn(() => stream), imWorkbench: { watchWorkbench: vi.fn() },
    } satisfies ImWorkbenchTransport
    const model = new ImWorkbenchController(transport)
    await vi.waitFor(() => { expect(model.state.getSnapshot().phase).toBe('error') })
    expect(model.state.getSnapshot().sessions).toEqual([expect.objectContaining({ sessionId: 'retained' })])
    await model.dispose()
  })

  it('does not publish an error caused by its own disposal', async () => {
    const release = Promise.withResolvers<undefined>()
    const stream = {
      restart: vi.fn(), dispose: vi.fn(async () => { release.resolve(undefined) }),
      async *[Symbol.asyncIterator]() {
        await release.promise
        throw new Error('disposed stream')
      },
    } satisfies ImWorkbenchStream
    const model = new ImWorkbenchController({
      $stream: vi.fn(() => stream), imWorkbench: { watchWorkbench: vi.fn() },
    } satisfies ImWorkbenchTransport)
    await model.dispose()
    expect(model.state.getSnapshot()).toEqual({ phase: 'loading', sessions: [] })
  })
})
