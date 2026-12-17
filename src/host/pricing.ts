/**
 * The NearToken pricing directory: one shared load of the site's catalog,
 * expanded into per-(group, model) catalog routes.
 *
 * The payload comes from `/api/dsh/device/pricing` while a key is stored, which
 * resolves the catalog for that account — a group published to it by name, and an
 * internal group when the account administers the site, are published nowhere
 * else — and from the public `/api/pricing` otherwise. Both answer everything
 * the catalog dimension needs: the model list, each model's `enable_groups`, the `group_ratio`
 * multiplier table, the `group_refs` routing references, the declared
 * `supported_endpoint_types`, and — on a deployment that maintains them — the
 * `context_window` / `max_tokens` / `input_modalities` / `reasoning_levels`
 * facts, plus the per-group `client_endpoints` overrides of those last two
 * wire facts. Group names carry their own badge
 * prefix convention (`[低价][反重力] Claude`), which the browser half parses for
 * display; here they stay opaque strings.
 *
 * @module
 */

import { isChatOffering } from './model-caps.ts'

/**
 * The reference grammar the dispatch header accepts: `#` and the site's own
 * numeric id. A value outside it is not a reference, and sending a group NAME
 * in the header is what the site's HTTP layer rejects.
 */
const GROUP_REF_PATTERN = /^#[0-9]+$/

/**
 * The wire the site declares for one model, in this plugin's own vocabulary.
 *
 * The site's `api_style` spells Gemini's wire `gemini`; this plugin calls that
 * wire `genai`. The other three names are the same on both sides.
 */
export type NearTokenApiStyle = 'chat' | 'responses' | 'anthropic' | 'genai'

/** The site's `api_style` vocabulary, mapped onto this plugin's wire names. */
const API_STYLE_WIRES = new Map<string, NearTokenApiStyle>([
  ['chat', 'chat'],
  ['responses', 'responses'],
  ['anthropic', 'anthropic'],
  ['gemini', 'genai'],
])

/**
 * What one group states about the wire, overriding the model's global default.
 *
 * A member left out keeps the model's global value; `statefulResponses: false`
 * is a real override that turns off a globally stateful model.
 */
export interface NearTokenGroupClient {
  readonly apiStyle?: NearTokenApiStyle
  readonly statefulResponses?: boolean
}

/** One model row from `/api/pricing`. */
interface PricingModel {
  readonly model_name: string
  readonly enable_groups: readonly string[]
  /** Capacity an operator maintained for this model; absent when unmaintained. */
  readonly contextWindow?: number
  readonly maxTokens?: number
  /** Downstream surfaces the site declares for this model; absent when it declares none. */
  readonly endpoints?: readonly string[]
  /** Input modalities the console states for this model; absent when unmaintained. */
  readonly input?: readonly string[]
  /** Thinking-effort names the console states for this model; absent when unmaintained. */
  readonly reasoning?: readonly string[]
  /** Wire the console states for this model; absent when unmaintained. */
  readonly apiStyle?: NearTokenApiStyle
  /** `true` when the site holds this model's Responses turn server-side. */
  readonly statefulResponses?: boolean
  /**
   * Per-group wire overrides keyed by group name; absent when the model
   * declares none. A group missing here follows the global values above.
   */
  readonly client?: Readonly<Record<string, NearTokenGroupClient>>
}

/** The parts of `/api/pricing` this adapter consumes. */
export interface NearTokenPricing {
  readonly models: readonly PricingModel[]
  readonly groupRatio: Readonly<Record<string, number>>
  readonly groupDescription: Readonly<Record<string, string>>
  /** Opaque, ASCII-only routing reference per group name (`"#3"`). */
  readonly groupRefs: Readonly<Record<string, string>>
}

/** One expanded catalog route: one group's take on one model. */
export interface NearTokenRoute {
  /** Catalog model id: `"<group>::<model>"`. */
  readonly id: string
  /** Display name: `"<model> @ <group>"`. */
  readonly name: string
  /** Ratio caption carried through the catalog's description field. */
  readonly description: string
  readonly group: string
  /**
   * The group's routing reference (`"#3"`), sent as the dispatch header value.
   * Absent when the site published no reference for this group, in which case
   * the request carries no group intent at all.
   */
  readonly groupRef?: string
  readonly model: string
  /** Context window the site declared for this model, in tokens. */
  readonly contextWindow?: number
  /** Output ceiling the site declared for this model, in tokens. */
  readonly maxTokens?: number
  /** Downstream surfaces the site declared for this model. */
  readonly endpoints?: readonly string[]
  /** Input modalities the site declared for this model. */
  readonly input?: readonly string[]
  /** Thinking-effort names the site declared for this model. */
  readonly reasoning?: readonly string[]
  /** Wire the site declared for this model; absent when it declared none. */
  readonly apiStyle?: NearTokenApiStyle
  /**
   * Whether the site stores this model's Responses turn and accepts
   * `previous_response_id` for it.
   */
  readonly statefulResponses?: boolean
}

/**
 * Read a positive token count from an endpoint field.
 * @param value - the raw JSON member.
 * @returns the count, or undefined when the field is absent or not a positive integer.
 */
function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/**
 * Read one model's declared endpoint types.
 * @param value - the raw `supported_endpoint_types` member.
 * @returns the declared names, or undefined when the site declared none.
 */
function endpointTypes(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names = value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
  return names.length === 0 ? undefined : names
}

/**
 * Read one model's declared input modalities.
 * @param value - the raw `input_modalities` member.
 * @returns the modalities this harness understands, or undefined when the site declared none.
 */
function inputModalities(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names = value.filter((entry): entry is string => entry === 'text' || entry === 'image' || entry === 'audio')
  return names.length === 0 ? undefined : names
}

/**
 * Read one model's declared thinking-effort names.
 * @param value - the raw `reasoning_levels` member.
 * @returns the declared names in the site's order, or undefined when the site declared none.
 */
function reasoningLevelNames(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names = value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
  return names.length === 0 ? undefined : names
}

/**
 * Read one model's declared wire.
 * @param value - the raw `api_style` member.
 * @returns the wire to dispatch through, or undefined when the site declared
 * none this plugin knows.
 */
function apiStyleOf(value: unknown): NearTokenApiStyle | undefined {
  return typeof value === 'string' ? API_STYLE_WIRES.get(value) : undefined
}

/**
 * Read one model's per-group wire overrides.
 *
 * Both members are normalized exactly like their global counterparts, but here
 * an explicit `false` states something: it turns off a globally stateful
 * model for one group.
 *
 * @param value - the raw `client_endpoints` member.
 * @returns the overrides whose members this plugin understands, or undefined
 * when the model declares none.
 */
function clientOverrides(value: unknown): Readonly<Record<string, NearTokenGroupClient>> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const overrides: Record<string, NearTokenGroupClient> = {}
  for (const [group, entry] of Object.entries(value as Record<string, unknown>)) {
    if (group.trim().length === 0) continue
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const row = entry as Record<string, unknown>
    const apiStyle = apiStyleOf(row.api_style)
    const statefulResponses = typeof row.responses_stateful === 'boolean' ? row.responses_stateful : undefined
    // A group stating nothing this plugin understands keeps the global values,
    // exactly like a group the model never listed.
    if (apiStyle === undefined && statefulResponses === undefined) continue
    overrides[group] = {
      ...apiStyle === undefined ? {} : { apiStyle },
      ...statefulResponses === undefined ? {} : { statefulResponses },
    }
  }
  return Object.keys(overrides).length === 0 ? undefined : overrides
}

/**
 * Expand one pricing payload into one route per (group, model) pair.
 * @param pricing - the loaded endpoint payload.
 * @returns routes in endpoint order, group order preserved per model.
 */
export function expandRoutes(pricing: NearTokenPricing): readonly NearTokenRoute[] {
  const routes: NearTokenRoute[] = []
  for (const model of pricing.models) {
    for (const group of model.enable_groups) {
      const ratio = pricing.groupRatio[group]
      const groupRef = pricing.groupRefs[group]
      // A group's own declaration outranks the model's global one, which in
      // turn outranks the inference the router makes from the model name.
      const client = model.client?.[group]
      const apiStyle = client?.apiStyle ?? model.apiStyle
      const statefulResponses = (client?.statefulResponses ?? model.statefulResponses) === true ? true : undefined
      routes.push({
        id: `${group}::${model.model_name}`,
        name: `${model.model_name} @ ${group}`,
        description: ratio === undefined ? '分组倍率 1x' : `分组倍率 ${ratio}x`,
        group,
        ...groupRef === undefined ? {} : { groupRef },
        model: model.model_name,
        ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
        ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
        ...model.endpoints === undefined ? {} : { endpoints: model.endpoints },
        ...model.input === undefined ? {} : { input: model.input },
        ...model.reasoning === undefined ? {} : { reasoning: model.reasoning },
        ...apiStyle === undefined ? {} : { apiStyle },
        ...statefulResponses === undefined ? {} : { statefulResponses },
      })
    }
  }
  return routes
}

/**
 * Parse the endpoint's JSON into the consumed shape; unknown extra fields are
 * ignored so the New API side can evolve.
 * @param value - the parsed JSON body.
 * @returns the normalized payload.
 */
export function parsePricing(value: unknown): NearTokenPricing {
  if (typeof value !== 'object' || value === null) throw new Error('neartoken: pricing payload is not an object')
  const record = value as Record<string, unknown>
  const models: PricingModel[] = []
  for (const entry of Array.isArray(record.data) ? record.data : []) {
    if (typeof entry !== 'object' || entry === null) continue
    const row = entry as Record<string, unknown>
    const name = row.model_name
    const groups = row.enable_groups
    if (typeof name !== 'string' || !Array.isArray(groups)) continue
    const contextWindow = tokenCount(row.context_window)
    const maxTokens = tokenCount(row.max_tokens)
    const endpoints = endpointTypes(row.supported_endpoint_types)
    const input = inputModalities(row.input_modalities)
    const reasoning = reasoningLevelNames(row.reasoning_levels)
    const apiStyle = apiStyleOf(row.api_style)
    // Only an explicit `true` states anything: an absent field is the ordinary
    // stateless model, which is also what a site older than this field answers.
    const statefulResponses = row.responses_stateful === true ? true : undefined
    const client = clientOverrides(row.client_endpoints)
    models.push({
      model_name: name,
      enable_groups: groups.filter((group): group is string => typeof group === 'string'),
      ...contextWindow === undefined ? {} : { contextWindow },
      ...maxTokens === undefined ? {} : { maxTokens },
      ...endpoints === undefined ? {} : { endpoints },
      ...input === undefined ? {} : { input },
      ...reasoning === undefined ? {} : { reasoning },
      ...apiStyle === undefined ? {} : { apiStyle },
      ...statefulResponses === undefined ? {} : { statefulResponses },
      ...client === undefined ? {} : { client },
    })
  }
  const ratio: Record<string, number> = {}
  if (typeof record.group_ratio === 'object' && record.group_ratio !== null) {
    for (const [group, value] of Object.entries(record.group_ratio as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) ratio[group] = value
    }
  }
  const description: Record<string, string> = {}
  if (typeof record.usable_group === 'object' && record.usable_group !== null) {
    for (const [group, value] of Object.entries(record.usable_group as Record<string, unknown>)) {
      if (typeof value === 'string' && value.length > 0) description[group] = value
    }
  }
  const refs: Record<string, string> = {}
  if (typeof record.group_refs === 'object' && record.group_refs !== null) {
    for (const [group, value] of Object.entries(record.group_refs as Record<string, unknown>)) {
      // Only a reference-shaped value routes: the group name itself travels in
      // the same field family and must never be sent as a header value.
      if (typeof value === 'string' && GROUP_REF_PATTERN.test(value)) refs[group] = value
    }
  }
  return { models, groupRatio: ratio, groupDescription: description, groupRefs: refs }
}

/**
 * Rank one route by its group's registry identity, for a stable catalog order.
 *
 * The site builds `enable_groups` by walking a Go map (`types.Set.Items()`), so
 * the same group set answers a different order every time it rebuilds its
 * pricing. Anything reading "the model's first offering" — the catalog caption,
 * the menu's fallback group, and the request path of a conversation that never
 * chose a group — would then move to another group on that rebuild. The
 * registry reference is the one ordering key the site keeps across a rename and
 * hands out increasing, so an order built on it changes only when the group set
 * itself changes.
 * @param route - one (group, model) route.
 * @returns the reference number, or infinity for a group without one.
 */
function refRank(route: NearTokenRoute): number {
  const ref = route.groupRef
  if (ref === undefined || !GROUP_REF_PATTERN.test(ref)) return Number.POSITIVE_INFINITY
  const id = Number.parseInt(ref.slice(1), 10)
  return Number.isSafeInteger(id) ? id : Number.POSITIVE_INFINITY
}

/**
 * Order every model's offerings by group identity instead of by the order the
 * site happened to iterate its map in.
 * @param routes - every (group, model) route, in whatever order the site sent.
 * @returns the same routes, each model's offerings in a stable order.
 */
export function stableCatalogOrder(routes: readonly NearTokenRoute[]): readonly NearTokenRoute[] {
  const byModel = new Map<string, NearTokenRoute[]>()
  for (const route of routes) {
    const listed = byModel.get(route.model)
    if (listed === undefined) byModel.set(route.model, [route])
    else listed.push(route)
  }
  const ordered: NearTokenRoute[] = []
  for (const listed of byModel.values()) {
    ordered.push(...listed.sort((left, right) => {
      const leftRank = refRank(left)
      const rightRank = refRank(right)
      if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1
      if (left.group === right.group) return 0
      return left.group < right.group ? -1 : 1
    }))
  }
  return ordered
}

/** The public catalog: what an anonymous visitor may buy. */
const PUBLIC_PRICING_PATH = '/api/pricing'

/**
 * The same catalog resolved for one account. The public endpoint answers
 * anonymously, so it can never publish a group that exists only for one account
 * or an internal group; this route authenticates with the relay key.
 */
const ACCOUNT_PRICING_PATH = '/api/dsh/device/pricing'

/**
 * A stable, non-secret tag for one key, used only as a cache dimension.
 * @param key - the stored relay key.
 * @returns a short fingerprint that never carries the key itself.
 */
function keyFingerprint(key: string): string {
  let hash = 0
  for (const char of key) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 4_294_967_291
  return hash.toString(36)
}

/** Loads and caches the pricing payload for one adapter instance. */
export class PricingDirectory {
  private cache: { at: number; identity: string; routes: readonly NearTokenRoute[]; account: boolean } | undefined
  private inflight: { identity: string; promise: Promise<readonly NearTokenRoute[]> } | undefined

  /**
   * @param ctx - the owning plugin context (logging only).
   * @param baseURL - the site root, e.g. `https://neartoken.cc`.
   * @param ttlMs - how long one load stays fresh.
   * @param apiKey - the stored relay key, or undefined while signed out; the key
   * is what makes the catalog say which groups this account may use.
   */
  constructor(
    private readonly ctx: { logger: { warn: (message: string, ...args: unknown[]) => void } },
    private readonly baseURL: () => string,
    private readonly ttlMs: () => number,
    private readonly apiKey: () => Promise<string | undefined> = async () => undefined,
  ) {}

  /**
   * Return the routes a chat request can use, reloading when the cache is
   * older than the TTL.
   * @param force - bypass the TTL and reload now.
   * @returns one route per (group, model); empty when the endpoint is unreachable.
   */
  async load(force = false): Promise<readonly NearTokenRoute[]> {
    // The site publishes every route it knows; the provider only offers the
    // ones that answer a chat request (see isChatOffering).
    return (await this.catalog(force)).filter(route => isChatOffering(route.model, route.endpoints))
  }

  /**
   * Return every route the site publishes, picture models included. The model
   * seat drops them; the image-generation setting is what needs them.
   * @param force - bypass the TTL and reload now.
   * @returns one route per (group, model); empty when the endpoint is unreachable.
   */
  async catalog(force = false): Promise<readonly NearTokenRoute[]> {
    const key = await this.apiKey().catch(() => undefined)
    const identity = key === undefined ? '' : keyFingerprint(key)
    const fresh = this.cache !== undefined && this.cache.identity === identity
      && Date.now() - this.cache.at < this.ttlMs()
    if (!force && fresh && this.cache !== undefined) return this.cache.routes
    // A load started for another identity says nothing about this one, so the
    // shared promise is only reused inside the same account.
    if (this.inflight !== undefined && this.inflight.identity === identity) return this.inflight.promise
    const promise = this.readCatalog(key)
      .then((loaded) => {
        // The account view is the only catalog that carries the groups this
        // account alone may bill. A public fallback that replaced it would drop
        // those groups for a whole TTL, which reads to the human as a
        // conversation jumping to a group nobody picked, so the previous account
        // load keeps serving while the site's own route is unreachable.
        if (!loaded.account && this.cache?.account === true && this.cache.identity === identity) {
          this.cache = { ...this.cache, at: Date.now() }
          return this.cache.routes
        }
        this.cache = { at: Date.now(), identity, routes: loaded.routes, account: loaded.account }
        return loaded.routes
      })
      .catch((error: unknown) => {
        this.ctx.logger.warn('neartoken: pricing load failed', error)
        // Serve the last good load on failure; an empty catalog otherwise.
        return this.cache?.routes ?? []
      })
      .finally(() => { this.inflight = undefined })
    this.inflight = { identity, promise }
    return promise
  }

  /**
   * Read one catalog, preferring the account's own view.
   * @param key - the stored relay key, or undefined while signed out.
   * @returns the routes the site published for this caller, and whether they
   * came from the account route rather than the public fallback.
   */
  private async readCatalog(
    key: string | undefined,
  ): Promise<{ readonly routes: readonly NearTokenRoute[]; readonly account: boolean }> {
    if (key !== undefined) {
      try {
        return { routes: await this.fetchRoutes(ACCOUNT_PRICING_PATH, { accept: 'application/json', authorization: `Bearer ${key}` }), account: true }
      } catch (error) {
        // A deployment older than the account route, or a key it refuses: the
        // public catalog still offers every model the account can bill, minus
        // the groups only that account may see.
        this.ctx.logger.warn('neartoken: account catalog unavailable, falling back to the public one', error)
      }
    }
    return { routes: await this.fetchRoutes(PUBLIC_PRICING_PATH, { accept: 'application/json' }), account: false }
  }

  /**
   * @param path - the catalog route to read.
   * @param headers - what the route authenticates with, if anything.
   * @returns the expanded routes.
   */
  private async fetchRoutes(path: string, headers: Record<string, string>): Promise<readonly NearTokenRoute[]> {
    const response = await fetch(`${this.baseURL()}${path}`, { headers })
    if (!response.ok) throw new Error(`${path} answered ${response.status}`)
    // The site states the group set, not its order (see `stableCatalogOrder`).
    return stableCatalogOrder(expandRoutes(parsePricing(await response.json())))
  }
}
