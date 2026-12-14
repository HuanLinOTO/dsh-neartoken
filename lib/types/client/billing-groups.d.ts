import type { SharedCatalogModel, SharedCatalogProvider } from './unified-model.ts';
import type { NearTokenModelEntry } from '../protocol.ts';
/** Only reuse offers from the same directory snapshot, never across accounts. */
export declare function billingSnapshot(provider: SharedCatalogProvider, entries: readonly NearTokenModelEntry[]): {
    provider: SharedCatalogProvider<SharedCatalogModel>;
    byModel: Map<string, readonly import("../protocol.ts").NearTokenModelGroup[]>;
    incomplete: boolean;
};
export type BillingSnapshot = ReturnType<typeof billingSnapshot>;
/** A directory entry describes only the first offering, not a selectable group. */
export declare function withBillingGroups(providers: readonly SharedCatalogProvider[], snapshot: BillingSnapshot | undefined, unresolvedModel?: string): SharedCatalogProvider<SharedCatalogModel>[];
