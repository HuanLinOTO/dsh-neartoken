import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store';
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type { NearTokenGroupState, NearTokenGuardState, NearTokenLinkPatch, NearTokenLinkState, NearTokenServiceTierState, ServiceTier } from '../protocol.ts';
/** The keyed pane these entries open; it also marks the row's own `data-model-menu-pane`. */
export declare const GROUP_PANE_KEY = "neartoken-group";
/** The keyed pane the service-tier row opens. */
export declare const SERVICE_TIER_PANE_KEY = "neartoken-service-tier";
/** What both entries read and write. */
export interface GroupLevelFace {
    /**
     * Read one conversation's group for one model, with every group it offers.
     * @param sessionId - the conversation the menu belongs to.
     * @param model - the bare model name in use.
     * @returns the level the pane draws.
     */
    read: (sessionId: string, model: string) => Promise<NearTokenGroupState>;
    /**
     * Store one conversation's group choice.
     * @param sessionId - the conversation the choice belongs to.
     * @param model - the bare model name.
     * @param group - the group to route through from now on.
     */
    save: (sessionId: string, model: string, group: string) => Promise<void>;
    /** The per-session model directory the shipped seat already reads. */
    directory: (sessionId: string) => SnapshotStore<ModelDirectoryState>;
    /**
     * Re-point a selection the pre-fold catalog stored, whose id still names a
     * group (`<group>::<model>`). The catalog lists bare names now, so such an
     * id matches no row and the shipped seat would read it as "pick a model".
     * The group it named is remembered first, so the conversation keeps routing
     * where the user put it.
     * @param sessionId - the conversation holding the stale selection.
     * @param provider - the provider the selection names.
     * @param legacyId - the stored id, still carrying its group.
     * @returns whether the selection was re-pointed.
     */
    adopt: (sessionId: string, provider: string, legacyId: string) => Promise<boolean>;
    /** Read the long-connection switch, the custom endpoint, and their origins. */
    readLink: () => Promise<NearTokenLinkState>;
    /**
     * Store the endpoint fields a switch moved; an absent field keeps what is stored.
     * @param patch - the fields to store.
     */
    saveLink: (patch: NearTokenLinkPatch) => Promise<void>;
    /** Read the anti-degradation switch. */
    readGuard: () => Promise<NearTokenGuardState>;
    /**
     * Store the anti-degradation switch.
     * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
     */
    saveGuard: (enabled: boolean) => Promise<void>;
    /**
     * Read one conversation's service tier for one GPT model.
     * @param sessionId - the conversation the menu belongs to.
     * @param model - the bare model name in use.
     * @returns the level the pane draws.
     */
    readTier: (sessionId: string, model: string) => Promise<NearTokenServiceTierState>;
    /**
     * Store one conversation's service tier.
     * @param sessionId - the conversation the choice belongs to.
     * @param model - the bare model name.
     * @param tier - the tier to ask the site for from now on.
     */
    saveTier: (sessionId: string, model: string, tier: ServiceTier) => Promise<void>;
}
/**
 * The rows this plugin adds to the shipped model menu's root pane: the group
 * level, and the switches that describe this provider's endpoint.
 *
 * The group row states which of the model's groups the conversation routes
 * through and opens the pane below; it stays visible for a model with a single
 * group (disabled), because a reader looking for the level must not have to
 * guess whether it is missing or merely unambiguous.
 *
 * The three switches belong to this plugin's own provider and describe the
 * Host, so they are read once per menu open rather than carried in the catalog.
 * @param face - the level's own access to the Host.
 * @returns the entry component the slot registers.
 */
export declare function makeGroupMenuEntry(face: GroupLevelFace): ({ locked, openPane, sessionId, t, }: PropsRuntime<"conversation.input.model.options"> & PropsLocale<"modelGroups">) => import("react").JSX.Element | null;
/**
 * The detail pane listing every group the model in use offers.
 *
 * A choice is a routing write, not a model selection: the model stays where it
 * is, so this pane never touches the session's stored selection and cannot
 * collide with a selection already on the wire.
 * @param face - the level's own access to the Host.
 * @returns the entry component the keyed pane slot registers.
 */
export declare function makeGroupPane(face: GroupLevelFace): ({ locked, dismiss, reportFailure, sessionId, t, }: PropsRuntime<"conversation.input.model.pane"> & PropsLocale<"modelGroups">) => import("react").JSX.Element;
/**
 * The detail pane listing the service tiers one GPT model may ask for.
 *
 * A choice is a per-conversation routing fact like the group, not a model
 * selection: the model stays where it is, so this pane never touches the
 * session's stored selection.
 * @param face - the level's own access to the Host.
 * @returns the entry component the keyed pane slot registers.
 */
export declare function makeServiceTierPane(face: GroupLevelFace): ({ locked, dismiss, reportFailure, sessionId, t, }: PropsRuntime<"conversation.input.model.pane"> & PropsLocale<"modelGroups">) => import("react").JSX.Element;
