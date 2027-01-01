import { describe, expect, it, vi } from 'vitest'
import { ReceiptBatcher } from './receipt-batcher.ts'
import type { ReceiptData } from './session-billing.ts'

const receipt = (quota: number): ReceiptData => ({ quota })

describe('ReceiptBatcher', () => {
  it('sends requests that fall in one window as a single batch and shares duplicates', async () => {
    const batch = vi.fn(async (_key: string, ids: readonly string[]) =>
      new Map(ids.filter(id => id !== 'missing').map(id => [id, receipt(id.length)] as const)))
    const single = vi.fn(async () => undefined)
    const batcher = new ReceiptBatcher({ batch, single, windowMs: 5 })

    const results = await Promise.all([
      batcher.request('k', 'aa'),
      batcher.request('k', 'bbb'),
      batcher.request('k', 'aa'),
      batcher.request('k', 'missing'),
    ])

    expect(batch).toHaveBeenCalledTimes(1)
    expect(batch.mock.calls[0]![1]).toEqual(['aa', 'bbb', 'missing'])
    expect(single).not.toHaveBeenCalled()
    expect(results).toEqual([receipt(2), receipt(3), receipt(2), undefined])
  })

  it('splits a large window into batches sent one after another', async () => {
    let running = 0
    let peak = 0
    const batch = vi.fn(async (_key: string, ids: readonly string[]) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise(resolve => setTimeout(resolve, 5))
      running -= 1
      return new Map(ids.map(id => [id, receipt(1)] as const))
    })
    const batcher = new ReceiptBatcher({ batch, single: async () => undefined, windowMs: 1, maxBatch: 3 })

    const results = await Promise.all(Array.from({ length: 8 }, (_, at) => batcher.request('k', `id-${at}`)))

    expect(batch.mock.calls.map(call => call[1].length)).toEqual([3, 3, 2])
    expect(peak).toBe(1)
    expect(results.every(result => result?.quota === 1)).toBe(true)
  })

  it('falls back to single reads, remembering that the site has no batch endpoint', async () => {
    const batch = vi.fn(async () => 'unsupported' as const)
    const single = vi.fn(async (_key: string, id: string) => receipt(id.length))
    const batcher = new ReceiptBatcher({ batch, single, windowMs: 1 })

    expect(await Promise.all([batcher.request('k', 'a'), batcher.request('k', 'bb')])).toEqual([receipt(1), receipt(2)])
    expect(await batcher.request('k', 'ccc')).toEqual(receipt(3))

    expect(batch).toHaveBeenCalledTimes(1)
    expect(single).toHaveBeenCalledTimes(3)
  })

  it('answers undefined when the site cannot be reached', async () => {
    const batcher = new ReceiptBatcher({
      batch: async () => undefined,
      single: async () => receipt(1),
      windowMs: 1,
    })
    expect(await batcher.request('k', 'a')).toBeUndefined()
  })
})
