/**
 * The privacy rules both halves read: what a text holds that must not leave the
 * machine, and the shape of the placeholder that stands in for it.
 *
 * One table, imported by the Host (which masks a request body before it is sent)
 * and by the browser (which draws the same spans masked), so the two can never
 * disagree about what counts as private. Nothing here imports a runtime: it is a
 * pure scan over a string.
 *
 * @module
 */

/** What a masked span is: the kind its placeholder names. */
export type PrivacyKind =
  | 'PRIVATE_KEY'
  | 'API_KEY'
  | 'EMAIL'
  | 'PHONE'
  | 'CARD'
  | 'IP'
  | 'PATH'
  | 'WORD'

/** Which rules run for one request, and the two exceptions a user keeps. */
export interface PrivacyOptions {
  /** Provider keys, tokens, passwords and private keys. */
  readonly secrets: boolean
  /** Emails, phone numbers, card numbers and private addresses. */
  readonly personal: boolean
  /** The user name inside a home directory. */
  readonly paths: boolean
  /** The user's own words: names, hosts, project codenames. */
  readonly words: readonly string[]
  /** Values that go as written whichever rule finds them. */
  readonly allow: readonly string[]
}

/** One span of the original text a placeholder stands in for. */
export interface PrivacySpan {
  /** Inclusive UTF-16 start in the original text. */
  readonly start: number
  /** Exclusive UTF-16 end in the original text. */
  readonly end: number
  /** What the span is, as a placeholder names it. */
  readonly kind: PrivacyKind
}

/**
 * The shape one placeholder takes, as a fresh global matcher.
 *
 * A placeholder is `{{KIND_xxxxxxxx}}`: the kind in upper case, then eight lower
 * case letters and digits derived from the value itself, so one value always
 * comes back as the same placeholder.
 * @returns a matcher over placeholder text.
 */
export function placeholderPattern(): RegExp {
  return /\{\{[A-Z][A-Z0-9_]*_[a-z0-9]{8}\}\}/gu
}

/** Which switch turns a rule's bucket on. */
type Bucket = 'secrets' | 'personal' | 'paths'

/** One rule of the table. */
interface Rule {
  readonly kind: PrivacyKind
  readonly bucket: Bucket
  /** A fresh matcher, carrying the `d` flag so a group's own range is readable. */
  readonly expression: () => RegExp
  /** Which capture holds the value; the whole match when absent. */
  readonly group?: number
  /** A further check on the matched value, such as a card's checksum. */
  readonly accept?: (value: string) => boolean
}

/**
 * Whether a run of digits passes the Luhn check a card number satisfies.
 * @param value - the digits, with any spaces or dashes still in them.
 * @returns true when the digits check out as a card number.
 */
function luhn(value: string): boolean {
  const digits = value.replace(/[^0-9]/gu, '')
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let double = false
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index])
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

/** The rule table. Secrets first, then personal data, then the home directory. */
const RULES: readonly Rule[] = [
  { kind: 'PRIVATE_KEY', bucket: 'secrets', expression: () =>
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bsk-[A-Za-z0-9_-]{16,}/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bgh[pousr]_[A-Za-z0-9]{30,}/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bgithub_pat_[A-Za-z0-9_]{20,}/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bAKIA[0-9A-Z]{16}\b/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bxox[abposr]-[A-Za-z0-9-]{10,}/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bAIza[0-9A-Za-z_-]{35}\b/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gd },
  { kind: 'API_KEY', bucket: 'secrets', expression: () =>
    /\b[A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|password|passwd|credential)[A-Za-z0-9_]*\s*[:=]\s*["']?([^\s"',;]{8,})/gid, group: 1 },
  { kind: 'API_KEY', bucket: 'secrets', expression: () =>
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s/@]+)@/gid, group: 1 },
  { kind: 'API_KEY', bucket: 'secrets', expression: () => /\bBearer\s+([A-Za-z0-9._-]{20,})/gd, group: 1 },
  { kind: 'EMAIL', bucket: 'personal', expression: () =>
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/gd },
  { kind: 'PHONE', bucket: 'personal', expression: () => /(?<!\d)1[3-9]\d{9}(?!\d)/gd },
  { kind: 'PHONE', bucket: 'personal', expression: () => /(?<!\d)\+\d{11,15}(?!\d)/gd },
  // A separator may sit between digits only, so the match never ends on one.
  { kind: 'CARD', bucket: 'personal', expression: () => /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/gd, accept: luhn },
  { kind: 'IP', bucket: 'personal', expression: () => /(?<![\d.])(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}(?!\d)/gd },
  { kind: 'IP', bucket: 'personal', expression: () => /(?<![\d.])192\.168\.\d{1,3}\.\d{1,3}(?!\d)/gd },
  { kind: 'IP', bucket: 'personal', expression: () => /(?<![\d.])172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}(?!\d)/gd },
  { kind: 'PATH', bucket: 'paths', expression: () => /[A-Za-z]:\\+[Uu]sers\\+([^\\\s"'<>|]+)/gd, group: 1 },
  { kind: 'PATH', bucket: 'paths', expression: () => /\/(?:home|Users)\/([^/\s"'<>|]+)/gd, group: 1 },
]

/**
 * Ranges a rule never looks inside: already-encoded bytes, an existing
 * placeholder, and an identifier another program matches by every character.
 * @param text - the original text.
 * @returns the ranges to leave alone.
 */
function skippedSpans(text: string): readonly { readonly start: number; readonly end: number }[] {
  const ranges: { start: number; end: number }[] = []
  const collect = (expression: RegExp): void => {
    for (const match of text.matchAll(expression)) {
      if (match[0].length === 0) continue
      const start = match.index ?? 0
      ranges.push({ start, end: start + match[0].length })
    }
  }
  // Base64 payloads, a placeholder already in place, and ids a backend looks up
  // by their exact characters (a masked one finds the wrong row).
  collect(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/giu)
  collect(placeholderPattern())
  collect(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu)
  collect(/\b[0-9a-f]{32,}\b/giu)
  return ranges
}

/**
 * Whether a bucket is switched on.
 * @param bucket - the rule's bucket.
 * @param options - what the user chose.
 * @returns true when its rules run.
 */
function bucketOn(bucket: Bucket, options: PrivacyOptions): boolean {
  switch (bucket) {
    case 'secrets': return options.secrets
    case 'personal': return options.personal
    case 'paths': return options.paths
  }
}

/**
 * Find every span of a text a placeholder should stand in for.
 *
 * Secrets win over personal data and both over the home directory: the first
 * rule to claim a stretch of text keeps it, so an email inside a password
 * assignment is masked once, as the secret it is.
 * @param text - the text to scan.
 * @param options - which rules run and which values stay.
 * @returns the spans, in ascending order and never overlapping.
 */
export function findSpans(text: string, options: PrivacyOptions): readonly PrivacySpan[] {
  if (text === '') return []
  const skipped = skippedSpans(text)
  const accepted: PrivacySpan[] = []
  const blocked = (start: number, end: number): boolean =>
    skipped.some(range => start < range.end && end > range.start)
    || accepted.some(span => start < span.end && end > span.start)
  const allow = options.allow.map(value => value.trim().toLowerCase()).filter(value => value !== '')
  const take = (start: number, end: number, kind: PrivacyKind): void => {
    if (end <= start || blocked(start, end)) return
    if (allow.includes(text.slice(start, end).toLowerCase())) return
    accepted.push({ start, end, kind })
  }
  for (const rule of RULES) {
    if (!bucketOn(rule.bucket, options)) continue
    for (const match of text.matchAll(rule.expression())) {
      const range = match.indices?.[rule.group ?? 0]
      if (range === undefined) continue
      const [start, end] = range
      if (rule.accept !== undefined && !rule.accept(text.slice(start, end))) continue
      take(start, end, rule.kind)
    }
  }
  for (const word of options.words) {
    const needle = word.trim()
    if (needle.length < 2) continue
    let at = text.indexOf(needle)
    while (at >= 0) {
      take(at, at + needle.length, 'WORD')
      at = text.indexOf(needle, at + needle.length)
    }
  }
  return accepted.sort((left, right) => left.start - right.start)
}