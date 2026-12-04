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

/** Leading generation of a name, plus its sub version (5-5 reads as 5.5). */
const MODEL_VERSION_PATTERN = /(\d+)(?:[.-](\d{1,2}))?/

/** Model variants, most capable first. */
const VARIANT_RANKS: Readonly<Record<string, number>> = {
  mythos: 10,
  fable: 9,
  opus: 8,
  sonnet: 7,
  haiku: 6,
  astra: 10,
  sol: 9,
  terra: 8,
  luna: 7,
  pro: 6,
  flash: 5,
}

/** A name without a known variant is the standard model of its generation. */
const DEFAULT_VARIANT_RANK = 6

/** The generation and sub version one model name carries. */
export interface ModelVersion {
  /** Leading generation, e.g. 6 for both gpt-6-astra and gpt-6.1-sol. */
  readonly major: number
  /** Sub version inside the generation, e.g. 1 for gpt-6.1-sol. */
  readonly minor: number
}

/**
 * Read the generation and sub version of a model name.
 *
 * A dash counts as the sub version separator, so claude-opus-5-5 is 5.5, while
 * GLM5.2N is 5.2 with the number glued to the name.
 * @param modelName - a bare model name.
 * @returns both numbers, or undefined for a name that carries no version.
 */
export function parseModelVersion(modelName: string): ModelVersion | undefined {
  const match = MODEL_VERSION_PATTERN.exec(modelName.trim().toLowerCase())
  if (match === null) return undefined
  return { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]) }
}

/**
 * Rank the variant a model name is built from, so gpt-6-astra-basispoints ranks
 * as an astra and deepseek-v4-pro as a pro.
 * @param modelName - a bare model name.
 * @returns the rank, larger meaning more capable; a name with no known variant
 * ranks as the standard model of its generation, ahead of a flash sibling.
 */
export function modelVariantRank(modelName: string): number {
  let rank = 0
  for (const token of modelName.toLowerCase().split(/[-_.\s]+/)) {
    rank = Math.max(rank, VARIANT_RANKS[token] ?? 0)
  }
  return rank === 0 ? DEFAULT_VARIANT_RANK : rank
}

/**
 * The provider a model name belongs to: its first word with the version cut
 * off, so claude-opus-5-5 and claude-haiku-4-5 both belong to claude.
 * @param modelName - a bare model name.
 * @returns the vendor key.
 */
export function modelVendor(modelName: string): string {
  const first = modelName.trim().toLowerCase().split(/[-_.\s]+/)[0] ?? ''
  return first.replace(/\d.*$/, '')
}

/**
 * Map every provider to the newest generation it ships.
 *
 * This is what keeps a vendor whose latest release is still 4.7 from sinking
 * below another vendor's older line: a model is compared against its own
 * provider's newest generation, not against the catalog's.
 * @param modelNames - every model name in the catalog.
 * @returns the newest generation per vendor, for the names that state one.
 */
export function buildNewestGenerationByVendor(modelNames: readonly string[]): ReadonlyMap<string, number> {
  const newest = new Map<string, number>()
  for (const name of modelNames) {
    const version = parseModelVersion(name)
    if (version === undefined) continue
    const vendor = modelVendor(name)
    const current = newest.get(vendor) ?? 0
    if (version.major > current) newest.set(vendor, version.major)
  }
  return newest
}

/**
 * How many generations a model is behind the newest one of its own provider.
 * @param version - the model's version.
 * @param modelName - the model's name, for the vendor it belongs to.
 * @param newestByVendor - the reference buildNewestGenerationByVendor built.
 * @returns the gap; 0 for a model on its provider's current generation, and for
 * a vendor the reference does not know.
 */
function generationGap(
  version: ModelVersion, modelName: string, newestByVendor: ReadonlyMap<string, number> | undefined,
): number {
  const newest = newestByVendor?.get(modelVendor(modelName))
  if (newest === undefined) return 0
  return Math.max(0, newest - version.major)
}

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
export function compareModelsByVersion(
  a: string, b: string, newestByVendor: ReadonlyMap<string, number> | undefined,
): number {
  const left = parseModelVersion(a)
  const right = parseModelVersion(b)
  if (left === undefined || right === undefined) {
    if (left !== undefined) return -1
    if (right !== undefined) return 1
    return a.localeCompare(b)
  }
  const byGap = generationGap(left, a, newestByVendor) - generationGap(right, b, newestByVendor)
  if (byGap !== 0) return byGap
  if (left.major !== right.major) return right.major - left.major
  const byVariant = modelVariantRank(b) - modelVariantRank(a)
  if (byVariant !== 0) return byVariant
  if (left.minor !== right.minor) return right.minor - left.minor
  return a.localeCompare(b)
}

/**
 * Order a catalog's model names the way the Model Square lists them.
 * @param modelNames - every model name in the catalog, in any order.
 * @returns the names in Model Square order.
 */
export function sortModelNames(modelNames: readonly string[]): readonly string[] {
  const newestByVendor = buildNewestGenerationByVendor(modelNames)
  return [...modelNames].toSorted((a, b) => compareModelsByVersion(a, b, newestByVendor))
}
