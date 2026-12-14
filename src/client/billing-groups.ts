import type { SharedCatalogModel, SharedCatalogProvider } from './unified-model.ts'
import type { NearTokenModelEntry } from '../protocol.ts'
import { isGroupedProvider } from './groups.ts'

/** Only reuse offers from the same directory snapshot, never across accounts. */
export function billingSnapshot(provider: SharedCatalogProvider, entries: readonly NearTokenModelEntry[]) {
  const byModel = new Map(entries.map(entry => [entry.model, entry.groups]))
  const incomplete = provider.models.some(model => !byModel.get(model.id)?.length)
  return { provider, byModel, incomplete }
}

export type BillingSnapshot = ReturnType<typeof billingSnapshot>

/** A directory entry describes only the first offering, not a selectable group. */
export function withBillingGroups(
  providers: readonly SharedCatalogProvider[], snapshot: BillingSnapshot | undefined, unresolvedModel?: string,
) {
  return providers.map(provider => {
    if (!isGroupedProvider(provider.id)) return provider
    if (snapshot?.provider !== provider) return { ...provider, models: [] }
    const models = provider.models.flatMap((model): SharedCatalogModel[] => {
      if (model.id === unresolvedModel) return []
      const groups = snapshot.byModel.get(model.id)
      return groups?.map(billingGroup => ({ ...model, billingGroup })) ?? []
    })
    return { ...provider, models }
  })
}
