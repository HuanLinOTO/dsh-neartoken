/**
 * Reads the usage echo NearToken appends to an event stream.
 *
 * When the request names this plugin in `x-dsh-client`, the site ends a
 * streamed response with one SSE comment carrying what the request cost:
 *
 *     : neartoken-usage {"request_id":"…","quota":1234,"group":"…", …}
 *
 * That makes the second call to `/api/usage/token/request/:id` unnecessary. The
 * tap lifts the comment out of the byte stream and hands it over as a
 * {@link ReceiptData}; every other byte passes through unchanged, so the wire
 * parsers downstream never see it. A site that does not send the comment simply
 * leaves the tap idle, and the receipt call still settles the request.
 *
 * @module
 */
import type { ReceiptData } from './session-billing.ts'

const MARKER = ': neartoken-usage '

/** The settled usage one echo carries. */
export interface UsageEcho extends ReceiptData {
  /** The gateway's request id, when it states one. */
  readonly requestId?: string
  /** The wallet balance left after this request, in raw quota units. */
  readonly remaining?: number
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Parse the JSON payload of one echo.
 * @param json - the text after the marker.
 * @returns the usage, or `undefined` when the payload is not a usable receipt.
 */
export function parseUsageEcho(json: string): UsageEcho | undefined {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const data = value as Record<string, unknown>
  const quota = finite(data.quota)
  if (quota === undefined) return undefined
  const groupRatio = finite(data.group_ratio)
  const frtMs = finite(data.frt_ms)
  const completionTokens = finite(data.completion_tokens)
  const useTime = finite(data.use_time)
  const remaining = finite(data.total_available)
  return {
    quota,
    ...(typeof data.request_id === 'string' && data.request_id !== '' ? { requestId: data.request_id } : {}),
    ...(typeof data.group === 'string' && data.group !== '' ? { group: data.group } : {}),
    ...(groupRatio !== undefined && groupRatio > 0 ? { groupRatio } : {}),
    ...(frtMs !== undefined && frtMs > 0 ? { frtMs } : {}),
    ...(completionTokens !== undefined && completionTokens > 0 ? { completionTokens } : {}),
    ...(useTime !== undefined && useTime > 0 ? { useTime } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
  }
}

/**
 * Wrap an event-stream response so the usage echo reaches `onUsage` and nothing
 * else changes.
 * @param response - the gateway's answer.
 * @param onUsage - called once per echo found, as the stream is read.
 * @returns the same response for any other content type, else one whose body
 *   no longer carries the echo.
 */
export function tapUsage(response: Response, onUsage: (usage: UsageEcho) => void): Response {
  const type = response.headers.get('content-type') ?? ''
  if (response.body === null || !type.startsWith('text/event-stream')) return response
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  // Only a half-read comment line is held back: a line that starts with ':' may
  // turn out to be the echo, while any other partial line can go through now.
  let held = ''
  const consume = (text: string): string => {
    const all = held + text
    const cut = all.lastIndexOf('\n') + 1
    const complete = all.slice(0, cut)
    const tail = all.slice(cut)
    held = tail.startsWith(':') ? tail : ''
    const out = held === '' ? tail : ''
    if (complete === '') return out
    const kept: string[] = []
    for (const line of complete.split('\n')) kept.push(line)
    // `split` leaves one empty string after the final newline; put it back as
    // the join's own terminator.
    kept.pop()
    const passed: string[] = []
    for (const line of kept) {
      const bare = line.endsWith('\r') ? line.slice(0, -1) : line
      if (bare.startsWith(MARKER)) {
        const usage = parseUsageEcho(bare.slice(MARKER.length))
        if (usage !== undefined) {
          onUsage(usage)
          continue
        }
      }
      passed.push(line)
    }
    return passed.map(line => `${line}\n`).join('') + out
  }
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const text = consume(decoder.decode(chunk, { stream: true }))
      if (text !== '') controller.enqueue(encoder.encode(text))
    },
    flush(controller) {
      const rest = consume(decoder.decode()) + held
      held = ''
      if (rest !== '') controller.enqueue(encoder.encode(rest))
    },
  })
  return new Response(response.body.pipeThrough(transform), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}
