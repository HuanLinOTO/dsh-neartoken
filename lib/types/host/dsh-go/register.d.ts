/**
 * The dsh-go half: two panels the App draws natively from JSON views, plus the
 * two tiles that open them from the composer's plus panel.
 *
 * The bridge only exists on hosts carrying dsh-go, so everything is registered
 * inside `ctx.inject(['dshGo'], …)` — an optional ('dshGo?') inject would never
 * run, and a top-level one would keep the plugin down on every other host.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { DshGoDeps } from './types.ts';
/**
 * Register the native panels on a host that has the dsh-go bridge.
 * @param ctx - host context; the bridge is looked up inside it.
 * @param deps - what the panels may read and write.
 */
export declare function registerDshGo(ctx: Context, deps: DshGoDeps): void;
