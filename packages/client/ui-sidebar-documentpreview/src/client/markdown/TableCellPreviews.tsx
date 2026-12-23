/** SoloMD 55e996f renders idle cells through the reading renderer (cm-live-blocks.ts). */
import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { readingLinks } from './use-wiki.tsx'

interface Preview {
  id: number
  host: HTMLElement
  text: string
}

/** Each document owns only the rich cells mounted by its CodeMirror viewport. */
export class TableCells {
  private readonly cells = new Map<HTMLTableCellElement, Preview>()
  private readonly listeners = new Set<() => void>()
  private revision = 0
  private id = 0

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  readonly snapshot = () => this.revision

  private changed() {
    this.revision++
    for (const update of this.listeners) update()
  }

  show(cell: HTMLTableCellElement, text: string) {
    const host = document.createElement('div')
    host.contentEditable = 'false'
    host.dataset.cellPreview = ''
    cell.replaceChildren(host)
    this.cells.set(cell, { id: ++this.id, host, text })
    this.changed()
  }

  release(cell: HTMLTableCellElement) {
    if (this.cells.delete(cell)) this.changed()
  }

  previews() { return this.cells.values() }
}

/** Share the document's navigation, image viewer and URL policy without a React root per cell. */
export function TableCellPreviews({ cells, labels, pathImages }: {
  cells: TableCells
  labels: MarkdownLabels
  pathImages: { resolve: (value: string) => string | undefined }
}) {
  useSyncExternalStore(cells.subscribe, cells.snapshot)
  return Array.from(cells.previews(), ({ id, host, text }) => createPortal(
    <MarkdownText text={text} labels={labels} pathImages={pathImages} renderText={readingLinks} />, host, id,
  ))
}
