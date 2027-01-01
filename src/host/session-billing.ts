/**
 * Per-session billing ledger backed by DSH `storageDomain` when available, with
 * an in-memory fallback when storage is absent or fails to open.
 *
 * Only the Host sees raw request IDs and raw quota units. Keys are hashed with
 * `HMAC-SHA256(apiKey, JSON.stringify([baseURL, sessionId]))` so records are
 * isolated per site, credential, and session.
 *
 * @module
 */
import { createHmac } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { BillingCall, BillingQuery, BillingState, BillingTurn, SessionBill } from '../protocol.ts'
import type { UsageEcho } from './usage-tap.ts'

/** Default backoff intervals (ms) when polling a request's billing receipt. */
export const DEFAULT_SETTLE_WAITS = [250, 1000, 3000] as const

/** How long a receipt the site did not have yet waits before a visible row asks again. */
export const PROBE_RETRY_MS = 30_000

/** Most rows one view probes, whatever range the client names. */
const MAX_PROBE_ROWS = 100

/** Settled receipt payload returned by `/api/usage/token/request/:requestId`. */
export interface ReceiptData {
  readonly quota: number
  readonly group?: string
  readonly groupRatio?: number
  readonly frtMs?: number
  readonly completionTokens?: number
  readonly useTime?: number
}

/** One persisted receipt row stored in the per-session ledger table. */
export interface ReceiptRow {
  readonly id?: string
  readonly time: number
  readonly turn?: number
  readonly model: string
  quota?: number
  group?: string
  groupRatio?: number
  frtMs?: number
  completionTokens?: number
  useTime?: number
  /** When the site was last asked for this row's receipt, so a row is never asked twice in a row. */
  probedAt?: number
}

/** The finalizer `received` returns; `usage` takes a settled echo read off the stream. */
export type ReceivedCall = ((discard?: boolean) => void) & { usage(echo: UsageEcho): void }

interface ActiveCall extends ReceiptRow {
  phase?: 'stream' | 'settling'
}

interface LedgerBook {
  readonly id: string
  readonly table: BillingTable | undefined
  readonly calls: ActiveCall[]
}

/** Minimal table interface consumed from `storageDomain`. */
export interface BillingTable {
  get(key: string): readonly ReceiptRow[] | undefined
  put(key: string, value: readonly ReceiptRow[]): Promise<void> | void
}

interface StorageDomainLike {
  open?(spec: {
    readonly name: string
    readonly version: number
    readonly layout: 'per-record'
    readonly tables: { readonly sessions: { readonly valueSchema?: unknown } }
  }): Promise<{
    table(name: 'sessions'): BillingTable
    close(): Promise<void> | void
  }>
}

/** Dependencies injected into {@link SessionBilling}. */
export interface SessionBillingDeps {
  readonly baseURL: () => string
  readonly readKey: () => Promise<string | undefined>
  readonly fetchReceipt: (key: string, requestId: string) => Promise<ReceiptData | undefined>
  readonly formatCost: (quota: number | undefined) => string | undefined
  readonly balance: () => string | undefined
  /** Takes the wallet balance (raw quota units) an echo reports. */
  readonly noteRemaining?: (remaining: number) => void
  readonly activeTurn?: (sessionId: string) => number | undefined
  readonly waits?: readonly number[]
}

function defaultActiveTurn(ctx: Context, sessionId: string): number | undefined {
  try {
    const controller = (ctx as unknown as {
      sessionController?: { getSession?(id: string): { turn?: number; activeTurn?: number } | undefined }
    }).sessionController
    const session = controller?.getSession?.(sessionId)
    const turn = session?.activeTurn ?? session?.turn
    return typeof turn === 'number' && Number.isFinite(turn) ? turn : undefined
  } catch {
    return undefined
  }
}

function toBillingCall(call: ActiveCall, seq: number, formatCost: (quota: number | undefined) => string | undefined): BillingCall {
  const { time, model, quota, phase, group, groupRatio, frtMs, completionTokens, useTime } = call
  const originalCost = quota !== undefined && groupRatio !== undefined && groupRatio > 0
    ? formatCost(quota / groupRatio)
    : undefined
  const ttftSec = frtMs !== undefined && frtMs > 0 ? frtMs / 1000 : undefined
  let tps: number | undefined
  if (completionTokens !== undefined && completionTokens > 0 && useTime !== undefined && useTime > 0) {
    const decodeSec = useTime - (ttftSec ?? 0)
    const denom = decodeSec > 0.1 ? decodeSec : useTime
    tps = completionTokens / denom
  }
  return {
    seq,
    time,
    model,
    pending: phase !== undefined && quota === undefined,
    cost: formatCost(quota),
    ...(originalCost !== undefined ? { originalCost } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(groupRatio !== undefined && groupRatio > 0 ? { groupRatio } : {}),
    ...(ttftSec !== undefined ? { ttftSec } : {}),
    ...(tps !== undefined && Number.isFinite(tps) ? { tps } : {}),
  }
}

/** One storage record per `(baseURL, apiKey, sessionId)` tuple. */
export class SessionBilling {
  private readonly ledgers = new Map<string, LedgerBook>()
  private storage: Promise<BillingTable | undefined> | undefined
  private readonly waits: readonly number[]

  constructor(
    private readonly ctx: Context,
    private readonly deps: SessionBillingDeps,
  ) {
    this.waits = deps.waits ?? DEFAULT_SETTLE_WAITS
    ctx.inject(['storageDomain'], (scope: Context) => {
      const storage = scope.get('storageDomain') as StorageDomainLike | undefined
      if (!storage?.open) return
      const domain = Promise.resolve().then(() => storage.open!({
        name: 'neartoken_billing',
        version: 1,
        layout: 'per-record',
        tables: { sessions: {} },
      }))
      this.storage = domain.then(db => db.table('sessions')).catch((error: unknown) => {
        scope.logger.warn('neartoken: billing storage unavailable, falling back to memory', error)
        return undefined
      })
      scope.effect(() => async () => {
        this.storage = undefined
        this.reset()
        await domain.then(db => db.close(), () => {})
      }, 'neartoken: billing storage')
    })
  }

  /** Drop every in-memory ledger (e.g., on disconnect or credential swap). */
  reset(): void {
    this.ledgers.clear()
  }

  private async ledger(sessionId: string, key: string): Promise<LedgerBook> {
    const id = createHmac('sha256', key)
      .update(JSON.stringify([this.deps.baseURL(), sessionId]))
      .digest('hex')
    const table = await this.storage
    let book = this.ledgers.get(id)
    if (book === undefined) {
      let existing: readonly ReceiptRow[] | undefined
      try {
        existing = table?.get(id)
      } catch (error) {
        this.ctx.logger.warn('neartoken: failed to read billing history', error)
      }
      book = {
        id,
        table,
        calls: existing?.map(row => ({ ...row })) ?? [],
      }
      this.ledgers.set(id, book)
    }
    return book
  }

  private async save(book: LedgerBook): Promise<void> {
    if (book.table === undefined) return
    const rows: ReceiptRow[] = book.calls
      .filter(call => call.phase !== 'stream')
      .map(({ phase: _phase, ...row }) => row)
    try {
      await book.table.put(book.id, rows)
    } catch (error) {
      this.ctx.logger.warn('neartoken: failed to persist billing ledger', error)
    }
  }

  /**
   * Record one accepted response. Returns a finalizer to run once the stream or
   * request completes; pass `discard = true` when a retry replaces the attempt.
   */
  async received(
    sessionId: string,
    model: string,
    headers: Headers,
    key: string,
  ): Promise<ReceivedCall> {
    const turn = this.deps.activeTurn
      ? this.deps.activeTurn(sessionId)
      : defaultActiveTurn(this.ctx, sessionId)
    const book = await this.ledger(sessionId, key)
    const rawId = headers.get('x-oneapi-request-id')?.trim()
    const id = rawId && rawId.length > 0 ? rawId : undefined
    if (id !== undefined && book.calls.some(call => call.id === id)) {
      return Object.assign(() => {}, { usage: () => {} })
    }
    const call: ActiveCall = {
      ...(id !== undefined ? { id } : {}),
      time: Date.now(),
      ...(turn !== undefined ? { turn } : {}),
      model,
      phase: 'stream',
    }
    book.calls.push(call)
    const usage = (echo: UsageEcho): void => {
      if (this.ledgers.get(book.id) !== book) return
      this.apply(call, echo)
      if (echo.remaining !== undefined) this.deps.noteRemaining?.(echo.remaining)
    }
    const finish = (discard?: boolean): void => {
      if (this.ledgers.get(book.id) !== book) return
      if (discard === true) {
        const index = book.calls.indexOf(call)
        if (index >= 0) book.calls.splice(index, 1)
        return
      }
      call.phase = undefined
      void this.save(book)
      // An echo on the stream already settled the row; the receipt call is only
      // for a response that did not carry one.
      if (id !== undefined && call.quota === undefined) {
        void this.settle(book, call, key, id, this.waits)
      }
    }
    return Object.assign(finish, { usage })
  }

  private apply(call: ActiveCall, receipt: ReceiptData): void {
    call.quota = receipt.quota
    if (receipt.group !== undefined) call.group = receipt.group
    if (receipt.groupRatio !== undefined) call.groupRatio = receipt.groupRatio
    if (receipt.frtMs !== undefined) call.frtMs = receipt.frtMs
    if (receipt.completionTokens !== undefined) call.completionTokens = receipt.completionTokens
    if (receipt.useTime !== undefined) call.useTime = receipt.useTime
    call.probedAt = Date.now()
  }

  private async settle(
    book: LedgerBook,
    call: ActiveCall,
    key: string,
    id: string,
    waits: readonly number[],
  ): Promise<void> {
    call.phase = 'settling'
    try {
      for (const wait of waits) {
        if (wait > 0) await delay(wait)
        if (this.ledgers.get(book.id) !== book) return
        const receipt = await this.deps.fetchReceipt(key, id)
        if (receipt !== undefined && Number.isFinite(receipt.quota)) {
          this.apply(call, receipt)
          await this.save(book)
          return
        }
      }
    } catch {
      // Transient receipt errors leave the entry unsettled so opening the panel can retry.
    } finally {
      call.phase = undefined
      call.probedAt ??= Date.now()
    }
  }

  /**
   * Ask the site, once, for the rows the reader can see. A row asked for a
   * receipt is not asked again: one with no receipt waits `PROBE_RETRY_MS`, one
   * that only lacks detail is left as it is.
   */
  private probeVisible(book: LedgerBook, key: string, range: { readonly from: number; readonly to: number }): void {
    const from = Math.max(0, Math.floor(range.from))
    const to = Math.min(book.calls.length - 1, Math.floor(range.to), from + MAX_PROBE_ROWS - 1)
    const now = Date.now()
    for (let at = from; at <= to; at += 1) {
      const call = book.calls[at]!
      if (call.id === undefined || call.phase !== undefined) continue
      const missingDetails = call.group === undefined && call.groupRatio === undefined && call.frtMs === undefined
      const due = call.quota === undefined
        ? call.probedAt === undefined || now - call.probedAt >= PROBE_RETRY_MS
        : missingDetails && call.probedAt === undefined
      if (due) void this.settle(book, call, key, call.id, [0])
    }
  }

  /** Build the browser-facing billing view for one session. */
  async view(query: BillingQuery): Promise<BillingState> {
    const key = await this.deps.readKey()
    if (key === undefined) {
      return { pending: false, settling: false }
    }
    const book = await this.ledger(query.sessionId, key)
    if (query.visible !== undefined) this.probeVisible(book, key, query.visible)
    const last = book.calls.at(-1)
    return {
      pending: last?.phase !== undefined && last.quota === undefined,
      settling: book.calls.some(call => call.phase !== undefined),
      cost: this.deps.formatCost(last?.quota),
      balance: this.deps.balance(),
      billing: query.billing !== undefined ? this.details(book.calls) : undefined,
    }
  }

  private details(calls: readonly ActiveCall[]): SessionBill {
    // Chronological order so the newest request sits at the bottom.
    const byTurn = new Map<number | undefined, ActiveCall[]>()
    const seqOf = new Map<ActiveCall, number>()
    calls.forEach((call, seq) => {
      seqOf.set(call, seq)
      const list = byTurn.get(call.turn) ?? []
      list.push(call)
      byTurn.set(call.turn, list)
    })
    const sumCost = (rows: readonly ActiveCall[]): string | undefined => {
      const total = rows.reduce<number | undefined>(
        (sum, row) => (row.quota === undefined ? sum : (sum ?? 0) + row.quota),
        undefined,
      )
      return this.deps.formatCost(total)
    }
    const turns: BillingTurn[] = Array.from(byTurn, ([turn, rows]) => ({
      ...(turn !== undefined ? { turn } : {}),
      cost: sumCost(rows),
      calls: rows.map(row => toBillingCall(row, seqOf.get(row) ?? 0, this.deps.formatCost)),
    }))
    return {
      since: calls[0]?.time,
      count: calls.length,
      settled: calls.filter(call => call.quota !== undefined).length,
      total: sumCost(calls),
      turns,
    }
  }
}
