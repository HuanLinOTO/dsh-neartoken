import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { NearTokenPrivacyState } from '../protocol.ts';
import type { NS } from './locales.ts';
/** What the badge asks the page's carrier for. */
export interface PrivacyBadgeInjected {
    /** The conversation on screen; a new one re-reads at once. */
    readonly sessionId: string | undefined;
    /**
     * Read the masking state of one conversation. The carrier's own method, so a
     * re-render does not restart the timer that keeps the count fresh.
     * @param sessionId - the conversation to read.
     * @returns the state the Host answered.
     */
    readonly read: (sessionId: string | undefined) => Promise<NearTokenPrivacyState>;
}
type PrivacyBadgeProps = PrivacyBadgeInjected & PropsLocale<typeof NS>;
/**
 * Show what this conversation sent masked, and nothing at all before it sends any.
 * @param props - the carrier and the locale seat.
 * @returns the badge, or null while there is nothing to report.
 */
export declare function PrivacyBadge({ sessionId, read, t }: PrivacyBadgeProps): import("react").JSX.Element | null;
export {};
