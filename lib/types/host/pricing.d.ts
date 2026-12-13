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
/**
 * The wire the site declares for one model, in this plugin's own vocabulary.
 *
 * The site's `api_style` spells Gemini's wire `gemini`; this plugin calls that
 * wire `genai`. The other three names are the same on both sides.
 */
export type NearTokenApiStyle = 'chat' | 'responses' | 'anthropic' | 'genai';
/**
 * What one group states about the wire, overriding the model's global default.
 *
 * A member left out keeps the model's global value; `statefulResponses: false`
 * is a real override that turns off a globally stateful model.
 */
export interface NearTokenGroupClient {
    readonly apiStyle?: NearTokenApiStyle;
    readonly statefulResponses?: boolean;
}
/** One model row from `/api/pricing`. */
interface PricingModel {
    readonly model_name: string;
    readonly enable_groups: readonly string[];
    /** Capacity an operator maintained for this model; absent when unmaintained. */
    readonly contextWindow?: number;
    readonly maxTokens?: number;
    /** Downstream surfaces the site declares for this model; absent when it declares none. */
    readonly endpoints?: readonly string[];
    /** Input modalities the console states for this model; absent when unmaintained. */
    readonly input?: readonly string[];
    /** Thinking-effort names the console states for this model; absent when unmaintained. */
    readonly reasoning?: readonly string[];
    /** Wire the console states for this model; absent when unmaintained. */
    readonly apiStyle?: NearTokenApiStyle;
    /** `true` when the site holds this model's Responses turn server-side. */
    readonly statefulResponses?: boolean;
    /**
     * Per-group wire overrides keyed by group name; absent when the model
     * declares none. A group missing here follows the global values above.
     */
    readonly client?: Readonly<Record<string, NearTokenGroupClient>>;
}
/** The parts of `/api/pricing` this adapter consumes. */
export interface NearTokenPricing {
    readonly models: readonly PricingModel[];
    readonly groupRatio: Readonly<Record<string, number>>;
    readonly groupDescription: Readonly<Record<string, string>>;
    /** Opaque, ASCII-only routing reference per group name (`"#3"`). */
    readonly groupRefs: Readonly<Record<string, string>>;
}
/** One expanded catalog route: one group's take on one model. */
export interface NearTokenRoute {
    /** Catalog model id: `"<group>::<model>"`. */
    readonly id: string;
    /** Display name: `"<model> @ <group>"`. */
    readonly name: string;
    /** Ratio caption carried through the catalog's description field. */
    readonly description: string;
    readonly group: string;
    /**
     * The group's routing reference (`"#3"`), sent as the dispatch header value.
     * Absent when the site published no reference for this group, in which case
     * the request carries no group intent at all.
     */
    readonly groupRef?: string;
    readonly model: string;
    /** Context window the site declared for this model, in tokens. */
    readonly contextWindow?: number;
    /** Output ceiling the site declared for this model, in tokens. */
    readonly maxTokens?: number;
    /** Downstream surfaces the site declared for this model. */
    readonly endpoints?: readonly string[];
    /** Input modalities the site declared for this model. */
    readonly input?: readonly string[];
    /** Thinking-effort names the site declared for this model. */
    readonly reasoning?: readonly string[];
    /** Wire the site declared for this model; absent when it declared none. */
    readonly apiStyle?: NearTokenApiStyle;
    /**
     * Whether the site stores this model's Responses turn and accepts
     * `previous_response_id` for it.
     */
    readonly statefulResponses?: boolean;
}
/**
 * Expand one pricing payload into one route per (group, model) pair.
 * @param pricing - the loaded endpoint payload.
 * @returns routes in endpoint order, group order preserved per model.
 */
export declare function expandRoutes(pricing: NearTokenPricing): readonly NearTokenRoute[];
/**
 * Parse the endpoint's JSON into the consumed shape; unknown extra fields are
 * ignored so the New API side can evolve.
 * @param value - the parsed JSON body.
 * @returns the normalized payload.
 */
export declare function parsePricing(value: unknown): NearTokenPricing;
/**
 * Order every model's offerings by group identity instead of by the order the
 * site happened to iterate its map in.
 * @param routes - every (group, model) route, in whatever order the site sent.
 * @returns the same routes, each model's offerings in a stable order.
 */
export declare function stableCatalogOrder(routes: readonly NearTokenRoute[]): readonly NearTokenRoute[];
/** Loads and caches the pricing payload for one adapter instance. */
export declare class PricingDirectory {
    private readonly ctx;
    private readonly baseURL;
    private readonly ttlMs;
    private readonly apiKey;
    private cache;
    private inflight;
    /**
     * @param ctx - the owning plugin context (logging only).
     * @param baseURL - the site root, e.g. `https://neartoken.cc`.
     * @param ttlMs - how long one load stays fresh.
     * @param apiKey - the stored relay key, or undefined while signed out; the key
     * is what makes the catalog say which groups this account may use.
     */
    constructor(ctx: {
        logger: {
            warn: (message: string, ...args: unknown[]) => void;
        };
    }, baseURL: () => string, ttlMs: () => number, apiKey?: () => Promise<string | undefined>);
    /**
     * Return the routes a chat request can use, reloading when the cache is
     * older than the TTL.
     * @param force - bypass the TTL and reload now.
     * @returns one route per (group, model); empty when the endpoint is unreachable.
     */
    load(force?: boolean): Promise<readonly NearTokenRoute[]>;
    /**
     * Return every route the site publishes, picture models included. The model
     * seat drops them; the image-generation setting is what needs them.
     * @param force - bypass the TTL and reload now.
     * @returns one route per (group, model); empty when the endpoint is unreachable.
     */
    catalog(force?: boolean): Promise<readonly NearTokenRoute[]>;
    /**
     * Read one catalog, preferring the account's own view.
     * @param key - the stored relay key, or undefined while signed out.
     * @returns the routes the site published for this caller, and whether they
     * came from the account route rather than the public fallback.
     */
    private readCatalog;
    /**
     * @param path - the catalog route to read.
     * @param headers - what the route authenticates with, if anything.
     * @returns the expanded routes.
     */
    private fetchRoutes;
}
export {};
