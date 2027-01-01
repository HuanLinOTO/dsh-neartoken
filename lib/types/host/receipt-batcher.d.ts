/**
 * Coalesces receipt reads into batches.
 *
 * Every model call ends with a request for its receipt, and opening the bill
 * asks for more. Sent one by one they arrive as a burst; here the ones that
 * fall within a short window leave together as a single batch request, at most
 * one batch is in flight, and a request id that is already waiting is asked for
 * once however many callers want it. A site without the batch endpoint is
 * detected on the first answer and served one id at a time, two at once at most.
 *
 * @module
 */
import type { ReceiptData } from './session-billing.ts';
/** What the batcher reads receipts with. */
export interface ReceiptBatcherDeps {
    /** One batch read. `'unsupported'`: the site has no batch endpoint. `undefined`: unreachable. */
    readonly batch: (key: string, ids: readonly string[]) => Promise<ReadonlyMap<string, ReceiptData> | 'unsupported' | undefined>;
    /** The single-id read, for a site without the batch endpoint. */
    readonly single: (key: string, id: string) => Promise<ReceiptData | undefined>;
    /** How long a request waits for company, in ms. */
    readonly windowMs?: number;
    /** Most ids one batch read carries. */
    readonly maxBatch?: number;
}
/** Batches receipt reads; see the module description. */
export declare class ReceiptBatcher {
    private readonly deps;
    private readonly waiting;
    private timer;
    private tail;
    private unsupported;
    constructor(deps: ReceiptBatcherDeps);
    /**
     * Ask for one request's receipt.
     * @returns the receipt, or `undefined` when the site has not settled it (or
     *   could not be reached).
     */
    request(key: string, id: string): Promise<ReceiptData | undefined>;
    private flush;
    private run;
}
