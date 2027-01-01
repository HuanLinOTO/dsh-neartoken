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
import type { ReceiptData } from './session-billing.ts';
/** The settled usage one echo carries. */
export interface UsageEcho extends ReceiptData {
    /** The gateway's request id, when it states one. */
    readonly requestId?: string;
    /** The wallet balance left after this request, in raw quota units. */
    readonly remaining?: number;
}
/**
 * Parse the JSON payload of one echo.
 * @param json - the text after the marker.
 * @returns the usage, or `undefined` when the payload is not a usable receipt.
 */
export declare function parseUsageEcho(json: string): UsageEcho | undefined;
/**
 * Wrap an event-stream response so the usage echo reaches `onUsage` and nothing
 * else changes.
 * @param response - the gateway's answer.
 * @param onUsage - called once per echo found, as the stream is read.
 * @returns the same response for any other content type, else one whose body
 *   no longer carries the echo.
 */
export declare function tapUsage(response: Response, onUsage: (usage: UsageEcho) => void): Response;
