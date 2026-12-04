/**
 * Model-square ordering, ported from the site's own default sort.
 *
 * The Model Square (the site's pricing page, and the landing index built from
 * it) does not list models in catalog order. Every provider's newest generation
 * leads, its own older ones follow, and inside one generation the variant
 * decides: a Claude fable ahead of opus and sonnet, a GPT astra ahead of sol,
 * terra and luna, and any provider's pro ahead of its flash. The native panel
 * lists that same catalog, so it orders it the same way instead of showing
 * whatever order the pricing payload happened to carry.
 *
 * Ported from the site's web/src/features/pricing/lib/model-version.ts, where
 * that default sort is defined; its tests are ported with it.
 *
 * Nothing here reads or writes anything.
 *
 * @module
 */
/** The generation and sub version one model name carries. */
export interface ModelVersion {
    /** Leading generation, e.g. 6 for both gpt-6-astra and gpt-6.1-sol. */
    readonly major: number;
    /** Sub version inside the generation, e.g. 1 for gpt-6.1-sol. */
    readonly minor: number;
}
/**
 * Read the generation and sub version of a model name.
 *
 * A dash counts as the sub version separator, so claude-opus-5-5 is 5.5, while
 * GLM5.2N is 5.2 with the number glued to the name.
 * @param modelName - a bare model name.
 * @returns both numbers, or undefined for a name that carries no version.
 */
export declare function parseModelVersion(modelName: string): ModelVersion | undefined;
/**
 * Rank the variant a model name is built from, so gpt-6-astra-basispoints ranks
 * as an astra and deepseek-v4-pro as a pro.
 * @param modelName - a bare model name.
 * @returns the rank, larger meaning more capable; a name with no known variant
 * ranks as the standard model of its generation, ahead of a flash sibling.
 */
export declare function modelVariantRank(modelName: string): number;
/**
 * The provider a model name belongs to: its first word with the version cut
 * off, so claude-opus-5-5 and claude-haiku-4-5 both belong to claude.
 * @param modelName - a bare model name.
 * @returns the vendor key.
 */
export declare function modelVendor(modelName: string): string;
/**
 * Map every provider to the newest generation it ships.
 *
 * This is what keeps a vendor whose latest release is still 4.7 from sinking
 * below another vendor's older line: a model is compared against its own
 * provider's newest generation, not against the catalog's.
 * @param modelNames - every model name in the catalog.
 * @returns the newest generation per vendor, for the names that state one.
 */
export declare function buildNewestGenerationByVendor(modelNames: readonly string[]): ReadonlyMap<string, number>;
/**
 * Order two model names the way the Model Square's default sort does: by how
 * close each is to its own provider's newest generation, then newest generation
 * first, then the variant, the sub version, and finally the name. A name with no
 * version number comes last.
 * @param a - one model name.
 * @param b - the other model name.
 * @param newestByVendor - the reference buildNewestGenerationByVendor built.
 * @returns a negative, zero or positive comparator result.
 */
export declare function compareModelsByVersion(a: string, b: string, newestByVendor: ReadonlyMap<string, number> | undefined): number;
/**
 * Order a catalog's model names the way the Model Square lists them.
 * @param modelNames - every model name in the catalog, in any order.
 * @returns the names in Model Square order.
 */
export declare function sortModelNames(modelNames: readonly string[]): readonly string[];
