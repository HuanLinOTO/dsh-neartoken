/**
 * `tools/post-execute` shaper that runs OMP's Spotlight shaping pipeline on
 * model-facing tool results (skipping PTC sub-calls) and records detailed
 * per-line heat/reason traces for the Right-Sidebar panel.
 *
 * Registered without `prepend` and with `{ global: true }` so it observes
 * isolated preset sessions AND runs BEFORE `spill-policy`. Failures are
 * strictly fail-open (falls back to unranked rules or original text).
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis';
import type { NearTokenSpotlightSettings, SpotlightDiagnostics, SpotlightTrace, SpotlightTraceLine, SpotlightTraceSummary } from '../protocol.ts';
import type { NearTokenSpotlightClient } from './spotlight-client.ts';
/** Collapse every contiguous run of inactive (`!kept`) lines into one slim divider and cap kept line previews. */
export declare function buildTraceSummary(trace: SpotlightTrace, seq: number): SpotlightTraceSummary;
/** In-memory ring buffer storing recent per-line Spotlight traces by `callId`. */
export declare class SpotlightTraceStore {
    private readonly map;
    private readonly sessionVersions;
    private _version;
    private _errorVersion;
    private _seq;
    private _seenCalls;
    private _lastTool;
    private _lastSkipReason;
    private _lastError;
    get version(): number;
    /** Version cursor scoped to one session (or global when `sessionId` is omitted). */
    versionFor(sessionId?: string): number;
    get diagnostics(): SpotlightDiagnostics;
    recordSeen(toolName: string, skipReason?: string): void;
    recordError(toolName: string, message: string): void;
    set(trace: SpotlightTrace): void;
    get(callId: string): SpotlightTrace | undefined;
    /** Return full traces in chronological order (oldest first, newest at the bottom). */
    recent(limit?: number, sessionId?: string): SpotlightTrace[];
    /**
     * Return lightweight pre-folded Level-1 trace summaries in chronological order.
     * When `afterSeq` is valid (`0 < afterSeq <= currentSeq`), returns only newer
     * entries with `incremental: true` so existing cards keep referential identity.
     */
    recentSummaries(limit?: number, sessionId?: string, afterSeq?: number): {
        readonly version: number;
        readonly incremental: boolean;
        readonly traces: readonly SpotlightTraceSummary[];
        readonly diag: SpotlightDiagnostics;
    };
}
/** Dependencies read dynamically at tool-result time. */
export interface SpotlightShaperDeps {
    readonly settings: () => NearTokenSpotlightSettings;
    readonly client: NearTokenSpotlightClient;
    readonly traces: SpotlightTraceStore;
}
/** Kept for tests/compat: build text from kept trace lines. */
export declare function formatShapedLines(lines: readonly SpotlightTraceLine[]): string;
/**
 * Mount the OMP-aligned Spotlight `tools/post-execute` shaper onto `ctx.tools`.
 */
export declare function registerSpotlightShaper(ctx: Context, deps: SpotlightShaperDeps): void;
