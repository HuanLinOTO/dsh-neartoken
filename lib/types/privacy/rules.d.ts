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
export type PrivacyKind = 'PRIVATE_KEY' | 'API_KEY' | 'EMAIL' | 'PHONE' | 'CARD' | 'IP' | 'PATH' | 'WORD';
/** Which rules run for one request, and the two exceptions a user keeps. */
export interface PrivacyOptions {
    /** Provider keys, tokens, passwords and private keys. */
    readonly secrets: boolean;
    /** Emails, phone numbers, card numbers and private addresses. */
    readonly personal: boolean;
    /** The user name inside a home directory. */
    readonly paths: boolean;
    /** The user's own words: names, hosts, project codenames. */
    readonly words: readonly string[];
    /** Values that go as written whichever rule finds them. */
    readonly allow: readonly string[];
}
/** One span of the original text a placeholder stands in for. */
export interface PrivacySpan {
    /** Inclusive UTF-16 start in the original text. */
    readonly start: number;
    /** Exclusive UTF-16 end in the original text. */
    readonly end: number;
    /** What the span is, as a placeholder names it. */
    readonly kind: PrivacyKind;
}
/**
 * The shape one placeholder takes, as a fresh global matcher.
 *
 * A placeholder is `{{KIND_xxxxxxxx}}`: the kind in upper case, then eight lower
 * case letters and digits derived from the value itself, so one value always
 * comes back as the same placeholder.
 * @returns a matcher over placeholder text.
 */
export declare function placeholderPattern(): RegExp;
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
export declare function findSpans(text: string, options: PrivacyOptions): readonly PrivacySpan[];
