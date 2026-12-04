/**
 * The text preview's layout: an optional banner and the content row. Pane
 * controls live in the Sidebar's leading and trailing strip seats, so the body
 * begins immediately below the single tab strip.
 *
 * Every preview state renders this one Component, so the file handoff keeps
 * its DOM node, focus, and scroll position while the
 * preview moves between unsupported, loading, and text.
 */
import type { ReactNode } from 'react'
import css from './TextPreview.module.css'

/**
 * Props of {@link PreviewFrame}. `banner` and `children` are
 * ReactNode values passed between Components of this package; no slot owner
 * data or injected member carries them.
 */
export type PreviewFrameProps = {
  /** A notice above the header. */
  readonly banner?: ReactNode
  /** The content after the navigator. */
  readonly children: ReactNode
  /** Data attributes forwarded to the root element. */
  readonly [attribute: `data-${string}`]: string | undefined
}

/**
 * The text preview's layout for every preview state.
 * @param props - the header and content parts, the navigator inputs, and the root's data attributes.
 * @returns the preview root.
 */
export function PreviewFrame({
  banner, children, ...data
}: PreviewFrameProps): ReactNode {
  return (
    <div className={css.preview} {...data}>
      {banner}
      <div className={css.content} data-textpreview-content>
        {children}
      </div>
    </div>
  )
}
