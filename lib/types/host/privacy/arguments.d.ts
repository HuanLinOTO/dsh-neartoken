/**
 * Putting values back into a tool call's arguments.
 *
 * The arguments are one JSON document and a placeholder sits inside one of its
 * strings. Replacing text there would splice the value in before anything parses
 * it: a value carrying a quote or a line break makes the document invalid, and
 * the call fails before the tool runs. So the document is parsed first, its
 * strings are restored as strings, and the document is written again — escaping
 * is the serializer's job, not the restorer's.
 *
 * One field is not data: `code` carries JavaScript, where a value belongs inside
 * a string literal rather than as raw text. It is restored as an escaped fragment
 * for that reason, and the second escaping pass is the outer serializer's.
 *
 * @module
 */
import type { PrivacyVault } from './vault.ts';
/**
 * Restore the placeholders of one tool call's arguments.
 * @param argumentsText - the arguments document the wire closed.
 * @param vault - the value table.
 * @returns the arguments a reader and the conversation history should hold.
 */
export declare function restoreArguments(argumentsText: string, vault: PrivacyVault): string;
