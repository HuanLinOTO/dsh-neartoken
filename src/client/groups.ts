/**
 * The group dimension, folded out of catalog names.
 *
 * The NearToken provider (this plugin's own host half) expands the site's
 * `/api/pricing` into one catalog model per (group, model) pair, named
 * `"<model> @ <group>"`. The picker folds those back into one row per model
 * and turns the group into its own selectable level.
 *
 * Group names carry a badge convention on the site: a run of bracketed tags
 * before the group's own name (`[低价][反重力] Claude`). Those render as
 * colored capsules; the ratio comes through the catalog entry's description
 * (`分组倍率 0.4x`).
 *
 * Prototype scope: the provider allowlist and the name separator are
 * hardcoded. They become Config fields once the shape settles.
 */

/** Providers whose catalog names carry a group suffix. */
export const GROUPED_PROVIDERS: readonly string[] = ['neartoken']

/**
 * Capsule tone of one group badge. Tier tags keep a fixed hue so a long list
 * reads at a glance; any other tag takes a hue derived from its own text.
 */
export type BadgeTone =
  | 'rose' | 'emerald' | 'violet' | 'sky' | 'amber' | 'cyan'
  | 'fuchsia' | 'indigo' | 'teal' | 'lime' | 'orange' | 'pink'

/** Tags that carry a tier meaning, with the hue the site gives each of them. */
const KNOWN_TAG_TONES: Record<string, BadgeTone> = {
  满血: 'rose',
  低价: 'emerald',
  神秘: 'violet',
  官Key: 'sky',
  官key: 'sky',
  可蒸馏: 'amber',
  反重力: 'cyan',
  生图: 'fuchsia',
  AIS: 'indigo',
  稳定: 'teal',
}

/** Hues used by tags with no tier meaning, spread out so neighbours differ. */
const FALLBACK_TONES: readonly BadgeTone[] = [
  'sky', 'amber', 'cyan', 'fuchsia', 'indigo', 'teal',
  'lime', 'orange', 'pink', 'emerald', 'violet', 'rose',
]

/**
 * @param tag - one bracketed tag's text.
 * @returns a stable bucket for hue selection.
 */
function hashTag(tag: string): number {
  let hash = 0
  for (const char of tag) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 100_003
  return hash
}

/** One capsule rendered before the group's own name. */
export interface GroupBadge {
  readonly text: string
  readonly tone: BadgeTone
}

/** One group label split into its badge capsules and its own name. */
export interface ParsedGroup {
  readonly badges: readonly GroupBadge[]
  readonly label: string
}

/**
 * Separators between a model name and its group suffix in the catalog name.
 *
 * The Host half labels a model `"<model> · <group>"`; `" @ "` is what it wrote
 * before that, and what `pricing` still uses for its own route names, so both
 * are read here and the newer one wins when a name carries either.
 */
const GROUP_SEPARATORS = [' · ', ' @ '] as const

/**
 * Split one catalog name into the model's own name and the optional group.
 * @param name - the catalog model name, e.g. `glm-5.3 · [低价][满血] 国模`.
 * @returns the model name without the suffix, plus the group when present.
 */
export function splitModelName(name: string): { model: string; group?: string } {
  for (const separator of GROUP_SEPARATORS) {
    const at = name.lastIndexOf(separator)
    if (at <= 0) continue
    const group = name.slice(at + separator.length).trim()
    const model = name.slice(0, at).trim()
    if (model === '' || group === '') continue
    return { model, group }
  }
  return { model: name }
}

/**
 * Parse one group name's bracketed badge prefix.
 * @param name - the raw group name, e.g. `[低价][反重力] Claude`.
 * @returns the badge capsules (in order) and the group's own name.
 */
export function parseGroupLabel(name: string): ParsedGroup {
  const badges: GroupBadge[] = []
  let rest = name
  while (rest.startsWith('[')) {
    const end = rest.indexOf(']')
    if (end <= 1) break
    badges.push(badgeOf(rest.slice(1, end)))
    rest = rest.slice(end + 1)
  }
  return { badges, label: rest.trim() }
}

/**
 * @param text - one bracketed badge's text.
 * @returns the capsule tone that text renders in.
 */
export function badgeOf(text: string): GroupBadge {
  const known = KNOWN_TAG_TONES[text.trim()]
  if (known !== undefined) return { text, tone: known }
  return { text, tone: FALLBACK_TONES[hashTag(text) % FALLBACK_TONES.length] ?? 'sky' }
}

/**
 * The capitals each vendor writes its own family name with.
 *
 * The catalog publishes ids in lowercase only, so the display name has to put
 * them back: GPT and GLM are acronyms, DeepSeek is camel case, MiniMax and MiMo
 * keep an inner capital, and the `xhigh` effort is spelled `XHigh` everywhere
 * else in the product.
 */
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
 * Render a model name the way the pickers show it: hyphens become separators
 * and every word is capitalized, so `claude-opus-5-c` reads `Claude Opus 5 C`.
 * A vendor's own spelling wins over that rule (`gpt-5.5` reads `GPT 5.5`).
 *
 * The trailing `-c` stays a word on purpose: the site pairs every such model
 * with a twin that lacks the suffix (`claude-opus-5` beside `claude-opus-5-c`),
 * so dropping it from the display would leave two different models with the
 * same name. {@link isCodingUnfriendly} is what tells the reader which one it
 * is looking at.
 * @param model - a bare model name.
 * @returns the display name.
 */
export function displayModelName(model: string): string {
  return model
    .split('-')
    .filter(part => part.length > 0)
    .map(part => BRAND_SPELLING[part.toLowerCase()] ?? part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Read the group ratio out of the host-provided catalog description.
 * @param description - the catalog entry's description (`分组倍率 0.4x`).
 * @returns the ratio caption, or undefined when the entry carries none.
 */
export function ratioOf(description: string | undefined): string | undefined {
  if (description === undefined) return undefined
  const match = description.match(/([\d.]+)x/)
  return match === null ? undefined : `${match[1]}x`
}

/**
 * @param provider - a catalog provider id.
 * @returns whether this provider's model names carry group suffixes.
 */
export function isGroupedProvider(provider: string): boolean {
  return GROUPED_PROVIDERS.includes(provider)
}

/** One group's take on a model: the exact catalog entry that routes it. */
export interface ModelVariant<M> {
  readonly provider: string
  readonly group?: string
  readonly model: M
}

/** One model row: the display name plus every group that offers it. */
export interface ModelOption<M> {
  /** Fold key: the model name without its group suffix. */
  readonly key: string
  /** Displayed model name. */
  readonly label: string
  readonly variants: readonly ModelVariant<M>[]
}

/**
 * Fold one provider's models into rows, one per model name.
 *
 * A provider outside {@link GROUPED_PROVIDERS} keeps a 1:1 mapping (no suffix
 * parsing), so its rows behave exactly like the built-in picker's.
 * @param provider - the catalog provider id.
 * @param models - that provider's catalog models, in catalog order.
 * @returns one option per distinct model name, in first-seen order.
 */
export function foldModels<M extends { readonly id: string; readonly name: string }>(
  provider: string, models: readonly M[],
): ModelOption<M>[] {
  const grouped = isGroupedProvider(provider)
  const byKey = new Map<string, { label: string; variants: ModelVariant<M>[] }>()
  for (const model of models) {
    const { model: label, group } = grouped ? splitModelName(model.name) : { model: model.name, group: undefined }
    const key = grouped ? label : model.id
    const row = byKey.get(key)
    const variant: ModelVariant<M> = { provider, model, ...group === undefined ? {} : { group } }
    if (row === undefined) byKey.set(key, { label, variants: [variant] })
    else row.variants.push(variant)
  }
  return [...byKey].map(([key, row]) => ({ key, label: row.label, variants: row.variants }))
}

/**
 * Fold one group name into the badge texts that spell its tier out.
 * @param group - a group name, e.g. `[低价][备用] GPT Pro`.
 * @returns the badge texts, trimmed and lowercased for comparison.
 */
function badgeTexts(group: string): readonly string[] {
  return parseGroupLabel(group).badges.map(badge => badge.text.trim().toLowerCase())
}

/**
 * Score one candidate group against the tier the human already picked.
 * The same badge SET is the closest thing to "the same group" when the site
 * names each family's offering after its own family; otherwise the number of
 * shared badges orders the candidates.
 * @param current - badge texts of the group in use.
 * @param candidate - the candidate's group name.
 * @returns the sort keys, larger meaning closer.
 */
function tierRank(current: readonly string[], candidate: string): { same: boolean; shared: number } {
  const texts = badgeTexts(candidate)
  const set = new Set(texts)
  const shared = current.filter(text => set.has(text)).length
  return { same: shared === current.length && set.size === current.length, shared }
}

/**
 * Pick the variant a model row should route to.
 * @param option - the row being chosen.
 * @param preferredProvider - the currently selected provider, kept when it offers the model.
 * @param preferredGroup - the currently selected group, kept when that provider offers it.
 * @returns the variant to submit.
 */
export function chooseVariant<M>(
  option: ModelOption<M>, preferredProvider: string | undefined, preferredGroup: string | undefined,
): ModelVariant<M> | undefined {
  const local = option.variants.filter(variant => variant.provider === preferredProvider)
  const pool = local.length > 0 ? local : option.variants
  const exact = pool.find(variant => variant.group === preferredGroup)
  if (exact !== undefined) return exact
  // The group in use belongs to another family (`[低价] DeepSeek` while the new
  // model is offered as `[低价][备用] GPT Pro`). Its tier badges still say which
  // offering the human wants, so rank by them instead of taking the site's first
  // entry — that entry is often the dearest group and reads as a silent reset.
  const current = preferredGroup === undefined ? [] : badgeTexts(preferredGroup)
  if (current.length === 0) return pool[0]
  const ranked = pool
    .map((variant, index) => ({ variant, index, rank: tierRank(current, variant.group ?? '') }))
    .toSorted((left, right) => Number(right.rank.same) - Number(left.rank.same)
      || right.rank.shared - left.rank.shared
      || left.index - right.index)
  return ranked[0]?.variant
}
