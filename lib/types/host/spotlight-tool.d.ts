/**
 * The model-facing `spotlight` tool: scores a large file or long text against an
 * explicit `query` via Stencil Spotlight (`/v1/spotlight`, Whiskers) and returns
 * a budget-framed, line-numbered excerpt keeping the highest-signal lines,
 * surrounding context, headings/tables/commit headers, and gap line ranges.
 *
 * Unlike passive post-execute filtering, the model writes the exact `query`
 * directly into OMP's `To get {intent}, the key line is: ` probe and chooses
 * when to distill large files, spilled tool outputs, or long logs in both
 * Native mode and PTC (`run_code`).
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis';
import { type NearTokenSpotlightSettings, type SpotlightReason, type SpotlightThinking } from '../protocol.ts';
import type { NearTokenSpotlightClient } from './spotlight-client.ts';
import type { SpotlightTraceStore } from './spotlight-shaper.ts';
/** Concise system-prompt guidance for Native mode (supports file_path or inline text). */
export declare const SPOTLIGHT_TOOL_GUIDANCE: string;
/** Concise system-prompt guidance for PTC (`run_code`) mode: pure semantic filter pipe over `text`. */
export declare const SPOTLIGHT_PTC_GUIDANCE: string;
/** Structured value returned by the `spotlight` tool. */
export interface SpotlightToolValue {
    readonly source: string;
    readonly query: string;
    readonly totalLines: number;
    readonly keptLines: number;
    readonly firstLine: number;
    readonly model: string;
    readonly thinking: SpotlightThinking;
    readonly latencyMs: number;
    readonly savedTokens: number;
    readonly excerpt: string;
}
/** External dependencies read dynamically at call time. */
export interface SpotlightToolDeps {
    readonly settings: () => NearTokenSpotlightSettings;
    readonly client: NearTokenSpotlightClient;
    readonly traces: SpotlightTraceStore;
}
/**
 * Format the `spotlight` tool's model-facing envelope cleanly with real line
 * numbers, query header, and follow-up hint.
 */
export declare function formatSpotlightToolOutput(value: SpotlightToolValue): string;
/**
 * Detect whether piped `text` already carries monotonic `N: ...` line prefixes
 * (e.g. from `tools.read` lines joined as `${l.number}: ${l.text}` or `grep -n`).
 * When >= 80% of non-blank lines match, strip the prefix before Whiskers scoring
 * and preserve each line's original line number in the returned excerpt & trace.
 */
export declare function parsePipedLines(rawLines: readonly string[], defaultFirstLine?: number): {
    readonly lines: string[];
    readonly lineNumbers: number[];
    readonly firstLine: number;
    readonly hadLineNumbers: boolean;
};
/**
 * Select high-signal lines from `rawLines` for `query` within `budgetChars`
 * using Whiskers raw scores (with signal floor & short-line context) when
 * available, strictly bounded to `budgetChars`.
 */
export declare function selectSpotlightLines(rawLines: readonly string[], scores: readonly (number | null)[] | null, query: string, budgetChars: number, firstLine: number, isFile: boolean, explicitLineNumbers?: readonly number[]): {
    readonly excerpt: string;
    readonly why: readonly SpotlightReason[];
    readonly keptLines: number;
    readonly usedChars: number;
    readonly steps: readonly string[];
};
/** Check whether a scope (or unscoped root) runs under a PTC (`run_code`) tool registry. */
export declare function isPtcScope(ctx: Context, scope?: unknown): boolean;
/**
 * Register the model-facing `spotlight` tool with automatic Native vs PTC adaptation:
 * - Native scopes get `spotlight(file_path | text, query, ...)`
 * - PTC (`run_code`) scopes automatically shadow it with pure-pipe `spotlight(text, query, ...)`
 *
 * @param ctx - plugin context carrying `tools`.
 * @param deps - live Spotlight settings, HTTP client, and trace store.
 * @returns disposer that unmounts global + per-agent registrations and listeners.
 */
export declare function registerSpotlightTool(ctx: Context, deps: SpotlightToolDeps): () => void;
