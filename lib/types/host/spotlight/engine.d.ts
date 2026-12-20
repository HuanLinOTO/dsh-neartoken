/**
 * End-to-end OMP-faithful tool-output shaping engine for DSH.
 *
 * Orchestrates:
 * 1. Exemptions (diff, ASCII grid, bounded small reads, instruction docs, re-asks)
 * 2. Base layers (code outline, Markdown doc folding, test-run failure extraction)
 * 3. Session-level already-seen run collapse (`↺ :A-B`)
 * 4. Budget-framed Spotlight windowing (`rankLines` + `frameLines` + peaks + headings/tables/commits + uniform)
 * 5. Long single-line capping (>400 chars -> 280)
 * 6. Minimum token savings gate + spill-backed `[cut: <locator>]` readback footer
 *
 * @module
 */
import { type SpotlightTraceLine } from '../../protocol.ts';
import type { CallContext } from './context.ts';
import { type ShapeState } from './state.ts';
/** OMP constants (matched to `oh-my-pi/packages/coding-agent/src/spotlight/shape/shape.ts`). */
export declare const DEFAULT_BUDGET_CHARS = 3000;
/** Structured `read` metadata extracted from DSH's `result.value` when available. */
export interface ReadSubjectMeta {
    readonly path: string;
    /** Unprefixed file lines. */
    readonly lines: readonly string[];
    /** Rendered `N: text` lines as present in `text`. */
    readonly shown: readonly string[];
    /** 1-based file line of `lines[0]`. */
    readonly firstLine: number;
    /** True when the agent passed an explicit `offset` or `limit` range. */
    readonly selected: boolean;
}
/** Input to one shaping run. */
export interface ShapeEngineInput {
    readonly tool: string;
    readonly text: string;
    readonly command?: string;
    readonly path?: string;
    readonly read?: ReadSubjectMeta;
    readonly budgetChars: number;
    /** Custom trigger override (`0` = use OMP automatic thresholds). */
    readonly minCharsOverride: number;
    readonly ctx: CallContext;
    readonly state: ShapeState;
    /** Callback that scores non-blank lines via `/v1/spotlight` (returns `null` on failure for fallback). */
    readonly scoreLines: (lines: readonly string[]) => Promise<{
        readonly scores: (number | null)[] | null;
        readonly latencyMs: number;
        readonly costUsd?: string;
        readonly model?: string;
        readonly group?: string;
    }>;
    /** Optional persistence hook for cut non-read outputs, returning a readable locator. */
    readonly saveSpill?: (fullText: string) => Promise<string | undefined>;
}
/** Result of one shaping run (for both model replacement and sidebar visualization). */
export interface ShapeEngineResult {
    readonly text: string;
    readonly changed: boolean;
    readonly scored: boolean;
    readonly steps: readonly string[];
    readonly inChars: number;
    readonly outChars: number;
    readonly inTokens: number;
    readonly outTokens: number;
    readonly savedTokens: number;
    readonly budgetChars?: number;
    readonly usedChars?: number;
    readonly latencyMs: number;
    readonly costUsd?: string;
    readonly model?: string;
    readonly group?: string;
    readonly totalLines: number;
    readonly keptLines: number;
    readonly lines: readonly SpotlightTraceLine[];
}
/** Run the full OMP-style shaping pipeline on one tool result. */
export declare function shapeToolOutput(input: ShapeEngineInput): Promise<ShapeEngineResult>;
