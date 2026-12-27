/**
 * The group dimension folded out of the catalog, for the native model panel.
 *
 * The NearToken provider expands the site's pricing into one catalog route per
 * (group, model) pair, named `"<model> @ <group>"` and described by
 * `分组倍率 <n>x`. The native panel keeps the group as its own level and lists
 * one row per model, so this module folds the flat route list back into
 * (model, variants) pairs and answers the questions its taps ask: which group a
 * model should route to, which effort to keep, and how a route id is spelled.
 *
 * The rules are ported from the browser half's `client/groups.ts`, where the
 * product behaviour was settled: the group in use first, then the group whose
 * badge set matches it, then the one sharing the most badges, then catalog
 * order. Nothing here reads or writes anything.
 *
 * @module
 */
import { buildNewestGenerationByVendor, compareModelsByVersion } from './model-order.ts'
import type { NearTokenRoute } from './pricing.ts'

/** Separator the catalog puts between a group and a model in a route id. */
const ROUTE_SEPARATOR = '::'

/** The ratio caption the catalog stores in a route's description (`分组倍率 0.4x`). */
const RATIO_PATTERN = /([0-9]+(?:\.[0-9]+)?)x/

/** One `[...]` badge at the front of a group name. */
const BADGE_PATTERN = /^\[([^\]]+)\]/

/** One group's take on one model: the exact offering a request would route to. */
export interface ChatVariant {
  /** Catalog route id: `<group>::<model>`. */
  readonly routeId: string
  /** The group's name, badge prefix included. */
  readonly group: string
  /** NearToken's stable ASCII routing reference (`"#3"`), when present on the route. */
  readonly groupRef?: string
  /** The group's multiplier read from the route description, when it states one. */
  readonly ratio?: number
  /** Context window this offering declares, in tokens. */
  readonly contextWindow?: number
  /** Output ceiling this offering declares, in tokens. */
  readonly maxTokens?: number
  /**
   * Thinking-effort names this offering accepts, in the site's order. Empty when
   * the model declares no reasoning, which is what takes the effort level away.
   */
  readonly efforts: readonly string[]
}

/** One model row: the bare model name plus every group that offers it. */
export interface ChatModel {
  /** The model name without its group suffix: the whitelist key. */
  readonly model: string
  /** Every offering of this model, in catalog order. */
  readonly variants: readonly ChatVariant[]
}

/** Why {@link bestVariant} picked what it picked; the tests read it. */
export type MatchReason = 'current' | 'tier' | 'first'

/**
 * One conversation's stored group choice: the name it was shown under, and the
 * site's stable reference for it when that was known at save time.
 *
 * The name is display text the site may rename; the reference is the identity
 * that survives a rename (see `group_registry.go` on the site). A choice
 * carrying both keeps routing to the same group after a rename, and one saved
 * before references were stored still resolves by name.
 */
export interface GroupChoice {
  /** The group name the choice was made under. */
  readonly value: string
  /** The site's reference (`"#7"`) for that group, when the catalog stated one. */
  readonly ref?: string
}

/** Why {@link resolveOffering} picked what it picked. */
export type OfferingReason = 'ref' | 'group' | 'first'

/** Why {@link resolvePreferredOffering} picked what it picked. */
export type PreferredOfferingReason = OfferingReason | 'preferred'

/** One resolved offering plus the rule that chose it. */
export interface OfferingMatch {
  readonly route: NearTokenRoute
  /** `ref`/`group`: the choice itself; `tier`: its badge tier; `first`: catalog order. */
  readonly reason: OfferingReason
}

/** One resolved offering considering both the session choice and the model preference. */
export interface PreferredOfferingMatch {
  readonly route: NearTokenRoute
  /** `ref`/`group`: session choice; `preferred`: saved model-level ref; `first`: catalog order. */
  readonly reason: PreferredOfferingReason
}

/** One variant choice and the rule that made it. */
export interface VariantMatch {
  readonly variant: ChatVariant
  /** `current`: the group in use; `tier`: a group with the same badges; `first`: catalog order. */
  readonly reason: MatchReason
}

/**
 * Spell one offering's catalog route id.
 * @param group - the group name the site publishes.
 * @param model - the bare model name.
 * @returns the `<group>::<model>` id the catalog and the session controller use.
 */
export function modelRouteId(group: string, model: string): string {
  return `${group}${ROUTE_SEPARATOR}${model}`
}

/**
 * Split one catalog route id back into its group and model.
 * @param id - a route id, e.g. `[低价] Grok::grok-4.6`.
 * @returns both halves, or undefined when the id carries no separator.
 */
export function splitRouteId(id: string): { readonly group: string; readonly model: string } | undefined {
  const at = id.lastIndexOf(ROUTE_SEPARATOR)
  if (at <= 0) return undefined
  const group = id.slice(0, at)
  const model = id.slice(at + ROUTE_SEPARATOR.length)
  if (group === '' || model === '') return undefined
  return { group, model }
}

/**
 * The badge texts a group name opens with.
 * @param group - a group name, e.g. `[低价][反重力] Claude`.
 * @returns the tags in order, trimmed and without their brackets.
 */
export function groupBadges(group: string): readonly string[] {
  const badges: string[] = []
  let rest = group.trim()
  for (;;) {
    const match = BADGE_PATTERN.exec(rest)
    if (match === null) break
    const text = (match[1] ?? '').trim()
    if (text.length > 0) badges.push(text)
    rest = rest.slice(match[0].length).trimStart()
  }
  return badges
}

/**
 * The group's own name, with its badge prefix removed.
 * @param group - a group name, e.g. `[低价][反重力] Claude`.
 * @returns the name the badges describe.
 */
export function groupName(group: string): string {
  let rest = group.trim()
  for (;;) {
    const match = BADGE_PATTERN.exec(rest)
    if (match === null) break
    rest = rest.slice(match[0].length).trimStart()
  }
  return rest.trim()
}

/**
 * Render one group name as the single line a picker option shows.
 *
 * The badges come first because they carry the tier, and the group's own name
 * follows because it carries the family; a group without badges reads as its
 * name alone, and one that is nothing but badges reads as those.
 * @param group - a group name, e.g. `[低价][满血] 国模`.
 * @returns the display label, e.g. `低价 · 满血 · 国模`.
 */
export function groupLabel(group: string): string {
  const name = groupName(group)
  const badges = groupBadges(group)
  if (badges.length === 0) return name
  const head = badges.join(' · ')
  return name.length === 0 ? head : `${head} · ${name}`
}

/**
 * Render one group's multiplier the way the catalog states it.
 * @param ratio - the multiplier read from a route description.
 * @returns the caption (`0.4x`), or undefined when there is no ratio to show.
 */
export function groupRatioLabel(ratio: number | undefined): string | undefined {
  if (ratio === undefined || !Number.isFinite(ratio)) return undefined
  return `${ratio}x`
}

/**
 * Read one group's multiplier out of a route description.
 * @param description - the catalog entry's description (`分组倍率 0.4x`).
 * @returns the multiplier, or undefined when the description states none.
 */
export function ratioOf(description: string | undefined): number | undefined {
  if (description === undefined) return undefined
  const match = RATIO_PATTERN.exec(description)
  if (match === null) return undefined
  const ratio = Number.parseFloat(match[1] ?? '')
  return Number.isFinite(ratio) ? ratio : undefined
}

/**
 * Fold one catalog route into the offering it describes.
 * @param route - one (group, model) route, in catalog order.
 * @returns the variant the panel lists and submits.
 */
export function variantOf(route: NearTokenRoute): ChatVariant {
  const ratio = ratioOf(route.description)
  return {
    routeId: modelRouteId(route.group, route.model),
    group: route.group,
    ...route.groupRef === undefined ? {} : { groupRef: route.groupRef },
    ...ratio === undefined ? {} : { ratio },
    ...route.contextWindow === undefined ? {} : { contextWindow: route.contextWindow },
    ...route.maxTokens === undefined ? {} : { maxTokens: route.maxTokens },
    efforts: route.reasoning === undefined ? [] : [...route.reasoning],
  }
}

/**
 * Fold the catalog into one row per model, keeping every group as a variant.
 *
 * Rows are ordered the way the site's Model Square orders them — every vendor's
 * newest generation first, its older ones after, the more capable variant of a
 * generation ahead of its siblings (see model-order.ts) — because the panel
 * lists the same catalog and a model that leads the square has to lead here too.
 * The variants inside a row keep the order the site gave them: the groups of one
 * model are never reordered.
 * @param routes - every (group, model) route, in catalog order.
 * @returns one row per distinct model name, in Model Square order.
 */
export function foldRoutes(routes: readonly NearTokenRoute[]): readonly ChatModel[] {
  const byModel = new Map<string, ChatVariant[]>()
  for (const route of routes) {
    const variant = variantOf(route)
    const variants = byModel.get(route.model)
    if (variants === undefined) byModel.set(route.model, [variant])
    else variants.push(variant)
  }
  const rows = [...byModel].map(([model, variants]) => ({ model, variants }))
  const newestByVendor = buildNewestGenerationByVendor(rows.map(row => row.model))
  return rows.toSorted((left, right) => compareModelsByVersion(left.model, right.model, newestByVendor))
}

/**
 * The badge texts of one group, compared case-insensitively.
 * @param group - a group name.
 * @returns its badges, trimmed and lowercased.
 */
function badgeTexts(group: string): readonly string[] {
  return groupBadges(group).map(badge => badge.toLowerCase())
}

/**
 * Pick the offering one model row should route to.
 *
 * The group in use wins whenever it offers the model. Otherwise the tier still
 * says which offering the human wants, so a group named after another family
 * (`[低价] DeepSeek` while the new model is offered as `[低价][备用] GPT Pro`)
 * is matched by its badge set, then by how many badges it shares — never by
 * taking the site's first entry, which is often the dearest group and reads as
 * a silent reset.
 * @param variants - every offering of one model, in catalog order.
 * @param currentGroup - the group in use, if any.
 * @returns the variant plus the rule that chose it, or undefined for no variants.
 */
export function bestVariant(
  variants: readonly ChatVariant[], currentGroup: string | undefined,
): VariantMatch | undefined {
  const first = variants[0]
  if (first === undefined) return undefined
  if (currentGroup !== undefined) {
    const exact = variants.find(variant => variant.group === currentGroup)
    if (exact !== undefined) return { variant: exact, reason: 'current' }
  }
  const current = currentGroup === undefined ? [] : badgeTexts(currentGroup)
  if (current.length === 0) return { variant: first, reason: 'first' }
  let best: { variant: ChatVariant; same: boolean; shared: number } | undefined
  for (const variant of variants) {
    const badges = new Set(badgeTexts(variant.group))
    const shared = current.filter(text => badges.has(text)).length
    const same = shared === current.length && badges.size === current.length
    const better = best === undefined
      || Number(same) - Number(best.same) > 0
      || Number(same) === Number(best.same) && shared > best.shared
    if (better) best = { variant, same, shared }
  }
  if (best === undefined || best.shared === 0) return { variant: first, reason: 'first' }
  return { variant: best.variant, reason: 'tier' }
}

/**
 * Keep the effort the human already picked when the new offering accepts it.
 *
 * The site publishes effort names in preference order and declares no default
 * of its own, so the first name is the default this falls back to.
 * @param variant - the offering the conversation would switch to.
 * @param previous - the effort in use before the switch.
 * @returns the effort to submit, or undefined for an offering without reasoning.
 */
export function effortFor(variant: ChatVariant | undefined, previous: string | undefined): string | undefined {
  if (variant === undefined) return undefined
  if (previous !== undefined && variant.efforts.includes(previous)) return previous
  return variant.efforts[0]
}

/**
 * Pick the offering one conversation's stored choice routes to.
 *
 * The reference wins because it is the identity the site keeps across a
 * rename; the name follows so a choice saved before references were stored
 * still resolves. A group that is gone — deleted, or no longer offered for this
 * model — leaves the conversation on the catalog's first offering, which is the
 * stable order the menu and the caption already state, instead of a guess at
 * what the old group's tier meant.
 * @param offerings - every offering of one model, in catalog order.
 * @param choice - the conversation's stored choice, if it made one.
 * @returns the offering and the rule that chose it, or undefined for no offerings.
 */
export function resolveOffering(
  offerings: readonly NearTokenRoute[], choice: GroupChoice | undefined,
): OfferingMatch | undefined {
  const first = offerings[0]
  if (first === undefined) return undefined
  if (choice === undefined) return { route: first, reason: 'first' }
  if (choice.ref !== undefined) {
    const byRef = offerings.find(route => route.groupRef !== undefined && route.groupRef === choice.ref)
    if (byRef !== undefined) return { route: byRef, reason: 'ref' }
  }
  const byName = offerings.find(route => route.group === choice.value)
  if (byName !== undefined) return { route: byName, reason: 'group' }
  // The chosen group is gone. The catalog's first offering is the group the
  // menu states and the caption describes (see stableCatalogOrder), so a
  // conversation falls to the first group that is still on sale rather than to
  // a guess at what its old group's tier used to mean.
  return { route: first, reason: 'first' }
}

/**
 * Resolve one model's offering from the session's choice, then the user's
 * saved model-level preferred group reference, then catalog order.
 *
 * The session choice is tried first against this model's offerings (rather
 * than merely checking whether the session stored anything), so switching an
 * existing conversation to another model whose offerings lack the old
 * session's group still picks the new model's saved preference instead of
 * dropping to the catalog's first row.
 * @param offerings - every offering of one model, in catalog order.
 * @param sessionChoice - the conversation's stored choice, if it made one.
 * @param preferredRef - the user's saved group reference (`"#3"`) for this model.
 * @returns the resolved offering and rule, or undefined for no offerings.
 */
export function resolvePreferredOffering(
  offerings: readonly NearTokenRoute[],
  sessionChoice: GroupChoice | undefined,
  preferredRef: string | undefined,
): PreferredOfferingMatch | undefined {
  const first = offerings[0]
  if (first === undefined) return undefined
  if (sessionChoice !== undefined) {
    const matched = resolveOffering(offerings, sessionChoice)
    if (matched !== undefined && matched.reason !== 'first') return matched
  }
  if (preferredRef !== undefined && preferredRef !== '') {
    const byPref = offerings.find(route => route.groupRef !== undefined && route.groupRef === preferredRef)
    if (byPref !== undefined) return { route: byPref, reason: 'preferred' }
  }
  return { route: first, reason: 'first' }
}
/** Vendor spellings the picker keeps verbatim instead of capitalizing the first letter. */
const BRAND_SPELLING: Readonly<Record<string, string>> = {
  gpt: 'GPT',
  glm: 'GLM',
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  mimo: 'MiMo',
  xhigh: 'XHigh',
  tts: 'TTS',
}

/**
 * Render one bare model name the way both pickers show it: hyphens become
 * separators and every word is capitalized, so `claude-opus-5-c` reads
 * `Claude Opus 5 C` while `gpt-5.5` keeps the vendor's own spelling.
 *
 * Ported from the browser half so one model reads the same on both surfaces;
 * the trailing `-c` stays a word because the site pairs every such model with
 * a twin that lacks it.
 * @param model - a bare model name.
 * @returns the display name.
 */
export function displayModelName(model: string): string {
  return model
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => BRAND_SPELLING[part.toLowerCase()] ?? part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
