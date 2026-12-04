/**
 * The privacy feature as the rest of the plugin uses it: one switch, one value
 * table, one report per conversation.
 *
 * The table lives for the life of the process; the counts are per conversation,
 * because that is what a reader asks about ("what did this conversation send
 * masked?"). Nothing here writes a value anywhere: the report carries kinds and
 * counts, never the strings.
 *
 * @module
 */
import type { StreamChunk } from '@deepseek-ai/dsh-llm';
/** Which rules run, as the plugin configuration states them. */
export interface PrivacySettings {
    readonly enabled: boolean;
    readonly secrets: boolean;
    readonly personal: boolean;
    readonly paths: boolean;
    readonly words: readonly string[];
    readonly allow: readonly string[];
}
/** What one conversation has sent masked, for the settings page and the badge. */
export interface PrivacyReport {
    /** Whether the switch is on right now. */
    readonly enabled: boolean;
    /** How many spans this conversation masked since the process started. */
    readonly total: number;
    /** The same count per kind; kinds never masked are absent. */
    readonly byKind: Readonly<Record<string, number>>;
}
/** Facts the service reads at call time. */
export interface PrivacyDeps {
    /** The switch and the rule buckets the reader chose. */
    settings: () => PrivacySettings;
    /** The secret placeholders are derived with; stable across restarts. */
    key: () => Promise<string>;
}
/** The privacy feature: mask on the way out, restore on the way back. */
export declare class PrivacyService {
    private readonly deps;
    /** The values this process has masked, in both directions. */
    private readonly vault;
    /** Counts per conversation key. */
    private readonly sessions;
    /** The derivation secret, once {@link ready} resolved it. */
    private key;
    /** The in-flight key read, so concurrent requests share one. */
    private resolution;
    /**
     * @param deps - the switch and the derivation secret.
     */
    constructor(deps: PrivacyDeps);
    /**
     * Whether anything would be masked right now.
     * @returns true when the switch is on and at least one rule bucket is.
     */
    enabled(): boolean;
    /**
     * Resolve the derivation secret, once.
     * @returns after {@link PrivacyService} can derive placeholders.
     */
    ready(): Promise<void>;
    /**
     * Mask one request body.
     * @param body - the body a wire built.
     * @param sessionKey - the conversation the request belongs to, for the report.
     * @returns the body to send and how many spans it masked.
     */
    maskBody(body: Record<string, unknown>, sessionKey: string | undefined): BodyMasked;
    /**
     * Mask one string that leaves through another door (a picture prompt, a search).
     * @param text - the string to mask.
     * @param sessionKey - the conversation it belongs to, when there is one.
     * @returns the masked string.
     */
    maskText(text: string, sessionKey: string | undefined): string;
    /**
     * Wrap one chunk stream so the values masked on the way out come back.
     * @param source - the wire's own stream.
     * @returns the restoring stream.
     */
    restore(source: AsyncGenerator<StreamChunk>): AsyncGenerator<StreamChunk>;
    /**
     * What one conversation has sent masked.
     * @param sessionKey - the conversation, or undefined for the running total.
     * @returns the counts by kind.
     */
    report(sessionKey: string | undefined): PrivacyReport;
    /**
     * The rule buckets in force.
     * @returns the options one mask pass reads.
     */
    private options;
    /**
     * Add one pass's kinds to a conversation's counts.
     * @param sessionKey - the conversation; a request without one is only totalled.
     * @param kinds - what the pass masked.
     */
    private record;
}
/** What {@link PrivacyService.maskBody} answers. */
export interface BodyMasked {
    /** The body to serialize and send. */
    readonly body: Record<string, unknown>;
    /** How many spans it masked. */
    readonly masked: number;
}
