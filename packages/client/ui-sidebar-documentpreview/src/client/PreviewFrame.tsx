/**
 * The text preview's layout: an optional banner, the path header, and the
 * content row. Pane-leading controls live in the Sidebar's strip and rail,
 * outside this body, so the path and content remain one document column.
 *
 * Every preview state renders this one Component, so the file handoff keeps
 * its DOM node, focus, and scroll position while the
 * preview moves between unsupported, loading, and text.
 */
import type { ReactNode } from 'react'
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { PathLabel } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './TextPreview.module.css'

/**
 * Props of {@link PreviewFrame}. `banner`, `tools`, `handoff`, and `children` are
 * ReactNode values passed between Components of this package; no slot owner
 * data or injected member carries them.
 */
export type PreviewFrameProps = {
  /** The path the header shows. */
  readonly path: string
  /** Context menu handlers bound to the header path. */
  readonly pathTrigger: ContextMenuTriggerProps
  /** A notice above the header. */
  readonly banner?: ReactNode
  /** Controls between the path and the file handoff. */
  readonly tools?: ReactNode
  /** The contributions that hand the file to the Host, in the same position in every state. */
  readonly handoff?: ReactNode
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
  path, pathTrigger, banner, tools, handoff, children, ...data
}: PreviewFrameProps): ReactNode {
  return (
    <div className={css.preview} {...data}>
      {banner}
      <div className={css.header}>
        <PathLabel path={path} className={css.path} data-textpreview-path {...pathTrigger} />
        {tools}
        <div className={css.externalActions}>{handoff}</div>
      </div>
      <div className={css.content} data-textpreview-content>
        {children}
      </div>
    </div>
  )
}
