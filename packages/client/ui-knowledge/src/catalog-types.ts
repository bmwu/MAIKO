/** Wire contract for the Session-scoped Knowledge tag catalog. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Authenticated Host route that derives Knowledge metadata from one Session workspace. */
export const KNOWLEDGE_CATALOG_PATH = '/api/knowledge.catalog'

/** Authenticated Host route that serves one bounded Workspace image. */
export const KNOWLEDGE_IMAGE_PATH = '/api/knowledge.image'

/** One normalized tag and the Markdown documents that carry it. */
export interface KnowledgeTagEntry {
  readonly tag: string
  readonly count: number
  readonly paths: readonly string[]
}

/** One Workspace image plus the Markdown documents that embed its basename. */
export interface KnowledgeImageEntry {
  readonly path: string
  readonly name: string
  readonly bytes?: number
  readonly version?: string
  readonly linkedDocuments: readonly string[]
}

/** Bounded tag catalog derived from the current Workspace contents. */
export interface KnowledgeCatalogSnapshot {
  readonly tags: readonly KnowledgeTagEntry[]
  readonly images: readonly KnowledgeImageEntry[]
  readonly markdownFiles: number
  readonly skippedFiles: number
  readonly skippedImages: number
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
 * Build the authenticated browser URL for one catalogued image.
 * @param sessionId Session whose Workspace owns the image.
 * @param path Workspace-relative image path emitted by the catalog.
 * @param version Optional immutable filesystem version emitted by the catalog.
 * @returns Host image URL with every untrusted component encoded.
 */
export function knowledgeImageUrl(sessionId: SessionId, path: string, version?: string): string {
  const query = new URLSearchParams({ sessionId, path })
  if (version !== undefined) query.set('v', version)
  return `${KNOWLEDGE_IMAGE_PATH}?${query.toString()}`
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
    || !Number.isSafeInteger(record.skippedImages) || (record.skippedImages as number) < 0
    || typeof record.incomplete !== 'boolean' || !Array.isArray(record.tags) || !Array.isArray(record.images)) return false
  const validTags = record.tags.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false
    const tag = entry as Record<string, unknown>
    return typeof tag.tag === 'string' && tag.tag.length > 0
      && Number.isSafeInteger(tag.count) && (tag.count as number) > 0
      && Array.isArray(tag.paths) && tag.paths.length === tag.count
      && tag.paths.every(path => typeof path === 'string' && path.length > 0)
  })
  return validTags && record.images.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false
    const image = entry as Record<string, unknown>
    return typeof image.path === 'string' && image.path.length > 0
      && typeof image.name === 'string' && image.name.length > 0
      && (image.bytes === undefined || (Number.isSafeInteger(image.bytes) && (image.bytes as number) >= 0))
      && (image.version === undefined || (typeof image.version === 'string' && image.version.length > 0))
      && Array.isArray(image.linkedDocuments)
      && image.linkedDocuments.every(path => typeof path === 'string' && path.length > 0)
  })
}
