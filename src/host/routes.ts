/**
 * The settings page's HTTP carrier: four same-origin endpoints the `NearToken`
 * section calls, because a plugin cannot extend the application's Remote
 * namespaces and the browser cannot reach the site directly (CORS).
 *
 * Every route asks the composition's `connection` service for a rejection
 * first — the same Host/Origin fence the application's own routes use — so no
 * other page can start an authorization in the user's name.
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  AUTHORIZE_PATH, BILLING_PATH, CANCEL_PATH, GROUP_PATH, GUARD_PATH, IMAGES_PATH, LINK_PATH, LOGOUT_PATH, MODELS_PATH, OPEN_PATH,
  PRIVACY_PATH,
  REFRESH_PATH, SERVICE_TIER_PATH, SPOTLIGHT_PATH, SPOTLIGHT_PROBE_PATH, SPOTLIGHT_TRACE_PATH, STATUS_PATH,
  TOPUP_PATH, USAGE_PATH, isEndpointAddress, isServiceTier, isSpotlightThinking,
  isUsageRange, normalizeSpotlightThinking,
} from '../protocol.ts'
import { NearTokenTopupError, type NearTokenTopupInfo, type NearTokenTopupOrder } from './topup.ts'
import { normalizeAffiliateCode } from '../affiliate.ts'
import type {
  BillingQuery, BillingState,
  NearTokenGroupPatch, NearTokenGroupState, NearTokenGuardState, NearTokenImagesState, NearTokenLinkPatch,
  NearTokenLinkState, NearTokenModelMeta, NearTokenServiceTierPatch, NearTokenServiceTierState,
  NearTokenModelsState, NearTokenPrivacyPatch, NearTokenPrivacyState, NearTokenSpotlightPatch,
  NearTokenSpotlightProbeResult, NearTokenSpotlightState, NearTokenUsageRange, NearTokenUsageState,
  SpotlightDiagnostics, SpotlightTrace, SpotlightTraceSummary,
} from '../protocol.ts'
import type { NearTokenAccount } from './account.ts'
import type { JsonObject } from './new-api.ts'
import { parseEnabled, parseMeta } from './whitelist.ts'

/** Bodies here are at most one short object; anything larger is hostile. */
const MAX_BODY_BYTES = 8 * 1024

/** A whitelist body names up to a few thousand models, so it gets its own bound. */
const MAX_WHITELIST_BODY_BYTES = 64 * 1024

/** A privacy body carries two short word lists, so it is bounded a little above them. */
const MAX_PRIVACY_BODY_BYTES = 32 * 1024

/** How many entries one masking word list may hold. */
const MAX_PRIVACY_VALUES = 200

/** What the routes need from the plugin. */
export interface NearTokenRouteDeps {
  /** The account the authorization and the stored key live on. */
  account: NearTokenAccount
  /** Runs after the stored key was removed, so the provider route can unmount. */
  onDisconnect: () => void
  /**
   * Open one address in the user's own browser.
   * @param address - the pending confirmation page.
   */
  openInBrowser: (address: string) => Promise<void>
  /** The site's catalog beside the stored whitelist. */
  models: () => Promise<NearTokenModelsState>
  /**
   * Persist a whitelist, and the meta overrides when the save names them.
   * @param enabled - model names to keep visible; an empty list restores the whole catalog.
   * @param meta - the complete per-model overrides; absent keeps the stored ones.
   */
  saveModels: (enabled: readonly string[], meta: Readonly<Record<string, NearTokenModelMeta>> | undefined) => Promise<void>
  /**
   * One window of the account's usage, read with the stored key.
   * @param range - the window to read.
   */
  usage: (range: NearTokenUsageRange) => Promise<NearTokenUsageState>
  /** The site's top-up offer, read with the stored key. */
  topupInfo: () => Promise<NearTokenTopupInfo>
  /** Start one top-up order; the caller opens the returned checkout link. */
  createTopup: (amount: number, paymentMethod: string) => Promise<NearTokenTopupOrder>
  /** Site root, for turning the site-relative checkout link absolute. */
  baseURL: () => string
  /** The long-connection switch, the custom endpoint, and the origins they choose between. */
  link: () => NearTokenLinkState
  /**
   * Persist the endpoints the page moved. A field the patch leaves out keeps
   * what is stored, so one switch never rewrites the other's value.
   * @param patch - the fields to store.
   */
  saveLink: (patch: NearTokenLinkPatch) => Promise<void>
  /**
   * The masking switch, its rule buckets, and what one conversation sent masked.
   * @param sessionId - the conversation the page is showing, when it has one.
   */
  privacy: (sessionId: string | undefined) => NearTokenPrivacyState
  /**
   * Persist the masking switch and the buckets it runs; an absent field keeps its
   * stored value, so one switch never rewrites the word lists beside it.
   * @param patch - the fields to store.
   */
  savePrivacy: (patch: NearTokenPrivacyPatch) => Promise<void>
  /** The anti-degradation switch. */
  guard: () => NearTokenGuardState
  /**
   * Persist the anti-degradation switch.
   * @param enabled - whether a Gemini-4 request body is rewritten in Chinese.
   */
  saveGuard: (enabled: boolean) => Promise<void>
  /**
   * The group one conversation routes through, together with every group the
   * model offers: the model menu draws its whole group level from this answer.
   * @param session - the conversation the menu belongs to.
   * @param model - the bare model name the level was read for.
   */
  group: (session: string, model: string) => Promise<NearTokenGroupState>
  /**
   * Persist one conversation's group choice.
   * @param patch - the conversation, the model, and the group to route through.
   * @returns the refusal message, or nothing once the choice was stored.
   */
  saveGroup: (patch: NearTokenGroupPatch) => Promise<{ readonly message: string } | undefined>
  /**
   * The service tier one conversation asks the site for on a GPT model.
   * @param session - the conversation the menu belongs to.
   * @param model - the bare model name the level was read for.
   */
  serviceTier: (session: string, model: string) => Promise<NearTokenServiceTierState>
  /**
   * Persist one conversation's service tier.
   * @param patch - the conversation, the model, and the tier to ask for.
   * @returns the refusal message, or nothing once the choice was stored.
   */
  saveServiceTier: (patch: NearTokenServiceTierPatch) => Promise<{ readonly message: string } | undefined>
  /** The picture models beside the stored image-generation setting. */
  images: () => Promise<NearTokenImagesState>
  /**
   * Persist the image-generation setting.
   * @param body - the raw request body, validated against the current catalog.
   * @returns a refusal message, or nothing once the setting was stored.
   */
  saveImages: (body: unknown) => Promise<{ readonly message: string } | undefined>
  /** Optional Spotlight settings and trace handlers. */
  spotlight?: () => Promise<NearTokenSpotlightState>
  saveSpotlight?: (patch: NearTokenSpotlightPatch) => Promise<void>
  probeSpotlight?: (model?: string, group?: string) => Promise<NearTokenSpotlightProbeResult>
  spotlightTrace?: (callId: string) => SpotlightTrace | undefined
  spotlightRecentTraces?: (sessionId?: string, afterSeq?: number) => {
    readonly version: number
    readonly incremental?: boolean
    readonly traces: readonly SpotlightTraceSummary[]
    readonly diag: SpotlightDiagnostics
  }
  spotlightTraceVersion?: (sessionId?: string) => number
  /** Per-session billing ledger reader for the composer dock. */
  billing?: (query: BillingQuery) => Promise<BillingState>
}

/** The facts a trust check reads off one request. */
interface TrustRequest {
  readonly headers: IncomingMessage['headers']
}

/** Trust surface consumed here; the browser-side connection package owns the full type. */
interface RouteConnection {
  /**
   * Admit the request against its credential and live Peer. The current
   * contract: a Host that has this decides both the fence and the principal.
   * @param request - the request under test.
   * @returns the admitted Peer, the refusal status, or undefined when the
   *   service has not decided.
   */
  admit?(request: TrustRequest): { readonly peer: unknown } | { readonly rejection: 401 | 403 | 409 } | undefined
  /**
   * The older contract: only the Host/Origin fence, no Peer. Kept so a Host
   * that predates {@link RouteConnection.admit} still refuses hostile callers
   * instead of serving them.
   * @param request - the request under test.
   * @returns the refusal status, or undefined when the request may proceed.
   */
  requestRejection?(request: TrustRequest): 401 | 403 | undefined
}

/**
 * @param ctx - a context that carries `webServer`.
 * @param deps - the account and the disconnect callback.
 */
export function registerNearTokenRoutes(ctx: Context, deps: NearTokenRouteDeps): void {
  // 0.2.3-alpha.3 splits connection's credential check into the
  // `connection.authentication` sub-service, and cordis resolves a member read
  // against the inject declaration of the context that read the service. A
  // Host carrying it therefore answers `admit` only when the caller reads
  // through a context declaring that sub-service, so the fence is re-read
  // through this scope once it appears and falls back with its scope; a Host
  // without the sub-service keeps serving `admit` from the route scope.
  let trust = ctx
  ctx.inject(['connection:authentication'], (scope: Context) => {
    trust = scope
    scope.effect(() => () => { if (trust === scope) trust = ctx })
  })

  /**
   * Mount one settings-page route, publishing a handler failure as JSON.
   *
   * A Host that receives a thrown handler has nowhere to put the reason: it logs
   * a warning and answers 400 with an empty body, so the page can report nothing
   * but a status code and the reader never learns what broke. Every route here
   * therefore reports its own failure — the whole stack, cause chain included.
   * @param path - the exact path the page calls.
   * @param handler - the route's own work.
   */
  const mount = (path: string, handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>): void => {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path,
      // 0.2.3 defaults a route to 'required', but the settings page is the only
      // caller and a future default flip must not expose the account routes.
      auth: 'required',
      handler: async (req, res) => {
        try {
          await handler(req, res)
        } catch (error: unknown) {
          // A composition may mount no logger; publishing the failure must not
          // become a second failure of its own.
          ctx.logger?.warn?.(`neartoken: ${path} failed`, error)
          sendFailure(res, error)
        }
      },
    }), `neartoken: ${path}`)
  }

  mount(STATUS_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, 'GET')
      return
    }
    sendJson(res, 200, await deps.account.status())
  })

  // The page asking for the card's money facts to be re-read now. The answer is
  // the same state the status route serves, so one round trip updates the card.
  mount(REFRESH_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST')
      return
    }
    req.resume()
    await deps.account.refreshWallet()
    sendJson(res, 200, await deps.account.status())
  })

  // The usage overview: one window of spending and tokens, read with the stored
  // key. A site without the endpoint, or one out of reach, still answers 200
  // with a reason the page prints — an empty chart would read as "no usage",
  // which is a different fact from "nothing to read".
  mount(USAGE_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, 'GET')
      return
    }
    const range = queryParam(req, 'range') ?? 'day'
    if (!isUsageRange(range)) {
      sendJson(res, 400, { code: 'bad-request', message: 'range 必须是 day / week / month' })
      return
    }
    sendJson(res, 200, await deps.usage(range))
  })

  // The start of an authorization. The optional body carries the invite code a
  // referring page left on the browser window: a hint the site's own sign-up
  // pages read off the confirmation address, not a credential, and never a
  // reason to refuse the start — a caller posting no body is authorized too.
  mount(AUTHORIZE_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST')
      return
    }
    if (!jsonBody(req)) {
      req.resume()
      sendJson(res, 200, await deps.account.begin())
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    sendJson(res, 200, await deps.account.begin(normalizeAffiliateCode(body.affCode)))
  })

  // The confirmation page belongs in the user's own browser: a page-opened
  // window stays inside the desktop shell, so the Host hands the address to the
  // platform launcher instead. The address is the Host's own pending one — the
  // page cannot ask this route to open an arbitrary URL.
  mount(OPEN_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST')
      return
    }
    req.resume()
    const { pending } = await deps.account.status()
    if (pending === undefined) {
      sendJson(res, 409, { code: 'no-authorization', message: '没有正在进行的授权' })
      return
    }
    await deps.openInBrowser(pending.verificationUriComplete)
    sendJson(res, 200, { ok: true })
  })

  mount(CANCEL_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST')
      return
    }
    await deps.account.cancel()
    sendJson(res, 200, { ok: true })
  })

  mount(LOGOUT_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST')
      return
    }
    await deps.account.signOut()
    deps.onDisconnect()
    sendJson(res, 200, { ok: true })
  })

  // One path, two verbs: the page reads the catalog and the stored whitelist
  // together, and saves a new list back.
  mount(MODELS_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      sendJson(res, 200, await deps.models())
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_WHITELIST_BODY_BYTES)
    if (body === undefined) return
    const enabled = parseEnabled(body.enabled)
    if (enabled === undefined) {
      sendJson(res, 400, { code: 'bad-request', message: 'enabled 必须是模型名数组' })
      return
    }
    // Absent keeps the stored overrides: the whitelist autosaves without
    // them, and such a save must not erase what the meta editor wrote.
    let meta: Record<string, NearTokenModelMeta> | undefined
    if (body.meta !== undefined) {
      meta = parseMeta(body.meta)
      if (meta === undefined) {
        sendJson(res, 400, { code: 'bad-request', message: 'meta 必须是每模型的 { contextWindow?, maxTokens?, input? }' })
        return
      }
    }
    // A save the settings service refuses is this page's failure to report, not
    // a request to retry silently: the whitelist did NOT move. The mount reports
    // it, so the page keeps the list it had.
    await deps.saveModels(enabled, meta)
    sendJson(res, 200, { ok: true })
  })

  // The image-generation setting: which picture models the generate_image tool
  // may call, and the group each one bills to.
  mount(IMAGES_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      sendJson(res, 200, await deps.images())
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_WHITELIST_BODY_BYTES)
    if (body === undefined) return
    const refusal = await deps.saveImages(body)
    if (refusal !== undefined) {
      sendJson(res, 400, { code: 'bad-request', message: refusal.message })
      return
    }
    sendJson(res, 200, { ok: true })
  })

  // The masking switch: what a request carries instead of the private values in
  // it, and what this conversation has sent masked so far. The counts are what
  // makes the feature visible at all — a session that masked nothing and a
  // session whose request never left have to look different.
  mount(PRIVACY_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      sendJson(res, 200, deps.privacy(queryParam(req, 'session')))
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_PRIVACY_BODY_BYTES)
    if (body === undefined) return
    const patch = parsePrivacyPatch(body)
    if (typeof patch === 'string') {
      sendJson(res, 400, { code: 'bad-request', message: patch })
      return
    }
    await deps.savePrivacy(patch)
    sendJson(res, 200, { ok: true })
  })

  // The origins the model picker and the settings page choose between: the
  // long-connection switch, and the custom address that overrides both. The
  // dashboard routes here never follow either — only the model-facing `/v1`
  // family does.
  mount(LINK_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      sendJson(res, 200, deps.link())
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    const patch = parseLinkPatch(body)
    if (typeof patch === 'string') {
      sendJson(res, 400, { code: 'bad-request', message: patch })
      return
    }
    // A refused write leaves the stored switch where it was; the picker puts its
    // toggle back and reports the message the mount answers.
    await deps.saveLink(patch)
    sendJson(res, 200, { ok: true })
  })

  // The anti-degradation switch the model seat offers while a Gemini-4 model is
  // selected: on means that model's request body carries the harness's
  // file-reference guidance in Chinese.
  mount(GUARD_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      sendJson(res, 200, deps.guard())
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    if (typeof body.enabled !== 'boolean') {
      sendJson(res, 400, { code: 'bad-request', message: 'enabled 必须是布尔值' })
      return
    }
    // A refused write leaves the stored switch where it was; the picker puts its
    // toggle back and reports the message the mount answers.
    await deps.saveGuard(body.enabled)
    sendJson(res, 200, { ok: true })
  })

  // The group one conversation routes through. A model's groups are routing
  // choices, not identities: the catalog lists the model once, and this level
  // says which offering that one row reaches. The GET carries every group the
  // model offers, so the menu draws its whole level from one round trip.
  mount(GROUP_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      const session = queryParam(req, 'session') ?? ''
      const model = queryParam(req, 'model') ?? ''
      if (session === '' || model === '') {
        sendJson(res, 400, { code: 'bad-request', message: 'session 和 model 都必须给出' })
        return
      }
      sendJson(res, 200, await deps.group(session, model))
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    const session = typeof body.session === 'string' ? body.session : ''
    const model = typeof body.model === 'string' ? body.model : ''
    const group = typeof body.group === 'string' ? body.group : ''
    if (session === '' || model === '' || group === '') {
      sendJson(res, 400, { code: 'bad-request', message: 'session、model 和 group 都必须是非空字符串' })
      return
    }
    if (body.remember !== undefined && typeof body.remember !== 'boolean') {
      sendJson(res, 400, { code: 'bad-request', message: 'remember 必须是布尔值' })
      return
    }
    // A refused choice leaves the stored preference where it was; the menu puts
    // its selection back and reports the message the mount answers.
    const refusal = await deps.saveGroup({
      session,
      model,
      group,
      ...body.remember === undefined ? {} : { remember: body.remember },
    })
    if (refusal !== undefined) {
      sendJson(res, 409, { code: 'group-refused', message: refusal.message })
      return
    }
    sendJson(res, 200, { ok: true })
  })

  // The service tier one conversation asks the site for on a GPT model. The
  // default tier is the ABSENCE of the field, so the GET states the choice and
  // the menu draws its whole level from that one answer.
  mount(SERVICE_TIER_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      const session = queryParam(req, 'session') ?? ''
      const model = queryParam(req, 'model') ?? ''
      if (session === '' || model === '') {
        sendJson(res, 400, { code: 'bad-request', message: 'session 和 model 都必须给出' })
        return
      }
      sendJson(res, 200, await deps.serviceTier(session, model))
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    const session = typeof body.session === 'string' ? body.session : ''
    const model = typeof body.model === 'string' ? body.model : ''
    if (session === '' || model === '') {
      sendJson(res, 400, { code: 'bad-request', message: 'session 和 model 都必须是非空字符串' })
      return
    }
    if (!isServiceTier(body.tier)) {
      sendJson(res, 400, { code: 'bad-request', message: 'tier 只能是 default、fast 或 ultrafast' })
      return
    }
    // A refused choice leaves the stored preference where it was; the menu
    // puts its selection back and reports the message the mount answers.
    const refusal = await deps.saveServiceTier({ session, model, tier: body.tier })
    if (refusal !== undefined) {
      sendJson(res, 409, { code: 'tier-refused', message: refusal.message })
      return
    }
    sendJson(res, 200, { ok: true })
  })

  // Top-up: GET reads what the site sells, POST starts one order and hands the
  // checkout page to the platform launcher. The page never builds the gateway
  // form itself — the site does, on a signed link — so nothing here can be
  // pointed at a gateway the site did not sign for.
  mount(TOPUP_PATH, async (req, res) => {
    if (rejected(trust, req, res)) return
    if (req.method === 'GET') {
      try {
        sendJson(res, 200, await deps.topupInfo())
      } catch (error: unknown) {
        sendJson(res, 409, refusalOf(error))
      }
      return
    }
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'GET, POST')
      return
    }
    const body = await readJsonObject(req, res, MAX_BODY_BYTES)
    if (body === undefined) return
    const amount = typeof body.amount === 'number' ? body.amount : undefined
    const paymentMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod : undefined
    if (amount === undefined || paymentMethod === undefined) {
      sendJson(res, 400, { code: 'bad-request', message: 'amount 与 paymentMethod 为必填' })
      return
    }
    let order: NearTokenTopupOrder
    try {
      order = await deps.createTopup(amount, paymentMethod)
    } catch (error: unknown) {
      // A refusal the user can act on (reconnect) is not a server fault.
      sendJson(res, 409, refusalOf(error))
      return
    }
    await deps.openInBrowser(deps.baseURL().replace(/\/$/, '') + order.payUrl)
    sendJson(res, 200, { ok: true, tradeNo: order.tradeNo })
  })

  if (deps.billing !== undefined) {
    const readBilling = deps.billing
    mount(BILLING_PATH, async (req, res) => {
      if (rejected(trust, req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const body = await readJsonObject(req, res, MAX_BODY_BYTES)
      if (body === undefined) return
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
      const model = typeof body.model === 'string' ? body.model : ''
      if (sessionId === undefined) {
        sendJson(res, 400, { code: 'bad-request', message: 'sessionId is required' })
        return
      }
      // Older clients send 'open' to mean "show the details"; it is the same
      // read now that only the visible rows are ever asked of the site.
      const billing = body.billing === 'open' || body.billing === 'update' ? 'update' : undefined
      const range = typeof body.visible === 'object' && body.visible !== null
        ? body.visible as Record<string, unknown>
        : undefined
      const visible = typeof range?.from === 'number' && typeof range.to === 'number'
        && Number.isFinite(range.from) && Number.isFinite(range.to)
        ? { from: range.from, to: range.to }
        : undefined
      sendJson(res, 200, await readBilling({ sessionId, model, billing, ...(visible !== undefined ? { visible } : {}) }))
    })
  }

  if (deps.spotlight !== undefined && deps.saveSpotlight !== undefined) {
    const getSpotlight = deps.spotlight
    const setSpotlight = deps.saveSpotlight
    mount(SPOTLIGHT_PATH, async (req, res) => {
      if (rejected(trust, req, res)) return
      if (req.method === 'GET') {
        sendJson(res, 200, await getSpotlight())
        return
      }
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'GET, POST')
        return
      }
      const body = await readJsonObject(req, res, MAX_BODY_BYTES)
      if (body === undefined) return
      const parsed = parseSpotlightPatch(body)
      if (typeof parsed === 'string') {
        sendJson(res, 400, { code: 'bad-request', message: parsed })
        return
      }
      await setSpotlight(parsed)
      sendJson(res, 200, await getSpotlight())
    })
  }

  if (deps.probeSpotlight !== undefined) {
    const probe = deps.probeSpotlight
    mount(SPOTLIGHT_PROBE_PATH, async (req, res) => {
      if (rejected(trust, req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const body = await readJsonObject(req, res, MAX_BODY_BYTES)
      if (body === undefined) return
      const model = typeof body.model === 'string' ? body.model : undefined
      const group = typeof body.group === 'string' ? body.group : undefined
      sendJson(res, 200, await probe(model, group))
    })
  }

  if (deps.spotlightTrace !== undefined) {
    const readTrace = deps.spotlightTrace
    const readRecent = deps.spotlightRecentTraces
    const readVersion = deps.spotlightTraceVersion
    mount(SPOTLIGHT_TRACE_PATH, async (req, res) => {
      if (rejected(trust, req, res)) return
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res, 'GET')
        return
      }
      const callId = queryParam(req, 'callId')
      if (callId !== undefined) {
        const trace = readTrace(callId)
        if (trace === undefined) {
          sendJson(res, 404, { code: 'not-found', message: 'no spotlight trace for this callId' })
          return
        }
        sendJson(res, 200, trace)
        return
      }
      const sessionId = queryParam(req, 'sessionId')
      const sinceRaw = queryParam(req, 'version')
      const afterSeqRaw = queryParam(req, 'afterSeq')
      const currentVersion = readVersion?.(sessionId) ?? 0
      if (sinceRaw !== undefined && Number.parseInt(sinceRaw, 10) === currentVersion) {
        sendJson(res, 200, { version: currentVersion, unchanged: true })
        return
      }
      const parsedAfterSeq = afterSeqRaw === undefined ? undefined : Number.parseInt(afterSeqRaw, 10)
      const afterSeq = parsedAfterSeq !== undefined && Number.isFinite(parsedAfterSeq) ? parsedAfterSeq : undefined
      const snapshot = readRecent?.(sessionId, afterSeq) ?? {
        version: currentVersion,
        incremental: false,
        traces: [],
        diag: { seenCalls: 0 },
      }
      sendJson(res, 200, {
        version: snapshot.version,
        ...snapshot.incremental ? { incremental: true } : {},
        traces: snapshot.traces,
        diag: snapshot.diag,
      })
    })
  }
}

/**
 * Turn a top-up failure into the body the page acts on.
 * @param error - whatever the account threw.
 * @returns the status-free refusal body.
 */
function refusalOf(error: unknown): { readonly code: string; readonly message: string } {
  const reason = error instanceof NearTokenTopupError ? error.reason : 'refused'
  return {
    code: reason === 'not-dsh' ? 'not-dsh' : reason,
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Read the endpoint fields out of one untrusted link body.
 *
 * Only the three fields the page may move are read, and each is checked here so
 * an unusable address is refused before it reaches the stored setting.
 * @param body - the parsed request body.
 * @returns the patch to store, or the refusal to answer.
 */
function parseLinkPatch(body: JsonObject): NearTokenLinkPatch | string {
  const { direct, custom, endpoint, customSwitch } = body
  if (direct === undefined && custom === undefined && endpoint === undefined && customSwitch === undefined) {
    return '请求里没有要保存的字段'
  }
  if (direct !== undefined && typeof direct !== 'boolean') return 'direct 必须是布尔值'
  if (custom !== undefined && typeof custom !== 'boolean') return 'custom 必须是布尔值'
  if (customSwitch !== undefined && typeof customSwitch !== 'boolean') return 'customSwitch 必须是布尔值'
  if (endpoint !== undefined) {
    if (typeof endpoint !== 'string') return 'endpoint 必须是字符串'
    if (!isEndpointAddress(endpoint)) return '自定义端点必须是 http(s) 地址'
  }
  return {
    ...typeof direct === 'boolean' ? { direct } : {},
    ...typeof custom === 'boolean' ? { custom } : {},
    ...typeof endpoint === 'string' ? { endpoint: endpoint.trim() } : {},
    ...typeof customSwitch === 'boolean' ? { customSwitch } : {},
  }
}

/**
 * Whether a request declares a JSON body, i.e. whether there is anything to read.
 * @param req - the request under test.
 * @returns true when the body is declared as JSON.
 */
function jsonBody(req: IncomingMessage): boolean {
  return text(String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()) === 'application/json'
}

/**
 * Answer an untrusted or unauthenticated request.
 * @param ctx - the context the fence reads `connection` through. It must
 *   declare `connection.authentication` when the Host provides that
 *   sub-service, because cordis resolves `admit`'s own member read against
 *   this context's inject declaration.
 * @param req - the request under test.
 * @param res - the response to refuse on.
 * @returns true when the request was refused and the response is complete.
 */
function rejected(ctx: Context, req: IncomingMessage, res: ServerResponse): boolean {
  const connection = ctx.get('connection') as RouteConnection | undefined
  // `admit` answers both questions at once — is this caller trusted, and whose
  // Peer does it speak for — so it is the one asked first. A Host that predates
  // it only fences the origin; asking that instead keeps the page refused to
  // hostile callers rather than open to them.
  const admission = connection?.admit?.(req)
  if (admission !== undefined) {
    if ('peer' in admission) return false
    res.statusCode = admission.rejection
    res.end()
    return true
  }
  const rejection = connection?.requestRejection?.(req)
  if (rejection === undefined) return false
  res.statusCode = rejection
  res.end()
  return true
}

/** How deep a cause chain is followed before it stops explaining anything. */
const CAUSE_DEPTH = 5

/**
 * Render one thrown value as the complete diagnostic the page shows.
 *
 * The stack, then every `cause` beneath it: a route failure used to reach the
 * reader as a bare status code, and a shortened sentence would reach them as a
 * sentence that does not say where it came from.
 * @param error - whatever the handler threw.
 * @returns the text to publish.
 */
function describeFailure(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < CAUSE_DEPTH && current !== undefined; depth += 1) {
    if (!(current instanceof Error)) {
      parts.push(thrownText(current))
      break
    }
    parts.push(current.stack ?? `${current.name}: ${current.message}`)
    current = current.cause
  }
  return parts.join('\n\ncaused by: ')
}

/**
 * Render a thrown value that is not an `Error` as text.
 * @param value - whatever was thrown.
 * @returns its own text, its JSON form, or its string form.
 */
function thrownText(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch (_error) {
    return String(value)
  }
}

/**
 * Answer a handler's thrown value with the full diagnostic.
 *
 * A response already on the wire cannot carry it, so the socket is closed
 * instead — the one case where the page learns nothing new. Everything else is
 * a 500 whose message the page prints verbatim.
 * @param res - the response to answer on.
 * @param error - whatever the handler threw.
 */
function sendFailure(res: ServerResponse, error: unknown): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  sendJson(res, 500, { code: 'internal', message: describeFailure(error) })
}

/** JSON response (no-store: every answer here is a live fact). */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** 405 with the route's supported methods. */
function sendMethodNotAllowed(res: ServerResponse, allow: string): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

/**
 * Collect a bounded JSON object request body.
 * @param req - the request to read.
 * @param res - the response to answer on when the body is unusable.
 * @param limit - largest accepted body, in bytes.
 * @returns the parsed object, or undefined once a refusal was sent.
 */
export async function readJsonObject(
  req: IncomingMessage, res: ServerResponse, limit: number = MAX_BODY_BYTES,
): Promise<JsonObject | undefined> {
  const essence = text(String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase())
  if (essence !== 'application/json') {
    sendJson(res, 415, { code: 'unsupported-media-type', message: 'content-type 必须是 application/json' })
    return undefined
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > limit) {
      // Drain the remainder so the refusal is a readable response.
      req.resume()
      sendJson(res, 413, { code: 'payload-too-large', message: '请求体过大' })
      return undefined
    }
    chunks.push(chunk)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (_error) {
    // A body that is not JSON is the caller's mistake and gets one refusal.
    sendJson(res, 400, { code: 'bad-request', message: '请求体不是合法 JSON' })
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    sendJson(res, 400, { code: 'bad-request', message: '请求体必须是 JSON 对象' })
    return undefined
  }
  return parsed as JsonObject
}

/**
 * Read one query parameter off a request.
 * @param req - the request to read.
 * @param name - the parameter name.
 * @returns the value, or undefined when the request carries none.
 */
function queryParam(req: IncomingMessage, name: string): string | undefined {
  // The registered path is exact, so whatever follows the '?' is this route's
  // own query string; nothing else needs parsing.
  const url = req.url ?? ''
  const mark = url.indexOf('?')
  const search = mark === -1 ? '' : url.slice(mark + 1)
  const value = new URLSearchParams(search).get(name)
  return value === null ? undefined : text(value)
}

/** One non-empty string member, or undefined. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Validate one privacy patch off the wire.
 *
 * A field the body leaves out stays absent, and the Host keeps its stored value:
 * turning masking on must not clear the word lists that were already there.
 * @param body - the decoded request body.
 * @returns the accepted fields, or the reason the body cannot be stored.
 */
function parsePrivacyPatch(body: JsonObject): NearTokenPrivacyPatch | string {
  const patch: {
    enabled?: boolean
    secrets?: boolean
    personal?: boolean
    paths?: boolean
    words?: string[]
    allow?: string[]
  } = {}
  for (const field of ['enabled', 'secrets', 'personal', 'paths'] as const) {
    const value = body[field]
    if (value === undefined) continue
    if (typeof value !== 'boolean') return `${field} 必须是 true 或 false`
    patch[field] = value
  }
  for (const field of ['words', 'allow'] as const) {
    const value = body[field]
    if (value === undefined) continue
    if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
      return `${field} 必须是字符串数组`
    }
    patch[field] = (value as string[])
      .map(entry => entry.trim())
      .filter(entry => entry !== '')
      .slice(0, MAX_PRIVACY_VALUES)
  }
  return patch
}

function parseSpotlightPatch(body: JsonObject): NearTokenSpotlightPatch | string {
  const patch: {
    enabled?: boolean
    showVisualization?: boolean
    model?: string
    group?: string
    thinking?: 'low' | 'med' | 'high' | 'max'
    budgetChars?: number
    minChars?: number
    timeoutMs?: number
    threshold?: number
  } = {}
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return 'enabled 必须是 true 或 false'
    patch.enabled = body.enabled
  }
  if (body.showVisualization !== undefined) {
    if (typeof body.showVisualization !== 'boolean') return 'showVisualization 必须是 true 或 false'
    patch.showVisualization = body.showVisualization
  }
  if (body.model !== undefined) {
    if (typeof body.model !== 'string') return 'model 必须是字符串'
    patch.model = body.model.trim()
  }
  if (body.group !== undefined) {
    if (typeof body.group !== 'string') return 'group 必须是字符串'
    patch.group = body.group.trim()
  }
  if (body.thinking !== undefined) {
    const normalized = normalizeSpotlightThinking(body.thinking)
    if (normalized === undefined) return 'thinking 必须是 low / med / high / max'
    patch.thinking = normalized
  }
  if (body.budgetChars !== undefined) {
    if (typeof body.budgetChars !== 'number' || !Number.isFinite(body.budgetChars) || body.budgetChars < 400 || body.budgetChars > 20_000) {
      return 'budgetChars 必须是 400 到 20000 之间的整数'
    }
    patch.budgetChars = Math.trunc(body.budgetChars)
  }
  if (body.threshold !== undefined) {
    if (typeof body.threshold !== 'number' || !Number.isFinite(body.threshold) || body.threshold < 0 || body.threshold > 1) {
      return 'threshold 必须是 0 到 1 之间的数字'
    }
    patch.threshold = body.threshold
  }
  if (body.minChars !== undefined) {
    if (typeof body.minChars !== 'number' || !Number.isFinite(body.minChars) || body.minChars < 0) {
      return 'minChars 必须是非负整数'
    }
    patch.minChars = Math.trunc(body.minChars)
  }
  if (body.timeoutMs !== undefined) {
    if (typeof body.timeoutMs !== 'number' || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 1000) {
      return 'timeoutMs 必须 >= 1000'
    }
    patch.timeoutMs = Math.trunc(body.timeoutMs)
  }
  return patch
}
