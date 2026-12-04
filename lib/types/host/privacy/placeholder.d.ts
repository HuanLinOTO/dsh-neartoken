import type { PrivacyKind } from '../../privacy/rules.ts';
/** How many characters of a derived code a placeholder carries. */
export declare const CODE_LENGTH = 8;
/**
 * The placeholder one value travels as.
 * @param kind - what the value is.
 * @param value - the original text.
 * @param key - the secret the code is keyed with.
 * @returns the placeholder, such as `{{EMAIL_k3v9x2mq}}`.
 */
export declare function placeholderOf(kind: PrivacyKind, value: string, key: string): string;
