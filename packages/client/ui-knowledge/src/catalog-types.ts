/** Wire contract for the Session-scoped Knowledge tag catalog. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Authenticated Host route that derives Knowledge metadata from one Session workspace. */
export const KNOWLEDGE_CATALOG_PATH = 'api/knowledge.catalog'

/** One normalized tag and the Markdown documents that carry it. */
export interface KnowledgeTagEntry {
  readonly tag: string
  readonly count: number
  readonly paths: readonly string[]
}

/** Bounded tag catalog derived from the current Workspace contents. */
export interface KnowledgeCatalogSnapshot {
  readonly tags: readonly KnowledgeTagEntry[]
  readonly markdownFiles: number
  readonly skippedFiles: number
  readonly incomplete: boolean
}

/**
 * Build the browser-relative catalog URL for a Session.
 * @param sessionId Session whose Workspace supplies the catalog.
 * @returns Authenticated Host route with the Session query encoded.
 */
export function knowledgeCatalogUrl(sessionId: SessionId): string {
  return `${KNOWLEDGE_CATALOG_PATH}?sessionId=${encodeURIComponent(sessionId)}`
}

/**
 * Validate the untrusted JSON returned by the Host catalog route.
 * @param value JSON-compatible value received across the Host boundary.
 * @returns Whether the value satisfies the Knowledge catalog wire contract.
 */
export function isKnowledgeCatalogSnapshot(value: unknown): value is KnowledgeCatalogSnapshot {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (!Number.isSafeInteger(record.markdownFiles) || (record.markdownFiles as number) < 0
    || !Number.isSafeInteger(record.skippedFiles) || (record.skippedFiles as number) < 0
    || typeof record.incomplete !== 'boolean' || !Array.isArray(record.tags)) return false
  return record.tags.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false
    const tag = entry as Record<string, unknown>
    return typeof tag.tag === 'string' && tag.tag.length > 0
      && Number.isSafeInteger(tag.count) && (tag.count as number) > 0
      && Array.isArray(tag.paths) && tag.paths.length === tag.count
      && tag.paths.every(path => typeof path === 'string' && path.length > 0)
  })
}
