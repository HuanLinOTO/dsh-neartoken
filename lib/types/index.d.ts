import z from '@deepseek-ai/schemastery';
import type { Context, Volatile } from '@deepseek-ai/cordis';
import type { NearTokenModelOverride } from './host/adapter.ts';
import type { PrivacySettings } from './host/privacy/service.ts';
import type { NearTokenModelMeta, NearTokenSpotlightSettings } from './protocol.ts';
/** Resolved configuration shape the loader hands to {@link apply}. */
export interface Options {
    baseURL: string;
    /** Origin the long-connection switch moves the model-facing endpoints to. */
    directEndpoint: string;
    /** Whether the model-facing `/v1` family leaves from `directEndpoint`. */
    directLink: Volatile<boolean>;
    /** The custom endpoint the settings page stored, and whether it overrides both origins above. */
    customEndpoint: Volatile<{
        enabled: boolean;
        url: string;
    }>;
    /** Whether the model seat's menu offers the custom-endpoint switch at all. */
    seatCustomSwitch: Volatile<boolean>;
    /** Whether a Gemini-4 request body has its file-reference guidance rewritten in Chinese. */
    antiDegrade: Volatile<boolean>;
    /** The masking switch and the rule buckets it runs. */
    privacy: Volatile<PrivacySettings>;
    apiKeyEnv: string;
    catalogTtlMs: number;
    /** The capacity every model without a better answer reports, in tokens. */
    defaultContextWindow: number;
    /** Operator-stated facts per bare model name: capacity and reasoning levels. */
    modelOverrides: Record<string, NearTokenModelOverride>;
    /** Model names kept visible in the model picker; empty shows every model. */
    enabledModels: Volatile<string[]>;
    /** Preferred group reference (`"#3"`) keyed by bare model id. */
    preferredGroups: Volatile<Record<string, string>>;
    /** Per-model meta overrides the settings page edits beside the whitelist. */
    modelMeta: Volatile<Record<string, NearTokenModelMeta>>;
    /** Longest edge, in pixels, one request image keeps. */
    imageMaxEdge: number;
    /** Encoded-byte ceiling for one request image. */
    imageMaxBytes: number;
    /** How long one image generation may take, in milliseconds. */
    imageTimeoutMs: number;
    /** The image-generation setting: the tool's switch and one group per enabled model. */
    imageGeneration: Volatile<{
        enabled: boolean;
        models: Record<string, string>;
    }>;
    /** The web-search setting: the tools' switch, the group they bill to, and their two budgets. */
    exaSearch: Volatile<{
        enabled: boolean;
        group: string;
        maxResults: number;
        maxCharacters: number;
        timeoutMs: number;
    }>;
    /** The Spotlight line-scoring setting: switch, model, group, effort, threshold, and budgets. */
    spotlight: Volatile<NearTokenSpotlightSettings>;
}
/** Configuration surface; prototype keeps every knob optional. */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    /** Site root without a trailing slash. */
    baseURL: z<string, string, "defined">;
    /**
     * Origin the long-connection switch moves the model-facing `/v1` family to.
     * The dashboard endpoints (`/api/*`) stay on `baseURL` either way.
     */
    directEndpoint: z<string, string, "defined">;
    /**
     * The long-connection switch: whether `/v1` requests leave from
     * `directEndpoint` instead of the site root. Volatile, so the model picker's
     * toggle reaches this running plugin without a remount.
     */
    directLink: z<boolean, boolean, "volatile-defined">;
    /**
     * The custom endpoint: the address the settings page stores, and whether the
     * model-facing `/v1` family should use it instead of the site root or
     * `directEndpoint`. One record so a save stores the switch and the address
     * together; volatile, so the switch takes effect without a remount.
     */
    customEndpoint: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the stored address overrides both of the other origins. */
        enabled: z<boolean, boolean, "defined">;
        /** The address, without a trailing slash; empty until the reader fills one in. */
        url: z<string, string, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the stored address overrides both of the other origins. */
        enabled: z<boolean, boolean, "defined">;
        /** The address, without a trailing slash; empty until the reader fills one in. */
        url: z<string, string, "defined">;
    }>>>, "volatile">;
    /**
     * Whether the model seat's menu offers the custom-endpoint switch at all.
     * The switch itself stays on the settings page either way; this only hides
     * the per-menu shortcut. Volatile, so the settings page's toggle reaches
     * this running plugin without a remount.
     */
    seatCustomSwitch: z<boolean, boolean, "volatile-defined">;
    /**
     * The anti-degradation switch: whether a Gemini-4 request body carries the
     * harness's file-reference guidance in Chinese instead of English. Volatile,
     * so the model picker's toggle reaches this running plugin without a remount.
     */
    antiDegrade: z<boolean, boolean, "volatile-defined">;
    /**
     * The masking switch: whether a request body has its private spans replaced
     * with placeholders before it leaves for the site, and the answer's values put
     * back. Volatile, so a save on the settings page reaches the next request
     * without a remount.
     */
    privacy: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether masking runs at all. */
        enabled: z<boolean, boolean, "defined">;
        /** Whether keys, tokens, passwords and private keys are masked. */
        secrets: z<boolean, boolean, "defined">;
        /** Whether emails, phone and card numbers, and private addresses are masked. */
        personal: z<boolean, boolean, "defined">;
        /** Whether the user name inside a home directory is masked. */
        paths: z<boolean, boolean, "defined">;
        /** The user's own words: names, hosts, project codenames. */
        words: z<string[], string[], "defined">;
        /** Values that go as written whichever rule finds them. */
        allow: z<string[], string[], "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether masking runs at all. */
        enabled: z<boolean, boolean, "defined">;
        /** Whether keys, tokens, passwords and private keys are masked. */
        secrets: z<boolean, boolean, "defined">;
        /** Whether emails, phone and card numbers, and private addresses are masked. */
        personal: z<boolean, boolean, "defined">;
        /** Whether the user name inside a home directory is masked. */
        paths: z<boolean, boolean, "defined">;
        /** The user's own words: names, hosts, project codenames. */
        words: z<string[], string[], "defined">;
        /** Values that go as written whichever rule finds them. */
        allow: z<string[], string[], "defined">;
    }>>>, "volatile">;
    /** Credential reference the sign-in writes and the adapter resolves. */
    apiKeyEnv: z<string, string, "defined">;
    /** How long one pricing load stays fresh, in milliseconds. */
    catalogTtlMs: z<number, number, "defined">;
    /**
     * The capacity every model reports when the site does not declare one. Set it
     * below the smallest model the site offers.
     */
    defaultContextWindow: z<number, number, "defined">;
    /**
     * Per-model corrections, keyed by bare model name: the way to fix a capacity
     * or teach a brand-new model its reasoning levels without publishing a new
     * plugin version. Anything here wins over the site.
     */
    modelOverrides: z<import("@deepseek-ai/cosmokit").Dict<{
        contextWindow?: number | null | undefined;
        maxTokens?: number | null | undefined;
        reasoning?: string[] | null | undefined;
        input?: string[] | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict, string>, import("@deepseek-ai/cosmokit").Dict<Schemastery.ObjectT<NoInfer<{
        /** Context capacity in tokens. */
        contextWindow: z<number, number, "plain">;
        /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
        maxTokens: z<number, number, "plain">;
        /** Selectable reasoning levels, for a model no catalog entry describes. */
        reasoning: z<string[], string[], "plain">;
        /** Input modalities (`text` / `image` / `audio`); without `image` the harness refuses image requests. */
        input: z<string[], string[], "plain">;
    }>>, string>, "defined">;
    /**
     * The model whitelist: the catalog models the settings page keeps visible.
     * Empty means no whitelist, so every model the site offers is advertised.
     * Volatile, so the page's save reaches the running plugin through Settings
     * without remounting it.
     */
    enabledModels: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    /**
     * Saved preferred group reference (`"#3"`) keyed by bare model id.
     * Reused when a new conversation selects that model or when the current
     * conversation's group is not offered by it. Volatile, so picking a group
     * persists to the profile patch without remounting the plugin.
     */
    preferredGroups: z<NoInfer<import("@deepseek-ai/cosmokit").Dict<string, string>>, NoInfer<import("@deepseek-ai/cosmokit").Dict<string, string>>, "volatile-defined">;
    /**
     * Per-model meta overrides the settings page edits beside the whitelist,
     * keyed by bare model name. Each member wins over the operator's
     * `modelOverrides` entry and the site's declaration alike; omitted members
     * fall through. Volatile like the whitelist, so the page's save reaches the
     * running plugin without a remount.
     */
    modelMeta: z<NoInfer<import("@deepseek-ai/cosmokit").Dict<{
        contextWindow?: number | null | undefined;
        maxTokens?: number | null | undefined;
        input?: ("text" | "image" | "audio")[] | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict, string>>, NoInfer<import("@deepseek-ai/cosmokit").Dict<Schemastery.ObjectT<NoInfer<{
        contextWindow: z<number, number, "plain">;
        maxTokens: z<number, number, "plain">;
        input: z<("text" | "image" | "audio")[], ("text" | "image" | "audio")[], "plain">;
    }>>, string>>, "volatile-defined">;
    /**
     * Longest edge, in pixels, of one image on the wire. A model reads a picture
     * through a fixed visual grid, so detail past roughly 2048 pixels on the long
     * edge is billed and uploaded without being seen; a larger image is scaled down
     * to this bound before it is sent.
     */
    imageMaxEdge: z<number, number, "defined">;
    /**
     * Encoded-byte ceiling for one request image. An image already inside both
     * bounds travels unchanged; one that is not is re-encoded down through the
     * encoder's quality ladder until it fits, converting a screenshot PNG to JPEG
     * or WebP on the way.
     */
    imageMaxBytes: z<number, number, "defined">;
    /**
     * How long one picture may take. The site's image models routinely need
     * 25-60 seconds, and a discounted group measured 114 seconds on a good day, so
     * the default leaves room for that rather than sitting just above the median.
     */
    imageTimeoutMs: z<number, number, "defined">;
    /**
     * The image-generation setting: whether the `generate_image` tool is mounted
     * for this profile, and the group each enabled picture model bills to. Off by
     * default — a profile that never draws pays for no tool row. Volatile like the
     * whitelist, so the settings page's save reaches the running plugin without a
     * remount.
     */
    imageGeneration: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the tool is mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Bare model name to the group name its requests route through. */
        models: z<import("@deepseek-ai/cosmokit").Dict<string, string>, import("@deepseek-ai/cosmokit").Dict<string, string>, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the tool is mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Bare model name to the group name its requests route through. */
        models: z<import("@deepseek-ai/cosmokit").Dict<string, string>, import("@deepseek-ai/cosmokit").Dict<string, string>, "defined">;
    }>>>, "volatile">;
    /**
     * The web-search setting: whether `exa_search` / `exa_fetch` are mounted, the
     * group they bill to, and the budgets that decide a call's cost and context.
     * On by default — a search costs a fraction of a picture, and a profile that
     * has no Exa channel simply gets a clear refusal instead of a hidden tool.
     * Volatile, so a save reaches this running plugin without a remount.
     */
    exaSearch: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the tools are mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Group every call bills to; empty takes the catalog's first offering. */
        group: z<string, string, "defined">;
        /** Most results one search may return. Money and context both grow with it. */
        maxResults: z<number, number, "defined">;
        /** Longest text one hit or page may contribute, in characters. */
        maxCharacters: z<number, number, "defined">;
        /** How long one search or fetch may take, in milliseconds. */
        timeoutMs: z<number, number, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the tools are mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Group every call bills to; empty takes the catalog's first offering. */
        group: z<string, string, "defined">;
        /** Most results one search may return. Money and context both grow with it. */
        maxResults: z<number, number, "defined">;
        /** Longest text one hit or page may contribute, in characters. */
        maxCharacters: z<number, number, "defined">;
        /** How long one search or fetch may take, in milliseconds. */
        timeoutMs: z<number, number, "defined">;
    }>>>, "volatile">;
    /** Stencil Spotlight extraction tool (`spotlight`) configuration. */
    spotlight: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        showVisualization: z<boolean, boolean, "defined">;
        model: z<string, string, "defined">;
        group: z<string, string, "defined">;
        thinking: z<"low" | "medium" | "high" | "max" | "med", "low" | "medium" | "high" | "max" | "med", "defined">;
        budgetChars: z<number, number, "defined">;
        minChars: z<number, number, "defined">;
        timeoutMs: z<number, number, "defined">;
        threshold: z<number, number, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        showVisualization: z<boolean, boolean, "defined">;
        model: z<string, string, "defined">;
        group: z<string, string, "defined">;
        thinking: z<"low" | "medium" | "high" | "max" | "med", "low" | "medium" | "high" | "max" | "med", "defined">;
        budgetChars: z<number, number, "defined">;
        minChars: z<number, number, "defined">;
        timeoutMs: z<number, number, "defined">;
        threshold: z<number, number, "defined">;
    }>>>, "volatile">;
}>>, Schemastery.ObjectT<NoInfer<{
    /** Site root without a trailing slash. */
    baseURL: z<string, string, "defined">;
    /**
     * Origin the long-connection switch moves the model-facing `/v1` family to.
     * The dashboard endpoints (`/api/*`) stay on `baseURL` either way.
     */
    directEndpoint: z<string, string, "defined">;
    /**
     * The long-connection switch: whether `/v1` requests leave from
     * `directEndpoint` instead of the site root. Volatile, so the model picker's
     * toggle reaches this running plugin without a remount.
     */
    directLink: z<boolean, boolean, "volatile-defined">;
    /**
     * The custom endpoint: the address the settings page stores, and whether the
     * model-facing `/v1` family should use it instead of the site root or
     * `directEndpoint`. One record so a save stores the switch and the address
     * together; volatile, so the switch takes effect without a remount.
     */
    customEndpoint: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the stored address overrides both of the other origins. */
        enabled: z<boolean, boolean, "defined">;
        /** The address, without a trailing slash; empty until the reader fills one in. */
        url: z<string, string, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the stored address overrides both of the other origins. */
        enabled: z<boolean, boolean, "defined">;
        /** The address, without a trailing slash; empty until the reader fills one in. */
        url: z<string, string, "defined">;
    }>>>, "volatile">;
    /**
     * Whether the model seat's menu offers the custom-endpoint switch at all.
     * The switch itself stays on the settings page either way; this only hides
     * the per-menu shortcut. Volatile, so the settings page's toggle reaches
     * this running plugin without a remount.
     */
    seatCustomSwitch: z<boolean, boolean, "volatile-defined">;
    /**
     * The anti-degradation switch: whether a Gemini-4 request body carries the
     * harness's file-reference guidance in Chinese instead of English. Volatile,
     * so the model picker's toggle reaches this running plugin without a remount.
     */
    antiDegrade: z<boolean, boolean, "volatile-defined">;
    /**
     * The masking switch: whether a request body has its private spans replaced
     * with placeholders before it leaves for the site, and the answer's values put
     * back. Volatile, so a save on the settings page reaches the next request
     * without a remount.
     */
    privacy: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether masking runs at all. */
        enabled: z<boolean, boolean, "defined">;
        /** Whether keys, tokens, passwords and private keys are masked. */
        secrets: z<boolean, boolean, "defined">;
        /** Whether emails, phone and card numbers, and private addresses are masked. */
        personal: z<boolean, boolean, "defined">;
        /** Whether the user name inside a home directory is masked. */
        paths: z<boolean, boolean, "defined">;
        /** The user's own words: names, hosts, project codenames. */
        words: z<string[], string[], "defined">;
        /** Values that go as written whichever rule finds them. */
        allow: z<string[], string[], "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether masking runs at all. */
        enabled: z<boolean, boolean, "defined">;
        /** Whether keys, tokens, passwords and private keys are masked. */
        secrets: z<boolean, boolean, "defined">;
        /** Whether emails, phone and card numbers, and private addresses are masked. */
        personal: z<boolean, boolean, "defined">;
        /** Whether the user name inside a home directory is masked. */
        paths: z<boolean, boolean, "defined">;
        /** The user's own words: names, hosts, project codenames. */
        words: z<string[], string[], "defined">;
        /** Values that go as written whichever rule finds them. */
        allow: z<string[], string[], "defined">;
    }>>>, "volatile">;
    /** Credential reference the sign-in writes and the adapter resolves. */
    apiKeyEnv: z<string, string, "defined">;
    /** How long one pricing load stays fresh, in milliseconds. */
    catalogTtlMs: z<number, number, "defined">;
    /**
     * The capacity every model reports when the site does not declare one. Set it
     * below the smallest model the site offers.
     */
    defaultContextWindow: z<number, number, "defined">;
    /**
     * Per-model corrections, keyed by bare model name: the way to fix a capacity
     * or teach a brand-new model its reasoning levels without publishing a new
     * plugin version. Anything here wins over the site.
     */
    modelOverrides: z<import("@deepseek-ai/cosmokit").Dict<{
        contextWindow?: number | null | undefined;
        maxTokens?: number | null | undefined;
        reasoning?: string[] | null | undefined;
        input?: string[] | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict, string>, import("@deepseek-ai/cosmokit").Dict<Schemastery.ObjectT<NoInfer<{
        /** Context capacity in tokens. */
        contextWindow: z<number, number, "plain">;
        /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
        maxTokens: z<number, number, "plain">;
        /** Selectable reasoning levels, for a model no catalog entry describes. */
        reasoning: z<string[], string[], "plain">;
        /** Input modalities (`text` / `image` / `audio`); without `image` the harness refuses image requests. */
        input: z<string[], string[], "plain">;
    }>>, string>, "defined">;
    /**
     * The model whitelist: the catalog models the settings page keeps visible.
     * Empty means no whitelist, so every model the site offers is advertised.
     * Volatile, so the page's save reaches the running plugin through Settings
     * without remounting it.
     */
    enabledModels: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    /**
     * Saved preferred group reference (`"#3"`) keyed by bare model id.
     * Reused when a new conversation selects that model or when the current
     * conversation's group is not offered by it. Volatile, so picking a group
     * persists to the profile patch without remounting the plugin.
     */
    preferredGroups: z<NoInfer<import("@deepseek-ai/cosmokit").Dict<string, string>>, NoInfer<import("@deepseek-ai/cosmokit").Dict<string, string>>, "volatile-defined">;
    /**
     * Per-model meta overrides the settings page edits beside the whitelist,
     * keyed by bare model name. Each member wins over the operator's
     * `modelOverrides` entry and the site's declaration alike; omitted members
     * fall through. Volatile like the whitelist, so the page's save reaches the
     * running plugin without a remount.
     */
    modelMeta: z<NoInfer<import("@deepseek-ai/cosmokit").Dict<{
        contextWindow?: number | null | undefined;
        maxTokens?: number | null | undefined;
        input?: ("text" | "image" | "audio")[] | null | undefined;
    } & import("@deepseek-ai/cosmokit").Dict, string>>, NoInfer<import("@deepseek-ai/cosmokit").Dict<Schemastery.ObjectT<NoInfer<{
        contextWindow: z<number, number, "plain">;
        maxTokens: z<number, number, "plain">;
        input: z<("text" | "image" | "audio")[], ("text" | "image" | "audio")[], "plain">;
    }>>, string>>, "volatile-defined">;
    /**
     * Longest edge, in pixels, of one image on the wire. A model reads a picture
     * through a fixed visual grid, so detail past roughly 2048 pixels on the long
     * edge is billed and uploaded without being seen; a larger image is scaled down
     * to this bound before it is sent.
     */
    imageMaxEdge: z<number, number, "defined">;
    /**
     * Encoded-byte ceiling for one request image. An image already inside both
     * bounds travels unchanged; one that is not is re-encoded down through the
     * encoder's quality ladder until it fits, converting a screenshot PNG to JPEG
     * or WebP on the way.
     */
    imageMaxBytes: z<number, number, "defined">;
    /**
     * How long one picture may take. The site's image models routinely need
     * 25-60 seconds, and a discounted group measured 114 seconds on a good day, so
     * the default leaves room for that rather than sitting just above the median.
     */
    imageTimeoutMs: z<number, number, "defined">;
    /**
     * The image-generation setting: whether the `generate_image` tool is mounted
     * for this profile, and the group each enabled picture model bills to. Off by
     * default — a profile that never draws pays for no tool row. Volatile like the
     * whitelist, so the settings page's save reaches the running plugin without a
     * remount.
     */
    imageGeneration: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the tool is mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Bare model name to the group name its requests route through. */
        models: z<import("@deepseek-ai/cosmokit").Dict<string, string>, import("@deepseek-ai/cosmokit").Dict<string, string>, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the tool is mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Bare model name to the group name its requests route through. */
        models: z<import("@deepseek-ai/cosmokit").Dict<string, string>, import("@deepseek-ai/cosmokit").Dict<string, string>, "defined">;
    }>>>, "volatile">;
    /**
     * The web-search setting: whether `exa_search` / `exa_fetch` are mounted, the
     * group they bill to, and the budgets that decide a call's cost and context.
     * On by default — a search costs a fraction of a picture, and a profile that
     * has no Exa channel simply gets a clear refusal instead of a hidden tool.
     * Volatile, so a save reaches this running plugin without a remount.
     */
    exaSearch: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        /** Whether the tools are mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Group every call bills to; empty takes the catalog's first offering. */
        group: z<string, string, "defined">;
        /** Most results one search may return. Money and context both grow with it. */
        maxResults: z<number, number, "defined">;
        /** Longest text one hit or page may contribute, in characters. */
        maxCharacters: z<number, number, "defined">;
        /** How long one search or fetch may take, in milliseconds. */
        timeoutMs: z<number, number, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        /** Whether the tools are mounted. */
        enabled: z<boolean, boolean, "defined">;
        /** Group every call bills to; empty takes the catalog's first offering. */
        group: z<string, string, "defined">;
        /** Most results one search may return. Money and context both grow with it. */
        maxResults: z<number, number, "defined">;
        /** Longest text one hit or page may contribute, in characters. */
        maxCharacters: z<number, number, "defined">;
        /** How long one search or fetch may take, in milliseconds. */
        timeoutMs: z<number, number, "defined">;
    }>>>, "volatile">;
    /** Stencil Spotlight extraction tool (`spotlight`) configuration. */
    spotlight: z<NoInfer<Schemastery.ObjectS<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        showVisualization: z<boolean, boolean, "defined">;
        model: z<string, string, "defined">;
        group: z<string, string, "defined">;
        thinking: z<"low" | "medium" | "high" | "max" | "med", "low" | "medium" | "high" | "max" | "med", "defined">;
        budgetChars: z<number, number, "defined">;
        minChars: z<number, number, "defined">;
        timeoutMs: z<number, number, "defined">;
        threshold: z<number, number, "defined">;
    }>>>, NoInfer<Schemastery.ObjectT<NoInfer<{
        enabled: z<boolean, boolean, "defined">;
        showVisualization: z<boolean, boolean, "defined">;
        model: z<string, string, "defined">;
        group: z<string, string, "defined">;
        thinking: z<"low" | "medium" | "high" | "max" | "med", "low" | "medium" | "high" | "max" | "med", "defined">;
        budgetChars: z<number, number, "defined">;
        minChars: z<number, number, "defined">;
        timeoutMs: z<number, number, "defined">;
        threshold: z<number, number, "defined">;
    }>>>, "volatile">;
}>>, "plain">;
/** Required services: the LLM registry the adapter mounts into. */
export declare const inject: string[];
/**
 * Register the account, the provider route, and the settings-page routes.
 * @param ctx - host context.
 * @param config - resolved plugin configuration.
 */
export declare function apply(ctx: Context, config: Options): void;
