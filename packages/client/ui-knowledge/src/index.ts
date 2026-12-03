/** Host half for the authenticated, Session-scoped Knowledge metadata catalog. */
import type { Context } from '@deepseek-ai/cordis'
import { registerKnowledgeCatalog } from './catalog.ts'

export {
  extractKnowledgeImageNames, extractKnowledgeTags, handleKnowledgeCatalog, handleKnowledgeImage, scanKnowledgeCatalog,
} from './catalog.ts'
export {
  isKnowledgeCatalogSnapshot, knowledgeCatalogUrl, knowledgeImageUrl, KNOWLEDGE_CATALOG_PATH, KNOWLEDGE_IMAGE_PATH,
} from './catalog-types.ts'
export type { KnowledgeCatalogSnapshot, KnowledgeImageEntry, KnowledgeTagEntry } from './catalog-types.ts'

/** Host services required by the derived catalog route. */
export const inject = ['connection', 'workspaceFiles', 'fs']

/** Mount the authenticated catalog route; the browser export owns visual registration. */
export function apply(ctx: Context): void {
  registerKnowledgeCatalog(ctx)
}
