/**
 * NearToken provider plugin, browser half. Registers three surfaces: the
 * NearToken settings page (sign in, account facts, sign out), the masked-text
 * rule over the reader's own words, and the group level of the composer's
 * model menu.
 *
 * The group level is two entries in the SHIPPED model menu rather than a
 * replacement seat. That seat is a single cell with one renderer, so replacing
 * it hides every other contribution to the menu — the Agent Teams toggle among
 * them, and any plugin that wraps the shipped seat to add a reasoning slider.
 * The entries share the SAME per-session directory the built-in picker reads
 * (`ctx.modelDirectories`), so selection state, pending markers, the /model
 * popup, and Session persistence are untouched.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type GroupKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        /** The model menu's group level: its row, its pane, and their statuses. */
        modelGroups: GroupKey;
    }
}
/** Required services: the slot registry, locale, sessions, and the directory service. */
/**
 * Required services: the slot registry, the locale dictionaries, and the
 * conversation surface the masked-text rule hooks into. The model directory
 * joins through `ctx.inject` below, because a composition without it still
 * serves the settings page.
 */
export declare const inject: string[];
/**
 * Client plugin body: register the dictionaries, add the NearToken settings page,
 * then shadow the composer model seat over the shared model directory.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
