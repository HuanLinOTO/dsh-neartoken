import type { Context } from '@deepseek-ai/cordis';
import type { BillingQuery, BillingState } from '../protocol.ts';
/** Default backoff intervals (ms) when polling a request's billing receipt. */
export declare const DEFAULT_SETTLE_WAITS: readonly [120, 500, 1500];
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
}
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
    received(sessionId: string, model: string, headers: Headers, key: string): Promise<(discard?: boolean) => void>;
    private settle;
    /** Build the browser-facing billing view for one session. */
    view(query: BillingQuery): Promise<BillingState>;
    private details;
}
