/**
 * Masking one request body on its way out.
 *
 * The body is walked rather than searched: a value is masked where it is text,
 * and left alone where the upstream reads it as structure. Three exceptions keep
 * a request working — a tool's own name, an id two sides match against, and a
 * JSON schema, whose keywords and grammar rule names the upstream rejects once a
 * word inside them is replaced.
 *
 * @module
 */
import type { PrivacyKind, PrivacyOptions } from '../../privacy/rules.ts';
import type { PrivacyVault } from './vault.ts';
/** What one body-masking pass did. */
export interface BodyMask {
    /** A copy of the body with every maskable string replaced. */
    readonly body: Record<string, unknown>;
    /** How many spans were replaced, across the whole body. */
    readonly masked: number;
    /** What each replaced span was, in the order they were found. */
    readonly kinds: readonly PrivacyKind[];
}
/**
 * Mask every maskable string of one decoded request body.
 * @param body - the body the wire built; it is never mutated.
 * @param vault - the value table to derive placeholders from.
 * @param options - which rules run.
 * @returns the masked copy and how many spans it replaced.
 */
export declare function maskBody(body: Record<string, unknown>, vault: PrivacyVault, options: PrivacyOptions): BodyMask;
