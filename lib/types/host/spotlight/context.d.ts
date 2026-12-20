/**
 * Call-context extraction and OMP probe selection from DSH's live session
 * history (`exec.agent.session.deriveMessages()`).
 *
 * @module
 */
import type { Message } from '@deepseek-ai/dsh-llm';
import type { ToolExecution } from '@deepseek-ai/dsh-tools';
/** Longest text one CallContext field carries (matches OMP `CONTEXT_FIELD_CHARS`). */
export declare const CONTEXT_FIELD_CHARS = 2000;
/**
 * OMP completion-style probe when no explicit call intent is available.
 * Whiskers measures attention from this tail onto each item.
 */
export declare const SHAPE_PROBE = "The most important line in this output is: ";
/** OMP intent-grounded probe when `intent` is non-empty (`{intent}` sits in the measured tail). */
export declare const SHAPE_INTENT_PROBE = "To get {intent}, the key line is: ";
/** Select the OMP probe matching whether `intent` is present. */
export declare function shapeProbeFor(intent: string): string;
/** What the agent is doing at one tool call, sent as Spotlight's `state` and `source`. */
export interface CallContext {
    /** First user message of the session (the task). */
    readonly task: string;
    /** Assistant text immediately before this call (tail-truncated). */
    readonly said: string;
    /** Explicit call intent / description when present; empty otherwise. */
    readonly intent: string;
    /** Up to three earlier shell/program commands, oldest first. */
    readonly commands: readonly string[];
    /** Command, code, `read <path>`, or `tool {args}` that produced the output. */
    readonly source: string;
}
/** Extract plain text blocks from a DSH `Message`. */
export declare function messageTexts(message: Message): string[];
/** Format `tool {args}` for Spotlight `source` (excluding description/intent fields). */
export declare function callSummary(tool: string, args: unknown): string;
/** Extract the explicit intent/description field from tool arguments, if present. */
export declare function callIntent(args: unknown): string;
/** What the call itself wrote (command, code, edit text) for single-call seen-dedup. */
export declare function callCommand(tool: string, args: unknown): string | undefined;
/** Build the Spotlight `source` string for one tool execution. */
export declare function callSource(tool: string, args: unknown): string;
/** Read derived session messages safely from `exec.agent.session`. */
export declare function readSessionMessages(exec: ToolExecution): readonly Message[];
/** Read the session id safely from `exec.agent.session`. */
export declare function readSessionId(exec: ToolExecution): string | undefined;
/**
 * Build OMP-equivalent {@link CallContext} from DSH's derived message history
 * and the current {@link ToolExecution}.
 */
export declare function buildCallContext(exec: ToolExecution, messages: readonly Message[]): CallContext;
