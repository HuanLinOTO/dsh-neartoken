/**
 * Specialized OMP base layers:
 * - `outlineCode`: indentation-based code outlining for large whole-file source reads
 * - `foldMarkdownDoc`: Markdown section folding for long documents
 * - `shapeTestOutput`: test/lint failure + summary extraction
 *
 * Ported from OMP `spotlight/shape/{outline,docs,test-runs}.ts`.
 *
 * @module
 */
import type { SpotlightReason } from '../../protocol.ts';
import type { ShapeState } from './state.ts';
import { type SourcePeak } from './window.ts';
/** File line span `[first, last]` (1-based inclusive) or `null` for synthetic markers. */
export type Span = [number, number] | null;
/** A transformed view over base lines, preserving file line mappings when available. */
export interface ShapedView {
    readonly lines: string[];
    readonly spans: Span[] | null;
    readonly why: SpotlightReason[];
    readonly peaks?: SourcePeak[];
    readonly scores?: (number | null)[];
    readonly foldedRanges?: [number, number][];
}
/**
 * Outline a whole-file source read: keep declaration skeletons + conversation-named
 * bodies + Spotlight-ranked peak excerpts and top bodies.
 */
export declare function outlineCode(content: readonly string[], shown: readonly string[], firstLine: number, state: ShapeState, scoreFn: (lines: readonly string[]) => Promise<(number | null)[] | null>): Promise<ShapedView | undefined>;
/** Fold low-scoring sections of a long Markdown file while keeping every heading visible. */
export declare function foldMarkdownDoc(content: readonly string[], shown: readonly string[], firstLine: number, state: ShapeState, scoreFn: (lines: readonly string[]) => Promise<(number | null)[] | null>): Promise<ShapedView | undefined>;
/** Cut long test/lint logs down to failures, context, summary, and tail. */
export declare function shapeTestOutput(lines: readonly string[]): {
    readonly lines: string[];
    readonly rowToBase: (number | null)[];
    readonly why: SpotlightReason[];
    readonly hiddenLines: number;
} | undefined;
