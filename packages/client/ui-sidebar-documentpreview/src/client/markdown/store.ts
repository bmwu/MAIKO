/** Shared Markdown page-width preference for one Session's document surfaces. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/** Width choices exposed by the Markdown toolbar. */
export type MarkdownLayout = 'full' | 'centered' | 'narrow'

/** Markdown presentation state shared by its toolbar and body registrations. */
export interface MarkdownState {
  layout: MarkdownLayout
}

type MarkdownActions = {
  setLayout: (state: MarkdownState, layout: MarkdownLayout) => void
}

/**
 * Create the presentation store. Centered is the product default; the same
 * Session preference follows every Markdown tab rendered by this registration.
 * @returns the store declaration shared by the toolbar and body.
 */
export function createMarkdownStore(): EngineStoreHandle<MarkdownState, MarkdownActions> {
  return defineStore({
    init: (): MarkdownState => ({ layout: 'centered' }),
    actions: {
      setLayout(state, layout: MarkdownLayout) { state.layout = layout },
    },
  })
}

/** Store declaration consumed by Markdown surfaces. */
export type MarkdownStore = ReturnType<typeof createMarkdownStore>
