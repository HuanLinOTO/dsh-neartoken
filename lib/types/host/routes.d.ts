/**
 * The settings page's HTTP carrier: four same-origin endpoints the `NearToken`
 * section calls, because a plugin cannot extend the application's Remote
 * namespaces and the browser cannot reach the site directly (CORS).
 *
 * Every route asks the composition's `connection` service for a rejection
 * first — the same Host/Origin fence the application's own routes use — so no
 * other page can start an authorization in the user's name.
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type NearTokenTopupInfo, type NearTokenTopupOrder } from './topup.ts';
import type { BillingQuery, BillingState, NearTokenGroupPatch, NearTokenGroupState, NearTokenGuardState, NearTokenImagesState, NearTokenLinkPatch, NearTokenLinkState, NearTokenModelMeta, NearTokenServiceTierPatch, NearTokenServiceTierState, NearTokenModelsState, NearTokenPrivacyPatch, NearTokenPrivacyState, NearTokenSpotlightPatch, NearTokenSpotlightProbeResult, NearTokenSpotlightState, NearTokenUsageRange, NearTokenUsageState, SpotlightDiagnostics, SpotlightTrace, SpotlightTraceSummary } from '../protocol.ts';
import type { NearTokenAccount } from './account.ts';
import type { JsonObject } from './new-api.ts';
/** What the routes need from the plugin. */
export interface NearTokenRouteDeps {
    /** The account the authorization and the stored key live on. */
    account: NearTokenAccount;
    /** Runs after the stored key was removed, so the provider route can unmount. */
    onDisconnect: () => void;
    /**
     * Open one address in the user's own browser.
     * @param address - the pending confirmation page.
     */
    openInBrowser: (address: string) => Promise<void>;
    /** The site's catalog beside the stored whitelist. */
    models: () => Promise<NearTokenModelsState>;
    /**
     * Persist a whitelist, and the meta overrides when the save names them.
     * @param enabled - model names to keep visible; an empty list restores the whole catalog.
     * @param meta - the complete per-model overrides; absent keeps the stored ones.
     */
    saveModels: (enabled: readonly string[], meta: Readonly<Record<string, NearTokenModelMeta>> | undefined) => Promise<void>;
    /**
     * One window of the account's usage, read with the stored key.
     * @param range - the window to read.
     */
    usage: (range: NearTokenUsageRange) => Promise<NearTokenUsageState>;
    /** The site's top-up offer, read with the stored key. */
    topupInfo: () => Promise<NearTokenTopupInfo>;
    /** Start one top-up order; the caller opens the returned checkout link. */
    createTopup: (amount: number, paymentMethod: string) => Promise<NearTokenTopupOrder>;
    /** Site root, for turning the site-relative checkout link absolute. */
    baseURL: () => string;
    /** The long-connection switch, the custom endpoint, and the origins they choose between. */
    link: () => NearTokenLinkState;
    /**
     * Persist the endpoints the page moved. A field the patch leaves out keeps
     * what is stored, so one switch never rewrites the other's value.
     * @param patch - the fields to store.
     */
    saveLink: (patch: NearTokenLinkPatch) => Promise<void>;
    /**
     * The masking switch, its rule buckets, and what one conversation sent masked.
     * @param sessionId - the conversation the page is showing, when it has one.
     */
    privacy: (sessionId: string | undefined) => NearTokenPrivacyState;
    /**
     * Persist the masking switch and the buckets it runs; an absent field keeps its
     * stored value, so one switch never rewrites the word lists beside it.
     * @param patch - the fields to store.
     */
    savePrivacy: (patch: NearTokenPrivacyPatch) => Promise<void>;
    /** The anti-degradation switch. */
    guard: () => NearTokenGuardState;
    /**
     * Persist the anti-degradation switch.
     * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
     */
    saveGuard: (enabled: boolean) => Promise<void>;
    /**
     * The group one conversation routes through, together with every group the
     * model offers: the model menu draws its whole group level from this answer.
     * @param session - the conversation the menu belongs to.
     * @param model - the bare model name the level was read for.
     */
    group: (session: string, model: string) => Promise<NearTokenGroupState>;
    /**
     * Persist one conversation's group choice.
     * @param patch - the conversation, the model, and the group to route through.
     * @returns the refusal message, or nothing once the choice was stored.
     */
    saveGroup: (patch: NearTokenGroupPatch) => Promise<{
        readonly message: string;
    } | undefined>;
    /**
     * The service tier one conversation asks the site for on a GPT model.
     * @param session - the conversation the menu belongs to.
     * @param model - the bare model name the level was read for.
     */
    serviceTier: (session: string, model: string) => Promise<NearTokenServiceTierState>;
    /**
     * Persist one conversation's service tier.
     * @param patch - the conversation, the model, and the tier to ask for.
     * @returns the refusal message, or nothing once the choice was stored.
     */
    saveServiceTier: (patch: NearTokenServiceTierPatch) => Promise<{
        readonly message: string;
    } | undefined>;
    /** The picture models beside the stored image-generation setting. */
    images: () => Promise<NearTokenImagesState>;
    /**
     * Persist the image-generation setting.
     * @param body - the raw request body, validated against the current catalog.
     * @returns a refusal message, or nothing once the setting was stored.
     */
    saveImages: (body: unknown) => Promise<{
        readonly message: string;
    } | undefined>;
    /** Optional Spotlight settings and trace handlers. */
    spotlight?: () => Promise<NearTokenSpotlightState>;
    saveSpotlight?: (patch: NearTokenSpotlightPatch) => Promise<void>;
    probeSpotlight?: (model?: string, group?: string) => Promise<NearTokenSpotlightProbeResult>;
    spotlightTrace?: (callId: string) => SpotlightTrace | undefined;
    spotlightRecentTraces?: (sessionId?: string, afterSeq?: number) => {
        readonly version: number;
        readonly incremental?: boolean;
        readonly traces: readonly SpotlightTraceSummary[];
        readonly diag: SpotlightDiagnostics;
    };
    spotlightTraceVersion?: (sessionId?: string) => number;
    /** Per-session billing ledger reader for the composer dock. */
    billing?: (query: BillingQuery) => Promise<BillingState>;
}
/**
 * @param ctx - a context that carries `webServer`.
 * @param deps - the account and the disconnect callback.
 */
export declare function registerNearTokenRoutes(ctx: Context, deps: NearTokenRouteDeps): void;
/**
 * Collect a bounded JSON object request body.
 * @param req - the request to read.
 * @param res - the response to answer on when the body is unusable.
 * @param limit - largest accepted body, in bytes.
 * @returns the parsed object, or undefined once a refusal was sent.
 */
export declare function readJsonObject(req: IncomingMessage, res: ServerResponse, limit?: number): Promise<JsonObject | undefined>;
