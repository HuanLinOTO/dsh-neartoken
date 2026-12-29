import type { BeginAuthorizationOutcome, BillingQuery, BillingState, NearTokenGroupPatch, NearTokenGroupState, NearTokenGuardState, NearTokenImagesPatch, NearTokenImagesState, NearTokenLinkPatch, NearTokenLinkState, NearTokenModelsState, NearTokenPrivacyPatch, NearTokenPrivacyState, NearTokenSpotlightPatch, NearTokenSpotlightProbeResult, NearTokenSpotlightState, NearTokenStatus, NearTokenTopupInfo, NearTokenUsageRange, NearTokenUsageState, NearTokenServiceTierPatch, NearTokenServiceTierState, SpotlightTrace, SpotlightTracesResponse } from '../protocol.ts';
/**
 * A top-up call the Host refused, carrying its stable code so the page can tell
 * "this key is not a device key, reconnect" from "the site said no".
 */
export declare class NearTokenTopupRefusal extends Error {
    /** The Host's stable refusal code, such as not-dsh. */
    readonly code: string;
    /**
     * @param code - the Host's refusal code.
     * @param message - the wording to show.
     */
    constructor(code: string, message: string);
}
/** The HTTP carrier, injectable so the section's behavior is testable. */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type SpotlightListener = (state: NearTokenSpotlightState) => void;
/** Subscribe to live Spotlight settings updates from `api.spotlight()` / `api.saveSpotlight()`. */
export declare function subscribeSpotlightState(listener: SpotlightListener): () => void;
/** What the section calls. */
export interface NearTokenApi {
    /** Read the key state, the account card, and any authorization in progress. */
    status(): Promise<NearTokenStatus>;
    /**
     * Re-read the wallet now and answer with the fresh state. The Host already
     * refreshes on its own cadence; this asks for that read early, so the card
     * shows money facts newer than the last poll.
     */
    refreshAccount(): Promise<NearTokenStatus>;
    /**
     * Read one window of the account's usage: what it spent, how many tokens it
     * billed, and the per-model series the overview draws.
     * @param range - the window to read.
     */
    usage(range: NearTokenUsageRange): Promise<NearTokenUsageState>;
    /**
     * Start a device authorization; the Host polls the site from then on.
     * @param affCode - invite code a referring page left on this window, forwarded
     * onto the site's confirmation address; absent when the window carries none.
     */
    begin(affCode?: string): Promise<BeginAuthorizationOutcome>;
    /** Abandon the authorization in progress. */
    cancel(): Promise<void>;
    /**
     * Hand the pending confirmation page to the user's own browser. The page
     * cannot do that itself: a window it opens stays inside the shell hosting it.
     */
    openBrowser(): Promise<void>;
    /** Forget the stored key and revoke it on the site. */
    signOut(): Promise<void>;
    /** Read the site's model catalog beside the stored whitelist. */
    models(): Promise<NearTokenModelsState>;
    /**
     * Save a whitelist; an empty list shows every model again. The meta
     * overrides are stored only when named, so the whitelist's own autosave
     * leaves them alone.
     */
    saveModels(enabled: readonly string[], meta?: Readonly<Record<string, import('../protocol.ts').NearTokenModelMeta>>): Promise<void>;
    /** Read the site's top-up offer, or be refused with a code the page acts on. */
    topupInfo(): Promise<NearTokenTopupInfo>;
    /**
     * Start one top-up order. The Host opens the site's checkout page in the
     * user's own browser, so this call only reports success.
     */
    startTopup(amount: number, paymentMethod: string): Promise<void>;
    /** Read the picture models beside the stored image-generation setting. */
    images(): Promise<NearTokenImagesState>;
    /** Save the image-generation setting: the tool's switch and one group per enabled model. */
    saveImages(patch: NearTokenImagesPatch): Promise<void>;
    /** Read Spotlight settings and discovered models. */
    spotlight(): Promise<NearTokenSpotlightState>;
    /** Save Spotlight settings (partial update). */
    saveSpotlight(patch: NearTokenSpotlightPatch): Promise<NearTokenSpotlightState>;
    /** Probe Spotlight access for the given model/group. */
    probeSpotlight(model?: string, group?: string): Promise<NearTokenSpotlightProbeResult>;
    /** Fetch one recorded Spotlight score trace by tool callId. */
    spotlightTrace(callId: string): Promise<SpotlightTrace | undefined>;
    /** Fetch recent recorded Spotlight summaries (oldest first, newest at the bottom). */
    spotlightRecentTraces(opts?: {
        readonly sessionId?: string;
        readonly version?: number;
        readonly afterSeq?: number;
    }): Promise<SpotlightTracesResponse>;
    /** Read one session's billing summary and optional call breakdown. */
    billing(query: BillingQuery): Promise<BillingState>;
    /** Read the long-connection switch, the custom endpoint, and the origins they choose between. */
    link(): Promise<NearTokenLinkState>;
    /**
     * Store the endpoint fields the page moved; a field left out keeps what is stored.
     * @param patch - the fields to store.
     */
    saveLink(patch: NearTokenLinkPatch): Promise<void>;
    /**
     * Read one conversation's group for one model, with every group it offers.
     * @param sessionId - the conversation the model menu belongs to.
     * @param model - the bare model name in use.
     */
    group(sessionId: string, model: string): Promise<NearTokenGroupState>;
    /**
     * Store one conversation's group choice.
     * @param patch - the conversation, the model, and the group to route through.
     */
    saveGroup(patch: NearTokenGroupPatch): Promise<void>;
    /**
     * Read one conversation's service tier for one GPT model.
     * @param sessionId - the conversation the model menu belongs to.
     * @param model - the bare model name in use.
     */
    serviceTier(sessionId: string, model: string): Promise<NearTokenServiceTierState>;
    /**
     * Store one conversation's service tier.
     * @param patch - the conversation, the model, and the tier to ask for.
     */
    saveServiceTier(patch: NearTokenServiceTierPatch): Promise<void>;
    /** Read the anti-degradation switch. */
    guard(): Promise<NearTokenGuardState>;
    /**
     * Store the anti-degradation switch.
     * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
     */
    saveGuard(enabled: boolean): Promise<void>;
    /**
     * Read the masking switch, its rule buckets, and what one conversation sent masked.
     * @param sessionId - the conversation on screen, when the page knows one.
     */
    privacy(sessionId: string | undefined): Promise<NearTokenPrivacyState>;
    /**
     * Store the masking fields the page moved; an absent field keeps its stored value.
     * @param patch - the fields to store.
     */
    savePrivacy(patch: NearTokenPrivacyPatch): Promise<void>;
}
/**
 * Build the carrier.
 * @param fetcher - HTTP carrier; defaults to the page's own fetch.
 * @returns the section's four calls.
 */
export declare function createNearTokenApi(fetcher?: Fetch): NearTokenApi;
export {};
