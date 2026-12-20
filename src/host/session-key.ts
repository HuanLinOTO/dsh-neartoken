/**
 * The session-stable key a request carries to the gateway.
 *
 * The site picks the upstream account for a request from this value: New API's
 * channel-affinity rule for `^gpt-.*$` on `/v1/responses` reads
 * `prompt_cache_key` and skips itself when the field is absent, so a request
 * without it is routed to a random channel on every call. The provider's prompt
 * cache lives per upstream account, so random routing turns a repeated prefix
 * into fresh input every time. Repeating one key per session keeps the session
 * on one channel and the cache hitting.
 *
 * @module
 */
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/**
 * Derive the key one request should present for channel affinity.
 * @param options - the harness request.
 * @returns the session identity, or undefined when the request carries none.
 */
export function sessionKeyOf(options: GenerateOptions): string | undefined {
  const sessionId = options.sessionId
  return sessionId === undefined || sessionId === '' ? undefined : sessionId
}

/**
 * Look up a subagent session's direct parent session id.
 * Returns undefined when the session has no parent, is not a subagent, or is
 * unavailable in the current process.
 */
export type ParentSessionLookup = (sessionId: string) => string | undefined

/**
 * Build the preference-lookup chain `[sessionId, parent, grandparent, ...]`.
 * Stops at the first missing parent or cycle so a malformed header can never
 * loop indefinitely.
 * @param sessionId - the session initiating the lookup.
 * @param parentOf - optional lookup returning a subagent's direct parent id.
 * @returns ordered session ids from most specific to oldest ancestor.
 */
export function sessionLineageOf(
  sessionId: string | undefined,
  parentOf?: ParentSessionLookup,
): string[] {
  if (sessionId === undefined || sessionId === '') return []
  const lineage: string[] = []
  const seen = new Set<string>()
  let current: string | undefined = sessionId
  while (current !== undefined && current !== '' && !seen.has(current)) {
    seen.add(current)
    lineage.push(current)
    current = parentOf?.(current)
  }
  return lineage
}

/**
 * Return the first defined preference along a session lineage chain.
 * @param lineage - ordered session ids from {@link sessionLineageOf}.
 * @param read - synchronous preference reader for one session id.
 * @returns the first matching value, or undefined when none of the chain set one.
 */
export function resolveLineageChoice<T>(
  lineage: readonly string[],
  read: (sessionId: string) => T | undefined,
): T | undefined {
  for (const id of lineage) {
    const value = read(id)
    if (value !== undefined) return value
  }
  return undefined
}
