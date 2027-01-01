/**
 * Row layout and windowing for the billing popover's virtual list.
 *
 * A session can hold hundreds of calls, so the popover draws only the rows in
 * (and just around) its viewport. Rows have fixed heights, which keeps the
 * windowing arithmetic exact without measuring the DOM, and the same window
 * names the calls the reader can actually see, so only those are ever asked of
 * the site.
 *
 * @module
 */
import type { BillingCall, BillingTurn } from '../protocol.ts';
/** Height of one call row, in px. */
export declare const CALL_ROW_HEIGHT = 46;
/** Height of one turn subtotal row, in px. */
export declare const HEAD_ROW_HEIGHT = 30;
/** Rows drawn beyond each edge of the viewport, so a scroll never shows a gap. */
export declare const OVERSCAN_ROWS = 6;
/** One row of the flattened bill. */
export type BillRow = {
    readonly kind: 'head';
    readonly key: string;
    readonly top: number;
    readonly height: number;
    readonly turn?: number;
    readonly count: number;
    readonly cost?: string;
} | {
    readonly kind: 'call';
    readonly key: string;
    readonly top: number;
    readonly height: number;
    readonly call: BillingCall;
};
/** The flattened bill and the height it adds up to. */
export interface BillLayout {
    readonly rows: readonly BillRow[];
    readonly height: number;
}
/**
 * Flatten turns into rows with their offsets. A turn of one call has no
 * subtotal row, as in the grouped view this replaces.
 */
export declare function layoutRows(turns: readonly BillingTurn[]): BillLayout;
/**
 * The rows that intersect the viewport.
 * @param rows - the flattened bill.
 * @param scrollTop - the scroll offset, in px.
 * @param viewport - the viewport height, in px.
 * @returns the index range `[start, end)`.
 */
export declare function rowsInView(rows: readonly BillRow[], scrollTop: number, viewport: number): {
    readonly start: number;
    readonly end: number;
};
/** Widen a range of row indexes by the overscan. */
export declare function withOverscan(range: {
    readonly start: number;
    readonly end: number;
}, count: number): {
    readonly start: number;
    readonly end: number;
};
/**
 * The call positions the viewport shows.
 * @returns the inclusive `BillingCall.seq` range, or `undefined` when no call is in view.
 */
export declare function visibleSeqRange(rows: readonly BillRow[], range: {
    readonly start: number;
    readonly end: number;
}): {
    readonly from: number;
    readonly to: number;
} | undefined;
