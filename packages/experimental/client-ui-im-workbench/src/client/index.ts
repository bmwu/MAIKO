/** Mount the safe IM roster and contribute the external-only Chat project. */
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-client-ui-im-workbench/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { ChatProject, type ChatProjectInjected } from './ChatProject.tsx'
import { ImWorkbenchController } from './controller.ts'
import { de, en, es, fr, ja, pt, ru, zh, type ImWorkbenchLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { imWorkbench: ImWorkbenchLocaleKey }
}

export const inject = ['slots', 'locale', 'remote']

/** Mount the generated IM namespace, then bind its roster to the Workbench extension point. */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.locale.register('imWorkbench', { zh, en, ja, es, fr, de, ru, pt }), 'im-workbench: dictionaries')
  const unmountRemote = await ctx.remote.$mount(remote)
  const mounted = ctx.inject(['remote.imWorkbench'], (scope) => {
    const controller = new ImWorkbenchController({
      $stream: scope.remote.$stream.bind(scope.remote), imWorkbench: scope.remote.imWorkbench,
    })
    scope.effect(() => async () => { await controller.dispose() }, 'im-workbench: roster')
    const injectProject = (): ChatProjectInjected => ({ retry: controller.retry, hooks: { imWorkbench: controller.state } })
    scope.slots.inject('sidebar.workspaces.project', () => scope.slots.register({
      name: 'sidebar.workspaces.project', id: 'im-chat', order: -100, locale: 'imWorkbench', inject: injectProject,
    }, ChatProject))
  })
  return async () => {
    await mounted.dispose()
    await unmountRemote()
  }
}
