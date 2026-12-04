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
import type { PrivacyKind, PrivacyOptions, PrivacySpan } from '../../privacy/rules.ts';
/** What one mask pass did. */
export interface MaskResult {
    /** The text with every found span replaced. */
    readonly text: string;
    /** The spans that were replaced, in ascending order. */
    readonly spans: readonly PrivacySpan[];
}
/** The in-memory value table, and the two directions over it. */
export declare class PrivacyVault {
    private readonly key;
    /** Every known value, oldest first, so the oldest can be dropped. */
    private readonly known;
    /** Placeholder to its entry, for the way back. */
    private readonly byPlaceholder;
    /** How many times each kind was masked, for the session report. */
    private readonly counts;
    /**
     * @param key - the secret placeholders are derived with.
     */
    constructor(key: () => string);
    /**
     * Replace every private span of one text with its placeholder.
     * @param text - the text to mask.
     * @param options - which rules run.
     * @returns the masked text and the spans that were replaced.
     */
    mask(text: string, options: PrivacyOptions): MaskResult;
    /**
     * Put every known placeholder in one text back to its value.
     *
     * A placeholder the vault does not know — one the upstream typed wrong, or one
     * left in a conversation this process never sent — stays exactly as it is:
     * guessing what it stood for would be worse than showing it.
     * @param text - the text to restore.
     * @returns the text with the placeholders it knows replaced.
     */
    restore(text: string): string;
    /**
     * Rewrite every known placeholder in one text with what a caller makes of its value.
     *
     * A tool call needs the value escaped for the string it lands in, so the caller
     * chooses the form; prose takes the value itself.
     * @param text - the text to restore.
     * @param format - what to write in place of each known value.
     * @returns the text with the placeholders it knows replaced.
     */
    replace(text: string, format: (value: string) => string): string;
    /**
     * How many spans of each kind this process masked.
     * @returns the counts by kind.
     */
    maskCounts(): ReadonlyMap<PrivacyKind, number>;
    /**
     * The spans a mask pass replaces: what the rules find, then what is already
     * known and no rule recognized this time.
     * @param text - the text to scan.
     * @param options - which rules run.
     * @returns the spans, in ascending order and never overlapping.
     */
    private spansOf;
    /**
     * The placeholder one value travels as, registering it in both directions.
     * @param value - the original text.
     * @param kind - what it is.
     * @returns the placeholder.
     */
    private placeholderFor;
}
