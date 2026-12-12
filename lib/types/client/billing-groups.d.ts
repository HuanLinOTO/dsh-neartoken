import type { CatalogModelLike, CatalogProviderLike } from 'dsh-unified-model';
import type { NearTokenModelEntry } from '../protocol.ts';
/** Expand only visible models. The directory, not the pricing list, owns visibility. */
export declare function withBillingGroups(providers: readonly CatalogProviderLike[], entries: readonly NearTokenModelEntry[], unresolvedModel?: string): CatalogProviderLike<CatalogModelLike>[];
