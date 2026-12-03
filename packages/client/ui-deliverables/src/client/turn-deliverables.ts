/**
 * Turn-scoped produced-file Definition and readers. Client-only and
 * model-free: produced paths come from successful first-party mutation calls and
 * their recorded file targets, changed files from the Host's recorded git
 * summary, and deliveries from `present`; never from presentation data or
 * the closing prose.
 */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {
  ConversationNodeDefinition, ConversationViewDefinition, ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MarkdownFileMentions } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PresentedFile } from '@deepseek-ai/dsh-tool-present/types'
import { isChangesEvent } from '../changes.ts'
import { basename, isPresentedData, isPresentedFile } from '../presented.ts'

/** A declared file with its authorized open coordinates. */
export interface PresentedPath extends PresentedFile {
  readonly seq: number
  readonly index: number
}

interface ProducedPath {
  readonly path: string
  readonly argumentPath?: string
}

/** The latest `workspace/changes` announcement of one Turn; the Host serves its summary by this sequence. */
export interface ChangesTurnData {
  readonly seq: number
}

/** One turn whose latest Host-recorded workspace summary can be opened from the Session header. */
export interface ChangesCatalogEntry extends ChangesTurnData {
  readonly turn: number
}

/** Change announcements in event order; the final entry is the current Session's latest summary. */
export type ChangesCatalogSnapshot = readonly ChangesCatalogEntry[]

/** Immutable produced-file facts published against one Turn. */
export interface DeliverablesTurnData {
  readonly produced: readonly ProducedPath[]
  readonly presented?: readonly PresentedPath[]
  readonly changes?: ChangesTurnData
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    /** Successful mutation paths, recorded changed files, and deliveries accumulated in this Turn. */
    deliverables: DeliverablesTurnData
  }

  interface ConversationViewSnapshotMap {
    /** Host-recorded workspace change announcements for the loaded Session window. */
    'deliverables-changes': ChangesCatalogSnapshot
  }
}

interface DeliverablesState extends DeliverablesTurnData {
  readonly turn: number
  readonly calls: ReadonlyMap<string, string | null>
}

/**
 * Extract the path from a supported first-party mutation call. Session
 * `tool/call` events are root calls; PTC dispatch children do not enter this
 * Definition independently.
 * @param name - wire tool name.
 * @param argsRaw - model-produced JSON arguments.
 * @returns the mutation path, or null when the call is not a supported mutation.
 */
function mutationPath(name: string, argsRaw: string): string | null {
  let args: unknown
  try {
    args = JSON.parse(argsRaw) as unknown
  } catch {
    return null
  }
  if (!isRecord(args)) return null
  switch (name) {
    case 'write':
      return typeof args.content === 'string' ? pathValue(args.file_path) : null
    case 'edit':
      return validEditArgs(args) ? pathValue(args.file_path) : null
    case 'str_replace_editor':
      return editorMutationPath(args)
    default:
      return null
  }
}

/** Validate the fields that an `edit` execution requires. */
function validEditArgs(args: Readonly<Record<string, unknown>>): boolean {
  return typeof args.old_string === 'string'
    && args.old_string.length > 0
    && typeof args.new_string === 'string'
    && args.old_string !== args.new_string
    && (args.replace_all === undefined || typeof args.replace_all === 'boolean')
}

/** Extract a path only from a complete mutating editor command. */
function editorMutationPath(args: Readonly<Record<string, unknown>>): string | null {
  const path = pathValue(args.path)
  if (path === null) return null
  switch (args.command) {
    case 'create':
      return typeof args.file_text === 'string' ? path : null
    case 'str_replace':
      return typeof args.old_str === 'string'
        && args.old_str.length > 0
        && (args.new_str === undefined || typeof args.new_str === 'string')
        ? path
        : null
    case 'insert':
      return typeof args.insert_line === 'number'
        && Number.isInteger(args.insert_line)
        && args.insert_line >= 0
        && typeof args.new_str === 'string'
        ? path
        : null
    default:
      return null
  }
}

/** A non-blank path preserves the exact spelling supplied to the tool. */
function pathValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

/** Resolve a settled mutation from recorded metadata, retaining legacy argument paths. */
function mutationResultPath(argumentPath: string, meta: unknown): string | null {
  if (!isRecord(meta) || !Object.hasOwn(meta, 'path')) return argumentPath
  if (typeof meta.path === 'string' && isAbsoluteWorkspacePath(meta.path)) return meta.path
  return isAbsoluteWorkspacePath(argumentPath) ? argumentPath : null
}

/** Narrow parsed JSON to an argument object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Files produced by one Turn data value.
 *
 * The source is successful `write`, `edit`, and mutating `str_replace_editor`
 * calls and their recorded absolute targets; legacy results use arguments. A produced file must be
 * listed whether or not the model remembered to name it. Reads, unsupported
 * tools, malformed calls, and failed results contribute nothing. Paths keep
 * first-seen order and appear once, so a file written and then edited in the
 * same turn is one entry.
 *
 * The Conversation Location index owns turn membership before this function
 * runs, so paths cannot spill across turns and this derivation does not infer
 * boundaries from neighboring presentation Nodes. Mutations settled after the
 * closing reply are included, matching {@link presentedForClosing}.
 * @param data - engine-published Deliverables data for one Turn.
 * @returns Produced paths in first-seen order; empty when the turn wrote nothing.
 */
export function producedForClosing(
  data: Readonly<DeliverablesTurnData> | undefined,
): readonly string[] {
  if (data === undefined) return []
  const paths: string[] = []
  const seen = new Set<string>()
  for (const produced of data.produced) {
    if (seen.has(produced.path)) continue
    seen.add(produced.path)
    paths.push(produced.path)
  }
  return paths
}

/**
 * Claim the turn-tail chain only when its closing turn produced files.
 * @param owner - Turn-tail owner currency for the closing assistant.
 * @returns Produced paths as the component's match, or null to decline before mount.
 */
export function selectProducedFiles(owner: TurnTailOwnerProps): readonly string[] | null {
  const paths = producedForClosing(owner.turn.data.get('deliverables'))
  return paths.length === 0 ? null : paths
}

/** Turn-local successful mutation accumulator and Session change-catalog source. */
export const deliverablesDefinition: ConversationNodeDefinition<DeliverablesState> = {
  kind: 'deliverables',
  target: 'deliverables-changes',
  match: (event) => {
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'tool/call') return { id: String(event.data.turn), role: 'update' }
    if (event.type === 'deliverables/presented') return isPresentedData(event.data) ? { id: String(event.data.turn), role: 'update' } : null
    if (event.type === 'workspace/changes') return isChangesEvent(event.data) ? { id: String(event.data.turn), role: 'update' } : null
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.turn), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'turn/start') throw new Error('deliverables start requires turn/start')
    return { turn: match.event.data.turn, calls: new Map(), produced: [] }
  },
  update: (context, match) => {
    if (match.event.type === 'workspace/changes') return { ...context.state, changes: { seq: match.event.seq } }
    if (match.event.type === 'deliverables/presented') {
      const { files } = match.event.data
      const seq = match.event.seq
      const presented: PresentedPath[] = []
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        if (isPresentedFile(file)) presented.push({ ...file, seq, index })
      }
      if (presented.length === 0) return context.state
      return { ...context.state, presented: [...context.state.presented ?? [], ...presented] }
    }
    if (match.event.type === 'tool/call') {
      const calls = new Map(context.state.calls)
      calls.set(
        String(match.event.data.callId),
        mutationPath(match.event.data.name, match.event.data.arguments),
      )
      return { ...context.state, calls }
    }
    if (match.event.type !== 'tool/result') return context.state
    if (match.event.data.message.isError === true) return context.state
    const callId = String(match.event.data.message.source.callId)
    const argumentPath = context.state.calls.get(callId)
    if (argumentPath === null || argumentPath === undefined) return context.state
    const path = mutationResultPath(argumentPath, match.event.data.meta)
    return path === null
      ? context.state
      : {
        ...context.state,
        produced: [...context.state.produced, {
          path, ...path === argumentPath ? {} : { argumentPath },
        }],
      }
  },
  buildLocationData: (context, scope, previous) => {
    if (scope !== 'turn' || context.state === undefined) return null
    if (previous?.kind === 'turn'
      && previous.turn === context.state.turn
      && previous.key === 'deliverables'
      && previous.value.produced === context.state.produced
      && previous.value.presented === context.state.presented
      && previous.value.changes === context.state.changes) return previous
    return {
      kind: 'turn',
      turn: context.state.turn,
      key: 'deliverables',
      value: {
        produced: context.state.produced,
        ...context.state.presented === undefined ? {} : { presented: context.state.presented },
        ...context.state.changes === undefined ? {} : { changes: context.state.changes },
      },
    }
  },
  buildViewNode: context => context.state?.changes === undefined ? null : {
    key: context.key,
    kind: context.kind,
    id: context.id,
    target: 'deliverables-changes',
    data: { turn: context.state.turn, seq: context.state.changes.seq },
  },
}

interface ChangesCatalogNode extends ConversationViewNode {
  readonly data: ChangesCatalogEntry
}

/** Order the change catalog by its durable event sequence. */
function orderedChanges(entries: ReadonlyMap<string, ChangesCatalogEntry>): ChangesCatalogSnapshot {
  return [...entries.values()].sort((left, right) => left.seq - right.seq)
}

/** Incremental current-Session index used by the header Changes popover. */
export const changesCatalogView: ConversationViewDefinition<ChangesCatalogNode, ChangesCatalogSnapshot> = {
  target: 'deliverables-changes',
  create: () => {
    let byTurn = new Map<string, ChangesCatalogEntry>()
    let snapshot: ChangesCatalogSnapshot = []
    return {
      empty: snapshot,
      replace: ({ nodes }) => {
        byTurn = new Map(nodes.map(node => [node.id, node.data]))
        return (snapshot = orderedChanges(byTurn))
      },
      apply: ({ upserts }) => {
        let changed = false
        for (const node of upserts) {
          const previous = byTurn.get(node.id)
          if (previous?.turn === node.data.turn && previous.seq === node.data.seq) continue
          if (!changed) byTurn = new Map(byTurn)
          changed = true
          byTurn.set(node.id, node.data)
        }
        return changed ? (snapshot = orderedChanges(byTurn)) : snapshot
      },
    }
  },
}

/**
 * The turn's latest change announcement.
 * @param owner - closing turn.
 * @returns the announcement, or null when the Host recorded none.
 */
export function changesForClosing(owner: TurnTailOwnerProps): ChangesTurnData | null {
  return owner.turn.data.get('deliverables')?.changes ?? null
}

/**
 * Select the latest declaration of each path in the closing turn, including
 * declarations recorded after the closing reply.
 * @param owner - closing turn.
 * @returns replayable deliveries in first-seen path order.
 */
export function presentedForClosing(owner: TurnTailOwnerProps): PresentedPath[] {
  const files = new Map<string, PresentedPath>()
  for (const file of owner.turn.data.get('deliverables')?.presented ?? []) files.set(file.path, file)
  return [...files.values()]
}

export { basename } from '../presented.ts'

/**
 * Resolves inline-code references against one turn's produced or delivered
 * paths and explicit mutation arguments. A reference resolves only when every
 * exact or basename match identifies one target. Ambiguous and unknown tokens stay inert.
 * @param paths - The turn's produced or delivered paths, already deduplicated.
 * @param openFile - The chat view's file opener.
 * @param label - Localizes the accessible open-label for a resolved path.
 * @param operations - successful mutations whose literal arguments may name the same canonical targets.
 * @param getFileTriggerProps - optional gesture bindings for the resolved original path.
 * @returns The resolver MarkdownText consumes; the full path rides `title`,
 * the same disambiguator the row's chips carry.
 */
export function producedFileMentions(
  paths: readonly string[],
  openFile: (path: string) => void,
  label: (path: string) => string,
  operations: readonly Pick<ProducedPath, 'path' | 'argumentPath'>[] = [],
  getFileTriggerProps?: (path: string) => NonNullable<ReturnType<MarkdownFileMentions['resolve']>>['contextMenuProps'],
): MarkdownFileMentions {
  return {
    resolve(value) {
      const matches = new Set(paths.filter(path => path === value || basename(path) === value))
      for (const operation of operations) {
        if (operation.argumentPath === value) matches.add(operation.path)
      }
      const path = matches.size === 1 ? matches.values().next().value : undefined
      if (path === undefined) return undefined
      const contextMenuProps = getFileTriggerProps?.(path)
      return { open: () => { openFile(path) }, label: label(path), title: path,
        ...(contextMenuProps === undefined ? {} : { contextMenuProps }) }
    },
  }
}
