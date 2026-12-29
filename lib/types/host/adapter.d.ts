import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { NearTokenRoute } from './pricing.ts';
import type { NearTokenSessionPreferences } from './session-preference.ts';
/** The site declares audio input for some models; the harness vocabulary is merge-extensible. */
declare module '@deepseek-ai/dsh-llm/types' {
    interface ModelModalityMap {
        audio: 'audio';
    }
}
import type { SessionBilling } from './session-billing.ts';
import type { ImageRequestPolicy } from './wire-images.ts';
import type { ImageSource } from './wire-images.ts';
import type { PrivacyService } from './privacy/service.ts';
import type { ParentSessionLookup } from './session-key.ts';
export { decodeRoute } from './route-id.ts';
/** Display name of the single provider route this adapter owns. */
export declare const NEARTOKEN_PROVIDER_NAME = "NearToken";
/** What an operator may state about one bare model name in the plugin configuration. */
export interface NearTokenModelOverride {
    /** Context capacity in tokens, overriding what the site declares. */
    readonly contextWindow?: number;
    /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
    readonly maxTokens?: number;
    /** Selectable reasoning levels, for a model whose levels the site does not declare. */
    readonly reasoning?: readonly string[];
    /** Input modalities; the harness only permits an image request to a model that declares `image`. */
    readonly input?: readonly string[];
}
/** External facts the adapter reads at call time. */
export interface NearTokenDeps {
    /** The expanded (group, model) routes, loaded and cached by the host entry. */
    routes: () => Promise<readonly NearTokenRoute[]>;
    /**
     * The model names the user keeps visible; empty advertises the whole catalog.
     * Dispatch ignores it: a session already on a now-hidden model still routes.
     */
    enabled: () => readonly string[];
    /** Resolves the bearer key; throws MISSING_CREDENTIAL when absent. */
    apiKey: () => Promise<string>;
    /** Site root without a trailing slash. */
    baseURL: () => string;
    /**
     * The capacity every model without a better answer reports. A harness model
     * without a context window loses automatic compaction, so this is never
     * undefined.
     */
    defaultContextWindow: () => number;
    /** The operator's configuration for one bare model name, when they wrote any. */
    modelOverride: (model: string) => NearTokenModelOverride | undefined;
    /** The attachment service, which owns the bytes behind a message's images. */
    attachments: () => ImageSource | undefined;
    /** The bounds every request image is re-encoded to before it is sent. */
    imagePolicy: () => ImageRequestPolicy;
    /** Whether the anti-degradation switch is on; a Gemini-4 body is then rewritten in Chinese. */
    antiDegrade: () => boolean;
    /** Optional per-session billing ledger. */
    billing?: () => SessionBilling | undefined;
    /**
     * The privacy feature, when this composition has one: it masks the private
     * spans of a request body before the body leaves, and puts the values back in
     * the answer. Undefined leaves every request exactly as it was written.
     */
    privacy: () => PrivacyService | undefined;
    /**
     * The group each conversation routes through, when this composition keeps
     * them. Undefined routes every conversation through the catalog's own first
     * offering, which is what a fresh profile wants anyway.
     */
    groups?: () => NearTokenSessionPreferences | undefined;
    /**
     * Saved preferred group reference (`"#3"`) keyed by bare model id, used when
     * the session (and its ancestors) has no matching choice for that model.
     */
    preferredGroups?: () => Readonly<Record<string, string>> | undefined;
    /**
     * The service tier each GPT conversation asks for, when this composition
     * keeps them. Undefined sends no `service_tier` at all, which is what the
     * site reads as its own default.
     */
    serviceTiers?: () => NearTokenSessionPreferences | undefined;
    /**
     * Look up a subagent session's direct parent id so group and service-tier
     * preferences follow the parent conversation when the child set none.
     */
    parentSession?: ParentSessionLookup;
}
/** The NearToken provider adapter. */
export declare class NearTokenAdapter extends LlmAdapter {
    private readonly deps;
    /**
     * @param deps - routing, credential, and endpoint facts from the host entry.
     */
    constructor(deps: NearTokenDeps);
    /**
     * @param provider - the route this adapter registered (`neartoken`).
     * @returns detached display metadata.
     */
    providerInfo(provider: string): {
        id: string;
        name: string;
    };
    /**
     * Advertise the visible (group, model) routes as the provider catalog.
     *
     * The name is the picker's capitalized spelling plus the provider suffix,
     * and the order is model-major: every group's take on one model sits together,
     * which is how a human picks one.
     * @param provider - the route this adapter registered.
     * @returns one model entry per advertised model, sorted by model then group.
     */
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    /**
     * Resolve one exact route's metadata from the same generation as dispatch.
     * @param provider - the route this adapter registered.
     * @param model - the catalog id passed to `GenerateOptions.model`.
     * @returns route identity plus the model's capacity and reasoning levels.
     */
    resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo>;
    /**
     * Stream one model call through the wire its model speaks: Claude's messages
     * API, Gemini's generateContent, the Responses API for GPT, and chat
     * completions for everything else.
     * @param options - the fully-assembled request; the abort signal is honored.
     * @returns the parsed chunk stream.
     */
    stream(options: GenerateOptions): AsyncGenerator<StreamChunk>;
}
