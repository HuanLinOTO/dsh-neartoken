/**
 * The wire vocabulary shared by the Host routes and the browser section: the
 * route paths and the JSON each answers. Both build faces import this file, so
 * a route rename cannot leave the browser calling a path the Host stopped
 * serving.
 *
 * Nothing here carries a password: the plugin never collects site credentials.
 * A connection is authorized by the site's own device-authorization flow, in
 * the user's browser — the Host only polls its result.
 *
 * @module
 */

/** State read by the settings page before it draws, and while it waits. */
export const STATUS_PATH = '/neartoken/status'
/**
 * Re-read the wallet right now, then answer with the same state `STATUS_PATH`
 * reads. The Host already refreshes on its own cadence; this is the page asking
 * for that read early, and the answer carries the fresh numbers.
 */
export const REFRESH_PATH = '/neartoken/refresh'
/** Start a device authorization (the Host then polls the site). */
export const AUTHORIZE_PATH = '/neartoken/authorize'
/** Abandon the authorization in progress. */
export const CANCEL_PATH = '/neartoken/cancel'
/**
 * Ask the Host to open the pending confirmation page in the user's own browser.
 * The request carries no address: the Host opens the one it is waiting on.
 */
export const OPEN_PATH = '/neartoken/open'
/** Forget the stored key and revoke it on the site. */
export const LOGOUT_PATH = '/neartoken/logout'
/** Read the catalog beside the stored whitelist; POST a new whitelist. */
export const MODELS_PATH = '/neartoken/models'
/** Read the picture models and the image-generation setting; POST one change to it. */
export const IMAGES_PATH = '/neartoken/images'
/** Read the long-connection switch; POST its new state. */
export const LINK_PATH = '/neartoken/link'
/** Read the anti-degradation switch; POST its new state. */
export const GUARD_PATH = '/neartoken/guard'
/** Read one conversation's group preference; POST a new one. */
export const GROUP_PATH = '/neartoken/group'
/** Read one conversation's service tier; POST a new one. */
export const SERVICE_TIER_PATH = '/neartoken/service-tier'

/** The masking switch, its rule buckets, and what this conversation sent masked. */
export const PRIVACY_PATH = '/neartoken/privacy'
/** Read the site's top-up offer; POST one order and open its checkout page. */
export const TOPUP_PATH = '/neartoken/topup'

/** One gateway method the site enabled. */
export interface NearTokenTopupMethod {
  /** The site's method type, posted back when starting an order. */
  readonly type: string
  /** The label the site shows for it. */
  readonly name: string
}

/** What the settings card may offer, as the Host reads it from the site. */
export interface NearTokenTopupInfo {
  /** Whether the site currently sells top-ups at all. */
  readonly enabled: boolean
  /** The lowest amount the site accepts, in its display currency. */
  readonly minTopup: number
  /** The amount ladder the site publishes. */
  readonly amountOptions: readonly number[]
  /** The gateway methods the site enabled, in its own order. */
  readonly methods: readonly NearTokenTopupMethod[]
}

/** One started order. */
export interface NearTokenTopupOrder {
  /** The site's order number, for support and for the card's own record. */
  readonly tradeNo: string
  /** The site-relative checkout page that must be opened in the user's browser. */
  readonly payUrl: string
}

/**
 * Check one top-up amount before it is sent.
 * @param amount - the number the user typed or picked.
 * @param min - the site's floor, in its display currency.
 * @returns the refusal to show, or undefined when the amount is acceptable.
 */
export function computeAmountError(amount: number, min: number): string | undefined {
  if (!Number.isInteger(amount) || amount <= 0) return '充值金额必须是整数'
  if (amount < min) return `充值金额不能低于 ${min}`
  return undefined
}

/**
 * One group voucher the wallet carries: a balance that can only pay for its
 * own group. Amounts arrive as raw quota and are shown in the site's own
 * display currency, like every other money figure on the card.
 */
export interface NearTokenVoucher {
  /** Group name exactly as the site publishes it, badge prefixes included. */
  readonly group: string
  /** The group's stable id, as the site's group registry numbers it. */
  readonly groupId: number
  /** Remaining voucher balance, formatted in the site's display currency. */
  readonly amount: string
}

/** One account's facts, as the settings card shows them. */
export interface NearTokenAccountSummary {
  /** The dashboard user name. */
  readonly username: string
  /** The display name when the site set one, otherwise the user name. */
  readonly displayName: string
  /** The user's own group, which is the default group a request routes by. */
  readonly group: string
  /** Remaining quota, formatted in the site's own display currency. */
  readonly balance: string
  /** Quota already spent, formatted the same way. */
  readonly used: string
  /**
   * The per-group vouchers of the last wallet read, absent until one answered.
   * A grant does not carry them; they arrive with the first wallet refresh.
   */
  readonly vouchers?: readonly NearTokenVoucher[]
}

/** One authorization the human must finish in their browser. */
export interface NearTokenPendingAuthorization {
  /** The short code the site shows on its confirmation page. */
  readonly userCode: string
  /** The page to open; carries no code of its own. */
  readonly verificationUri: string
  /** The same page with the code prefilled. */
  readonly verificationUriComplete: string
  /** When this attempt stops being valid, as epoch milliseconds. */
  readonly expiresAt: number
}

/** The `GET /neartoken/status` answer. */
export interface NearTokenStatus {
  /** Whether an API key is stored, i.e. whether the provider route is mounted. */
  readonly configured: boolean
  /** Site root the plugin talks to. */
  readonly baseURL: string
  /** Name of the token the site created for this plugin. */
  readonly tokenName: string
  /** Account facts, absent until a connection obtained them. */
  readonly account?: NearTokenAccountSummary
  /** The authorization in progress, while one is running. */
  readonly pending?: NearTokenPendingAuthorization
  /** Why the last attempt ended without a key, until the next one starts. */
  readonly error?: string
}

/** One group's offering of a model, as the whitelist list shows it. */
export interface NearTokenModelGroup {
  /** Group name exactly as the site publishes it, badge prefixes included. */
  readonly group: string
  /** The group's multiplier caption (`0.4x`), absent when the site published none. */
  readonly ratio?: string
}

/** One model the whitelist can show or hide. */
export interface NearTokenModelEntry {
  /** Bare model name: the whitelist key, and what the site's API takes. */
  readonly model: string
  /** Every group offering this model, in catalog order. */
  readonly groups: readonly NearTokenModelGroup[]
  /**
   * The cheapest multiplier among those groups, when the site published one.
   * The list shows it beside the group count; the per-group detail stays in
   * the hover panel.
   */
  readonly minRatio?: number
  /** Context window the site declared for this model, in tokens. */
  readonly contextWindow?: number
  /** Output ceiling the site declared for this model, in tokens. */
  readonly maxTokens?: number
  /** Input modalities the site declared, reduced to the ones this harness knows. */
  readonly input?: readonly string[]
}

/**
 * The facts the settings page may state about one bare model name, winning over
 * both the site's declaration and the operator's `modelOverrides` entry.
 *
 * Every member is optional; an omitted member falls through to the next source.
 * A model whose value ends up with no member carries no entry at all.
 */
export interface NearTokenModelMeta {
  /** Context capacity in tokens; the fallback is the plugin's default. */
  readonly contextWindow?: number
  /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
  readonly maxTokens?: number
  /** Input modalities (`text` / `image` / `audio`); without `image` the harness refuses image requests. */
  readonly input?: readonly ('text' | 'image' | 'audio')[]
}

/** The `GET /neartoken/models` answer. */
export interface NearTokenModelsState {
  /** Every selectable chat model, in catalog order. */
  readonly models: readonly NearTokenModelEntry[]
  /** Display-only vector metadata. These routes never enter the chat whitelist. */
  readonly embeddings?: readonly Omit<NearTokenModelEntry, 'groups' | 'minRatio'>[]
  /** The stored whitelist; empty means no whitelist, so every model is shown. */
  readonly enabled: readonly string[]
  /** The stored per-model meta overrides; a model with no override carries no entry. */
  readonly meta: Readonly<Record<string, NearTokenModelMeta>>
}

/** The `POST /neartoken/models` request body. */
export interface NearTokenModelsPatch {
  /** Model names to keep visible; an empty list restores the whole catalog. */
  readonly enabled: readonly string[]
  /**
   * The complete per-model meta overrides. Absent keeps the stored ones: the
   * whitelist autosaves without them, and such a save must not erase what the
   * meta editor wrote.
   */
  readonly meta?: Readonly<Record<string, NearTokenModelMeta>>
}

/**
 * The `POST /neartoken/authorize` request body.
 *
 * The whole body is optional: a page whose window carries no invite code posts
 * an empty object, and the Host starts the authorization exactly as before.
 */
export interface NearTokenAuthorizeRequest {
  /**
   * Invite code a referring page left on this window (`window.NEARTOKEN_AFF`).
   * It is forwarded onto the site's confirmation address; the site's own sign-up
   * pages bind the inviter from it.
   */
  readonly affCode?: string
}

/** The `POST /neartoken/authorize` answer. */
export type BeginAuthorizationOutcome =
  | { readonly status: 'pending'; readonly pending: NearTokenPendingAuthorization }
  | { readonly status: 'failed'; readonly message: string }

/**
 * Which request shape one picture model speaks: the images endpoint, Gemini's
 * own generateContent, or a chat completion.
 */
export type NearTokenImageChannel = 'images' | 'genai' | 'chat'

/** One picture model the image-generation setting can enable. */
export interface NearTokenImageModelEntry {
  /** Bare model name, as the site's API takes it. */
  readonly model: string
  /** The request shape this model answers. */
  readonly channel: NearTokenImageChannel
  /** Every group offering this model, in catalog order. */
  readonly groups: readonly NearTokenModelGroup[]
  /** The cheapest multiplier among those groups, when the site published one. */
  readonly minRatio?: number
}

/** The `GET /neartoken/images` answer. */
export interface NearTokenImagesState {
  /** Whether the `generate_image` tool is mounted for this profile. */
  readonly enabled: boolean
  /** Every picture model the site offers, in catalog order. */
  readonly models: readonly NearTokenImageModelEntry[]
  /** The enabled models and the group each one routes through; empty means the tool has no model to call. */
  readonly selection: Readonly<Record<string, string>>
}

/** The `POST /neartoken/images` request body. */
export interface NearTokenImagesPatch {
  /** Whether the tool should be mounted. */
  readonly enabled: boolean
  /** Bare model name to the group name it must route through. */
  readonly models: Readonly<Record<string, string>>
}

/** The `GET /neartoken/link` answer. */
export interface NearTokenLinkState {
  /** Whether the model-facing `/v1` family goes to {@link NearTokenLinkState.directBaseURL}. */
  readonly direct: boolean
  /** The site root; the dashboard `/api` endpoints stay here either way. */
  readonly baseURL: string
  /** The endpoint `/v1` requests use while the switch is on. */
  readonly directBaseURL: string
  /** Whether the custom endpoint replaces both origins above. */
  readonly custom: boolean
  /** The stored custom endpoint; empty until the reader fills one in. */
  readonly customBaseURL: string
  /** Whether the model seat's menu offers the custom-endpoint switch at all. */
  readonly customSwitch: boolean
}

/**
 * The `POST /neartoken/link` request body: any subset of the three facts the
 * page may move. A field left out keeps what is stored, so the model seat's
 * custom-endpoint toggle never rewrites the address the settings page typed.
 */
export interface NearTokenLinkPatch {
  /** Whether the model-facing `/v1` family should use the direct endpoint. */
  readonly direct?: boolean
  /** Whether the stored custom endpoint should replace both origins. */
  readonly custom?: boolean
  /** The custom endpoint address; an empty string clears it. */
  readonly endpoint?: string
  /** Whether the model seat's menu should offer the custom-endpoint switch. */
  readonly customSwitch?: boolean
}

/**
 * Whether one address may be stored as the custom endpoint.
 *
 * Empty is allowed — it means "no address yet" — and otherwise the value must
 * be an absolute http(s) URL, because that origin is where every chat request
 * goes: another scheme would fail on the first message rather than here.
 * @param value - any value, typically an untrusted request field.
 * @returns true when the value may be stored.
 */
export function isEndpointAddress(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed === '') return true
  try {
    const { protocol } = new URL(trimmed)
    return protocol === 'https:' || protocol === 'http:'
  } catch (_error) {
    return false
  }
}

/** The `GET /neartoken/guard` answer. */
export interface NearTokenGuardState {
  /** Whether a Gemini-4 request body has its file-reference guidance rewritten in Chinese. */
  readonly enabled: boolean
}

/** The `POST /neartoken/guard` request body. */
export interface NearTokenGuardPatch {
  /** Whether the anti-degradation switch should be on. */
  readonly enabled: boolean
}

/**
 * The `GET /neartoken/group` answer: which group one conversation routes through.
 *
 * The catalog advertises one row per model, so the group a row reaches is no
 * longer part of the model's identity. It is a per-conversation fact this
 * answer states, together with every group the model offers and the one the
 * catalog would pick on its own, so the menu draws its whole group level from
 * one round trip.
 */
export interface NearTokenGroupState {
  /** The conversation this answer describes. */
  readonly session: string
  /** The bare model name the level was read for. */
  readonly model: string
  /** The group this conversation routes through; the fallback when it never chose one. */
  readonly group: string
  /** Whether that group is the conversation's own choice or the catalog's fallback. */
  readonly chosen: boolean
  /** Every group offering this model, in catalog order. */
  readonly groups: readonly string[]
  /**
   * The multiplier each of those groups bills at (`0.4x`), keyed by group name.
   * A group whose ratio the site never published carries no entry, so the pane
   * shows that group without a multiplier rather than inventing one.
   */
  readonly ratios: Readonly<Record<string, string>>
}

/** The `POST /neartoken/group` request body. */
export interface NearTokenGroupPatch {
  /** The conversation the choice belongs to. */
  readonly session: string
  /** The bare model name the choice was made for. */
  readonly model: string
  /** The group to route through from now on. */
  readonly group: string
  /**
   * Whether to also store this group's reference as the model's preferred
   * default for future conversations. Defaults to true; automatic legacy
   * migrations pass false so they do not overwrite the user's preference.
   */
  readonly remember?: boolean
}

/**
 * The `GET /neartoken/service-tier` answer: which tier one conversation asks
 * the site for on a GPT model.
 *
 * Like the group, the tier is a per-conversation routing fact rather than part
 * of a model's identity, so the menu draws its level from this one answer.
 */
export interface NearTokenServiceTierState {
  /** The conversation this answer describes. */
  readonly session: string
  /** The bare model name the level was read for. */
  readonly model: string
  /** The tier in use; `default` sends no field at all. */
  readonly tier: ServiceTier
  /** Whether that tier is the conversation's own choice rather than the default. */
  readonly chosen: boolean
}

/** The `POST /neartoken/service-tier` request body. */
export interface NearTokenServiceTierPatch {
  /** The conversation the choice belongs to. */
  readonly session: string
  /** The bare model name the choice was made for. */
  readonly model: string
  /** The tier to ask for from now on; `default` clears the choice. */
  readonly tier: ServiceTier
}

/** The `GET /neartoken/privacy` answer: the switch, the rule buckets, and the counts. */
export interface NearTokenPrivacyState {
  /** Whether a request body is masked before it leaves. */
  readonly enabled: boolean
  /** Whether keys, tokens, passwords and private keys are masked. */
  readonly secrets: boolean
  /** Whether emails, phone and card numbers, and private addresses are masked. */
  readonly personal: boolean
  /** Whether the user name inside a home directory is masked. */
  readonly paths: boolean
  /** The user's own words, masked wherever they appear. */
  readonly words: readonly string[]
  /** Values that go as written whichever rule finds them. */
  readonly allow: readonly string[]
  /** How many spans this conversation masked since the Host started. */
  readonly total: number
  /** The same count per kind; kinds never masked are absent. */
  readonly byKind: Readonly<Record<string, number>>
}

/** The `POST /neartoken/privacy` request body; an absent field keeps its stored value. */
export interface NearTokenPrivacyPatch {
  readonly enabled?: boolean
  readonly secrets?: boolean
  readonly personal?: boolean
  readonly paths?: boolean
  readonly words?: readonly string[]
  readonly allow?: readonly string[]
}

/** Model family the anti-degradation switch serves: the fourth Gemini generation onward. */
const GEMINI_4_PREFIX = 'gemini-4'

/** A vendor prefix in front of the family, as some routes publish it. */
const VENDOR_PREFIX = /^(?:[a-z0-9-]+\/)+/

/**
 * Whether one model belongs to the family the anti-degradation switch serves.
 *
 * Both halves ask this: the model seat decides whether to offer the switch, and
 * the Host decides whether the request body is rewritten. A bare model id and a
 * catalog id (`"<group>::<model>"`) are both accepted, because only the ones
 * closest to the model mean anything.
 * @param model - a bare model id, or a catalog id carrying a `group::` prefix.
 * @returns true for the Gemini-4 generation and later.
 */
export function isGemini4(model: string): boolean {
  const at = model.lastIndexOf('::')
  const bare = (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase()
  return bare.replace(VENDOR_PREFIX, '').startsWith(GEMINI_4_PREFIX)
}

/** Model family whose requests carry a service tier: OpenAI's GPT line. */
const GPT_FAMILY = 'gpt'

/**
 * Whether one model is a GPT the site prices a service tier for.
 *
 * Both halves ask this: the model seat decides whether to offer the level, and
 * the Host decides whether a request body carries it. A bare model id and a
 * catalog id (`"<group>::<model>"`) are both accepted.
 * @param model - a bare model id, or a catalog id carrying a `group::` prefix.
 * @returns true for the GPT family.
 */
export function isGptModel(model: string): boolean {
  const at = model.lastIndexOf('::')
  const bare = (at <= 0 ? model : model.slice(at + 2)).trim().toLowerCase()
  return bare.replace(VENDOR_PREFIX, '').includes(GPT_FAMILY)
}

/**
 * The service tiers a GPT request may ask the site for.
 *
 * `default` sends no field at all: the site's own routing decides, which is
 * what every request did before this level existed.
 */
export const SERVICE_TIERS = ['default', 'fast', 'ultrafast'] as const

/** One selectable service tier. */
export type ServiceTier = typeof SERVICE_TIERS[number]

/**
 * @param value - any value, typically an untrusted request field.
 * @returns true when the value names a selectable tier.
 */
export function isServiceTier(value: unknown): value is ServiceTier {
  return typeof value === 'string' && (SERVICE_TIERS as readonly string[]).includes(value)
}

/**
 * The request-body fields one tier adds. The default tier adds none, so a body
 * is byte-identical to what it was before the level existed.
 * @param tier - the conversation's choice.
 * @returns the body fields to merge in, or an empty object.
 */
export function serviceTierFields(tier: ServiceTier | undefined): { readonly service_tier?: 'fast' | 'ultrafast' } {
  return tier === 'fast' || tier === 'ultrafast' ? { service_tier: tier } : {}
}

/** How far back the usage overview looks. */
export const USAGE_RANGES = ['day', 'week', 'month'] as const

/** One selectable window of the usage overview. */
export type NearTokenUsageRange = typeof USAGE_RANGES[number]

/**
 * Whether a value names one of the three windows.
 * @param value - any value, typically an untrusted request field.
 * @returns true when the value is a window name.
 */
export function isUsageRange(value: unknown): value is NearTokenUsageRange {
  return typeof value === 'string' && (USAGE_RANGES as readonly string[]).includes(value)
}

/** One model's usage inside one bucket, or over a whole window. */
export interface NearTokenUsageModel {
  /** Bare model name, as the site billed it. */
  readonly model: string
  /** Tokens billed, prompt and completion together. */
  readonly tokens: number
  /**
   * Money this model cost, in the site's display currency and unrounded, so a
   * stacked chart can sum and scale the bands without parsing amounts back out
   * of formatted strings. The symbol is {@link NearTokenUsageWindow.currency}.
   */
  readonly cost: number
}

/** One column of the stacked series. */
export interface NearTokenUsageBucket {
  /** Bucket start as epoch seconds; buckets are aligned to the window's start. */
  readonly timestamp: number
  /** The models billed in this bucket, largest first; a quiet bucket carries none. */
  readonly models: readonly NearTokenUsageModel[]
}

/** The numbers one window of the overview states. */
export interface NearTokenUsageWindow {
  /** Which window this is. */
  readonly range: NearTokenUsageRange
  /** Window start, epoch seconds. */
  readonly start: number
  /** Window end, epoch seconds. */
  readonly end: number
  /** Width of one bucket, in seconds. */
  readonly bucketSeconds: number
  /** Symbol every money figure of this answer carries (￥ or $). */
  readonly currency: string
  /** Money spent over the window, formatted in the site's display currency. */
  readonly spent: string
  /** The balance that spending was drawn from, formatted the same way. */
  readonly balance: string
  /** Tokens billed over the window. */
  readonly tokens: number
  /** Per-model totals over the window, largest first: the legend's order. */
  readonly models: readonly NearTokenUsageModel[]
  /** Every bucket of the window, oldest first, quiet ones included. */
  readonly buckets: readonly NearTokenUsageBucket[]
}

/**
 * The usage-overview path: `GET ?range=day|week|month` answers a window.
 *
 * When the endpoint is unavailable, or cannot be reached, it answers
 * `available: false` with the reason — the page then says so in one line
 * instead of drawing an empty chart that would read as "no usage".
 */
export const USAGE_PATH = '/neartoken/usage'

/** The `GET /neartoken/usage` answer. */
export type NearTokenUsageState =
  | ({ readonly available: true } & NearTokenUsageWindow)
  | {
    readonly available: false
    /** Which side is missing: a site without the endpoint, or a site out of reach. */
    readonly reason: 'unsupported' | 'unreachable'
  }

/** Thinking-effort levels supported by Spotlight (`/v1/spotlight`). */
export type SpotlightThinking = 'low' | 'med' | 'high' | 'max'

/** The valid Spotlight thinking-effort values in ascending order. */
export const SPOTLIGHT_THINKING_LEVELS: readonly SpotlightThinking[] = ['low', 'med', 'high', 'max']

/** Normalize wire/persisted thinking value (`medium` -> `med`). */
export function normalizeSpotlightThinking(value: unknown): SpotlightThinking | undefined {
  if (value === 'low' || value === 'med' || value === 'high' || value === 'max') return value
  if (value === 'medium') return 'med'
  return undefined
}

/** Type guard for Spotlight thinking-effort values (accepting legacy `medium`). */
export function isSpotlightThinking(value: unknown): value is SpotlightThinking {
  return normalizeSpotlightThinking(value) !== undefined
}

/** One Spotlight model entry exposed by the site catalog. */
export interface NearTokenSpotlightModelEntry {
  /** Bare model name, e.g. `Whiskers`. */
  readonly model: string
  /** Groups that offer this model. */
  readonly groups: readonly string[]
  /** Thinking levels declared by the site, falling back to `low / medium / max`. */
  readonly thinkingLevels: readonly SpotlightThinking[]
}

/** Persisted Spotlight configuration. */
export interface NearTokenSpotlightSettings {
  readonly enabled: boolean
  readonly showVisualization: boolean
  readonly model: string
  readonly group: string
  readonly thinking: SpotlightThinking
  /** Target visible character budget for budget-windowed outputs (OMP default: 3000). */
  readonly budgetChars: number
  /** Optional legacy/custom minimum trigger chars; 0 uses OMP automatic thresholds. */
  readonly minChars: number
  readonly timeoutMs: number
  /** Legacy unused threshold retained only for backwards-compatible profile reads. */
  readonly threshold?: number
}

/** The `GET /neartoken/spotlight` answer. */
export interface NearTokenSpotlightState extends NearTokenSpotlightSettings {
  /** Available Spotlight models discovered from the unfiltered catalog. */
  readonly models: readonly NearTokenSpotlightModelEntry[]
}

/** The `POST /neartoken/spotlight` request body (partial update). */
export interface NearTokenSpotlightPatch {
  readonly enabled?: boolean
  readonly showVisualization?: boolean
  readonly model?: string
  readonly group?: string
  readonly thinking?: SpotlightThinking
  readonly budgetChars?: number
  readonly minChars?: number
  readonly timeoutMs?: number
  readonly threshold?: number
}

/** The `POST /neartoken/spotlight/probe` answer. */
export interface NearTokenSpotlightProbeResult {
  readonly ok: boolean
  readonly status: number
  readonly error?: string
  readonly message?: string
  readonly cached?: boolean
}

/**
 * Why shaping showed or hid one line (OMP `SpotlightReason`):
 * - Shown: `a` won on score, `s` structure (head/tail/heading/signature/table header),
 *   `n` named by intent or conversation, `c` context neighbour or filled small gap.
 * - Hidden: `b` cut by budget/rank, `r` seen in earlier turn, `f` folded by outline/doc/test.
 * - `-`: unknown / untouched.
 */
export type SpotlightReason = 'a' | 's' | 'n' | 'c' | 'b' | 'r' | 'f' | '-'

/** Whether a {@link SpotlightReason} keeps the line visible. */
export function reasonShows(reason: SpotlightReason): boolean {
  return reason === 'a' || reason === 's' || reason === 'n' || reason === 'c'
}

/** One scored line recorded by Spotlight for UI visualization. */
export interface SpotlightTraceLine {
  readonly no: number
  /** Raw Spotlight attention score (`null` when blank/unscored). */
  readonly score: number | null
  /** Percentile rank in `[0, 1]` across scored lines (`null` when unscored). */
  readonly heat: number | null
  readonly kept: boolean
  readonly why: SpotlightReason
  readonly text: string
}

/** One recorded Spotlight run attached to a tool call id. */
export interface SpotlightTrace {
  readonly callId: string
  readonly sessionId?: string
  readonly createdAt: number
  readonly toolName: string
  readonly summary: string
  readonly model: string
  readonly group: string
  readonly thinking: SpotlightThinking
  /** Shaping steps applied (`outline`, `docs`, `tests`, `seen`, `window`, `lines`, or `none`). */
  readonly steps: readonly string[]
  readonly inChars: number
  readonly outChars: number
  readonly inTokens: number
  readonly outTokens: number
  readonly savedTokens: number
  readonly budgetChars?: number
  readonly usedChars?: number
  readonly latencyMs: number
  readonly costUsd?: string
  readonly totalLines: number
  readonly keptLines: number
  readonly lines: readonly SpotlightTraceLine[]
}

/** One pre-folded Level-1 row for the Spotlight sidebar list view. */
export type SpotlightSummaryRow =
  | { readonly kind: 'line'; readonly line: SpotlightTraceLine }
  | { readonly kind: 'fold'; readonly count: number; readonly fromNo: number; readonly toNo: number }

/** Lightweight Spotlight trace summary for Level-1 sidebar list (omits folded inactive lines). */
export interface SpotlightTraceSummary extends Omit<SpotlightTrace, 'lines'> {
  /** Monotonically increasing sequence assigned by the host store for incremental sync. */
  readonly seq: number
  /** Pre-folded Level-1 rows (only kept lines with capped preview text + collapsed inactive dividers). */
  readonly rows: readonly SpotlightSummaryRow[]
}

/** Diagnostic snapshot returned alongside Spotlight traces for empty/error visibility. */
export interface SpotlightDiagnostics {
  readonly seenCalls: number
  readonly lastTool?: string
  readonly lastSkipReason?: string
  readonly lastError?: string
}

/** Response shape for `GET /neartoken/spotlight/trace` list polling. */
export interface SpotlightTracesResponse {
  readonly version: number
  readonly unchanged?: boolean
  /** True when `traces` contains only entries newer than `afterSeq` to append/merge. */
  readonly incremental?: boolean
  readonly traces?: readonly SpotlightTraceSummary[]
  readonly diag?: SpotlightDiagnostics
}

/** Settings-page and trace routes for Spotlight. */
export const SPOTLIGHT_PATH = '/neartoken/spotlight'
export const SPOTLIGHT_PROBE_PATH = '/neartoken/spotlight/probe'
export const SPOTLIGHT_TRACE_PATH = '/neartoken/spotlight/trace'

/** Per-session billing ledger read by the composer dock control. */
export const BILLING_PATH = '/neartoken/billing'

/** Request payload or query for reading one session's billing summary. */
export interface BillingQuery {
  readonly sessionId: string
  readonly model: string
  /** 'update' returns the per-call details along with the summary. */
  readonly billing?: 'update'
  /**
   * The rows (`BillingCall.seq`, inclusive) the reader can see. Only these are
   * asked of the site, and each at most once; without it the view never calls the site.
   */
  readonly visible?: { readonly from: number; readonly to: number }
}

/** One recorded model or image request in a session bill. */
export interface BillingCall {
  /** Position in the session's chronological call list, stable while the list only grows. */
  readonly seq: number
  readonly time: number
  readonly model: string
  readonly pending: boolean
  readonly cost?: string
  /** Pre-multiplier cost formatted in the same currency, shown with strikethrough. */
  readonly originalCost?: string
  readonly group?: string
  readonly groupRatio?: number
  /** Time to first token in seconds, when reported by the gateway. */
  readonly ttftSec?: number
  /** Output throughput in tokens per second, when available. */
  readonly tps?: number
}

/** Calls grouped under one conversation turn (or `undefined` when untagged). */
export interface BillingTurn {
  readonly turn?: number
  readonly cost?: string
  readonly calls: readonly BillingCall[]
}

/** Detailed ledger snapshot shown inside the composer billing popover. */
export interface SessionBill {
  readonly since?: number
  readonly count: number
  readonly settled: number
  readonly total?: string
  readonly turns: readonly BillingTurn[]
}

/** Response shape for `POST /neartoken/billing`. */
export interface BillingState {
  readonly pending: boolean
  readonly settling: boolean
  readonly cost?: string
  readonly balance?: string
  readonly billing?: SessionBill
}


