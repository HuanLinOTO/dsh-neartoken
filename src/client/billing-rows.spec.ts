import { describe, expect, it } from 'vitest'
import type { BillingCall, BillingTurn } from '../protocol.ts'
import {
  CALL_ROW_HEIGHT, HEAD_ROW_HEIGHT, OVERSCAN_ROWS, layoutRows, rowsInView, visibleSeqRange, withOverscan,
} from './billing-rows.ts'

const call = (seq: number): BillingCall => ({ seq, time: seq, model: 'm', pending: false })

function turns(sizes: readonly number[]): BillingTurn[] {
  let seq = 0
  return sizes.map((size, at) => ({ turn: at + 1, calls: Array.from({ length: size }, () => call(seq++)) }))
}

describe('layoutRows', () => {
  it('adds a subtotal row only for turns of several calls', () => {
    const { rows, height } = layoutRows(turns([1, 3]))
    expect(rows.map(row => row.kind)).toEqual(['call', 'head', 'call', 'call', 'call'])
    expect(height).toBe(4 * CALL_ROW_HEIGHT + HEAD_ROW_HEIGHT)
    expect(rows.map(row => row.top)).toEqual([0, 46, 76, 122, 168])
  })
})

describe('windowing', () => {
  const { rows } = layoutRows(turns(Array.from({ length: 300 }, () => 1)))

  it('draws only the rows in view plus the overscan', () => {
    const view = rowsInView(rows, 46 * 100, 280)
    expect(view.start).toBe(100 + 1 - 1)
    expect(view.end - view.start).toBeLessThanOrEqual(8)
    const drawn = withOverscan(view, rows.length)
    expect(drawn.end - drawn.start).toBeLessThan(8 + 2 * OVERSCAN_ROWS + 1)
  })

  it('names only the calls in view, never the overscan', () => {
    const view = rowsInView(rows, 46 * 100, 280)
    const seen = visibleSeqRange(rows, view)!
    expect(seen.from).toBe(100)
    expect(seen.to - seen.from).toBeLessThanOrEqual(6)
  })

  it('clamps at both ends and reports nothing for an empty bill', () => {
    expect(rowsInView(rows, 0, 280).start).toBe(0)
    const bottom = rowsInView(rows, 46 * 300, 280)
    expect(bottom.end).toBe(300)
    expect(visibleSeqRange([], { start: 0, end: 0 })).toBeUndefined()
  })
})
