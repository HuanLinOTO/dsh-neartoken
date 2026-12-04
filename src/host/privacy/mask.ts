/**
 * Masking one request body on its way out.
 *
 * The body is walked rather than searched: a value is masked where it is text,
 * and left alone where the upstream reads it as structure. Three exceptions keep
 * a request working — a tool's own name, an id two sides match against, and a
 * JSON schema, whose keywords and grammar rule names the upstream rejects once a
 * word inside them is replaced.
 *
 * @module
 */
import type { PrivacyKind, PrivacyOptions } from '../../privacy/rules.ts'
import type { PrivacyVault } from './vault.ts'

/**
 * Keys whose strings travel as written.
 *
 * A signature is issued for the text it signs and cannot survive a rewrite; ids
 * are matched against another value by every character; a tool's name is what
 * the upstream dispatches on. `prompt_cache_key` is this plugin's own session
 * affinity and is already opaque.
 */
const KEPT: ReadonlySet<string> = new Set([
  'signature', 'encrypted_content', 'thought_signature', 'thoughtSignature',
  'id', 'ids', 'tool_use_id', 'call_id', 'item_id', 'file_id', 'approval_request_id',
  'name', 'namespace', 'server_label', 'server_name', 'model', 'type', 'role',
  'previous_response_id', 'prompt_cache_key', 'media_type', 'mime_type', 'mimeType',
  'url', 'image_url', 'reasoning_effort', 'effort', 'status', 'object', 'event',
  'stop_reason', 'finish_reason',
])

/** Path members that hold a schema the upstream reads as structure. */
const SCHEMA_KEYS: ReadonlySet<string> = new Set([
  'parameters', 'input_schema', 'json_schema', 'schema', 'response_format',
])

/** What one body-masking pass did. */
export interface BodyMask {
  /** A copy of the body with every maskable string replaced. */
  readonly body: Record<string, unknown>
  /** How many spans were replaced, across the whole body. */
  readonly masked: number
  /** What each replaced span was, in the order they were found. */
  readonly kinds: readonly PrivacyKind[]
}

/**
 * Whether one string travels as written.
 * @param path - the keys leading to the value, outermost first.
 * @param key - the key that holds it.
 * @param value - the string itself.
 * @returns true when the value must not be touched.
 */
function keep(path: readonly string[], key: string, value: string): boolean {
  // Encoded bytes are not text any rule can judge, and rewriting them breaks them.
  if (value.startsWith('data:')) return true
  // A schema is read as structure: only the prose of a description is text.
  if (path.some(step => SCHEMA_KEYS.has(step))) return true
  if (path[0] === 'tools') return key !== 'description'
  return KEPT.has(key) || key.endsWith('_id')
}

/**
 * Mask every maskable string of one decoded request body.
 * @param body - the body the wire built; it is never mutated.
 * @param vault - the value table to derive placeholders from.
 * @param options - which rules run.
 * @returns the masked copy and how many spans it replaced.
 */
export function maskBody(
  body: Record<string, unknown>,
  vault: PrivacyVault,
  options: PrivacyOptions,
): BodyMask {
  const kinds: PrivacyKind[] = []
  const walk = (value: unknown, path: readonly string[], key: string): unknown => {
    if (typeof value === 'string') {
      if (keep(path, key, value)) return value
      const result = vault.mask(value, options)
      for (const span of result.spans) kinds.push(span.kind)
      return result.text
    }
    if (Array.isArray(value)) return value.map((entry, index) => walk(entry, [...path, key], String(index)))
    if (typeof value === 'object' && value !== null) {
      const out: Record<string, unknown> = {}
      for (const [member, entry] of Object.entries(value as Record<string, unknown>)) {
        out[member] = walk(entry, [...path, key], member)
      }
      return out
    }
    return value
  }
  const out: Record<string, unknown> = {}
  for (const [member, entry] of Object.entries(body)) out[member] = walk(entry, [], member)
  return { body: out, masked: kinds.length, kinds }
}