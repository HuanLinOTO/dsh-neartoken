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
import type { BillingCall, BillingTurn } from '../protocol.ts'

/** Height of one call row, in px. */
export const CALL_ROW_HEIGHT = 46
/** Height of one turn subtotal row, in px. */
export const HEAD_ROW_HEIGHT = 30
/** Rows drawn beyond each edge of the viewport, so a scroll never shows a gap. */
export const OVERSCAN_ROWS = 6

/** One row of the flattened bill. */
export type BillRow =
  | { readonly kind: 'head'; readonly key: string; readonly top: number; readonly height: number; readonly turn?: number; readonly count: number; readonly cost?: string }
  | { readonly kind: 'call'; readonly key: string; readonly top: number; readonly height: number; readonly call: BillingCall }

/** The flattened bill and the height it adds up to. */
export interface BillLayout {
  readonly rows: readonly BillRow[]
  readonly height: number
}

/**
 * Flatten turns into rows with their offsets. A turn of one call has no
 * subtotal row, as in the grouped view this replaces.
 */
export function layoutRows(turns: readonly BillingTurn[]): BillLayout {
  const rows: BillRow[] = []
  let top = 0
  for (const turn of turns) {
    const turnKey = turn.turn ?? 'other'
    if (turn.calls.length > 1) {
      rows.push({
        kind: 'head', key: `h-${turnKey}`, top, height: HEAD_ROW_HEIGHT,
        ...(turn.turn !== undefined ? { turn: turn.turn } : {}),
        count: turn.calls.length,
        ...(turn.cost !== undefined ? { cost: turn.cost } : {}),
      })
      top += HEAD_ROW_HEIGHT
    }
    for (const call of turn.calls) {
      rows.push({ kind: 'call', key: `c-${call.seq}`, top, height: CALL_ROW_HEIGHT, call })
      top += CALL_ROW_HEIGHT
    }
  }
  return { rows, height: top }
}

/** The first row whose bottom edge is below `offset`. */
function firstRowBelow(rows: readonly BillRow[], offset: number): number {
  let low = 0
  let high = rows.length
  while (low < high) {
    const mid = (low + high) >> 1
    const row = rows[mid]!
    if (row.top + row.height <= offset) low = mid + 1
    else high = mid
  }
  return low
}

/**
 * The rows that intersect the viewport.
 * @param rows - the flattened bill.
 * @param scrollTop - the scroll offset, in px.
 * @param viewport - the viewport height, in px.
 * @returns the index range `[start, end)`.
 */
export function rowsInView(rows: readonly BillRow[], scrollTop: number, viewport: number): { readonly start: number; readonly end: number } {
  const start = firstRowBelow(rows, Math.max(0, scrollTop))
  const end = firstRowBelow(rows, Math.max(0, scrollTop) + Math.max(0, viewport))
  return { start, end: Math.min(rows.length, Math.max(end + 1, start)) }
}

/** Widen a range of row indexes by the overscan. */
export function withOverscan(range: { readonly start: number; readonly end: number }, count: number): { readonly start: number; readonly end: number } {
  return { start: Math.max(0, range.start - OVERSCAN_ROWS), end: Math.min(count, range.end + OVERSCAN_ROWS) }
}

/**
 * The call positions the viewport shows.
 * @returns the inclusive `BillingCall.seq` range, or `undefined` when no call is in view.
 */
export function visibleSeqRange(rows: readonly BillRow[], range: { readonly start: number; readonly end: number }): { readonly from: number; readonly to: number } | undefined {
  let from: number | undefined
  let to: number | undefined
  for (let at = range.start; at < range.end; at += 1) {
    const row = rows[at]
    if (row?.kind !== 'call') continue
    from = from === undefined ? row.call.seq : Math.min(from, row.call.seq)
    to = to === undefined ? row.call.seq : Math.max(to, row.call.seq)
  }
  return from === undefined || to === undefined ? undefined : { from, to }
}
