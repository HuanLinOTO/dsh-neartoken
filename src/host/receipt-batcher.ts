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
import type { ReceiptData } from './session-billing.ts'

/** What the batcher reads receipts with. */
export interface ReceiptBatcherDeps {
  /** One batch read. `'unsupported'`: the site has no batch endpoint. `undefined`: unreachable. */
  readonly batch: (key: string, ids: readonly string[]) => Promise<ReadonlyMap<string, ReceiptData> | 'unsupported' | undefined>
  /** The single-id read, for a site without the batch endpoint. */
  readonly single: (key: string, id: string) => Promise<ReceiptData | undefined>
  /** How long a request waits for company, in ms. */
  readonly windowMs?: number
  /** Most ids one batch read carries. */
  readonly maxBatch?: number
}

interface Waiting {
  readonly key: string
  readonly promise: Promise<ReceiptData | undefined>
  resolve(value: ReceiptData | undefined): void
}

const SINGLE_CONCURRENCY = 2

/** Batches receipt reads; see the module description. */
export class ReceiptBatcher {
  private readonly waiting = new Map<string, Waiting>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private tail: Promise<void> = Promise.resolve()
  private unsupported = false

  constructor(private readonly deps: ReceiptBatcherDeps) {}

  /**
   * Ask for one request's receipt.
   * @returns the receipt, or `undefined` when the site has not settled it (or
   *   could not be reached).
   */
  request(key: string, id: string): Promise<ReceiptData | undefined> {
    const token = `${key}\u0000${id}`
    const existing = this.waiting.get(token)
    if (existing !== undefined) return existing.promise
    let resolve!: (value: ReceiptData | undefined) => void
    const promise = new Promise<ReceiptData | undefined>((done) => { resolve = done })
    this.waiting.set(token, { key, promise, resolve })
    this.timer ??= setTimeout(() => { this.flush() }, this.deps.windowMs ?? 40)
    return promise
  }

  private flush(): void {
    this.timer = undefined
    const taken = [...this.waiting]
    this.waiting.clear()
    const byKey = new Map<string, Array<[string, Waiting]>>()
    for (const [token, entry] of taken) {
      const id = token.slice(entry.key.length + 1)
      const list = byKey.get(entry.key) ?? []
      list.push([id, entry])
      byKey.set(entry.key, list)
    }
    const size = Math.max(1, this.deps.maxBatch ?? 50)
    for (const [key, list] of byKey) {
      for (let at = 0; at < list.length; at += size) {
        const chunk = list.slice(at, at + size)
        this.tail = this.tail.then(() => this.run(key, chunk))
      }
    }
  }

  private async run(key: string, chunk: ReadonlyArray<[string, Waiting]>): Promise<void> {
    try {
      if (!this.unsupported) {
        const found = await this.deps.batch(key, chunk.map(([id]) => id))
        if (found !== 'unsupported') {
          for (const [id, entry] of chunk) entry.resolve(found?.get(id))
          return
        }
        this.unsupported = true
      }
      const queue = [...chunk]
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
          const [id, entry] = next
          entry.resolve(await this.deps.single(key, id).catch(() => undefined))
        }
      }
      await Promise.all(Array.from({ length: Math.min(SINGLE_CONCURRENCY, queue.length) }, worker))
    } catch {
      for (const [, entry] of chunk) entry.resolve(undefined)
    }
  }
}
