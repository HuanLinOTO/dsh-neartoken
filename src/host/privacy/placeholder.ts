/**
 * Which placeholder stands in for which value.
 *
 * A placeholder is derived from the value itself with a keyed hash, so the same
 * value always comes back as the same placeholder: a conversation re-sent turn
 * after turn keeps the prefix its upstream cached, and a replayed thinking block
 * still matches the signature that was issued for the text it was made from.
 *
 * @module
 */
import { createHmac } from 'node:crypto'
import type { PrivacyKind } from '../../privacy/rules.ts'

/** The characters a derived code is spelled with: lower case, no padding. */
const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/** How many characters of a derived code a placeholder carries. */
export const CODE_LENGTH = 8

/**
 * Derive the code one value's placeholder carries.
 * @param kind - what the value is, so a value found as two kinds keeps one code.
 * @param value - the original text.
 * @param key - the secret the code is keyed with.
 * @returns eight characters of a base32 spelling of the keyed digest.
 */
function codeOf(kind: PrivacyKind, value: string, key: string): string {
  const digest = createHmac('sha256', key).update(`${kind}\u0000${value}`, 'utf8').digest()
  let code = ''
  for (let index = 0; code.length < CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[digest[index]! % CODE_ALPHABET.length]
  }
  return code
}

/**
 * The placeholder one value travels as.
 * @param kind - what the value is.
 * @param value - the original text.
 * @param key - the secret the code is keyed with.
 * @returns the placeholder, such as `{{EMAIL_k3v9x2mq}}`.
 */
export function placeholderOf(kind: PrivacyKind, value: string, key: string): string {
  return `{{${kind}_${codeOf(kind, value, key)}}}`
}