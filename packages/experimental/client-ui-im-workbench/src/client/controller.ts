/** React-free mirror of the IM Workbench snapshot stream. */
import {
  RemoteStreamCarrierError, type RemoteStreamItem, type RemoteStreamOptions,
} from '@deepseek-ai/dsh-api-gateway/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ImWorkbenchFrame, ImWorkbenchSession } from '../workbench-types.ts'

/** User-visible state of the external-chat project. */
export type ImWorkbenchState =
  | { readonly phase: 'loading'; readonly sessions: readonly ImWorkbenchSession[] }
  | { readonly phase: 'ready'; readonly sessions: readonly ImWorkbenchSession[] }
  | { readonly phase: 'error'; readonly sessions: readonly ImWorkbenchSession[] }

/** Generated IM Remote face consumed by the browser model. */
export interface ImWorkbenchRemote {
  watchWorkbench(signal?: AbortSignal): AsyncIterable<ImWorkbenchFrame>
}

/** Restartable logical stream surface used by this one projection. */
export interface ImWorkbenchStream extends AsyncIterable<RemoteStreamItem<ImWorkbenchFrame>> {
  restart(): void
  dispose(): Promise<void>
}

/** Transport capabilities consumed by the browser model. */
export interface ImWorkbenchTransport {
  readonly $stream: (options: RemoteStreamOptions<ImWorkbenchFrame>) => ImWorkbenchStream
  readonly imWorkbench: ImWorkbenchRemote
}

/** Owns one reconnecting IM roster and its identity-stable observable state. */
export class ImWorkbenchController {
  /** Observable loading, ready, or error snapshot retained across reconnects. */
  readonly state: SnapshotStore<ImWorkbenchState> = createSnapshotStore({ phase: 'loading', sessions: [] })
  private readonly stream: ImWorkbenchStream
  private readonly done: Promise<void>
  private disposed = false

  constructor(remote: ImWorkbenchTransport) {
    const name = 'IM Workbench sessions'
    this.stream = remote.$stream({
      name,
      open: signal => remote.imWorkbench.watchWorkbench(signal),
      ended: accepted => accepted
        ? new RemoteStreamCarrierError(`${name} ended after its snapshot`)
        : new Error(`${name} ended before its snapshot`),
    })
    this.done = this.consume()
  }

  /** Retry after a terminal business, protocol, or carrier failure. */
  retry = (): void => {
    if (this.disposed) return
    const current = this.state.getSnapshot()
    this.state.set({ phase: 'loading', sessions: current.sessions })
    this.stream.restart()
  }

  /** Stop the roster stream and wait until no later state publication can occur. */
  async dispose(): Promise<void> {
    this.disposed = true
    await this.stream.dispose()
    await this.done
  }

  private async consume(): Promise<void> {
    try {
      for await (const item of this.stream) {
        this.state.set({ phase: 'ready', sessions: item.value.sessions })
        item.accept()
      }
    } catch {
      if (this.disposed) return
      const current = this.state.getSnapshot()
      this.state.set({ phase: 'error', sessions: current.sessions })
    }
  }
}
