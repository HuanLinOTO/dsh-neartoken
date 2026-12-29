import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { SessionBilling, type BillingTable, type ReceiptRow } from './session-billing.ts'

function makeContext(table?: BillingTable): Context {
  return {
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    inject(deps: string[], fn: (scope: Context) => void) {
      if (deps.includes('storageDomain') && table !== undefined) {
        fn({
          logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
          get: (name: string) => name === 'storageDomain'
            ? { open: async () => ({ table: () => table, close: async () => {} }) }
            : undefined,
          effect: () => () => {},
        } as unknown as Context)
      }
    },
  } as unknown as Context
}

function makeMemoryTable(): BillingTable & { data: Map<string, readonly ReceiptRow[]> } {
  const data = new Map<string, readonly ReceiptRow[]>()
  return {
    data,
    get: key => data.get(key),
    put: (key, value) => {
      data.set(key, value)
    },
  }
}

async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 10))
}

describe('SessionBilling', () => {
  it('records calls, settles enriched receipts, and orders newest at the bottom', async () => {
    const table = makeMemoryTable()
    let turn = 1
    const fetchReceipt = vi.fn(async (_key: string, id: string) => {
      if (id === 'req-1') return { quota: 100, group: '[AIS] Fast', groupRatio: 0.5, frtMs: 1200, completionTokens: 100, useTime: 3 }
      if (id === 'req-2') return { quota: 250, group: '[AIS] Pro', groupRatio: 1 }
      if (id === 'req-3') return { quota: 150, group: '[AIS] Fast', groupRatio: 0.5 }
      return undefined
    })
    const billing = new SessionBilling(makeContext(table), {
      baseURL: () => 'https://neartoken.cc',
      readKey: async () => 'sk-test-1',
      fetchReceipt,
      formatCost: quota => (quota === undefined ? undefined : `$${(quota / 1000).toFixed(4)}`),
      balance: () => '$9.50',
      activeTurn: () => turn,
      waits: [0],
    })

    const finish1 = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'req-1' }), 'sk-test-1')
    finish1()
    turn = 2
    const finish2 = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'req-2' }), 'sk-test-1')
    finish2()
    const finish3 = await billing.received('s1', 'claude-4', new Headers({ 'x-oneapi-request-id': 'req-3' }), 'sk-test-1')
    finish3()
    await flush()

    const state = await billing.view({ sessionId: 's1', model: 'claude-4', billing: 'update' })
    expect(state.pending).toBe(false)
    expect(state.settling).toBe(false)
    expect(state.cost).toBe('$0.1500')
    expect(state.balance).toBe('$9.50')
    expect(state.billing?.count).toBe(3)
    expect(state.billing?.settled).toBe(3)
    expect(state.billing?.total).toBe('$0.5000')
    expect(state.billing?.turns.map(t => t.turn)).toEqual([1, 2])
    expect(state.billing?.turns[0]?.calls[0]).toMatchObject({
      model: 'gpt-5',
      cost: '$0.1000',
      originalCost: '$0.2000',
      group: '[AIS] Fast',
      groupRatio: 0.5,
      ttftSec: 1.2,
    })
    expect(state.billing?.turns[1]?.cost).toBe('$0.4000')
    expect(state.billing?.turns[1]?.calls.map(c => c.model)).toEqual(['gpt-5', 'claude-4'])
    expect(table.data.size).toBe(1)
  })

  it('deduplicates repeated request IDs and discards aborted retries', async () => {
    const billing = new SessionBilling(makeContext(), {
      baseURL: () => 'https://neartoken.cc',
      readKey: async () => 'sk-test-1',
      fetchReceipt: async () => ({ quota: 50 }),
      formatCost: quota => (quota === undefined ? undefined : `$${(quota / 1000).toFixed(4)}`),
      balance: () => undefined,
      waits: [0],
    })

    const f1 = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'dup' }), 'sk-test-1')
    const fDup = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'dup' }), 'sk-test-1')
    fDup()
    f1()
    const fDiscard = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'drop' }), 'sk-test-1')
    fDiscard(true)
    await flush()

    const state = await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'update' })
    expect(state.billing?.count).toBe(1)
    expect(state.billing?.total).toBe('$0.0500')
  })

  it('isolates ledgers by credential key and resets cleanly', async () => {
    const billing = new SessionBilling(makeContext(), {
      baseURL: () => 'https://neartoken.cc',
      readKey: async () => 'sk-a',
      fetchReceipt: async () => ({ quota: 100 }),
      formatCost: quota => (quota === undefined ? undefined : `$${(quota / 1000).toFixed(4)}`),
      balance: () => undefined,
      waits: [0],
    })

    const f = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'r1' }), 'sk-b')
    f()
    await flush()

    const viewA = await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'update' })
    expect(viewA.billing?.count).toBe(0)

    billing.reset()
    const viewAfter = await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'update' })
    expect(viewAfter.billing?.count).toBe(0)
  })

  it('retries unsettled entries when opened with billing="open"', async () => {
    let available = false
    const billing = new SessionBilling(makeContext(), {
      baseURL: () => 'https://neartoken.cc',
      readKey: async () => 'sk-test-1',
      fetchReceipt: async () => (available ? { quota: 300 } : undefined),
      formatCost: quota => (quota === undefined ? undefined : `$${(quota / 1000).toFixed(4)}`),
      balance: () => undefined,
      waits: [0],
    })

    const f = await billing.received('s1', 'gpt-5', new Headers({ 'x-oneapi-request-id': 'late' }), 'sk-test-1')
    f()
    await flush()

    let state = await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'update' })
    expect(state.billing?.settled).toBe(0)

    available = true
    await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'open' })
    await flush()

    state = await billing.view({ sessionId: 's1', model: 'gpt-5', billing: 'update' })
    expect(state.billing?.settled).toBe(1)
    expect(state.cost).toBe('$0.3000')
  })

  it('backfills missing receipt metadata on billing="open" for legacy settled rows', async () => {
    const table = makeMemoryTable()
    let enriched = false
    const billing = new SessionBilling(makeContext(table), {
      baseURL: () => 'https://neartoken.cc',
      readKey: async () => 'sk-test-1',
      fetchReceipt: async () => (enriched
        ? { quota: 211, group: '[AIS] Test', groupRatio: 0.2, frtMs: 500, completionTokens: 100, useTime: 2 }
        : { quota: 211 }),
      formatCost: quota => (quota === undefined ? undefined : `$${(quota / 10000).toFixed(4)}`),
      balance: () => undefined,
      waits: [0],
    })

    const f = await billing.received('s1', 'deepseek-flash', new Headers({ 'x-oneapi-request-id': 'legacy-meta' }), 'sk-test-1')
    f()
    await flush()

    let state = await billing.view({ sessionId: 's1', model: 'deepseek-flash', billing: 'update' })
    expect(state.billing?.turns[0]?.calls[0]?.originalCost).toBeUndefined()

    enriched = true
    await billing.view({ sessionId: 's1', model: 'deepseek-flash', billing: 'open' })
    await flush()

    state = await billing.view({ sessionId: 's1', model: 'deepseek-flash', billing: 'update' })
    expect(state.billing?.turns[0]?.calls[0]).toMatchObject({
      cost: '$0.0211',
      originalCost: '$0.1055',
      group: '[AIS] Test',
      groupRatio: 0.2,
      ttftSec: 0.5,
    })
  })
})
