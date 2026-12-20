import { type NearTokenSpotlightModelEntry, type NearTokenSpotlightProbeResult, type SpotlightThinking } from '../protocol.ts';
import type { NearTokenRoute } from './pricing.ts';
/** Default Spotlight model name when none is explicitly configured. */
export declare const SPOTLIGHT_DEFAULT_MODEL = "Whiskers";
/** Whether a catalog route serves Spotlight. */
export declare function isSpotlightRoute(route: NearTokenRoute): boolean;
/** Collect available Spotlight models and their groups from the unfiltered catalog. */
export declare function spotlightCatalogModels(routes: readonly NearTokenRoute[]): NearTokenSpotlightModelEntry[];
/**
 * Resolve the route `(model, group, groupRef)` for one Spotlight call.
 */
export declare function resolveSpotlightRoute(routes: readonly NearTokenRoute[], requestedModel?: string, requestedGroup?: string): {
    readonly model: string;
    readonly group: string;
    readonly groupRef?: string;
} | undefined;
/** Clamp a raw finite score into `[0, 1]`. */
export declare function clampSpotlightScore(value: unknown): number;
/** External facts read at call time. */
export interface SpotlightClientDeps {
    /** Model-facing origin without a trailing slash. */
    readonly baseURL: () => string;
    /** Stored API key. */
    readonly apiKey: () => Promise<string | undefined>;
    /** Unfiltered catalog routes. */
    readonly routes: () => Promise<readonly NearTokenRoute[]>;
    /** Default timeout for `POST /v1/spotlight` in milliseconds. */
    readonly timeoutMs: () => number;
    /** HTTP carrier (injectable for tests). */
    readonly fetch?: typeof fetch;
}
/** Input payload for one Spotlight scoring call. */
export interface SpotlightScoreRequest {
    readonly model?: string;
    readonly group?: string;
    readonly thinking: SpotlightThinking;
    readonly sessionId?: string;
    readonly state: {
        readonly task?: string;
        readonly commands?: readonly string[];
        readonly said?: string;
        readonly intent?: string;
    };
    readonly source: string;
    /** All lines (blank lines are filtered automatically before sending and realigned as `null`). */
    readonly items: readonly string[];
    /** Optional explicit probe override; defaults to OMP `shapeProbeFor(state.intent)`. */
    readonly probeQuestion?: string;
    readonly signal?: AbortSignal;
}
/** Parsed response from one Spotlight scoring call. */
export interface SpotlightScoreResponse {
    readonly model: string;
    readonly group: string;
    /** Per-input-line score (`null` for blank lines that were not sent). */
    readonly scores: readonly (number | null)[];
    readonly inputTokens: number;
    readonly costUsd?: string;
    readonly requestId?: string;
    readonly latencyMs: number;
}
/** Reusable HTTP client for `/v1/spotlight`. */
export declare class NearTokenSpotlightClient {
    private readonly deps;
    private probeCache;
    constructor(deps: SpotlightClientDeps);
    private buildHeaders;
    /** Check whether the current account/route can access `/v1/spotlight`. */
    probe(requestedModel?: string, requestedGroup?: string, force?: boolean): Promise<NearTokenSpotlightProbeResult>;
    /** Score non-blank `items` against the OMP probe via `POST /v1/spotlight`. */
    score(req: SpotlightScoreRequest): Promise<SpotlightScoreResponse>;
}
