/**
 * The browser half of the settings-page carrier: same-origin calls to the Host
 * routes declared in ../protocol.ts.
 *
 * @module
 */
import {
  AUTHORIZE_PATH, BILLING_PATH, CANCEL_PATH, GROUP_PATH, GUARD_PATH, IMAGES_PATH, LINK_PATH, LOGOUT_PATH, MODELS_PATH, OPEN_PATH,
  PRIVACY_PATH, REFRESH_PATH, SERVICE_TIER_PATH, SPOTLIGHT_PATH, SPOTLIGHT_PROBE_PATH, SPOTLIGHT_TRACE_PATH,
  STATUS_PATH, TOPUP_PATH, USAGE_PATH,
} from '../protocol.ts'
import { adoptPrivacyState } from './privacy.ts'
import type {
  BeginAuthorizationOutcome, BillingQuery, BillingState, NearTokenAuthorizeRequest, NearTokenGroupPatch, NearTokenGroupState, NearTokenGuardPatch,
  NearTokenGuardState, NearTokenImagesPatch, NearTokenImagesState, NearTokenLinkPatch, NearTokenLinkState,
  NearTokenModelsPatch, NearTokenModelsState,
  NearTokenPrivacyPatch, NearTokenPrivacyState, NearTokenSpotlightPatch, NearTokenSpotlightProbeResult,
  NearTokenSpotlightState, NearTokenStatus, NearTokenTopupInfo, NearTokenUsageRange, NearTokenUsageState,
  NearTokenServiceTierPatch, NearTokenServiceTierState, SpotlightTrace, SpotlightTracesResponse,
} from '../protocol.ts'

/**
 * A top-up call the Host refused, carrying its stable code so the page can tell
 * "this key is not a device key, reconnect" from "the site said no".
 */
export class NearTokenTopupRefusal extends Error {
  /** The Host's stable refusal code, such as not-dsh. */
  readonly code: string

  /**
   * @param code - the Host's refusal code.
   * @param message - the wording to show.
   */
  constructor(code: string, message: string) {
    super(message)
    this.name = 'NearTokenTopupRefusal'
    this.code = code
  }
}

/** The HTTP carrier, injectable so the section's behavior is testable. */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

type SpotlightListener = (state: NearTokenSpotlightState) => void
const spotlightListeners = new Set<SpotlightListener>()

function notifySpotlight(state: NearTokenSpotlightState): void {
  for (const listener of spotlightListeners) listener(state)
}

/** Subscribe to live Spotlight settings updates from `api.spotlight()` / `api.saveSpotlight()`. */
export function subscribeSpotlightState(listener: SpotlightListener): () => void {
  spotlightListeners.add(listener)
  return () => { spotlightListeners.delete(listener) }
}

/** What the section calls. */
export interface NearTokenApi {
  /** Read the key state, the account card, and any authorization in progress. */
  status(): Promise<NearTokenStatus>
  /**
   * Re-read the wallet now and answer with the fresh state. The Host already
   * refreshes on its own cadence; this asks for that read early, so the card
   * shows money facts newer than the last poll.
   */
  refreshAccount(): Promise<NearTokenStatus>
  /**
   * Read one window of the account's usage: what it spent, how many tokens it
   * billed, and the per-model series the overview draws.
   * @param range - the window to read.
   */
  usage(range: NearTokenUsageRange): Promise<NearTokenUsageState>
  /**
   * Start a device authorization; the Host polls the site from then on.
   * @param affCode - invite code a referring page left on this window, forwarded
   * onto the site's confirmation address; absent when the window carries none.
   */
  begin(affCode?: string): Promise<BeginAuthorizationOutcome>
  /** Abandon the authorization in progress. */
  cancel(): Promise<void>
  /**
   * Hand the pending confirmation page to the user's own browser. The page
   * cannot do that itself: a window it opens stays inside the shell hosting it.
   */
  openBrowser(): Promise<void>
  /** Forget the stored key and revoke it on the site. */
  signOut(): Promise<void>
  /** Read the site's model catalog beside the stored whitelist. */
  models(): Promise<NearTokenModelsState>
  /**
   * Save a whitelist; an empty list shows every model again. The meta
   * overrides are stored only when named, so the whitelist's own autosave
   * leaves them alone.
   */
  saveModels(enabled: readonly string[], meta?: Readonly<Record<string, import('../protocol.ts').NearTokenModelMeta>>): Promise<void>
  /** Read the site's top-up offer, or be refused with a code the page acts on. */
  topupInfo(): Promise<NearTokenTopupInfo>
  /**
   * Start one top-up order. The Host opens the site's checkout page in the
   * user's own browser, so this call only reports success.
   */
  startTopup(amount: number, paymentMethod: string): Promise<void>
  /** Read the picture models beside the stored image-generation setting. */
  images(): Promise<NearTokenImagesState>
  /** Save the image-generation setting: the tool's switch and one group per enabled model. */
  saveImages(patch: NearTokenImagesPatch): Promise<void>
  /** Read Spotlight settings and discovered models. */
  spotlight(): Promise<NearTokenSpotlightState>
  /** Save Spotlight settings (partial update). */
  saveSpotlight(patch: NearTokenSpotlightPatch): Promise<NearTokenSpotlightState>
  /** Probe Spotlight access for the given model/group. */
  probeSpotlight(model?: string, group?: string): Promise<NearTokenSpotlightProbeResult>
  /** Fetch one recorded Spotlight score trace by tool callId. */
  spotlightTrace(callId: string): Promise<SpotlightTrace | undefined>
  /** Fetch recent recorded Spotlight summaries (oldest first, newest at the bottom). */
  spotlightRecentTraces(opts?: {
    readonly sessionId?: string
    readonly version?: number
    readonly afterSeq?: number
  }): Promise<SpotlightTracesResponse>
  /** Read one session's billing summary and optional call breakdown. */
  billing(query: BillingQuery): Promise<BillingState>
  /** Read the long-connection switch, the custom endpoint, and the origins they choose between. */
  link(): Promise<NearTokenLinkState>
  /**
   * Store the endpoint fields the page moved; a field left out keeps what is stored.
   * @param patch - the fields to store.
   */
  saveLink(patch: NearTokenLinkPatch): Promise<void>
  /**
   * Read one conversation's group for one model, with every group it offers.
   * @param sessionId - the conversation the model menu belongs to.
   * @param model - the bare model name in use.
   */
  group(sessionId: string, model: string): Promise<NearTokenGroupState>
  /**
   * Store one conversation's group choice.
   * @param patch - the conversation, the model, and the group to route through.
   */
  saveGroup(patch: NearTokenGroupPatch): Promise<void>
  /**
   * Read one conversation's service tier for one GPT model.
   * @param sessionId - the conversation the model menu belongs to.
   * @param model - the bare model name in use.
   */
  serviceTier(sessionId: string, model: string): Promise<NearTokenServiceTierState>
  /**
   * Store one conversation's service tier.
   * @param patch - the conversation, the model, and the tier to ask for.
   */
  saveServiceTier(patch: NearTokenServiceTierPatch): Promise<void>
  /** Read the anti-degradation switch. */
  guard(): Promise<NearTokenGuardState>
  /**
   * Store the anti-degradation switch.
   * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
   */
  saveGuard(enabled: boolean): Promise<void>
  /**
   * Read the masking switch, its rule buckets, and what one conversation sent masked.
   * @param sessionId - the conversation on screen, when the page knows one.
   */
  privacy(sessionId: string | undefined): Promise<NearTokenPrivacyState>
  /**
   * Store the masking fields the page moved; an absent field keeps its stored value.
   * @param patch - the fields to store.
   */
  savePrivacy(patch: NearTokenPrivacyPatch): Promise<void>
}



/**
 * Read one JSON answer, turning an HTTP refusal into a thrown error.
 * @param response - the pending response.
 * @returns the parsed body.
 * @throws {Error} when the route answered a non-2xx status.
 */
async function jsonOf<T>(response: Response): Promise<T> {
  if (!response.ok) throw await failureOf(response)
  return await response.json() as T
}

/**
 * Read the reason a route refused, so the page can show it.
 *
 * The Host publishes a failure's whole text in `message` — its stack and cause
 * chain included; the body's own `error` member covers a site-answered refusal.
 * A refusal carrying neither (an empty answer from the Host's fence) leaves the
 * status code as the only fact there is.
 * @param response - the refused response.
 * @returns the error to throw.
 */
async function failureOf(response: Response): Promise<Error> {
  const body = await response.json()
    .catch(() => undefined) as { readonly message?: unknown; readonly error?: unknown } | undefined
  for (const candidate of [body?.message, body?.error]) {
    if (typeof candidate === 'string' && candidate !== '') return new Error(candidate)
  }
  return new Error(`HTTP ${String(response.status)}`)
}

/**
 * Read one top-up answer, turning a coded refusal into {@link NearTokenTopupRefusal}.
 * @param response - the pending response.
 * @returns the parsed body.
 * @throws {NearTokenTopupRefusal} when the Host refused with a code.
 */
async function refusalAware<T>(response: Response): Promise<T> {
  if (response.ok) return await response.json() as T
  const refusal = await response.json()
    .catch(() => ({ code: 'refused', message: `HTTP ${String(response.status)}` })) as { code?: string; message?: string }
  throw new NearTokenTopupRefusal(
    refusal.code ?? 'refused',
    refusal.message ?? `HTTP ${String(response.status)}`,
  )
}

/**
 * Build the carrier.
 * @param fetcher - HTTP carrier; defaults to the page's own fetch.
 * @returns the section's four calls.
 */
export function createNearTokenApi(fetcher: Fetch = (input, init) => fetch(input, init)): NearTokenApi {
  /** POST one empty JSON body and read its JSON answer. */
  const post = async <T>(path: string): Promise<T> => jsonOf<T>(await fetcher(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }))
  return {
    async status() {
      return await jsonOf<NearTokenStatus>(await fetcher(STATUS_PATH, { headers: { accept: 'application/json' } }))
    },
    async refreshAccount() {
      return await post<NearTokenStatus>(REFRESH_PATH)
    },
    async usage(range) {
      return await jsonOf<NearTokenUsageState>(await fetcher(`${USAGE_PATH}?range=${range}`, {
        headers: { accept: 'application/json' },
      }))
    },
    async begin(affCode) {
      // The code is a hint, not a credential: it only ever reaches the site's
      // confirmation address, so a body of `{}` stays a valid start.
      return await jsonOf<BeginAuthorizationOutcome>(await fetcher(AUTHORIZE_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ affCode } satisfies NearTokenAuthorizeRequest),
      }))
    },
    async cancel() {
      await post<unknown>(CANCEL_PATH)
    },
    async openBrowser() {
      // No body: the Host opens the page it is already waiting on, so this route
      // can never be asked to launch an arbitrary address.
      const response = await fetcher(OPEN_PATH, { method: 'POST' })
      // The Host names why the platform launcher did not run; that reason is
      // what the reader needs, not a status code.
      if (!response.ok) throw await failureOf(response)
    },
    async signOut() {
      await post<unknown>(LOGOUT_PATH)
    },
    async models() {
      return await jsonOf<NearTokenModelsState>(await fetcher(MODELS_PATH, { headers: { accept: 'application/json' } }))
    },
    async saveModels(enabled, meta) {
      await jsonOf<unknown>(await fetcher(MODELS_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled, ...meta === undefined ? {} : { meta } } satisfies NearTokenModelsPatch),
      }))
    },
    async topupInfo() {
      const response = await fetcher(TOPUP_PATH, { headers: { accept: 'application/json' } })
      return await refusalAware<NearTokenTopupInfo>(response)
    },
    async startTopup(amount, paymentMethod) {
      const response = await fetcher(TOPUP_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount, paymentMethod }),
      })
      await refusalAware<unknown>(response)
    },
    async images() {
      return await jsonOf<NearTokenImagesState>(await fetcher(IMAGES_PATH, { headers: { accept: 'application/json' } }))
    },
    async saveImages(patch) {
      const response = await fetcher(IMAGES_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async spotlight() {
      const state = await jsonOf<NearTokenSpotlightState>(await fetcher(SPOTLIGHT_PATH, { headers: { accept: 'application/json' } }))
      notifySpotlight(state)
      return state
    },
    async saveSpotlight(patch) {
      const response = await fetcher(SPOTLIGHT_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const state = await jsonOf<NearTokenSpotlightState>(response)
      notifySpotlight(state)
      return state
    },
    async probeSpotlight(model, group) {
      const response = await fetcher(SPOTLIGHT_PROBE_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, group }),
      })
      return await jsonOf<NearTokenSpotlightProbeResult>(response)
    },
    async spotlightTrace(callId) {
      const response = await fetcher(`${SPOTLIGHT_TRACE_PATH}?callId=${encodeURIComponent(callId)}`, {
        headers: { accept: 'application/json' },
      })
      if (response.status === 404) return undefined
      return await jsonOf<SpotlightTrace>(response)
    },
    async spotlightRecentTraces(opts) {
      const params = new URLSearchParams()
      if (opts?.sessionId !== undefined && opts.sessionId !== '') params.set('sessionId', opts.sessionId)
      if (opts?.version !== undefined) params.set('version', String(opts.version))
      if (opts?.afterSeq !== undefined && opts.afterSeq > 0) params.set('afterSeq', String(opts.afterSeq))
      const qs = params.toString()
      return await jsonOf<SpotlightTracesResponse>(
        await fetcher(`${SPOTLIGHT_TRACE_PATH}${qs === '' ? '' : `?${qs}`}`, { headers: { accept: 'application/json' } }),
      )
    },
    async link() {
      return await jsonOf<NearTokenLinkState>(await fetcher(LINK_PATH, { headers: { accept: 'application/json' } }))
    },
    async saveLink(patch) {
      const response = await fetcher(LINK_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch satisfies NearTokenLinkPatch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async group(sessionId, model) {
      const query = `?session=${encodeURIComponent(sessionId)}&model=${encodeURIComponent(model)}`
      return await jsonOf<NearTokenGroupState>(await fetcher(`${GROUP_PATH}${query}`, { headers: { accept: 'application/json' } }))
    },
    async saveGroup(patch) {
      const response = await fetcher(GROUP_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch satisfies NearTokenGroupPatch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async serviceTier(sessionId, model) {
      const query = `?session=${encodeURIComponent(sessionId)}&model=${encodeURIComponent(model)}`
      return await jsonOf<NearTokenServiceTierState>(
        await fetcher(`${SERVICE_TIER_PATH}${query}`, { headers: { accept: 'application/json' } }),
      )
    },
    async saveServiceTier(patch) {
      const response = await fetcher(SERVICE_TIER_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch satisfies NearTokenServiceTierPatch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async guard() {
      return await jsonOf<NearTokenGuardState>(await fetcher(GUARD_PATH, { headers: { accept: 'application/json' } }))
    },
    async saveGuard(enabled) {
      const response = await fetcher(GUARD_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled } satisfies NearTokenGuardPatch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async privacy(sessionId) {
      const query = sessionId === undefined ? '' : `?session=${encodeURIComponent(sessionId)}`
      const state = await jsonOf<NearTokenPrivacyState>(
        await fetcher(`${PRIVACY_PATH}${query}`, { headers: { accept: 'application/json' } }),
      )
      // Every read refreshes what the text rules draw with, so one page visit
      // keeps the marks in step with the Host's own answer.
      adoptPrivacyState(state)
      return state
    },
    async savePrivacy(patch) {
      const response = await fetcher(PRIVACY_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw await failureOf(response)
    },
    async billing(query) {
      return await jsonOf<BillingState>(await fetcher(BILLING_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(query),
      }))
    },
  }
}
