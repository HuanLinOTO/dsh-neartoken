import type { NearTokenRoute } from './pricing.ts';
/** One group's take on one model: the exact offering a request would route to. */
export interface ChatVariant {
    /** Catalog route id: `<group>::<model>`. */
    readonly routeId: string;
    /** The group's name, badge prefix included. */
    readonly group: string;
    /** NearToken's stable ASCII routing reference (`"#3"`), when present on the route. */
    readonly groupRef?: string;
    /** The group's multiplier read from the route description, when it states one. */
    readonly ratio?: number;
    /** Context window this offering declares, in tokens. */
    readonly contextWindow?: number;
    /** Output ceiling this offering declares, in tokens. */
    readonly maxTokens?: number;
    /**
     * Thinking-effort names this offering accepts, in the site's order. Empty when
     * the model declares no reasoning, which is what takes the effort level away.
     */
    readonly efforts: readonly string[];
}
/** One model row: the bare model name plus every group that offers it. */
export interface ChatModel {
    /** The model name without its group suffix: the whitelist key. */
    readonly model: string;
    /** Every offering of this model, in catalog order. */
    readonly variants: readonly ChatVariant[];
}
/** Why {@link bestVariant} picked what it picked; the tests read it. */
export type MatchReason = 'current' | 'tier' | 'first';
/**
 * One conversation's stored group choice: the name it was shown under, and the
 * site's stable reference for it when that was known at save time.
 *
 * The name is display text the site may rename; the reference is the identity
 * that survives a rename (see `group_registry.go` on the site). A choice
 * carrying both keeps routing to the same group after a rename, and one saved
 * before references were stored still resolves by name.
 */
export interface GroupChoice {
    /** The group name the choice was made under. */
    readonly value: string;
    /** The site's reference (`"#7"`) for that group, when the catalog stated one. */
    readonly ref?: string;
}
/** Why {@link resolveOffering} picked what it picked. */
export type OfferingReason = 'ref' | 'group' | 'first';
/** Why {@link resolvePreferredOffering} picked what it picked. */
export type PreferredOfferingReason = OfferingReason | 'preferred';
/** One resolved offering plus the rule that chose it. */
export interface OfferingMatch {
    readonly route: NearTokenRoute;
    /** `ref`/`group`: the choice itself; `tier`: its badge tier; `first`: catalog order. */
    readonly reason: OfferingReason;
}
/** One resolved offering considering both the session choice and the model preference. */
export interface PreferredOfferingMatch {
    readonly route: NearTokenRoute;
    /** `ref`/`group`: session choice; `preferred`: saved model-level ref; `first`: catalog order. */
    readonly reason: PreferredOfferingReason;
}
/** One variant choice and the rule that made it. */
export interface VariantMatch {
    readonly variant: ChatVariant;
    /** `current`: the group in use; `tier`: a group with the same badges; `first`: catalog order. */
    readonly reason: MatchReason;
}
/**
 * Spell one offering's catalog route id.
 * @param group - the group name the site publishes.
 * @param model - the bare model name.
 * @returns the `<group>::<model>` id the catalog and the session controller use.
 */
export declare function modelRouteId(group: string, model: string): string;
/**
 * Split one catalog route id back into its group and model.
 * @param id - a route id, e.g. `[低价] Grok::grok-4.6`.
 * @returns both halves, or undefined when the id carries no separator.
 */
export declare function splitRouteId(id: string): {
    readonly group: string;
    readonly model: string;
} | undefined;
/**
 * The badge texts a group name opens with.
 * @param group - a group name, e.g. `[低价][反重力] Claude`.
 * @returns the tags in order, trimmed and without their brackets.
 */
export declare function groupBadges(group: string): readonly string[];
/**
 * The group's own name, with its badge prefix removed.
 * @param group - a group name, e.g. `[低价][反重力] Claude`.
 * @returns the name the badges describe.
 */
export declare function groupName(group: string): string;
/**
 * Render one group name as the single line a picker option shows.
 *
 * The badges come first because they carry the tier, and the group's own name
 * follows because it carries the family; a group without badges reads as its
 * name alone, and one that is nothing but badges reads as those.
 * @param group - a group name, e.g. `[低价][满血] 国模`.
 * @returns the display label, e.g. `低价 · 满血 · 国模`.
 */
export declare function groupLabel(group: string): string;
/**
 * Render one group's multiplier the way the catalog states it.
 * @param ratio - the multiplier read from a route description.
 * @returns the caption (`0.4x`), or undefined when there is no ratio to show.
 */
export declare function groupRatioLabel(ratio: number | undefined): string | undefined;
/**
 * Read one group's multiplier out of a route description.
 * @param description - the catalog entry's description (`分组倍率 0.4x`).
 * @returns the multiplier, or undefined when the description states none.
 */
export declare function ratioOf(description: string | undefined): number | undefined;
/**
 * Fold one catalog route into the offering it describes.
 * @param route - one (group, model) route, in catalog order.
 * @returns the variant the panel lists and submits.
 */
export declare function variantOf(route: NearTokenRoute): ChatVariant;
/**
 * Fold the catalog into one row per model, keeping every group as a variant.
 *
 * Rows are ordered the way the site's Model Square orders them — every vendor's
 * newest generation first, its older ones after, the more capable variant of a
 * generation ahead of its siblings (see model-order.ts) — because the panel
 * lists the same catalog and a model that leads the square has to lead here too.
 * The variants inside a row keep the order the site gave them: the groups of one
 * model are never reordered.
 * @param routes - every (group, model) route, in catalog order.
 * @returns one row per distinct model name, in Model Square order.
 */
export declare function foldRoutes(routes: readonly NearTokenRoute[]): readonly ChatModel[];
/**
 * Pick the offering one model row should route to.
 *
 * The group in use wins whenever it offers the model. Otherwise the tier still
 * says which offering the human wants, so a group named after another family
 * (`[低价] DeepSeek` while the new model is offered as `[低价][备用] GPT Pro`)
 * is matched by its badge set, then by how many badges it shares — never by
 * taking the site's first entry, which is often the dearest group and reads as
 * a silent reset.
 * @param variants - every offering of one model, in catalog order.
 * @param currentGroup - the group in use, if any.
 * @returns the variant plus the rule that chose it, or undefined for no variants.
 */
export declare function bestVariant(variants: readonly ChatVariant[], currentGroup: string | undefined): VariantMatch | undefined;
/**
 * Keep the effort the human already picked when the new offering accepts it.
 *
 * The site publishes effort names in preference order and declares no default
 * of its own, so the first name is the default this falls back to.
 * @param variant - the offering the conversation would switch to.
 * @param previous - the effort in use before the switch.
 * @returns the effort to submit, or undefined for an offering without reasoning.
 */
export declare function effortFor(variant: ChatVariant | undefined, previous: string | undefined): string | undefined;
/**
 * Pick the offering one conversation's stored choice routes to.
 *
 * The reference wins because it is the identity the site keeps across a
 * rename; the name follows so a choice saved before references were stored
 * still resolves. A group that is gone — deleted, or no longer offered for this
 * model — leaves the conversation on the catalog's first offering, which is the
 * stable order the menu and the caption already state, instead of a guess at
 * what the old group's tier meant.
 * @param offerings - every offering of one model, in catalog order.
 * @param choice - the conversation's stored choice, if it made one.
 * @returns the offering and the rule that chose it, or undefined for no offerings.
 */
export declare function resolveOffering(offerings: readonly NearTokenRoute[], choice: GroupChoice | undefined): OfferingMatch | undefined;
/**
 * Resolve one model's offering from the session's choice, then the user's
 * saved model-level preferred group reference, then catalog order.
 *
 * The session choice is tried first against this model's offerings (rather
 * than merely checking whether the session stored anything), so switching an
 * existing conversation to another model whose offerings lack the old
 * session's group still picks the new model's saved preference instead of
 * dropping to the catalog's first row.
 * @param offerings - every offering of one model, in catalog order.
 * @param sessionChoice - the conversation's stored choice, if it made one.
 * @param preferredRef - the user's saved group reference (`"#3"`) for this model.
 * @returns the resolved offering and rule, or undefined for no offerings.
 */
export declare function resolvePreferredOffering(offerings: readonly NearTokenRoute[], sessionChoice: GroupChoice | undefined, preferredRef: string | undefined): PreferredOfferingMatch | undefined;
/**
 * Render one bare model name the way both pickers show it: hyphens become
 * separators and every word is capitalized, so `claude-opus-5-c` reads
 * `Claude Opus 5 C` while `gpt-5.5` keeps the vendor's own spelling.
 *
 * Ported from the browser half so one model reads the same on both surfaces;
 * the trailing `-c` stays a word because the site pairs every such model with
 * a twin that lacks it.
 * @param model - a bare model name.
 * @returns the display name.
 */
export declare function displayModelName(model: string): string;
