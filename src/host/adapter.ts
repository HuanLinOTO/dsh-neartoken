/**
 * The NearToken LLM adapter: one provider route for NearToken,
 * whose model catalog is the (group, model) expansion of the pricing endpoint.
 *
 * Catalog model ids are `"<group>::<model>"`; the adapter decodes them at
 * dispatch and sends the bare model name in the request body.
 *
 * The group itself travels in the `x-neartoken-group` request header as
 * NearToken's own ASCII reference (`"#7"`), never as the group name: a name is
 * display text, and its non-latin1 characters are not a legal HTTP header
 * value.
 *
 * The wire is chosen per model (see `protocol-router.ts`): Claude goes to the
 * messages API, Gemini to generateContent, GPT to the Responses API, and the
 * rest of the catalog stays on chat completions.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { attributionHeaders, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, LlmModelInfo, LlmModelReasoningInfo, LlmResolvedModelInfo, ModelModality, ReasoningEffortId, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { NearTokenRoute } from './pricing.ts'
import {
  contextWindowOf, defaultReasoningLevel, inputModalitiesOf, maxTokensOf, reasoningLevels,
} from './model-caps.ts'
import { displayModelName, foldRoutes, groupLabel, groupRatioLabel, resolvePreferredOffering } from './chat-select.ts'
import type { GroupChoice } from './chat-select.ts'
import type { NearTokenSessionPreferences } from './session-preference.ts'
import { effortLabel, modelDescription } from './model-labels.ts'

/** The site declares audio input for some models; the harness vocabulary is merge-extensible. */
declare module '@deepseek-ai/dsh-llm/types' {
  interface ModelModalityMap {
    audio: 'audio'
  }
}
import type { ModalitySources, ReasoningSources } from './model-caps.ts'
import { translateGuidance } from './anti-degrade.ts'
import { isGemini4, isGptModel, isServiceTier, serviceTierFields } from '../protocol.ts'
import { RESPONSES_STATELESS, wireFor } from './protocol-router.ts'
import { decodeRoute } from './route-id.ts'
import { postJson } from './request-body.ts'
import { transportFailure } from './wire-error.ts'
import type { ReceivedCall, SessionBilling } from './session-billing.ts'
import { tapUsage } from './usage-tap.ts'
import { inlineImages } from './wire-images.ts'
import type { ImageRequestPolicy } from './wire-images.ts'
import type { ImageSource } from './wire-images.ts'
import type { PrivacyService } from './privacy/service.ts'
import { resolveLineageChoice, sessionKeyOf, sessionLineageOf } from './session-key.ts'
import type { ParentSessionLookup } from './session-key.ts'
import { selectedRoutes } from './whitelist.ts'

// Re-exported for callers that decode a catalog id without holding an adapter.
export { decodeRoute } from './route-id.ts'

/** One request to post: where it goes, what it carries, and how it is signed. */
interface Post {
  readonly url: string
  readonly headers: Record<string, string>
  readonly payload: string
  readonly signal: AbortSignal | undefined
}

/**
 * Post one encoded body and report a transport failure as one.
 * @param post - the request to send.
 * @returns the streaming response, whatever its status.
 */
async function send(post: Post): Promise<Response> {
  try {
    return await postJson(fetch, post.url, {
      headers: post.headers,
      json: post.payload,
      signal: post.signal,
    })
  } catch (error) {
    // A caller cancellation is not a transport failure; surface it unchanged.
    if (post.signal?.aborted) throw error
    throw transportFailure(error)
  }
}

/** Display name of the single provider route this adapter owns. */
export const NEARTOKEN_PROVIDER_NAME = 'NearToken'

/** What an operator may state about one bare model name in the plugin configuration. */
export interface NearTokenModelOverride {
  /** Context capacity in tokens, overriding what the site declares. */
  readonly contextWindow?: number
  /** Output ceiling in tokens; the only source that puts `max_tokens` on the wire. */
  readonly maxTokens?: number
  /** Selectable reasoning levels, for a model whose levels the site does not declare. */
  readonly reasoning?: readonly string[]
  /** Input modalities; the harness only permits an image request to a model that declares `image`. */
  readonly input?: readonly string[]
}

/**
 * The configured or declared modalities as the harness vocabulary.
 * @param sources - the site's statement and the operator's configuration.
 * @returns only the modalities this harness version understands.
 */
function modalitiesOf(sources: ModalitySources): readonly ModelModality[] {
  return inputModalitiesOf(sources)
    .filter((modality): modality is ModelModality => modality === 'text' || modality === 'image' || modality === 'audio')
}

/**
 * The reasoning offering for one model, or nothing.
 *
 * Configured levels win; otherwise they are the ones the site declares. A model
 * neither source describes is advertised without any, rather than with levels it
 * may not have.
 * @param sources - the site's statement and the operator's configuration.
 * @returns the reasoning metadata, or undefined for a model without levels.
 */
function reasoningOf(sources: ReasoningSources): LlmModelReasoningInfo | undefined {
  const levels = reasoningLevels(sources)
  if (levels === undefined) return undefined
  return {
    efforts: levels.map(level => ({
      id: brandString<ReasoningEffortId>(level),
      // The selector reads in the App's language; the id stays the site's level
      // name, which is what the request body carries.
      name: effortLabel(level),
    })),
    defaultEffort: brandString<ReasoningEffortId>(defaultReasoningLevel(levels)),
  }
}

/** External facts the adapter reads at call time. */
export interface NearTokenDeps {
  /** The expanded (group, model) routes, loaded and cached by the host entry. */
  routes: () => Promise<readonly NearTokenRoute[]>
  /**
   * The model names the user keeps visible; empty advertises the whole catalog.
   * Dispatch ignores it: a session already on a now-hidden model still routes.
   */
  enabled: () => readonly string[]
  /** Resolves the bearer key; throws MISSING_CREDENTIAL when absent. */
  apiKey: () => Promise<string>
  /** Site root without a trailing slash. */
  baseURL: () => string
  /**
   * The capacity every model without a better answer reports. A harness model
   * without a context window loses automatic compaction, so this is never
   * undefined.
   */
  defaultContextWindow: () => number
  /** The operator's configuration for one bare model name, when they wrote any. */
  modelOverride: (model: string) => NearTokenModelOverride | undefined
  /** The attachment service, which owns the bytes behind a message's images. */
  attachments: () => ImageSource | undefined
  /** The bounds every request image is re-encoded to before it is sent. */
  imagePolicy: () => ImageRequestPolicy
  /** Whether the anti-degradation switch is on; a Gemini-4 body is then rewritten in Chinese. */
  antiDegrade: () => boolean
  /** Optional per-session billing ledger. */
  billing?: () => SessionBilling | undefined
  /**
   * The privacy feature, when this composition has one: it masks the private
   * spans of a request body before the body leaves, and puts the values back in
   * the answer. Undefined leaves every request exactly as it was written.
   */
  privacy: () => PrivacyService | undefined
  /**
   * The group each conversation routes through, when this composition keeps
   * them. Undefined routes every conversation through the catalog's own first
   * offering, which is what a fresh profile wants anyway.
   */
  groups?: () => NearTokenSessionPreferences | undefined
  /**
   * Saved preferred group reference (`"#3"`) keyed by bare model id, used when
   * the session (and its ancestors) has no matching choice for that model.
   */
  preferredGroups?: () => Readonly<Record<string, string>> | undefined
  /**
   * The service tier each GPT conversation asks for, when this composition
   * keeps them. Undefined sends no `service_tier` at all, which is what the
   * site reads as its own default.
   */
  serviceTiers?: () => NearTokenSessionPreferences | undefined
  /**
   * Look up a subagent session's direct parent id so group and service-tier
   * preferences follow the parent conversation when the child set none.
   */
  parentSession?: ParentSessionLookup
}


/** The NearToken provider adapter. */
export class NearTokenAdapter extends LlmAdapter {
  /**
   * @param deps - routing, credential, and endpoint facts from the host entry.
   */
  constructor(private readonly deps: NearTokenDeps) {
    super()
  }

  /**
   * @param provider - the route this adapter registered (`neartoken`).
   * @returns detached display metadata.
   */
  override providerInfo(provider: string): { id: string; name: string } {
    return { id: provider, name: NEARTOKEN_PROVIDER_NAME }
  }

  /**
   * Advertise the visible (group, model) routes as the provider catalog.
   *
   * The name is the picker's capitalized spelling plus the provider suffix,
   * and the order is model-major: every group's take on one model sits together,
   * which is how a human picks one.
   * @param provider - the route this adapter registered.
   * @returns one model entry per advertised model, sorted by model then group.
   */
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    // One row per model. A model's groups are routing choices this adapter
    // resolves per conversation (see session-preference.ts), not part of the
    // model's identity, so listing the same model once per group would offer
    // the human rows that differ only in how they bill.
    const routes = selectedRoutes(await this.deps.routes(), this.deps.enabled())
    const byRouteId = new Map(routes.map(route => [route.id, route]))
    return foldRoutes(routes).flatMap((row) => {
      // The site's own first offering stands for the model: the name and the
      // caption must not move between two catalog reads, and the site orders a
      // model's groups by its own preference.
      const variant = row.variants[0]
      const route = variant === undefined ? undefined : byRouteId.get(variant.routeId)
      if (variant === undefined || route === undefined) return []
      const caption = [groupLabel(variant.group), groupRatioLabel(variant.ratio)]
        .filter((part): part is string => part !== undefined)
      const override = this.deps.modelOverride(row.model)
      return [{
        provider,
        id: row.model,
        name: `${displayModelName(row.model)} @ ${NEARTOKEN_PROVIDER_NAME}`,
        ...caption.length === 0 ? {} : { description: caption.join(' · ') },
        inputModalities: modalitiesOf({
          ...route.input === undefined ? {} : { reported: route.input },
          ...override?.input === undefined ? {} : { declared: override.input },
        }),
      }]
    })
  }

  /**
   * Resolve one exact route's metadata from the same generation as dispatch.
   * @param provider - the route this adapter registered.
   * @param model - the catalog id passed to `GenerateOptions.model`.
   * @returns route identity plus the model's capacity and reasoning levels.
   */
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    // The same filter as the catalog: a hidden model has no metadata here either.
    const routes = selectedRoutes(await this.deps.routes(), this.deps.enabled())
    // The catalog lists bare model names, so a model's facts come from the
    // offering that stands for it. An id that still names a group (one a
    // session stored before the catalog folded) keeps that offering's facts.
    const { model: bare, group: inline } = decodeRoute(model)
    const offerings = routes.filter(entry => entry.model === bare)
    const route = (inline === undefined ? undefined : offerings.find(entry => entry.group === inline))
      ?? offerings[0]
    const override = this.deps.modelOverride(bare)
    const reasoning = reasoningOf({
      ...route?.reasoning === undefined ? {} : { reported: route.reasoning },
      ...override?.reasoning === undefined ? {} : { declared: override.reasoning },
    })
    const contextWindow = contextWindowOf({
      ...override?.contextWindow === undefined ? {} : { override: override.contextWindow },
      ...route?.contextWindow === undefined ? {} : { reported: route.contextWindow },
      fallback: this.deps.defaultContextWindow(),
    })
    const maxTokens = maxTokensOf(route?.maxTokens, override?.maxTokens)
    const facts = {
      context: { contextWindow },
      inputModalities: modalitiesOf({
        ...route?.input === undefined ? {} : { reported: route.input },
        ...override?.input === undefined ? {} : { declared: override.input },
      }),
      ...maxTokens === undefined ? {} : { defaultMaxTokens: maxTokens },
      ...reasoning === undefined ? {} : { reasoning },
    }
    if (route === undefined) {
      // An unlisted id (or one from a stale catalog) still routes: the harness
      // contract keeps this query advisory.
      return { provider, id: model, name: bare, ...facts }
    }
    return {
      provider,
      // The id echoes the caller's, not the offering's: the catalog ids a
      // session stores are bare names, and echoing a group would break the
      // match every client compares a selection against.
      id: model,
      name: bare,
      description: modelDescription(route),
      ...facts,
    }
  }

  /**
   * Stream one model call through the wire its model speaks: Claude's messages
   * API, Gemini's generateContent, the Responses API for GPT, and chat
   * completions for everything else.
   * @param options - the fully-assembled request; the abort signal is honored.
   * @returns the parsed chunk stream.
   */
  override async *stream(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    const key = await this.deps.apiKey()
    const { model, group: inlineGroup } = decodeRoute(options.model)
    // The group travels as the site's own ASCII reference, never as the group
    // name: a name is display text, and its non-latin1 characters are not a
    // legal HTTP header value.
    //
    // Which group this request reaches: an id that still names one (a session
    // stored before the catalog folded) wins, then the conversation's own
    // choice, then the offering `listModels` stood the model up with, so a
    // request never lands somewhere the caption did not describe.
    const routes = await this.deps.routes()
    // The session travels as a header too, so a sticky-session rule can pin the
    // conversation to one upstream channel.
    const sessionId = sessionKeyOf(options)
    // Subagent sessions keep their own id for channel affinity, while inheriting
    // routing preferences (group, service tier) from the nearest ancestor that
    // chose one.
    const lineage = sessionLineageOf(sessionId, this.deps.parentSession)
    const preferences = this.deps.groups?.()
    await preferences?.ensureLoaded()
    // An id that still names a group outranks the stored choice; otherwise the
    // choice carries both the name the human saw and the site's reference, so a
    // group the site renamed keeps routing where it was put (see chat-select).
    const choice: GroupChoice | undefined = inlineGroup === undefined
      ? resolveLineageChoice(lineage, id => preferences?.peekChoice(id))
      : { value: inlineGroup }
    // The service tier is a per-conversation choice too, and only the GPT family
    // carries one. The default tier adds no field, so a conversation that never
    // chose one sends exactly the body this adapter always sent.
    const tierStore = this.deps.serviceTiers?.()
    await tierStore?.ensureLoaded()
    const storedTier = resolveLineageChoice(lineage, id => tierStore?.peek(id))
    const tierFields = isGptModel(model) && isServiceTier(storedTier) ? serviceTierFields(storedTier) : {}
    // The offering this request routes to: an inline group id, then the
    // conversation's own choice, then the user's saved model-level preferred
    // ref, and finally the catalog's first offering — the same order the menu
    // states.
    const preferredRef = inlineGroup === undefined ? this.deps.preferredGroups?.()?.[model] : undefined
    const route = resolvePreferredOffering(
      routes.filter(entry => entry.model === model),
      choice,
      preferredRef,
    )?.route
    const groupRef = route?.groupRef
    // What the site declared for this route wins over the model's family name,
    // and a route it declared stateful continues the turn it stored.
    const wire = wireFor(model, route)
    // Images are inlined before the body is built: a wire that cannot see them
    // must not quietly send text only, which is exactly what a dropped
    // screenshot looks like to the model on the other end. The store re-encodes
    // each one within the configured bounds first, so a large screenshot does not
    // travel at its file size.
    const images = await inlineImages(
      this.deps.attachments(), options.messages, options.signal, this.deps.imagePolicy(),
    )
    // The switch is read per request, so a save on the settings page reaches the
    // very next call. The derivation secret is resolved once, before the first
    // body is built, because a placeholder must never change between turns.
    const privacy = this.deps.privacy()
    const active = privacy?.enabled() === true ? privacy : undefined
    if (active !== undefined) await active.ready()
    const wireBody = active === undefined
      ? wire.serialize(options, model, images)
      : active.maskBody(wire.serialize(options, model, images), sessionId).body
    const body: Record<string, unknown> = { ...wireBody, ...tierFields }
    // The anti-degradation switch retells the harness's English file-reference
    // guidance in Chinese, which only the Gemini-4 generation needs. It runs on
    // the serialized body rather than on the object graph: the tools' parameter
    // schemas arrive frozen, so rewriting a member there throws. Every member
    // carrying that paragraph (system instruction, conversation, tool
    // descriptions) is covered by the one substring swap.
    const serialized = JSON.stringify(body)
    const payload = this.deps.antiDegrade() && isGemini4(model) ? translateGuidance(serialized) : serialized
    // The whole tool set rides on every call, so postJson packs the body when
    // it is big enough to pay for itself, and re-sends it in the clear if the
    // gateway rejects the encoding (see request-body.ts).
    let attempt = wire
    let response = await send({
      url: wire.url(this.deps.baseURL(), model),
      headers: {
        ...attributionHeaders(),
        ...wire.headers(key, groupRef, sessionId),
      },
      payload,
      signal: options.signal,
    })
    if (!response.ok && body.previous_response_id !== undefined) {
      // A stateful request names a turn the site stored. An upstream that holds
      // no such turn refuses it — another channel served it, it expired, or the
      // model never stored one — and the same conversation is always acceptable
      // as a full history, so one refusal falls back to the stateless form.
      await response.body?.cancel().catch(() => {})
      attempt = RESPONSES_STATELESS
      response = await send({
        url: attempt.url(this.deps.baseURL(), model),
        headers: {
          ...attributionHeaders(),
          ...attempt.headers(key, groupRef, sessionId),
        },
        // The stateless body states the whole conversation itself. The
        // anti-degradation swap is not applied here: it rewrites only a Gemini
        // body, and only the Responses wire reaches this fallback.
        payload: JSON.stringify({
          ...(active === undefined
            ? attempt.serialize(options, model, images)
            : active.maskBody(attempt.serialize(options, model, images), sessionId).body),
          ...tierFields,
        }),
        signal: options.signal,
      })
    }
    const billing = this.deps.billing?.()
    let settle: ReceivedCall | undefined
    if (response.ok && sessionId !== undefined && billing !== undefined) {
      settle = await billing.received(sessionId, model, response.headers, key)
    }
    // The site ends a streamed answer to this plugin with what it cost; reading
    // it here settles the row without a second call to the site.
    const answer = settle !== undefined ? tapUsage(response, settle.usage) : response
    try {
      // The conversation travels with the stream because a wire that records
      // where its stored chain began needs the history that produced the turn.
      // A masked request is answered in placeholders, so the same pass that
      // masked it puts the values back before the agent ever reads a chunk.
      const chunks = attempt.parse(answer, options.signal, options.messages)
      yield* (active === undefined ? chunks : active.restore(chunks))
    } catch (error) {
      // A body read that dies after a healthy start is the transport's own
      // failure (undici reports the dropped socket as a bare
      // `TypeError: terminated`); the wires classify only the refusals they read
      // themselves. Left raw, it reaches the agent loop unclassified, where no
      // retry policy matches it and the client can only render the turn as an
      // "UNKNOWN" failure instead of waiting the connection out.
      if (error instanceof LlmError || options.signal?.aborted === true) throw error
      throw transportFailure(error)
    } finally {
      settle?.()
    }
  }
}
