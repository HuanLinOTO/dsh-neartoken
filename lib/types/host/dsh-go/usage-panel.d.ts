import type { NearTokenUsageRange, NearTokenUsageState } from '../../protocol.ts';
import type { DshGoCaps, DshGoDeps, DshGoPanelDef, DshGoScope, DshGoView } from './types.ts';
/** The panel id the bundle patch declares, and what every refresh effect names. */
export declare const USAGE_PANEL_ID = "usage";
/** How old a snapshot may be before the next view asks for a fresh one. */
export declare const FRESH_MS = 30000;
/**
 * The state key one scope stores its window under.
 * @param scope - where the panel is drawn.
 * @returns the conversation id, or `root` for a panel with no conversation.
 */
export declare function usageRangeKey(scope: DshGoScope): string;
/**
 * The window a scope is looking at.
 * @param scope - where the panel is drawn.
 * @returns the picked window, or the day before any pick.
 */
export declare function storedRange(scope: DshGoScope): NearTokenUsageRange;
/** What one view request knows. */
interface UsageViewInput {
    readonly range: NearTokenUsageRange;
    readonly caps: DshGoCaps | undefined;
    readonly state: NearTokenUsageState | undefined;
    readonly failure: string | undefined;
}
/**
 * The page before the first read of this window lands.
 * @returns a one-line view carrying the switch, so the window can still be moved.
 */
export declare function usageSkeletonView(range: NearTokenUsageRange, caps: DshGoCaps | undefined): DshGoView;
/**
 * The page for one cached answer.
 * @param input - the window, the App's capabilities, and what the read answered.
 * @returns the view tree; a refusal or a throw is one line under the switch.
 */
export declare function usageView(input: UsageViewInput): DshGoView;
/** What {@link usagePanel} may be told, for tests that drive the clock. */
export interface UsagePanelOptions {
    /** Epoch milliseconds; defaults to `Date.now`. */
    readonly now?: () => number;
}
/**
 * The usage panel.
 * @param deps - the account and the way to ask the App to re-read the view.
 * @param options - the clock; omitted outside tests.
 * @returns the panel definition the bundle patch registers.
 */
export declare function usagePanel(deps: DshGoDeps, options?: UsagePanelOptions): DshGoPanelDef;
export {};
