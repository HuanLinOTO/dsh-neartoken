/**
 * The shapes the dsh-go bridge exchanges with a plugin (dsh-go docs/plugins and
 * docs/design/native-plugins-protocol.md). The bridge validates every field
 * itself, so these stay structural: a view is plain JSON, an effect is a plain
 * object, and nothing here is executable on the App side.
 */
import type { BeginAuthorizationOutcome, NearTokenGuardState, NearTokenLinkPatch, NearTokenLinkState, NearTokenStatus, NearTokenUsageRange, NearTokenUsageState } from '../../protocol.ts';
import type { NearTokenRoute } from '../pricing.ts';
/** Where a view or a tap happens: the conversation, or nothing for a root panel. */
export interface DshGoScope {
    readonly sessionId?: string;
    readonly turnId?: string;
    readonly messageId?: string;
    readonly callId?: string;
}
/** What the App can draw and in which language, handed to a view function. */
export interface DshGoCaps {
    readonly protocol: number;
    readonly app?: string;
    readonly locale: string;
    readonly surfaces?: readonly string[];
    readonly components?: readonly string[];
}
/** What a data function is told about the App it feeds. */
export interface DshGoDataCaps {
    readonly protocol: number;
    readonly locale: string;
}
/** One JSON view node tree. */
export type DshGoView = Record<string, unknown>;
/** One effect a handler returns. */
export type DshGoEffect = Record<string, unknown>;
/** What a tap carries back. */
export interface DshGoEvent {
    readonly surface: string;
    readonly id: string;
    readonly action?: string;
    readonly value?: unknown;
    readonly locale: string;
}
/** One tap handler: returns effects, or a deferred result, or nothing. */
export type DshGoHandler = (scope: DshGoScope, event: DshGoEvent) => unknown;
/** Emits one complete data snapshot; the bridge diffs it. */
export type DshGoEmit = (data: unknown) => void;
/** A panel the App draws from a JSON view plus pushed data. */
export interface DshGoPanelDef {
    /** The view, or a function of the scope and the App's capabilities. */
    readonly view: DshGoView | ((scope: DshGoScope, caps: DshGoCaps) => DshGoView);
    /** Push data; the returned function cancels the subscription. */
    readonly data?: (scope: DshGoScope, emit: DshGoEmit, caps: DshGoDataCaps) => (() => void) | void;
    /** Tap handlers, one per action id used by the view. */
    readonly actions?: Record<string, DshGoHandler>;
}
/** The `ctx.dshGo` service, as this plugin uses it. */
export interface DshGoService {
    readonly v: number;
    panel(id: string, def: DshGoPanelDef): () => void;
    strip(id: string, def: (scope: DshGoScope, emit: DshGoEmit, caps: DshGoDataCaps) => (() => void) | void): () => void;
    on(id: string, handler: DshGoHandler): () => void;
    refresh(id: string, scope?: DshGoScope): void;
}
/**
 * What the native panels may use. Everything here except `refresh` is wired by
 * `apply`; `refresh` is supplied by {@link registerDshGo} from the live service,
 * because only a panel can tell the App that its structure changed.
 */
export interface DshGoDeps {
    /** Sign-in state, the wallet and the usage reads. */
    readonly account: {
        status(): Promise<NearTokenStatus>;
        begin(affiliateCode?: string): Promise<BeginAuthorizationOutcome>;
        cancel(): Promise<void>;
        signOut(): Promise<void>;
        refreshWallet(): Promise<void>;
        usage(range: NearTokenUsageRange): Promise<NearTokenUsageState>;
    };
    /** Every (group, model) offering, in catalog order. */
    catalog(): Promise<readonly NearTokenRoute[]>;
    /** The endpoint switches: the settings page's own write path. */
    link(): NearTokenLinkState;
    saveLink(patch: NearTokenLinkPatch): Promise<void>;
    /** The Gemini-4 anti-degradation switch. */
    guard(): NearTokenGuardState;
    saveGuard(enabled: boolean): Promise<void>;
    /** Saved preferred group reference (`"#3"`) keyed by bare model id. */
    preferredGroups?(): Readonly<Record<string, string>>;
    /**
     * Remember this conversation's group for one model. The catalog lists a
     * model once, so which group it reaches is a per-conversation choice that
     * has to be stored beside the selection rather than inside the model id.
     * @param sessionId - the conversation; a scope without one keeps no choice.
     * @param model - the bare model name.
     * @param group - the group to route through from now on.
     * @param remember - whether to also persist this group's ref as the model's preferred default.
     */
    saveGroup(sessionId: string | undefined, model: string, group: string, remember?: boolean): Promise<void>;
    /** Switch this conversation's model, through the session controller. */
    selectModel(sessionId: string | undefined, selection: {
        model: string;
        reasoningEffort?: string;
    }): Promise<void>;
    /** Ask the App to re-read one panel's view after its phase changed. */
    refresh?: (panelId: string) => void;
}
