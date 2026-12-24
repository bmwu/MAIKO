/** Compact account balances above the account button, even without an active session. */
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelCatalogDirectory } from './catalog.ts'
import type { ModelSelectInjected } from './slots.ts'
import { ModelQuotaRing } from './ModelQuotaRing.tsx'
import { quotaBrands } from './quota-brands.ts'
import css from './ModelSelect.module.css'

export interface WorkspaceQuotaInjected {
  hooks: { catalog: ModelCatalogDirectory['store'] }
  readQuota: NonNullable<ModelSelectInjected['readQuota']>
}

type Props = Pick<PropsRuntime<'sidebar.rail.status'>, 'useProjection'> & PropsLocale<'model'> & InjectFace<WorkspaceQuotaInjected>

/** Use the active model's pool, and the first available model for each other tool. */
export function WorkspaceQuota({ useCatalog, useProjection, readQuota, t }: Props) {
  const catalog = useCatalog(state => state.value)
  const selected = useProjection('modelSelection')?.next ?? catalog?.default
  if (!catalog) return null
  return (
    <div role="group" aria-label={t('quota.title')} className={css.workspaceQuota} data-workspace-quota="">
      {Object.entries(quotaBrands).map(([provider, brand]) => {
        const first = catalog.groups.find(entry => entry.id === provider)?.models[0]
        if (!first) return null
        const model = selected?.provider === provider ? selected.model : first.id
        return <ModelQuotaRing key={JSON.stringify([provider, model])} provider={provider} model={model}
          brand={brand} readQuota={readQuota} t={t} />
      })}
    </div>
  )
}
