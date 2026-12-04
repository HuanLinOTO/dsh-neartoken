/**
 * The values a placeholders stands for, held in memory only.
 *
 * Two directions, because both are needed: a value already masked is masked
 * again wherever a later request has it (the upstream writes about a placeholder
 * in words of its own, and the agent sends that text back), and a placeholder
 * coming back in an answer is put back as the value it stood for.
 *
 * Nothing is written to disk: the next request brings the values again. A
 * restart therefore loses only the ability to put back a placeholder from a
 * conversation that is no longer being sent, which loses nothing the agent can
 * see.
 *
 * @module
 */
import type { PrivacyKind, PrivacyOptions, PrivacySpan } from '../../privacy/rules.ts'
import { findSpans, placeholderPattern } from '../../privacy/rules.ts'
import { placeholderOf } from './placeholder.ts'

/** How many values one vault keeps before the oldest are dropped. */
const MAX_VALUES = 4096

/** One value the vault knows, in both directions. */
interface Known {
  readonly placeholder: string
  readonly value: string
  readonly kind: PrivacyKind
}

/** What one mask pass did. */
export interface MaskResult {
  /** The text with every found span replaced. */
  readonly text: string
  /** The spans that were replaced, in ascending order. */
  readonly spans: readonly PrivacySpan[]
}

/**
 * Find the same value in text a rule no longer recognizes, as a known value.
 *
 * The upstream answers "the password is {{SECRET_x}}", the agent reads the real
 * value there, and the next turn sends that sentence back with the value in it —
 * where no rule matches it. Matching what was masked before keeps it masked.
 * @param text - the text to scan.
 * @param known - the values the vault holds.
 * @returns the spans found by value, never overlapping.
 */
function knownSpans(text: string, known: readonly Known[]): readonly PrivacySpan[] {
  const spans: PrivacySpan[] = []
  for (const entry of known) {
    // A three-letter password would turn up all over ordinary text.
    if (entry.value.length < 8) continue
    let at = text.indexOf(entry.value)
    while (at >= 0) {
      spans.push({ start: at, end: at + entry.value.length, kind: entry.kind })
      at = text.indexOf(entry.value, at + entry.value.length)
    }
  }
  return spans.sort((left, right) => left.start - right.start)
}

/** The in-memory value table, and the two directions over it. */
export class PrivacyVault {
  /** Every known value, oldest first, so the oldest can be dropped. */
  private readonly known = new Map<string, Known>()

  /** Placeholder to its entry, for the way back. */
  private readonly byPlaceholder = new Map<string, Known>()

  /** How many times each kind was masked, for the session report. */
  private readonly counts = new Map<PrivacyKind, number>()

  /**
   * @param key - the secret placeholders are derived with.
   */
  constructor(private readonly key: () => string) {}

  /**
   * Replace every private span of one text with its placeholder.
   * @param text - the text to mask.
   * @param options - which rules run.
   * @returns the masked text and the spans that were replaced.
   */
  mask(text: string, options: PrivacyOptions): MaskResult {
    if (text === '') return { text, spans: [] }
    const found = this.spansOf(text, options)
    if (found.length === 0) return { text, spans: [] }
    let out = ''
    let cursor = 0
    for (const span of found) {
      out += text.slice(cursor, span.start)
      out += this.placeholderFor(text.slice(span.start, span.end), span.kind)
      cursor = span.end
    }
    out += text.slice(cursor)
    return { text: out, spans: found }
  }

  /**
   * Put every known placeholder in one text back to its value.
   *
   * A placeholder the vault does not know — one the upstream typed wrong, or one
   * left in a conversation this process never sent — stays exactly as it is:
   * guessing what it stood for would be worse than showing it.
   * @param text - the text to restore.
   * @returns the text with the placeholders it knows replaced.
   */
  restore(text: string): string {
    return this.replace(text, value => value)
  }

  /**
   * Rewrite every known placeholder in one text with what a caller makes of its value.
   *
   * A tool call needs the value escaped for the string it lands in, so the caller
   * chooses the form; prose takes the value itself.
   * @param text - the text to restore.
   * @param format - what to write in place of each known value.
   * @returns the text with the placeholders it knows replaced.
   */
  replace(text: string, format: (value: string) => string): string {
    if (text === '' || this.byPlaceholder.size === 0) return text
    return text.replace(placeholderPattern(), (matched: string) => {
      const known = this.byPlaceholder.get(matched)
      return known === undefined ? matched : format(known.value)
    })
  }

  /**
   * How many spans of each kind this process masked.
   * @returns the counts by kind.
   */
  maskCounts(): ReadonlyMap<PrivacyKind, number> {
    return this.counts
  }

  /**
   * The spans a mask pass replaces: what the rules find, then what is already
   * known and no rule recognized this time.
   * @param text - the text to scan.
   * @param options - which rules run.
   * @returns the spans, in ascending order and never overlapping.
   */
  private spansOf(text: string, options: PrivacyOptions): readonly PrivacySpan[] {
    const byRule = findSpans(text, options)
    // The value table is a linear scan; a conversation that has masked thousands
    // of values would cost more than the rule pass it saves.
    if (this.known.size === 0 || this.known.size > 512) return byRule
    const extra = knownSpans(text, [...this.known.values()])
    if (extra.length === 0) return byRule
    const merged: PrivacySpan[] = []
    for (const span of [...extra, ...byRule].sort((left, right) => left.start - right.start || left.end - right.end)) {
      const last = merged.at(-1)
      if (last !== undefined && span.start < last.end) continue
      merged.push(span)
    }
    return merged
  }

  /**
   * The placeholder one value travels as, registering it in both directions.
   * @param value - the original text.
   * @param kind - what it is.
   * @returns the placeholder.
   */
  private placeholderFor(value: string, kind: PrivacyKind): string {
    const existing = this.known.get(value)
    if (existing !== undefined) {
      this.counts.set(existing.kind, (this.counts.get(existing.kind) ?? 0) + 1)
      return existing.placeholder
    }
    const entry: Known = { placeholder: placeholderOf(kind, value, this.key()), value, kind }
    this.known.set(value, entry)
    this.byPlaceholder.set(entry.placeholder, entry)
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1)
    while (this.known.size > MAX_VALUES) {
      const oldest = this.known.keys().next()
      if (oldest.done === true) break
      const dropped = this.known.get(oldest.value)
      this.known.delete(oldest.value)
      if (dropped !== undefined) this.byPlaceholder.delete(dropped.placeholder)
    }
    return entry.placeholder
  }
}
