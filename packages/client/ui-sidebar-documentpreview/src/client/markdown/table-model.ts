/** Adapted from SoloMD 55e996f (MIT). See LICENSE.SoloMD. */
export type TableAlign = 'left' | 'center' | 'right' | null

/** Header, per-column alignment and body rows of a Markdown table. */
export interface TableModel {
  header: string[]
  aligns: TableAlign[]
  rows: string[][]
}

/**
 * `|---|:--:|` and friends.
 * @param line - One Markdown table line.
 * @returns Whether the line separates the header from the body.
 */
export function isDelimiterRow(line: string): boolean {
  const t = line.replace(/^\s*(?:>\s*)*/, '').trim()
  if (!t.includes('-') || !t.includes('|')) return false
  const cells = splitRow(t)
  let hasRealCell = false
  for (const c of cells) {
    const ct = c.trim()
    if (ct === '') continue
    if (!/^:?-{1,}:?$/.test(ct)) return false
    hasRealCell = true
  }
  return hasRealCell
}

/**
 * Split one table line into cell strings.
 *
 * `\|` is an escaped pipe inside a cell, not a separator — splitting on it
 * would shift every cell after it by one column.
 * @param line - One Markdown table line.
 * @returns Cell text with escaped pipes restored.
 */
export function splitRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i)
    if (ch === '\\' && s[i + 1] === '|') {
      current += '|'
      i++
      continue
    }
    if (ch === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

function alignOf(cell: string): TableAlign {
  const t = cell.trim()
  const left = t.startsWith(':')
  const right = t.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

/**
 * Parse the source range identified by the Markdown grammar.
 * @param text - Source of one Markdown table.
 * @returns Parsed cells and alignments, or null for an invalid table.
 */
export function parseTable(text: string): TableModel | null {
  const lines = text.split('\n').filter((l, i, arr) => !(i === arr.length - 1 && l.trim() === ''))
  const [first, second] = lines
  if (first === undefined || second === undefined || !isDelimiterRow(second)) return null
  const header = splitRow(first)
  const delim = splitRow(second)
  const width = Math.max(header.length, delim.length)
  const aligns: TableAlign[] = []
  for (let i = 0; i < width; i++) aligns.push(alignOf(delim[i] ?? ''))
  const rows = lines.slice(2).map((l) => {
    const cells = splitRow(l)
    // Ragged rows are common in hand-written tables; pad rather than reject so
    // the editor can be the thing that fixes them.
    while (cells.length < width) cells.push('')
    return cells.slice(0, width)
  })
  const paddedHeader = [...header]
  while (paddedHeader.length < width) paddedHeader.push('')
  return { header: paddedHeader.slice(0, width), aligns, rows }
}

/**
 * Printable width, counting CJK / full-width characters as two columns.
 * @param s - Cell text to measure.
 * @returns Estimated display columns used for source padding.
 */
export function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    const code = Number(ch.codePointAt(0))
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f64f) ||
      (code >= 0x1f900 && code <= 0x1f9ff)
    w += wide ? 2 : 1
  }
  return w
}

function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|')
}

function pad(s: string, width: number, align: TableAlign): string {
  const short = Math.max(0, width - displayWidth(s))
  if (align === 'right') return ' '.repeat(short) + s
  if (align === 'center') {
    const left = Math.floor(short / 2)
    return ' '.repeat(left) + s + ' '.repeat(short - left)
  }
  return s + ' '.repeat(short)
}

function delimiterCell(width: number, align: TableAlign): string {
  const inner = Math.max(3, width)
  if (align === 'center') return `:${'-'.repeat(inner - 2)}:`
  if (align === 'right') return `${'-'.repeat(inner - 1)}:`
  if (align === 'left') return `:${'-'.repeat(inner - 1)}`
  return '-'.repeat(inner)
}

/**
 * Render the model back to Markdown, columns padded to a common width.
 * @param t - Table to format.
 * @returns Markdown rows padded to the computed column widths.
 */
export function serializeTable(t: TableModel): string {
  const cols = t.header.length
  const cells = [t.header, ...t.rows].map(row =>
    Array.from({ length: cols }, (_, i) => escapeCell(row[i] ?? '')),
  )
  const widths = Array.from({ length: cols }, (_, i) =>
    Math.max(3, ...cells.map(row => displayWidth(String(row[i])))),
  )
  const line = (row: string[]) =>
    `| ${row.map((c, i) => pad(c, Number(widths[i]), t.aligns[i] ?? null)).join(' | ')} |`
  const delim = `| ${widths.map((w, i) => delimiterCell(w, t.aligns[i] ?? null)).join(' | ')} |`
  const rendered = cells.map(line)
  rendered.splice(1, 0, delim)
  return rendered.join('\n')
}

// ---------------------------------------------------------------------------
// Structural operations — all pure.
// ---------------------------------------------------------------------------

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/**
 * Insert a blank body row.
 * @param t - Original table.
 * @param at - Insertion index clamped to the body bounds.
 * @returns Table with the additional row.
 */
export function insertRow(t: TableModel, at: number): TableModel {
  const rows = [...t.rows]
  rows.splice(clamp(at, 0, rows.length), 0, new Array<string>(t.header.length).fill(''))
  return { ...t, rows }
}

/**
 * Delete one body row.
 * @param t - Original table.
 * @param at - Zero-based body row index.
 * @returns Updated table, or the original for an invalid index.
 */
export function deleteRow(t: TableModel, at: number): TableModel {
  if (at < 0 || at >= t.rows.length) return t
  const rows = [...t.rows]
  rows.splice(at, 1)
  return { ...t, rows }
}

/**
 * Reorder one body row.
 * @param t - Original table.
 * @param from - Source body row.
 * @param to - Destination body row.
 * @returns Table after moving the row.
 */
export function moveRow(t: TableModel, from: number, to: number): TableModel {
  if (from < 0 || from >= t.rows.length) return t
  const rows = [...t.rows]
  const [row] = rows.splice(from, 1)
  rows.splice(clamp(to, 0, rows.length), 0, row as string[])
  return { ...t, rows }
}

/**
 * Add an empty column to the header and body.
 * @param t - Original table.
 * @param at - Column insertion index.
 * @returns Table with the additional column.
 */
export function insertColumn(t: TableModel, at: number): TableModel {
  const idx = clamp(at, 0, t.header.length)
  const header = [...t.header]
  header.splice(idx, 0, '')
  const aligns = [...t.aligns]
  aligns.splice(idx, 0, null)
  const rows = t.rows.map((r) => {
    const row = [...r]
    row.splice(idx, 0, '')
    return row
  })
  return { header, aligns, rows }
}

/**
 * Deleting the last column would leave a table with no columns, which is not
 *  a table; the caller should be offering "delete the table" instead.
 * @param t - Original table.
 * @param at - Zero-based column index.
 * @returns Table with the selected column removed when allowed.
 */
export function deleteColumn(t: TableModel, at: number): TableModel {
  if (t.header.length <= 1 || at < 0 || at >= t.header.length) return t
  const header = [...t.header]
  header.splice(at, 1)
  const aligns = [...t.aligns]
  aligns.splice(at, 1)
  const rows = t.rows.map((r) => {
    const row = [...r]
    row.splice(at, 1)
    return row
  })
  return { header, aligns, rows }
}

/**
 * Move a column together with its alignment and cells.
 * @param t - Original table.
 * @param from - Source column.
 * @param to - Destination column.
 * @returns Reordered table.
 */
export function moveColumn(t: TableModel, from: number, to: number): TableModel {
  if (from < 0 || from >= t.header.length) return t
  const target = clamp(to, 0, t.header.length - 1)
  const move = <T>(arr: T[]): T[] => {
    const next = [...arr]
    const [v] = next.splice(from, 1)
    next.splice(target, 0, v as T)
    return next
  }
  return {
    header: move(t.header),
    aligns: move(t.aligns),
    rows: t.rows.map(r => move(r)),
  }
}

/**
 * Change the alignment of one column.
 * @param t - Original table.
 * @param col - Zero-based column index.
 * @param align - Column alignment, or null to clear it.
 * @returns Table with the requested alignment.
 */
export function setAlign(t: TableModel, col: number, align: TableAlign): TableModel {
  if (col < 0 || col >= t.aligns.length) return t
  const aligns = [...t.aligns]
  aligns[col] = align
  return { ...t, aligns }
}

/**
 * #382 — one alignment for several columns at once: "select the four numeric
 * columns, make them all right-aligned" instead of four round-trips to the
 * toolbar.
 *
 * Out-of-range indices are skipped rather than rejected: the selection is
 * held by the view and can outlive a column delete by one render, and
 * throwing there would take down the whole dialog. Returns the same model
 * when nothing actually changed, so a no-op leaves the #390 dirty baseline
 * alone.
 * @param t - Original table.
 * @param cols - Column indexes to update.
 * @param align - Column alignment, or null to clear it.
 * @returns Updated table, or the same object when alignment is unchanged.
 */
export function setAlignMany(
  t: TableModel,
  cols: readonly number[],
  align: TableAlign,
): TableModel {
  const aligns = [...t.aligns]
  let changed = false
  for (const col of cols) {
    if (!Number.isInteger(col) || col < 0 || col >= aligns.length) continue
    if (aligns[col] !== align) changed = true
    aligns[col] = align
  }
  return changed ? { ...t, aligns } : t
}

/**
 * Replace one cell, flattening embedded line breaks.
 * @param t - Original table.
 * @param row - Body row index, or -1 for the header.
 * @param col - Zero-based column index.
 * @param value - Replacement cell text.
 * @returns Updated table or the original for an invalid cell.
 */
export function setCell(t: TableModel, row: number, col: number, value: string): TableModel {
  if (col < 0 || col >= t.header.length) return t
  // Newlines would end the row and split the table in half.
  const clean = value.replace(/\r?\n/g, ' ')
  if (row === -1) {
    const header = [...t.header]
    header[col] = clean
    return { ...t, header }
  }
  if (row < 0 || row >= t.rows.length) return t
  const rows = t.rows.map((r, i) => (i === row ? Object.assign([...r], { [col]: clean }) : r))
  return { ...t, rows }
}

/**
 * An empty 2×3 table, for "insert table".
 * @param cols - Requested number of columns.
 * @param bodyRows - Requested number of rows below the header.
 * @returns New table with editable cells.
 */
export function emptyTable(cols = 3, bodyRows = 2): TableModel {
  return {
    header: new Array<string>(cols).fill(''),
    aligns: new Array<TableAlign>(cols).fill(null),
    rows: Array.from({ length: bodyRows }, () => new Array<string>(cols).fill('')),
  }
}

/** Row, column and alignment commands available on the table toolbar. */
export type TableAction =
  | 'row-above'
  | 'row-below'
  | 'row-delete'
  | 'row-up'
  | 'row-down'
  | 'col-left'
  | 'col-right'
  | 'col-delete'
  | 'col-move-left'
  | 'col-move-right'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'align-all-left'
  | 'align-all-center'
  | 'align-all-right'
  | 'table-delete'
function bodyRow(row: number, model: TableModel): number {
  const first = Math.min(0, model.rows.length - 1)
  return row < 0 ? Math.max(0, first) : Math.min(row, Math.max(0, model.rows.length - 1))
}

/**
 * Apply one toolbar action. Returns the model unchanged when the action is
 *  not available on this cell (see `tableActionEnabled`).
 * @param model - Original table.
 * @param action - Toolbar operation.
 * @param row - Body row index, or -1 for the header.
 * @param col - Zero-based column index.
 * @returns Result of applying the command at the active cell.
 */
export function applyTableAction(
  model: TableModel,
  action: TableAction,
  row: number,
  col: number,
): TableModel {
  const at = bodyRow(row, model)
  switch (action) {
    case 'row-above':
      return insertRow(model, at)
    case 'row-below':
      return insertRow(model, at + 1)
    case 'row-delete':
      // The header is not a row the user can delete: there is no reasonable
      // answer to "which one", so the button is off there rather than guessing.
      return row < 0 ? model : deleteRow(model, row)
    case 'row-up':
      return row < 0 ? model : moveRow(model, row, row - 1)
    case 'row-down':
      return row < 0 ? model : moveRow(model, row, row + 1)
    case 'col-left':
      return insertColumn(model, col)
    case 'col-right':
      return insertColumn(model, col + 1)
    case 'col-delete':
      return deleteColumn(model, col)
    case 'col-move-left':
      return moveColumn(model, col, col - 1)
    case 'col-move-right':
      return moveColumn(model, col, col + 1)
    case 'align-left':
      return setAlign(model, col, 'left')
    case 'align-center':
      return setAlign(model, col, 'center')
    case 'align-right':
      return setAlign(model, col, 'right')
    case 'align-all-left':
      return setAlignMany(model, model.header.map((_, i) => i), 'left')
    case 'align-all-center':
      return setAlignMany(model, model.header.map((_, i) => i), 'center')
    case 'align-all-right':
      return setAlignMany(model, model.header.map((_, i) => i), 'right')
    case 'table-delete':
      return model
  }
}

/**
 * Check whether a toolbar command is available at the current cell.
 * @param model - Original table.
 * @param action - Toolbar operation.
 * @param row - Body row index, or -1 for the header.
 * @param col - Zero-based column index.
 * @returns Whether the command can run.
 */
export function tableActionEnabled(
  model: TableModel,
  action: TableAction,
  row: number,
  col: number,
): boolean {
  const rows = model.rows.length
  const cols = model.header.length
  switch (action) {
    case 'row-delete':
      return row >= 0 && rows > 0
    case 'row-up':
      return row > 0
    case 'row-down':
      return row >= 0 && row < rows - 1
    case 'col-delete':
      return cols > 1
    case 'col-move-left':
      return col > 0
    case 'col-move-right':
      return col >= 0 && col < cols - 1
    case 'align-left':
    case 'align-center':
    case 'align-right':
      return col >= 0 && col < cols
    case 'align-all-left':
    case 'align-all-center':
    case 'align-all-right':
      return cols > 0
    default:
      return true
  }
}

/**
 * The body row the caret belongs to after `action`, so typing continues in
 *  the row the user just made instead of wherever mapping happened to land.
 * @param action - Toolbar operation.
 * @param row - Body row index, or -1 for the header.
 * @param model - Table after the operation.
 * @returns Row to focus after the action.
 */
export function rowAfterAction(action: TableAction, row: number, model: TableModel): number {
  const at = bodyRow(row, model)
  switch (action) {
    case 'row-above':
      return at
    case 'row-below':
      return row < 0 ? 0 : at + 1
    case 'row-delete':
      return model.rows.length > 0 ? Math.max(0, Math.min(at, model.rows.length - 1)) : -1
    case 'row-up':
      return Math.max(0, row - 1)
    case 'row-down':
      return Math.min(model.rows.length - 1, row + 1)
    default:
      return row
  }
}

/**
 * The column the caret belongs to after `action` (e.g. moves into a newly
 *  inserted column or follows a moved column).
 * @param action - Toolbar operation.
 * @param col - Zero-based column index.
 * @param model - Table after the operation.
 * @returns Column to focus after the action.
 */
export function colAfterAction(action: TableAction, col: number, model: TableModel): number {
  const maxCol = Math.max(0, model.header.length - 1)
  switch (action) {
    case 'col-left':
      return Math.max(0, Math.min(col, maxCol))
    case 'col-right':
      return Math.max(0, Math.min(col + 1, maxCol))
    case 'col-move-left':
      return Math.max(0, col - 1)
    case 'col-move-right':
      return Math.min(maxCol, col + 1)
    default:
      return Math.max(0, Math.min(col, maxCol))
  }
}


const HEADER_ROW = -1
/**
 * Move between cells in row-major order, wrapping at row boundaries.
 * @param model - Original table.
 * @param row - Body row index, or -1 for the header.
 * @param col - Zero-based column index.
 * @param delta - Step direction, 1 forward or -1 backward.
 * @returns Next cell or null when leaving the grid.
 */
export function stepCell(
  model: TableModel,
  row: number,
  col: number,
  delta: 1 | -1,
): { row: number; col: number } | null {
  const cols = model.header.length
  if (cols === 0) return null
  // Header is row -1, so the flat index is (row + 1).
  const flat = (row + 1) * cols + col + delta
  const total = (model.rows.length + 1) * cols
  if (flat < 0 || flat >= total) return null
  return { row: Math.floor(flat / cols) - 1, col: flat % cols }
}

/**
 * Where ArrowUp / ArrowDown / Enter / Shift+Enter land within the same column.
 * Header row is -1, body rows are 0..rows.length-1. Returns null when stepping
 * above the header or below the last body row.
 * @param model - Original table.
 * @param row - Body row index, or -1 for the header.
 * @param col - Zero-based column index.
 * @param delta - Step direction, 1 forward or -1 backward.
 * @returns Adjacent cell in the same column or null outside the grid.
 */
export function stepCellVertical(
  model: TableModel,
  row: number,
  col: number,
  delta: 1 | -1,
): { row: number; col: number } | null {
  const cols = model.header.length
  if (cols === 0 || col < 0 || col >= cols) return null
  const nextRow = row + delta
  if (nextRow < HEADER_ROW || nextRow >= model.rows.length) return null
  return { row: nextRow, col }
}
