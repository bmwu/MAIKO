/** Adapted from SoloMD 55e996f (MIT). See LICENSE.SoloMD. */
export interface FormatEdit {
  /** Replace `doc[from, to)` with `insert`… */
  from: number
  to: number
  insert: string
  /** …then select this range (offsets in the *new* document). */
  selFrom: number
  selTo: number
}
function runBefore(doc: string, pos: number, ch: string): number {
  let n = 0
  while (pos - n - 1 >= 0 && doc[pos - n - 1] === ch) n++
  return n
}
function runAfter(doc: string, pos: number, ch: string): number {
  let n = 0
  while (pos + n < doc.length && doc[pos + n] === ch) n++
  return n
}

/**
 * Bold and italic share a character, so "is this italic?" cannot be answered
 * by looking for one `*`: `**word**` has one on each side too. Count the run
 * instead — 2 is bold, 1 is italic, 3 is both — and add or remove exactly the
 * asterisks this command owns.
 */
function toggleStars(doc: string, from: number, to: number, width: 1 | 2): FormatEdit {
  let s = from
  let e = to
  // A selection that *includes* its markers ("**word**") counts as formatted
  // too: pull the markers out of the range and let the run count see them.
  while (s < e && doc[s] === '*' && doc[e - 1] === '*' && e - s >= 2) { s++; e-- }
  const n = Math.min(runBefore(doc, s, '*'), runAfter(doc, e, '*'), 3)
  const has = width === 2 ? n >= 2 : n % 2 === 1
  const inner = doc.slice(s, e)
  if (has) {
    return { from: s - width, to: e + width, insert: inner, selFrom: s - width, selTo: e - width }
  }
  const m = '*'.repeat(width)
  return { from: s, to: e, insert: m + inner + m, selFrom: s + width, selTo: e + width }
}

function toggleWrap(doc: string, from: number, to: number, marker: string): FormatEdit {
  let s = from
  let e = to
  const w = marker.length
  if (e - s >= 2 * w && doc.slice(s, s + w) === marker && doc.slice(e - w, e) === marker) {
    s += w
    e -= w
  }
  const inner = doc.slice(s, e)
  if (doc.slice(s - w, s) === marker && doc.slice(e, e + w) === marker) {
    return { from: s - w, to: e + w, insert: inner, selFrom: s - w, selTo: e - w }
  }
  return { from: s, to: e, insert: marker + inner + marker, selFrom: s + w, selTo: e + w }
}

function makeLink(doc: string, from: number, to: number): FormatEdit {
  const s = from
  const e = to
  const inner = doc.slice(s, e)
  // A selected URL is the destination, not the label.
  if (/^(https?:\/\/|www\.)\S+$/i.test(inner)) {
    return { from: s, to: e, insert: `[](${inner})`, selFrom: s + 1, selTo: s + 1 }
  }
  const insert = `[${inner}](url)`
  const urlAt = s + inner.length + 3
  return { from: s, to: e, insert, selFrom: urlAt, selTo: urlAt + 3 }
}

/**
 * Check whether the selection can show the formatting toolbar.
 * @param selected - Selected document text.
 * @returns Whether any non-whitespace characters are selected.
 */
export function isBubbleSelection(selected: string): boolean {
  return selected.length > 0 && selected.trim().length > 0
}

/**
 * Inline operations offered on a non-empty selection.
 * @param doc - Text containing the selection.
 * @param from - Inclusive start offset.
 * @param to - Exclusive end offset.
 * @param kind - Inline format to apply or toggle.
 * @returns Replacement span, insertion and resulting selection.
 */
export function formatSelection(doc: string, from: number, to: number,
  kind: 'bold' | 'italic' | 'inline' | 'strike' | 'link'): FormatEdit {
  if (kind === 'link') return makeLink(doc, from, to)
  if (kind === 'bold' || kind === 'italic') return toggleStars(doc, from, to, kind === 'bold' ? 2 : 1)
  return toggleWrap(doc, from, to, kind === 'inline' ? '`' : '~~')
}
