import type { CatalogModelLike, CatalogProviderLike } from 'dsh-unified-model'
import type { NearTokenModelEntry } from '../protocol.ts'
import { isGroupedProvider } from './groups.ts'

/** Expand only visible models. The directory, not the pricing list, owns visibility. */
export function withBillingGroups(
  providers: readonly CatalogProviderLike[], entries: readonly NearTokenModelEntry[], unresolvedModel?: string,
) {
  const byModel = new Map(entries.map(entry => [entry.model, entry.groups]))
  return providers.map(provider => {
    if (!isGroupedProvider(provider.id)) return provider
    const models = provider.models.flatMap((model): CatalogModelLike[] => {
      if (model.id === unresolvedModel) return [{ ...model, description: undefined }]
      const groups = byModel.get(model.id)
      return groups?.length ? groups.map(billingGroup => ({ ...model, billingGroup })) : [model]
    })
    return { ...provider, models }
  })
}
