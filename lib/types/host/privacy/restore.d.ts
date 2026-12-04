/**
 * Putting the real values back in what the upstream answers.
 *
 * A wire promises one final `block-end` per block, and the harness's assembler
 * takes that block as the block — deltas are only what a reader sees while it
 * streams. So the restoring pass is authoritative on `block-end` and merely
 * cosmetic on the deltas, which is what makes a placeholder split across two
 * deltas harmless: the tail is held until it can be read, and the final block
 * corrects anything the streaming pass had to guess.
 *
 * @module
 */
import type { StreamChunk } from '@deepseek-ai/dsh-llm';
import type { PrivacyVault } from './vault.ts';
/**
 * Wrap one wire's chunk stream so the values masked on the way out come back.
 * @param source - the wire's own stream.
 * @param vault - the value table the request registered its values in.
 * @returns the same stream with every known placeholder restored.
 */
export declare function restoreStream(source: AsyncGenerator<StreamChunk>, vault: PrivacyVault): AsyncGenerator<StreamChunk>;
