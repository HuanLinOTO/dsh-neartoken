/**
 * Per-session shaping state: tracks already-seen line runs, hidden lines for
 * re-ask detection, folded file ranges for recovery, and conversation names/words.
 * Ported from OMP `spotlight/shape/state.ts`.
 *
 * @module
 */
import type { Message } from '@deepseek-ai/dsh-llm';
import type { CallContext } from './context.ts';
/** Normalized lines and consecutive line pairs seen in context or prior results. */
export interface Seen {
    readonly lines: Set<string>;
    readonly pairs: Set<string>;
}
/** Per-session shaping memory. */
export interface ShapeState {
    context: Seen;
    syncedMessages: number;
    provisional: Seen;
    readonly names: Set<string>;
    readonly words: Set<string>;
    readonly hidden: Set<string>;
    lastCollapsed?: Set<string>;
    readonly folded: Map<string, [number, number][]>;
    task: string;
    said: string;
    calls: number;
}
export declare function newShapeState(): ShapeState;
/** Per-call scratch tracking for seen-dedup and consecutive-collapse re-ask detection. */
export interface CallCuts {
    readonly previous?: ReadonlySet<string>;
    readonly current?: Set<string>;
    readonly wrote: Seen;
}
/** Incrementally index derived session messages; rebuilds on compaction/shrink. */
export declare function syncSeen(state: ShapeState, messages: readonly Message[]): void;
/** Record call metadata before shaping; returns the call's own `wrote` set and retry-chain handle. */
export declare function noteCall(state: ShapeState, ctx: CallContext, tool: string, command: string): CallCuts;
/** Record text actually shown to the model and clear recovered lines from `hidden`. */
export declare function noteShown(state: ShapeState, text: string): void;
/** Bounded per-session ShapeState registry. */
export declare class ShapeStateRegistry {
    private readonly states;
    get(sessionId: string): ShapeState;
}
