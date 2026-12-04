/**
 * The account panel: the NearToken connection as one native page — the
 * disconnected offer, the device-authorization confirmation, and the connected
 * card with its money figures.
 *
 * Nothing on the tap or the view path touches the network. The bridge gives a
 * handler and a view function three seconds each and counts a timeout as a
 * violation, while `status()` reads credentials and `begin` / `signOut` reach
 * the site. So both paths only touch a cached snapshot: a view draws what the
 * cache holds (a skeleton while it holds nothing), a tap answers a toast, and
 * every read happens in the background — one `ensure` at a time — after which
 * the App is asked for the view again.
 *
 * @module
 */
import type { NearTokenPendingAuthorization, NearTokenStatus } from '../../protocol.ts';
import type { DshGoDeps, DshGoPanelDef, DshGoView } from './types.ts';
/** The panel id the bundle patch declares, and what every refresh effect names. */
export declare const ACCOUNT_PANEL_ID = "account";
/** How often the watcher asks whether the phase moved. */
export declare const WATCH_INTERVAL_MS = 2000;
/** How old a snapshot may be before the next view asks for a fresh one. */
export declare const FRESH_MS = 30000;
/** The one-line toast a copied address leaves behind. */
export declare const COPIED = "\u5DF2\u590D\u5236";
/** The toast that stands in for a link the App refuses to open. */
export declare const MANUAL_OPEN = "\u5730\u5740\u5DF2\u590D\u5236\uFF0C\u8BF7\u5728\u6D4F\u89C8\u5668\u4E2D\u6253\u5F00";
/** Which of the three shapes the page is in. */
export type AccountPhase = 'idle' | 'pending' | 'connected';
/**
 * The shape one status reads as.
 * @param status - the account's current state.
 * @returns the page's phase.
 */
export declare function accountPhaseOf(status: NearTokenStatus): AccountPhase;
/**
 * The page a tap opens: the code-prefilled address when the site published one.
 * @param pending - the authorization in progress.
 * @returns the address to open, or to hand over for copying.
 */
export declare function confirmationUrl(pending: NearTokenPendingAuthorization): string;
/** The clock the watcher and the freshness loop read, injectable for tests. */
export interface AuthorizationWatchClock {
    /** Epoch milliseconds; defaults to `Date.now`. */
    readonly now?: () => number;
    /** Schedules one callback; defaults to `setTimeout`. */
    readonly setTimeout?: (callback: () => void, ms: number) => unknown;
    /** Cancels a scheduled callback; defaults to `clearTimeout`. */
    readonly clearTimeout?: (handle: unknown) => void;
}
/** What {@link createAuthorizationWatcher} takes. */
export interface AuthorizationWatcherOptions extends AuthorizationWatchClock {
    /** Gap between two phase reads; defaults to {@link WATCH_INTERVAL_MS}. */
    readonly intervalMs?: number;
    /**
     * Where the phase comes from. A panel passes its own cache, so the watcher
     * never reaches the site; omitted, it reads `deps.account.status()`.
     */
    readonly status?: () => NearTokenStatus | undefined | Promise<NearTokenStatus | undefined>;
}
/** A running watcher. */
export interface AuthorizationWatcher {
    /** Stop polling; a second call is a no-op. */
    stop(): void;
}
/**
 * Watch one device authorization's phase until it moves.
 *
 * The acceptance side of the flow happens in the user's browser, so the only
 * thing this side can do is look again: it reads the phase every `intervalMs`,
 * and the first read that is no longer `pending` — a grant, a refusal, an
 * expiry — asks for one redraw, then stops. Reads are serial, so two of them
 * never overlap and a stopped watcher never schedules a third.
 * @param deps - the account to poll and the refresh to ask for.
 * @param options - the clock, the cadence and where the phase comes from.
 * @returns the watcher, already running.
 */
export declare function createAuthorizationWatcher(deps: DshGoDeps, options?: AuthorizationWatcherOptions): AuthorizationWatcher;
/**
 * The page before the first read lands.
 * @returns a one-line view; the App asks again once the cache is filled.
 */
export declare function accountSkeletonView(): DshGoView;
/**
 * The page for one cached snapshot.
 * @param status - the account's current state.
 * @param failure - why the last tap or background read failed, when it did.
 * @returns the view tree; a reported failure rides at the top.
 */
export declare function accountView(status: NearTokenStatus, failure?: string | undefined): DshGoView;
/** What {@link accountPanel} may be told, for tests that drive the clock. */
export interface AccountPanelOptions {
    /** The authorization watcher's clock, cadence and phase source. */
    readonly watch?: AuthorizationWatcherOptions;
    /** The clock the freshness loop reads; defaults to the platform timers. */
    readonly clock?: AuthorizationWatchClock;
}
/**
 * The account panel.
 *
 * One instance owns one cache, one authorization watcher and one freshness
 * loop, so a tap that starts a second attempt retires the previous timer before
 * another exists.
 * @param deps - the account and the way to ask the App to re-read the view.
 * @param options - the clocks; omitted outside tests.
 * @returns the panel definition the bundle patch registers.
 */
export declare function accountPanel(deps: DshGoDeps, options?: AccountPanelOptions): DshGoPanelDef;
