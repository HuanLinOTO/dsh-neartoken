/**
 * OMP's budget-window selection, seen-run collapsing, passage peak protection,
 * heading/table/commit preservation, uniform-output compression, and diff/grid
 * detectors. Ported 1:1 from OMP `spotlight/shape/window.ts`.
 *
 * @module
 */
import { type SpotlightReason } from '../../protocol.ts';
import type { Seen } from './state.ts';
/** A source-ranked center and the inclusive rows of its enclosing signature. */
export interface SourcePeak {
    readonly line: number;
    readonly head: number;
    readonly headEnd: number;
    readonly score: number;
}
/** A closed 0-based interval of rows. */
export interface LineRun {
    readonly from: number;
    readonly to: number;
}
/** `git log` commit header, metadata lines, and `--stat` total. */
export declare const COMMIT: RegExp;
/** No-score fallback order: lines nearer head or tail rank higher in `(0, 1]`. */
export declare function headTail(n: number): number[];
/**
 * Runs of >= `run` lines already seen in any of `seen`, in the exact order
 * witnessed by consecutive normalized pairs.
 */
export declare function witnessedRuns(lines: readonly string[], seen: readonly Seen[], run: number, keep?: readonly boolean[]): boolean[];
/** Ascending source-score order shared by peak selection and window density. */
export declare function scoreOrder(scores: readonly (number | null)[]): number[];
/** Length-penalized percentile density (`rank / (len + 1)^0.25`) plus ascending score order. */
export declare function rankLines(lines: readonly string[], scores: readonly (number | null)[]): {
    readonly density: number[];
    readonly order: number[];
};
/** Map each line to the column-names row of its Markdown pipe table, or `-1`. */
export declare function tableOf(lines: readonly string[]): number[];
export declare function tableStructure(table: readonly number[], i: number): boolean;
export interface WindowKnobs {
    readonly budget: number;
    readonly ctx: number;
    readonly head: number;
    readonly tail: number;
    readonly table: readonly number[];
    readonly pick?: readonly boolean[];
    readonly source?: readonly SourcePeak[];
    readonly passages?: {
        readonly peaks: readonly number[];
        named(line: number): boolean;
        readonly previewChars?: number;
    };
}
export interface Window {
    readonly why: SpotlightReason[];
    budget: number;
    used: number;
    last?: {
        readonly item: number;
        readonly chars: number;
    };
}
/**
 * Budget-framed line selection: head & tail first, then best-first by `scores`
 * with `±ctx` neighborhood, followed by peak-passage protection.
 */
export declare function frameLines(width: readonly number[], lines: readonly string[], skip: readonly boolean[], scores: readonly number[], k: WindowKnobs): Window;
/** Scorable, unseen content in the highest heat bucket (`Math.round(9 * rank) === 9`). */
export declare function peakLines(lines: readonly string[], skip: readonly boolean[] | undefined, spot: readonly (number | null)[], order: readonly number[]): number[];
/** Fold shown islands consisting solely of divider decorations back into surrounding gaps. */
export declare function foldDividers(window: Window, lines: readonly string[]): void;
/** Fill 1-line gaps or tiny 2-line gaps between shown lines (cheaper than emitting a gap marker). */
export declare function fillSmallGaps(width: readonly number[], why: (SpotlightReason | undefined)[]): void;
/** Keep enclosing Markdown / grep headings (`# dir/`, `## file.ts`) for every shown line. */
export declare function keepHeadings(lines: readonly string[], why: (SpotlightReason | undefined)[]): void;
/** Keep `git log` commit headers + subject + `--stat` total for every shown commit line. */
export declare function keepCommitHeaders(lines: readonly string[], why: (SpotlightReason | undefined)[]): void;
/** Normalize numbers to `N` to detect repetitive uniform log shapes. */
export declare function lineShape(line: string): string;
/** Detect output dominated (>= 95%) by 1-3 repeating line shapes (e.g. progress/batch logs). */
export declare function uniformShape(lines: readonly string[], skip: readonly boolean[]): {
    readonly shapes: string[];
    readonly differs: boolean[];
    readonly edges: boolean[];
} | undefined;
/** Unified diff detection (`git diff`, `.patch`). */
export declare function isDiff(lines: readonly string[]): boolean;
/** ASCII picture / matrix detection (lines must stay whole or they become meaningless). */
export declare function isGrid(lines: readonly string[]): boolean;
