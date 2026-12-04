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
import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { PrivacyOptions, PrivacySpan } from '../privacy/rules.ts';
import type { NearTokenPrivacyState } from '../protocol.ts';
import type { GroupKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
    interface UserTextDataMap {
        /** One span of the reader's own text a request would carry as a placeholder. */
        redacted: {
            /** What the span is, such as EMAIL. */
            readonly kind: string;
            /** The marks drawn in its place. */
            readonly masked: string;
        };
    }
}
/** The label one masked span is drawn with, by the kind the rule found. */
export declare const KIND_LABEL: Readonly<Record<string, GroupKey>>;
/** The label a kind without one of its own falls back to. */
export declare const KIND_LABEL_OTHER: GroupKey;
/** Nothing is masked: the shape the rules take while the switch is off. */
export declare const PRIVACY_OFF: PrivacyOptions;
/** The same options, writable in place: one object the rule reads for the page's life. */
export type LivePrivacyOptions = {
    -readonly [K in keyof PrivacyOptions]: PrivacyOptions[K];
};
/**
 * What the marks are drawn with, in force before anything has been read.
 *
 * It starts on rather than off, because a rule that answered "nothing to hide"
 * while the first read was still in flight would keep that answer in the text
 * registry's cache. The Host's own answer replaces these values in place.
 */
export declare const MARK_OPTIONS: LivePrivacyOptions;
/**
 * Adopt one settings answer for the marks.
 * @param state - the state the Host answered; nothing is adopted when there was none.
 */
export declare function adoptPrivacyState(state: NearTokenPrivacyState | undefined): void;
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
export declare function prefixOf(kind: string, value: string): string;
/**
 * The marks that stand in for one span.
 * @param span - the span being masked.
 * @returns one mark per character, within bounds.
 */
export declare function marksOf(span: PrivacySpan): string;
/**
 * The rule options one settings read describes.
 * @param state - the last state the Host answered, when there was one.
 * @returns the options the rules and the badge read.
 */
export declare function privacyOptionsOf(state: NearTokenPrivacyState | undefined): PrivacyOptions;
/**
 * The matcher that draws the reader's own private spans masked.
 *
 * It runs after the shipped credential rule (order 0), so a credential keeps the
 * mask that names it as one; this rule covers what that rule does not — paths,
 * private addresses, and the reader's own words.
 * @param options - the masking options in force, read per query so a save applies at once.
 * @returns the `redacted` rule.
 */
export declare function createRedactedRule(options: () => PrivacyOptions): UserTextRule<'redacted'>;
