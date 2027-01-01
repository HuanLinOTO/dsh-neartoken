import type { Context } from '@deepseek-ai/cordis';
import type { BillingQuery, BillingState } from '../protocol.ts';
import type { UsageEcho } from './usage-tap.ts';
/** Default backoff intervals (ms) when polling a request's billing receipt. */
export declare const DEFAULT_SETTLE_WAITS: readonly [250, 1000, 3000];
/** How long a receipt the site did not have yet waits before a visible row asks again. */
export declare const PROBE_RETRY_MS = 30000;
/** Settled receipt payload returned by `/api/usage/token/request/:requestId`. */
export interface ReceiptData {
    readonly quota: number;
    readonly group?: string;
    readonly groupRatio?: number;
    readonly frtMs?: number;
    readonly completionTokens?: number;
    readonly useTime?: number;
}
/** One persisted receipt row stored in the per-session ledger table. */
export interface ReceiptRow {
    readonly id?: string;
    readonly time: number;
    readonly turn?: number;
    readonly model: string;
    quota?: number;
    group?: string;
    groupRatio?: number;
    frtMs?: number;
    completionTokens?: number;
    useTime?: number;
    /** When the site was last asked for this row's receipt, so a row is never asked twice in a row. */
    probedAt?: number;
}
/** The finalizer `received` returns; `usage` takes a settled echo read off the stream. */
export type ReceivedCall = ((discard?: boolean) => void) & {
    usage(echo: UsageEcho): void;
};
/** Minimal table interface consumed from `storageDomain`. */
export interface BillingTable {
    get(key: string): readonly ReceiptRow[] | undefined;
    put(key: string, value: readonly ReceiptRow[]): Promise<void> | void;
}
/** Dependencies injected into {@link SessionBilling}. */
export interface SessionBillingDeps {
    readonly baseURL: () => string;
    readonly readKey: () => Promise<string | undefined>;
    readonly fetchReceipt: (key: string, requestId: string) => Promise<ReceiptData | undefined>;
    readonly formatCost: (quota: number | undefined) => string | undefined;
    readonly balance: () => string | undefined;
    /** Takes the wallet balance (raw quota units) an echo reports. */
    readonly noteRemaining?: (remaining: number) => void;
    readonly activeTurn?: (sessionId: string) => number | undefined;
    readonly waits?: readonly number[];
}
/** One storage record per `(baseURL, apiKey, sessionId)` tuple. */
export declare class SessionBilling {
    private readonly ctx;
    private readonly deps;
    private readonly ledgers;
    private storage;
    private readonly waits;
    constructor(ctx: Context, deps: SessionBillingDeps);
    /** Drop every in-memory ledger (e.g., on disconnect or credential swap). */
    reset(): void;
    private ledger;
    private save;
    /**
     * Record one accepted response. Returns a finalizer to run once the stream or
     * request completes; pass `discard = true` when a retry replaces the attempt.
     */
    received(sessionId: string, model: string, headers: Headers, key: string): Promise<ReceivedCall>;
    private apply;
    private settle;
    /**
     * Ask the site, once, for the rows the reader can see. A row asked for a
     * receipt is not asked again: one with no receipt waits `PROBE_RETRY_MS`, one
     * that only lacks detail is left as it is.
     */
    private probeVisible;
    /** Build the browser-facing billing view for one session. */
    view(query: BillingQuery): Promise<BillingState>;
    private details;
}
