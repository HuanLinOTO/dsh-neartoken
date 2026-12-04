/**
 * The browser half's reading of masking.
 *
 * The rule table is the Host's own, imported rather than copied: what a reader
 * sees struck out here is exactly what a request carries as a placeholder. The
 * options come from the last settings read, so turning a bucket off stops the
 * marks without a reload.
 *
 * @module
 */
import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PrivacyKind, PrivacyOptions, PrivacySpan } from '../privacy/rules.ts'
import { findSpans } from '../privacy/rules.ts'
import type { NearTokenPrivacyState } from '../protocol.ts'
import type { GroupKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    /** One span of the reader's own text a request would carry as a placeholder. */
    redacted: {
      /** What the span is, such as EMAIL. */
      readonly kind: string
      /** The marks drawn in its place. */
      readonly masked: string
    }
  }
}

/** The character one masked position is drawn with. */
const MARK = '•'

/** Fewest and most marks one span is drawn with, whatever its length. */
const MIN_MARKS = 3
const MAX_MARKS = 32

/** The label one masked span is drawn with, by the kind the rule found. */
export const KIND_LABEL: Readonly<Record<string, GroupKey>> = {
  PRIVATE_KEY: 'privacy.kind.PRIVATE_KEY',
  API_KEY: 'privacy.kind.API_KEY',
  EMAIL: 'privacy.kind.EMAIL',
  PHONE: 'privacy.kind.PHONE',
  CARD: 'privacy.kind.CARD',
  IP: 'privacy.kind.IP',
  PATH: 'privacy.kind.PATH',
  WORD: 'privacy.kind.WORD',
}

/** The label a kind without one of its own falls back to. */
export const KIND_LABEL_OTHER: GroupKey = 'privacy.kind.other'

/** Nothing is masked: the shape the rules take while the switch is off. */
export const PRIVACY_OFF: PrivacyOptions = {
  secrets: false,
  personal: false,
  paths: false,
  words: [],
  allow: [],
}

/** The same options, writable in place: one object the rule reads for the page's life. */
export type LivePrivacyOptions = { -readonly [K in keyof PrivacyOptions]: PrivacyOptions[K] }

/**
 * What the marks are drawn with, in force before anything has been read.
 *
 * It starts on rather than off, because a rule that answered "nothing to hide"
 * while the first read was still in flight would keep that answer in the text
 * registry's cache. The Host's own answer replaces these values in place.
 */
export const MARK_OPTIONS: LivePrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

/**
 * Adopt one settings answer for the marks.
 * @param state - the state the Host answered; nothing is adopted when there was none.
 */
export function adoptPrivacyState(state: NearTokenPrivacyState | undefined): void {
  if (state === undefined) return
  const next = privacyOptionsOf(state)
  MARK_OPTIONS.secrets = next.secrets
  MARK_OPTIONS.personal = next.personal
  MARK_OPTIONS.paths = next.paths
  MARK_OPTIONS.words = [...next.words]
  MARK_OPTIONS.allow = [...next.allow]
}

/** Credential families whose opening characters identify the value without giving it away. */
const IDENTIFYING_PREFIX = /^(?:sk-|rk-|gh[pousr]_|github_pat_|AKIA|xox[abposr]-|AIza|eyJ)/

/**
 * How much of a masked value stays readable.
 *
 * A credential is recognized by its first characters and the reader wants to know
 * which key this is; an address, a phone number or a path is recognized by what
 * follows, so none of it is shown.
 * @param kind - what the span is.
 * @param value - the original text.
 * @returns the opening characters to keep, or an empty string.
 */
export function prefixOf(kind: string, value: string): string {
  if (kind !== 'API_KEY') return ''
  if (!IDENTIFYING_PREFIX.test(value)) return ''
  return value.slice(0, 8)
}

/**
 * The marks that stand in for one span.
 * @param span - the span being masked.
 * @returns one mark per character, within bounds.
 */
export function marksOf(span: PrivacySpan): string {
  return MARK.repeat(Math.min(Math.max(span.end - span.start, MIN_MARKS), MAX_MARKS))
}

/**
 * The rule options one settings read describes.
 * @param state - the last state the Host answered, when there was one.
 * @returns the options the rules and the badge read.
 */
export function privacyOptionsOf(state: NearTokenPrivacyState | undefined): PrivacyOptions {
  if (state === undefined || !state.enabled) return PRIVACY_OFF
  return {
    secrets: state.secrets,
    personal: state.personal,
    paths: state.paths,
    words: state.words,
    allow: state.allow,
  }
}

/**
 * The matcher that draws the reader's own private spans masked.
 *
 * It runs after the shipped credential rule (order 0), so a credential keeps the
 * mask that names it as one; this rule covers what that rule does not — paths,
 * private addresses, and the reader's own words.
 * @param options - the masking options in force, read per query so a save applies at once.
 * @returns the `redacted` rule.
 */
export function createRedactedRule(options: () => PrivacyOptions): UserTextRule<'redacted'> {
  // The registry queries one document front to back, so one scan per text is
  // enough: an offset that moves forward never asks about an earlier span.
  let scannedText = ''
  let scannedSpans: readonly PrivacySpan[] = []
  return {
    id: 'redacted',
    // Ahead of the shipped credential rule (order 0): this table knows every
    // credential that one does, so one rule claims each span and every mark is
    // drawn the same way.
    order: -10,
    match(text, from) {
      if (text !== scannedText) {
        scannedText = text
        scannedSpans = findSpans(text, options())
      }
      const span = scannedSpans.find(entry => entry.start >= from)
      if (span === undefined) return undefined
      return { id: 'redacted', start: span.start, end: span.end, data: { kind: span.kind, masked: marksOf(span) } }
    },
  }
}