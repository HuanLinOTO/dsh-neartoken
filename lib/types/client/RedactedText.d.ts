import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NS } from './locales.ts';
type RedactedProps = UserTextNodeProps<'redacted'> & PropsLocale<typeof NS>;
/**
 * Draw one masked span.
 * @param props - the node, its original spelling, the interaction mode, and the locale seat.
 * @returns the pill, with the value once it is revealed.
 */
export declare function RedactedText({ node, raw, interactive, t }: RedactedProps): import("react").JSX.Element;
export {};
