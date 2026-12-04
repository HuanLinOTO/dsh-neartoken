/**
 * Putting values back into a tool call's arguments.
 *
 * The arguments are one JSON document and a placeholder sits inside one of its
 * strings. Replacing text there would splice the value in before anything parses
 * it: a value carrying a quote or a line break makes the document invalid, and
 * the call fails before the tool runs. So the document is parsed first, its
 * strings are restored as strings, and the document is written again — escaping
 * is the serializer's job, not the restorer's.
 *
 * One field is not data: `code` carries JavaScript, where a value belongs inside
 * a string literal rather than as raw text. It is restored as an escaped fragment
 * for that reason, and the second escaping pass is the outer serializer's.
 *
 * @module
 */
import type { PrivacyVault } from './vault.ts'

/** Argument names holding program source instead of data. */
const SOURCE_KEYS: ReadonlySet<string> = new Set(['code'])

/**
 * A value escaped for the inside of a JavaScript string literal.
 * @param value - the original text.
 * @returns the text with quotes, backslashes and line breaks escaped.
 */
function escaped(value: string): string {
  return JSON.stringify(value).slice(1, -1)
}

/**
 * Restore the placeholders one parsed node holds.
 * @param node - the node to walk.
 * @param key - the key that named it, or an empty string at the root.
 * @param vault - the value table.
 * @returns the same shape with its strings restored.
 */
function walk(node: unknown, key: string, vault: PrivacyVault): unknown {
  if (typeof node === 'string') {
    return SOURCE_KEYS.has(key) ? vault.replace(node, escaped) : vault.restore(node)
  }
  if (Array.isArray(node)) return node.map(item => walk(item, key, vault))
  if (node === null || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node)) out[name] = walk(value, name, vault)
  return out
}

/**
 * Restore the placeholders of one tool call's arguments.
 * @param argumentsText - the arguments document the wire closed.
 * @param vault - the value table.
 * @returns the arguments a reader and the conversation history should hold.
 */
export function restoreArguments(argumentsText: string, vault: PrivacyVault): string {
  if (!argumentsText.includes('{{')) return argumentsText
  let parsed: unknown
  try {
    parsed = JSON.parse(argumentsText)
  } catch {
    // Arguments that do not parse are the wire's own problem to report; splicing
    // a value into them here would only hide it behind a second failure.
    return argumentsText
  }
  return JSON.stringify(walk(parsed, '', vault))
}
