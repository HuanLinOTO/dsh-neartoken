/**
 * The words the model picker shows for one catalog route.
 *
 * A catalog route is a (group, model) offering whose id is the wire identity
 * (`"<group>::<model>"`), so a group's take on a model and the bare model are two
 * different entries. Read side by side they used to be indistinguishable: the
 * id is what the picker keys on, but a human picks by name. These functions
 * only spell a route out — the id, the dispatch header, and the request body are
 * untouched.
 *
 * @module
 */
/**
 * The multiplier caption a route's description carries.
 *
 * The description is the only place the group's ratio travels (`分组倍率 0.4x`),
 * so every surface that shows a multiplier reads it from here: the picker's
 * caption, and the group level's own rows.
 * @param description - the catalog description, absent when the entry has none.
 * @returns the caption (`0.4x`), or undefined when the site published no ratio.
 */
export declare function ratioCaption(description: string | undefined): string | undefined;
/** The identity a route's name shows. */
export interface RouteIdentity {
    /** Bare model name, as the site spells it. */
    readonly model: string;
    /** The group this offering bills to. */
    readonly group: string;
}
/** The facts the caption line reports beyond {@link RouteIdentity}. */
export interface RouteCaption {
    /** The catalog description, which carries the group's ratio. */
    readonly description?: string;
    /** The context window the site declared for the model, in tokens. */
    readonly contextWindow?: number;
}
/**
 * The name the picker shows for one route: the model, then the group it bills
 * to, because the model is what the human is looking for and the group is what
 * differs between two entries of the same model.
 * @param route - the offering to name.
 * @returns `"<model> · <group>"`.
 */
export declare function modelLabel(route: RouteIdentity): string;
/** One model's groups, in catalog order, beside the multiplier each bills at. */
export interface GroupOffers {
    /** Every group offering the model, in the catalog's own order. */
    readonly groups: readonly string[];
    /** The multiplier of each group, keyed by name; absent when unstated. */
    readonly ratios: Readonly<Record<string, string>>;
}
/**
 * Fold one model's offerings into the level the group picker draws.
 *
 * The menu states what each offering costs, so two groups of one model are told
 * apart by price as well as by name; the multiplier travels in the route
 * description, which is the only place the site publishes it.
 * @param offers - every offering of one model.
 * @returns the group names, and the multipliers they state.
 */
export declare function groupOffers(offers: readonly {
    readonly group: string;
    readonly description?: string;
}[]): GroupOffers;
/**
 * The caption under one route's name: which group, at what multiplier, with how
 * much context. Each segment is left out when nothing states it, so a route the
 * site never described shows its group alone rather than a row of guesses.
 * @param route - the offering to caption.
 * @returns `"<group> · <ratio>x · 上下文 <n>K"`, minus whatever is unknown.
 */
export declare function modelDescription(route: RouteIdentity & RouteCaption): string;
/**
 * Order routes by bare model name, then by group name: every group's take on
 * one model stays together, and the model a human scans for is in one place
 * instead of scattered through the endpoint's group-major order.
 *
 * Plain code-unit comparison, not `localeCompare`: the order has to be the same
 * on every host, and a locale-aware collation would move the same catalog
 * around between machines.
 * @param left - one offering.
 * @param right - another offering.
 * @returns negative, zero, or positive, as `Array.prototype.sort` expects.
 */
export declare function routeOrder(left: RouteIdentity, right: RouteIdentity): number;
/**
 * The short name of one thinking-effort tier, for a selector that reads in
 * Chinese. A tier this plugin does not know keeps the site's own spelling: a
 * name translated by guesswork would hide which level was actually selected.
 * @param effort - a level id the site declared.
 * @returns the short display name.
 */
export declare function effortLabel(effort: string): string;
