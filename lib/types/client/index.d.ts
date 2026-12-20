/**
 * NearToken provider plugin, browser half. Registers three surfaces: the NearToken
 * settings page (sign in, account facts, sign out), the masked-text rule over the
 * reader's own words, and the group level of the composer's model menu.
 *
 * The group level has two renderings, and which one is registered depends only on
 * whether the profile mounts the optional `dsh-unified-model` plugin:
 *
 * - Mounted: the seat is replaced with that package's shared picker, so the model
 *   catalog, search, reasoning level, and session selection are the same objects
 *   `/model` and every other plugin see. Its own takeover is held off meanwhile.
 * - Not mounted: the group level is two entries in the SHIPPED model menu, through
 *   the extension points `ui-model-selection` declares. That seat is a single cell
 *   with one renderer, so replacing it would hide every other contribution to the
 *   menu — the Agent Teams toggle among them, and any plugin that wraps the shipped
 *   seat to add a reasoning slider.
 *
 * Both renderings share the SAME per-session directory the built-in picker reads
 * (`ctx.modelDirectories`), so selection state, pending markers, the /model popup,
 * and Session persistence are untouched either way. The optional module is resolved
 * before any of this is registered, so a profile without it never loads it.
 *
 * @module
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
export { SpotlightResultView, type SpotlightResultViewProps } from './SpotlightResultView.tsx';
import { type GroupKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        /** The model menu's group level: its row, its pane, and their statuses. */
        modelGroups: GroupKey;
    }
    interface SlotMap {
        'sidebar.right.pane.tab': {
            kind: 'keyed';
            scope: 'session';
            inject: {
                readonly sessionId?: string;
            };
        };
    }
}
/**
 * Required services: the slot registry, the locale dictionaries, and the
 * conversation surface the masked-text rule hooks into. The model directory joins
 * through `ctx.inject` below, because a composition without it still serves the
 * settings page.
 */
export declare const inject: string[];
/**
 * Client plugin body: register the dictionaries, add the NearToken settings page,
 * then draw the group level either through the optional shared picker or through
 * the shipped model menu's extension points.
 * @param ctx - client root context.
 * @returns a promise settling once the optional picker has been resolved.
 */
export declare function apply(ctx: ClientContext): Promise<void>;
