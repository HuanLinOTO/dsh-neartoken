/**
 * Line primitives, percentile heat ranking, and scorable-line alignment
 * ported from OMP's `spotlight/shape/lines.ts`, `shape/run.ts`, and
 * `tools/details/spotlight.ts`.
 *
 * @module
 */
/** A line emitted by earlier shaping (fold, gap, seen, cut note): never hidden or re-collapsed. */
export declare const MARKER: RegExp;
/** Minimum normalized length for a line to count as an already-seen witness. */
export declare const WITNESS_CHARS = 12;
/** Minimum normalized length for a hidden line to trigger re-ask detection. */
export declare const AGAIN_CHARS = 24;
/** Strip `N:` / `cat -n` / `path:N:` prefixes and trim whitespace for line identity comparison. */
export declare function norm(line: string): string;
/** Key of normalized line `next` immediately following `prev` in one text. */
export declare function pairKey(prev: string, next: string): string;
/**
 * Lowercase words (`[a-z_][a-z0-9_]{3,}` excluding stop-words) plus compound
 * tokens (`gen:rpc`, `index.ts`, `shard-3`) of length >= 4.
 */
export declare function words(text: string): Set<string>;
/** Code identifiers (`[A-Za-z_$][\w$]*`) used for conversation-named body matching. */
export declare function identifiers(text: string): string[];
/** Leading whitespace of the first non-blank line in `lines[from..to)`. */
export declare function indentOfFirst(lines: readonly string[], from?: number, to?: number): string;
/**
 * Filter blank lines before sending items to `/v1/spotlight`, then align the
 * returned score array back onto the original lines (`null` for blank lines).
 */
export declare function scorableLines(lines: readonly string[]): {
    readonly items: string[];
    align(scores: readonly number[]): (number | null)[];
};
/**
 * Percentile rank of each scored line in `[0, 1]` (0 coldest, 1 hottest; ties
 * share their mean rank; lone scored line ranks 1; unscored lines are `null`).
 *
 * Spotlight outputs heavy-tailed attention mass (a couple of lines take most
 * weight), so raw scores crush almost every line near 0; percentile ranks
 * restore readable contrast for both selection and UI heatmaps.
 */
export declare function heatRanks(scores: readonly (number | null)[]): (number | null)[];
/**
 * Each span's hottest line score as a share of the best span (`[0, 1]`);
 * all `0` when no line was scored.
 */
export declare function spanShares(scores: readonly (number | null)[], spans: readonly {
    readonly from: number;
    readonly to: number;
}[]): number[];
/** Lightweight token count estimator (handles both ASCII code and CJK text). */
export declare function estimateTokens(text: string): number;
/** Count newline characters without allocating a split array. */
export declare function countNewlines(text: string): number;
