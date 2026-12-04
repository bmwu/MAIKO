/** Registers the MAIKO Knowledge destination, its real Workspace tree and guarded Markdown editor. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { createDirectoryWatch } from '@deepseek-ai/dsh-api-workspace-files/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { KnowledgeController, type KnowledgeInjected } from './controller.ts'
import { KnowledgeContext, type KnowledgeContextInjected } from './KnowledgeContext.tsx'
import { KnowledgeIcon } from './KnowledgeIcon.tsx'
import { KnowledgePanel } from './KnowledgePanel.tsx'
import { de, en, es, fr, ja, NS, pt, ru, zh, type KnowledgeKey } from './locales.ts'

export { KnowledgeController, isMarkdownPath, knowledgeTabId, normalizeKnowledgeDocumentPath } from './controller.ts'
export type {
  CreateKnowledgeDocument, KnowledgeFailure, KnowledgeFilesRemote, KnowledgeInjected, KnowledgeState, KnowledgeTab, KnowledgeTabMode,
  NewKnowledgeDraft, OpenKnowledgeDocument, RestoreKnowledgeDocuments,
} from './controller.ts'

const PANEL_ID = 'knowledge' as MainPanelId

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { knowledge: KnowledgeKey }
}

export const inject = ['slots', 'locale', 'remote', 'remote.workspaceFiles']

/** Mount the Knowledge icon, panel context and main editor with one shared controller. */
export function apply(ctx: ClientContext): void {
  const controller = new KnowledgeController(ctx.remote.workspaceFiles)
  const watch = createDirectoryWatch(ctx.remote)
  ctx.effect(() => () => { controller.dispose() }, 'ui-knowledge: controller')
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-knowledge: dictionaries')
  const injectEditor = (): KnowledgeInjected => controller.face()
  const injectContext = (): KnowledgeContextInjected => ({ ...controller.face(), files: ctx.remote.workspaceFiles, watch })
  ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS, inject: injectEditor,
  }, KnowledgePanel)), 'ui-knowledge: main panel')
  ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 5, locale: NS, label: () => ctx.locale.bind(NS)('panel'),
  }, KnowledgeIcon)), 'ui-knowledge: sidebar entry')
  ctx.effect(() => ctx.slots.inject('sidebar.panel.context', () => ctx.slots.register({
    name: 'sidebar.panel.context', key: PANEL_ID, locale: NS, inject: injectContext,
  }, KnowledgeContext)), 'ui-knowledge: sidebar context')
}
