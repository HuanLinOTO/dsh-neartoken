import type { SharedCatalogModel, SharedCatalogProvider } from './unified-model.ts';
import type { NearTokenModelEntry } from '../protocol.ts';
/** Expand only visible models. The directory, not the pricing list, owns visibility. */
export declare function withBillingGroups(providers: readonly SharedCatalogProvider[], entries: readonly NearTokenModelEntry[], unresolvedModel?: string): SharedCatalogProvider<SharedCatalogModel>[];
