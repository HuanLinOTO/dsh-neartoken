/**
 * The native "models and groups" panel: the group level of the composer's model
 * seat, plus the endpoint switches, drawn by the App from a JSON view.
 *
 * The view is synchronous and reads nothing but memory. The bridge gives a view
 * function its own 3 s budget and counts a violation when it is missed
 * (routes.js viewTimeoutMs), so the one call that reaches the site — the catalog
 * — never sits on that path: the panel keeps the last catalog it read and, while
 * it has none, draws a skeleton and starts one load in the background. A settled
 * load writes the cache and asks the App to re-read the view. Everything else a
 * view needs (the selection draft, the endpoint facts) is a synchronous read.
 *
 * Taps answer the same way. A tap writes the draft and answers with no effect
 * at all; the model switch and the endpoint writes are network calls, so they
 * are started and watched, not awaited, and the redraw that a pick needs — the
 * group list follows the model — is asked for on the host's own channel a
 * moment later. A redraw may not travel in the answer: the App carries it out
 * inside the same invoke, which retires the surface generation the unanswered
 * call still belongs to, and the input then states 「未保存，请重试」 over a
 * write that landed. A refused write lands in the draft's `error` member and
 * asks for another redraw, which is where the App states it — the caller has
 * already been answered by then.
 *
 * Two tabs. The first is two pickers — a model, then one of that model's groups —
 * plus the effort level when the model declares several; they are view-v2
 * inputs, whose taps arrive as change events, and the model list grows a search
 * field once it outgrows one dropdown. The second states the three endpoint
 * addresses and carries the switches. A change event carries no user gesture, so
 * the App drops a toast returned by one (native_effects.dart effectsInWindow);
 * every refusal is therefore stated by the redrawn view rather than by a toast.
 *
 * @module
 */
import type {
  NearTokenGuardState,
  NearTokenLinkPatch,
  NearTokenLinkState,
} from '../../protocol.ts'
import type { NearTokenRoute } from '../pricing.ts'
import {
  bestVariant, displayModelName, effortFor, foldRoutes, groupRatioLabel,
  type ChatModel, type ChatVariant,
} from '../chat-select.ts'
import { modelVendor } from '../model-order.ts'
import type {
  DshGoDeps, DshGoEffect, DshGoEmit, DshGoEvent, DshGoHandler, DshGoPanelDef, DshGoScope, DshGoView,
} from './types.ts'

/** This panel's id, as the manifest and the host's redraw channel spell it. */
const PANEL_ID = 'models'

/** Most options one view-v2 select may carry; past it the list is cut and said so. */
const MAX_OPTIONS = 24

/** What one conversation's panel remembers between taps. */
interface ScopeDraft {
  /** The group whose models are listed. */
  readonly group?: string
  /** The model the conversation routes to, and the row the list marks. */
  readonly model?: string
  /** The thinking effort to submit with that model. */
  readonly effort?: string
  /** The vendor whose models are listed; the catalog is longer than one dropdown. */
  readonly vendor?: string
  /** The text narrowing the model list, while the vendor's own list is too long. */
  readonly query?: string
  /** Why the last write was refused, stated by the next view. */
  readonly error?: string
}

/** The catalog as the panel last knew it. */
interface CatalogState {
  /** Every (group, model) route of the last successful read; empty until one. */
  readonly routes: readonly NearTokenRoute[]
  /** Whether one read has ever succeeded. */
  readonly loaded: boolean
  /** Whether a read is on the wire right now. */
  readonly loading: boolean
  /** Why the last read failed, until one succeeds. */
  readonly error?: string
}

/** One resolved choice: what the list shows and what a tap would submit. */
interface Selection {
  readonly group: string
  readonly model: string
  readonly variant: ChatVariant
  readonly effort?: string
}

/**
 * Read one failed call as the text a view shows.
 * @param failure - whatever the call rejected with.
 * @returns the message, or the rejection spelled out.
 */
function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

/**
 * The new value of one bound input's change event.
 * @param event - the tap, whose value member is `{ bind, value }` for a change.
 * @returns the value the user picked, if the event was one.
 */
function changed(event: DshGoEvent): unknown {
  const payload = event.value
  if (typeof payload !== 'object' || payload === null) return undefined
  return (payload as { readonly value?: unknown }).value
}

/**
 * One form submit's field values, keyed by their bind path.
 * @param event - the tap, whose value member carries `values` for a submit.
 * @returns the values, or an empty record when the event carried none.
 */
function formValues(event: DshGoEvent): Readonly<Record<string, unknown>> {
  const payload = event.value
  if (typeof payload !== 'object' || payload === null) return {}
  const values = (payload as { readonly values?: unknown }).values
  if (typeof values !== 'object' || values === null) return {}
  return values as Record<string, unknown>
}

/**
 * Render a token count the way the site's own console does.
 * @param tokens - a declared capacity, in tokens.
 * @returns the compact caption (`200K`, `1.5M`).
 */
function tokenLabel(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(tokens)
}

/**
 * State one offering's capacity facts as the rows a keyValue shows.
 * @param variant - the offering the two pickers resolved to.
 * @returns the rows, empty when the site declared no capacity.
 */
function offeringRows(variant: ChatVariant): readonly (readonly [string, string])[] {
  const rows: (readonly [string, string])[] = []
  if (variant.contextWindow !== undefined) rows.push(['上下文', tokenLabel(variant.contextWindow)])
  if (variant.maxTokens !== undefined) rows.push(['输出上限', tokenLabel(variant.maxTokens)])
  return rows
}

/**
 * The vendors the folded catalog spans, most current first.
 *
 * A view-v2 select may carry 24 options (the App's own control limit), and the
 * site publishes more models than that, so the models are listed one vendor at a
 * time: folding the catalog by vendor is what makes every model reachable
 * instead of only the 24 newest.
 * @param models - the folded catalog, in Model Square order.
 * @returns each vendor key once, in the order its leading model appears.
 */
function vendorsOf(models: readonly ChatModel[]): readonly string[] {
  const seen = new Set<string>()
  for (const entry of models) seen.add(modelVendor(entry.model))
  return [...seen]
}

/**
 * The vendor whose models the picker lists.
 * @param vendors - every vendor the catalog spans.
 * @param draft - what this conversation last chose.
 * @param selection - the resolved choice, absent while the catalog is empty.
 * @returns the draft's vendor while the catalog still carries it, otherwise the
 * vendor of the model in use.
 */
function listedVendor(
  vendors: readonly string[], draft: ScopeDraft, selection: Selection | undefined,
): string | undefined {
  if (draft.vendor !== undefined && vendors.includes(draft.vendor)) return draft.vendor
  return selection === undefined ? undefined : modelVendor(selection.model)
}

/**
 * The models one search text matches, in Model Square order.
 *
 * The match runs against both spellings: the id the site publishes and the name
 * the dropdown shows, so 'gpt-5' and 'GPT 5' both find the same model.
 * @param models - the models of one vendor.
 * @param query - the text in the search field; empty keeps every model.
 * @returns the matching models.
 */
function matchingModels(models: readonly ChatModel[], query: string): readonly ChatModel[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return models
  return models.filter(entry => entry.model.toLowerCase().includes(needle)
    || displayModelName(entry.model).toLowerCase().includes(needle))
}

/**
 * Keep one select inside the option cap.
 *
 * The value the select holds is never cut away: the App validates a bound value
 * against the options it was given, so dropping the current one would leave the
 * field in error the moment a search narrows past it.
 * @param values - every option value, in catalog order.
 * @param current - the value the select is holding.
 * @returns the values to offer, and how many were left out.
 */
function capped(values: readonly string[], current: string): { readonly values: readonly string[]; readonly hidden: number } {
  const kept = values.slice(0, MAX_OPTIONS)
  const hidden = Math.max(0, values.length - kept.length)
  if (kept.includes(current)) return { values: kept, hidden }
  // A search may narrow past the value in use; keeping it in the list is what
  // stops the App from flagging the field it is bound to.
  if (kept.length < MAX_OPTIONS) kept.push(current)
  else kept[MAX_OPTIONS - 1] = current
  return { values: kept, hidden }
}

/**
 * Render one group option: the site's own name, badges and all, then its ratio.
 * @param group - the group name exactly as the site publishes it.
 * @param ratio - the group's multiplier, when the catalog states one.
 * @returns the option label (`[低价][满血] 国模 · 0.5x`).
 */
function groupOptionLabel(group: string, ratio: number | undefined): string {
  const caption = groupRatioLabel(ratio)
  return caption === undefined ? group : `${group} · ${caption}`
}

/**
 * Resolve what the two pickers show for one draft.
 *
 * The model is the anchor: the draft's group is kept when that model offers it,
 * and otherwise the tier decides which of the model's groups is meant (see
 * bestVariant), so moving to a model named after another family keeps the tier
 * the human was reading instead of dropping to whatever the site listed first.
 * The effort follows the model.
 * @param models - the folded catalog.
 * @param draft - what this conversation last chose.
 * @param preferredGroups - saved preferred group refs keyed by bare model id.
 * @param preferModelGroup - whether to prefer `preferredGroups[model]` over the draft's group.
 * @returns the resolved choice, or undefined for an empty catalog.
 */
function resolveSelection(
  models: readonly ChatModel[],
  draft: ScopeDraft,
  preferredGroups?: Readonly<Record<string, string>>,
  preferModelGroup = false,
): Selection | undefined {
  const anchor = models.find(entry => entry.model === draft.model) ?? models[0]
  if (anchor === undefined) return undefined
  const preferredRef = preferredGroups?.[anchor.model]
  const preferredVariant = preferModelGroup && preferredRef !== undefined && preferredRef !== ''
    ? anchor.variants.find(variant => variant.groupRef === preferredRef)
    : undefined
  const offered = draft.group !== undefined
    && anchor.variants.some(variant => variant.group === draft.group)
  const group = preferredVariant?.group
    ?? (offered
      ? draft.group
      : bestVariant(anchor.variants, draft.group)?.variant.group ?? anchor.variants[0]?.group)
  if (group === undefined) return undefined
  const variant = anchor.variants.find(candidate => candidate.group === group)
  if (variant === undefined) return undefined
  const effort = effortFor(variant, draft.effort)
  return { group, model: anchor.model, variant, ...effort === undefined ? {} : { effort } }
}

/**
 * The vendor picker: the level that keeps every model reachable.
 * @param vendors - every vendor the catalog spans, most current first.
 * @returns the select node; the value is the vendor key.
 */
function vendorPicker(vendors: readonly string[]): DshGoView {
  return {
    type: 'select',
    label: '厂商',
    bind: 'data.vendor',
    options: vendors.map(vendor => ({ label: displayModelName(vendor), value: vendor })),
    onChange: 'vendor',
  }
}

/**
 * The model picker: one row per model, named the way the web picker names it and
 * ordered the way the site's Model Square orders the same catalog.
 * @param options - the bare model names to offer, in Model Square order.
 * @returns the select node; the value is the bare name every route is built on.
 */
function modelPicker(options: readonly string[]): DshGoView {
  return {
    type: 'select',
    label: '模型',
    bind: 'data.model',
    options: options.map(model => ({ label: displayModelName(model), value: model })),
    onChange: 'model',
  }
}

/**
 * The group picker: the groups of the model the first picker holds.
 * @param options - the group names to offer, in catalog order.
 * @param ratioOfGroup - the multiplier each offered group states, by name.
 * @returns the select node; the value is the full group name, badges included.
 */
function groupPicker(
  options: readonly string[], ratioOfGroup: ReadonlyMap<string, number | undefined>,
): DshGoView {
  return {
    type: 'select',
    label: '分组',
    bind: 'data.group',
    options: options.map(group => ({ label: groupOptionLabel(group, ratioOfGroup.get(group)), value: group })),
    onChange: 'group',
  }
}

/**
 * The effort picker, offered only for a model that declares several levels.
 * @param selection - the resolved choice, whose variant names the levels.
 * @returns the picker node.
 */
function effortPicker(selection: Selection): DshGoView {
  return {
    type: 'segmented',
    label: '思考档位',
    bind: 'data.effort',
    options: selection.variant.efforts.map(effort => ({ label: effort, value: effort })),
    onChange: 'effort',
  }
}

/**
 * The model tab: pick a vendor, then one of its models, then one of that model's
 * groups, then the effort level, and state whatever a dropdown had to leave out.
 *
 * The vendor level exists because a select holds 24 options: listed flat, the
 * catalog would end at its 24 newest models and the rest would only be reachable
 * by typing. Folded by vendor, every model is a couple of taps away.
 * @param models - the folded catalog.
 * @param selection - the resolved choice, absent while the catalog is empty.
 * @param draft - the conversation's draft, for the vendor and search text it carries.
 * @param pending - whether the first read is still on the wire.
 * @param failure - why the last read failed, if it did.
 * @returns the tab's children.
 */
function modelTab(
  models: readonly ChatModel[],
  selection: Selection | undefined,
  draft: ScopeDraft,
  pending: boolean,
  failure: string | undefined,
): readonly DshGoView[] {
  if (pending) {
    return [{ type: 'callout', tone: 'info', text: '正在读取模型清单…' }]
  }
  if (failure !== undefined) {
    return [
      { type: 'callout', tone: 'bad', text: `读取模型清单失败：${failure}` },
      { type: 'actions', items: [{ label: '重新读取', action: 'reload' }] },
    ]
  }
  if (selection === undefined) {
    return [{ type: 'callout', tone: 'info', text: '站点没有返回模型清单' }]
  }
  const vendors = vendorsOf(models)
  const vendor = listedVendor(vendors, draft, selection)
  // One vendor's models, in Model Square order: the vendor level is what fits the
  // whole catalog into dropdowns that hold 24 options each.
  const scoped = vendor === undefined
    ? models
    : models.filter(entry => modelVendor(entry.model) === vendor)
  const query = draft.query ?? ''
  const matching = matchingModels(scoped, query)
  const modelOptions = capped(matching.map(entry => entry.model), selection.model)
  // The group dropdown belongs to one model: only its own offerings are listed.
  const variants = models.find(entry => entry.model === selection.model)?.variants ?? [selection.variant]
  const ratioOfGroup = new Map(variants.map(variant => [variant.group, variant.ratio]))
  const groupOptions = capped(variants.map(variant => variant.group), selection.group)
  const children: DshGoView[] = []
  // A single-vendor catalog has nothing to narrow, so the level would be a picker
  // with one option.
  if (vendors.length > 1) children.push(vendorPicker(vendors))
  // A dropdown holds 24 options, so a longer list is searched before it is cut.
  if (scoped.length > MAX_OPTIONS) {
    children.push({
      type: 'textField',
      label: '搜索模型',
      bind: 'data.query',
      placeholder: '输入模型名片段',
      onChange: 'query',
    })
  }
  children.push(modelPicker(modelOptions.values))
  children.push(groupPicker(groupOptions.values, ratioOfGroup))
  if (selection.variant.efforts.length >= 2) children.push(effortPicker(selection))
  const facts = offeringRows(selection.variant)
  if (facts.length > 0) children.push({ type: 'keyValue', items: [...facts] })
  if (modelOptions.hidden > 0) {
    children.push({
      type: 'callout',
      tone: 'info',
      text: `匹配到 ${matching.length} 个模型，只列出前 ${MAX_OPTIONS} 个，输入更精确的片段`,
    })
  }
  if (groupOptions.hidden > 0) {
    children.push({
      type: 'callout',
      tone: 'info',
      text: `共 ${variants.length} 个分组，只列出前 ${MAX_OPTIONS} 个`,
    })
  }
  // The whitelist needs a per-model multi-select the native view cannot draw,
  // so the panel points at the page that can.
  children.push({ type: 'text', tone: 'muted', text: '要筛选模型清单，到网页版设置里勾选白名单' })
  return children
}

/**
 * The endpoint tab: the three addresses, the two endpoint switches, the custom
 * address form, and the anti-degradation switch.
 * @param link - the stored endpoint facts.
 * @param error - why the last write was refused, if it was.
 * @returns the tab's children.
 */
function endpointTab(link: NearTokenLinkState, error: string | undefined): readonly DshGoView[] {
  const children: DshGoView[] = [
    {
      type: 'keyValue',
      items: [
        ['站点', link.baseURL],
        ['长连接端点', link.directBaseURL],
        ['自定义端点', link.customBaseURL === '' ? '未设置' : link.customBaseURL],
      ],
    },
    { type: 'toggle', label: '长连接端点', bind: 'data.direct', onChange: 'link-direct' },
    { type: 'toggle', label: '使用自定义端点', bind: 'data.custom', onChange: 'link-custom' },
    {
      type: 'form',
      submit: 'link-save',
      submitLabel: '保存地址',
      children: [
        {
          type: 'textField',
          label: '自定义端点',
          bind: 'data.endpoint',
          placeholder: 'https://api.example.com',
        },
      ],
    },
    { type: 'toggle', label: '防降智', bind: 'data.guard', onChange: 'guard' },
  ]
  if (error !== undefined) children.push({ type: 'callout', tone: 'warn', text: error })
  return children
}

/**
 * The data the model tab's pickers start from.
 * @param selection - the resolved choice, absent while the catalog is empty.
 * @param draft - the conversation's draft, for the vendor and search text it carries.
 * @param vendor - the vendor whose models are listed, when the catalog spans several.
 * @returns the snapshot, with a member left out when it has no value: the App
 * reads a missing bound value as an empty field, not as a fallback.
 */
function choiceValues(selection: Selection | undefined, draft: ScopeDraft, vendor: string | undefined): DshGoView {
  const values: Record<string, unknown> = { query: draft.query ?? '' }
  if (vendor !== undefined) values.vendor = vendor
  if (selection !== undefined) {
    values.model = selection.model
    values.group = selection.group
  }
  if (selection?.effort !== undefined) values.effort = selection.effort
  return values
}

/**
 * The data the endpoint tab's switches start from.
 * @param link - the stored endpoint facts, read synchronously.
 * @param guard - the stored anti-degradation switch, read synchronously.
 * @returns the snapshot of the four stored members.
 */
function endpointValues(link: NearTokenLinkState, guard: NearTokenGuardState): DshGoView {
  return {
    direct: link.direct,
    custom: link.custom,
    endpoint: link.customBaseURL,
    guard: guard.enabled,
  }
}

/**
 * Build the panel the App draws, over the dependencies the composition wired.
 * @param deps - the catalog, the model switch, and the endpoint writes.
 * @returns the panel definition: a synchronous view, one data snapshot, seven actions.
 */
export function modelsPanel(deps: DshGoDeps): DshGoPanelDef {
  /** The last choice each conversation made, keyed by `sessionId` or `root`. */
  const drafts = new Map<string, ScopeDraft>()
  /** The last catalog this panel read, and whether a read is running. */
  let catalog: CatalogState = { routes: [], loaded: false, loading: false }
  /** The read on the wire, so a second view does not start a second one. */
  let loading: Promise<void> | undefined
  /** The redraw this panel has asked for and not yet sent, if any. */
  let redrawTimer: ReturnType<typeof setTimeout> | undefined

  /**
   * @param scope - the conversation the panel belongs to.
   * @returns the key that conversation's draft is stored under.
   */
  const keyOf = (scope: DshGoScope): string => scope.sessionId ?? 'root'

  /**
   * Ask the App to re-read the view from outside an effect: a late write has no
   * tap to hang one on.
   */
  const askRedraw = (): void => { deps.refresh?.(PANEL_ID) }

  /**
   * Ask for that redraw a moment later, once this tap's answer is in.
   *
   * A tap must not carry the redraw itself. The App answers a refresh effect by
   * re-reading the view inside the same invoke, and a view read starts a new
   * generation of the surface it belongs to — the answer still on its way back
   * then looks like it belongs to a surface that no longer exists, and the input
   * states 未保存，请重试 over a write that did land. So the tap updates the draft
   * and answers with nothing, and the redraw arrives on the host's own channel
   * once that answer has been read. One pending ask is enough: a newer tap
   * supersedes the one before it.
   *
   * The snapshot goes first: a panel's view read answers with the data feed's
   * last snapshot, not with a new one, so a redraw that did not push would show
   * the new group list beside the old chosen group and the picker would read
   * 选择 over a group that is set.
   */
  const redrawView = (): void => {
    pushAll()
    if (deps.refresh === undefined) return
    if (redrawTimer !== undefined) clearTimeout(redrawTimer)
    redrawTimer = setTimeout(() => { redrawTimer = undefined; askRedraw() }, 250)
    ;(redrawTimer as unknown as { unref?: () => void }).unref?.()
  }

  /**
   * Record why a write was refused and ask for a redraw, which states it.
   * @param key - the conversation the refusal belongs to.
   * @param message - the one line to show.
   */
  const refuse = (key: string, message: string): void => {
    drafts.set(key, { ...drafts.get(key), error: message })
    redrawView()
  }

  /**
   * Read the catalog once, then tell the App to redraw.
   *
   * Callers never await this: a view and a tap both answer within their own
   * window, and the catalog reaches them through the next redraw.
   * @returns the read, shared with every caller while it is on the wire.
   */
  /**
   * Live panel subscriptions, one per open panel.
   *
   * A panel's data is pushed once when the App subscribes, which happens before
   * the first catalog read lands. The App keeps that first snapshot and falls
   * back to it for any field whose binding it holds, so the settled read has to
   * push the choice again — otherwise both dropdowns stay on their placeholder
   * even though the view already lists the models.
   */
  const sinks = new Set<{ readonly scope: DshGoScope; readonly emit: DshGoEmit }>()

  /**
   * The values this panel states right now, resolved from the caches.
   * @param scope - the conversation the panel was opened for.
   * @returns the data snapshot for the App.
   */
  const snapshotOf = (scope: DshGoScope): DshGoView => {
    const draft = drafts.get(keyOf(scope)) ?? {}
    const models = foldRoutes(catalog.routes)
    const selection = resolveSelection(models, draft, deps.preferredGroups?.(), draft.group === undefined)
    const vendors = vendorsOf(models)
    return {
      ...choiceValues(selection, draft, listedVendor(vendors, draft, selection)),
      ...endpointValues(deps.link(), deps.guard()),
    }
  }

  /** Push the current values to every open panel, after the caches changed. */
  const pushAll = (): void => {
    for (const sink of sinks) sink.emit(snapshotOf(sink.scope))
  }

  const ensureCatalog = (): Promise<void> => {
    if (loading !== undefined) return loading
    catalog = { ...catalog, loading: true }
    loading = (async () => {
      try {
        const routes = await deps.catalog()
        catalog = { routes, loaded: true, loading: false }
      } catch (error) {
        catalog = { ...catalog, loading: false, error: messageOf(error) }
      } finally {
        loading = undefined
        redrawView()
        pushAll()
      }
    })()
    return loading
  }

  /**
   * Apply one choice to a conversation and route it there.
   *
   * The switch is started, not awaited: it talks to the session controller and
   * may outlast the tap's window. A refusal lands in the draft and redraws.
   * @param scope - the conversation being switched.
   * @param patch - the part of the draft this choice changes.
   * @returns the effects to return.
   */
  const commit = (scope: DshGoScope, patch: ScopeDraft, remember = false): DshGoEffect[] => {
    const key = keyOf(scope)
    const previous = drafts.get(key)
    const modelChanged = patch.model !== undefined && patch.model !== previous?.model
    const preferModelGroup = patch.group === undefined && (previous?.group === undefined || modelChanged)
    const next = resolveSelection(
      foldRoutes(catalog.routes),
      { ...previous, ...patch },
      deps.preferredGroups?.(),
      preferModelGroup,
    )
    if (next === undefined) {
      // Nothing to route to yet: the choice is still remembered for the redraw.
      drafts.set(key, { ...previous, ...patch })
      redrawView()
      return []
    }
    drafts.set(key, {
      ...previous,
      // A refusal that this switch replaces is no longer news.
      error: undefined,
      group: next.group,
      model: next.model,
      ...next.effort === undefined ? {} : { effort: next.effort },
    })
    // The group is a routing choice the catalog no longer carries in the model
    // id, so it is stored first: a selection that landed without it would send
    // the next request through whichever offering the catalog lists first.
    void deps.saveGroup(scope.sessionId, next.model, next.group, remember)
      .then(() => deps.selectModel(scope.sessionId, {
        model: next.model,
        ...next.effort === undefined ? {} : { reasoningEffort: next.effort },
      }))
      .then(undefined, (error: unknown) => {
        refuse(key, `切换失败：${messageOf(error)}`)
      })
    redrawView()
    return []
  }

  /**
   * State a handler that throws as a line the view can show.
   *
   * The bridge answers a thrown handler with its own 500, which the App draws as
   * the same 「未保存，请重试」 a plain refusal gets; catching here keeps the
   * reason the write was refused.
   * @param run - the handler's body.
   * @returns the handler the panel registers.
   */
  const safe = (
    run: (scope: DshGoScope, event: DshGoEvent) => DshGoEffect[],
  ): DshGoHandler => (scope, event) => {
    try {
      return run(scope, event as DshGoEvent)
    } catch (error) {
      refuse(keyOf(scope), `处理失败：${messageOf(error)}`)
      return []
    }
  }

  /**
   * Write one endpoint patch through the settings page's own path.
   * @param scope - the conversation the panel belongs to.
   * @param patch - the members to store.
   * @param refusal - how a refusal opens its line, e.g. `端点设置保存失败`.
   * @returns the effects to return.
   */
  const writeLink = (scope: DshGoScope, patch: NearTokenLinkPatch, refusal: string): DshGoEffect[] => {
    const key = keyOf(scope)
    void deps.saveLink(patch).then(undefined, (error: unknown) => {
      refuse(key, `${refusal}：${messageOf(error)}`)
    })
    redrawView()
    return []
  }

  /**
   * Draw this conversation's panel from the caches alone.
   *
   * A view has a 3 s budget of its own and a miss counts as a violation, so it
   * never waits for the site: with no catalog yet it draws the skeleton and
   * starts one read, whose redraw brings the list.
   * @param scope - the conversation the panel belongs to.
   * @returns the view tree.
   */
  const render = (scope: DshGoScope): DshGoView => {
    const key = keyOf(scope)
    const draft = drafts.get(key) ?? {}
    // Both are synchronous reads of stored configuration: no round trip, so the
    // view stays a pure memory operation.
    const link = deps.link()
    const guard = deps.guard()
    const models = foldRoutes(catalog.routes)
    const selection = resolveSelection(models, draft, deps.preferredGroups?.(), draft.group === undefined)
    const pending = !catalog.loaded && catalog.error === undefined
    if (selection !== undefined && catalog.loaded) {
      // Seeding the draft here is what lets a tap re-resolve against the same
      // pair: the first open has no choice yet, and the view is where one is made.
      drafts.set(key, {
        ...draft,
        group: selection.group,
        model: selection.model,
        ...selection.effort === undefined ? {} : { effort: selection.effort },
      })
    }
    return {
      v: 2,
      type: 'stack',
      title: '模型与分组',
      children: [{
        type: 'tabs',
        items: [
          { label: '模型', children: [...modelTab(models, selection, draft, pending, catalog.error)] },
          { label: '端点', children: [...endpointTab(link, draft.error)] },
        ],
      }],
    }
  }

  return {
    // Synchronous on purpose: the bridge gives a view 3 s and counts a miss as a
    // violation, so the catalog is cached here instead of awaited here.
    view: (scope: DshGoScope) => render(scope),
    data: (scope: DshGoScope, emit: DshGoEmit): (() => void) => {
      // Everything is resolved from the caches on each call: a tap stores its
      // choice and the endpoint switches before the view is re-read, so a data
      // call that arrives first still states the new values.
      const sink = { scope, emit }
      sinks.add(sink)
      emit(snapshotOf(scope))
      // The first catalog read starts here rather than in the view: the App
      // subscribes to this feed after it fetched the view, so a refresh fired
      // mid-read would reach nobody. Started from here, the settled read's
      // refresh lands on a live subscription and redraws the list.
      if (!catalog.loaded && catalog.error === undefined) void ensureCatalog()
      return () => { sinks.delete(sink) }
    },
    actions: {
      // A vendor pick moves to that vendor's current model, which is the first
      // row of its list; picking the vendor already in use only re-lists.
      vendor: safe((scope, event) => {
        const vendor = changed(event)
        if (typeof vendor !== 'string' || vendor === '') return []
        const key = keyOf(scope)
        const target = foldRoutes(catalog.routes).find(entry => modelVendor(entry.model) === vendor)
        if (target === undefined) return []
        if (drafts.get(key)?.model === target.model) {
          drafts.set(key, { ...drafts.get(key), vendor })
          redrawView()
          return []
        }
        return commit(scope, { vendor, model: target.model })
      }),
      // A model pick keeps the tier the draft's group stood for, so the group
      // level follows the model instead of resetting to the site's first entry.
      model: safe((scope, event) => {
        const model = changed(event)
        if (typeof model !== 'string' || model === '') return []
        return commit(scope, { model })
      }),
      // A group pick only re-routes the model already shown, and updates the
      // model's preferred default for future conversations.
      group: safe((scope, event) => {
        const group = changed(event)
        if (typeof group !== 'string' || group === '') return []
        return commit(scope, { group }, true)
      }),
      effort: safe((scope, event) => {
        const effort = changed(event)
        if (typeof effort !== 'string' || effort === '') return []
        return commit(scope, { effort })
      }),
      // The search field only narrows the dropdown; the redraw rebuilds it.
      query: safe((scope, event) => {
        const query = changed(event)
        if (typeof query !== 'string') return []
        const key = keyOf(scope)
        drafts.set(key, { ...drafts.get(key), query })
        redrawView()
        return []
      }),
      reload: safe(() => {
        // The refusal stays on screen until the next read answers; that redraw
        // is what states either the list or the failure.
        catalog = { ...catalog, error: undefined }
        void ensureCatalog()
        return []
      }),
      'link-direct': safe((scope, event) => {
        const direct = changed(event)
        if (typeof direct !== 'boolean') return []
        return writeLink(scope, { direct }, '端点设置保存失败')
      }),
      'link-custom': safe((scope, event) => {
        const custom = changed(event)
        if (typeof custom !== 'boolean') return []
        return writeLink(scope, { custom }, '端点设置保存失败')
      }),
      'link-save': safe((scope, event) => {
        const endpoint = formValues(event)['data.endpoint']
        if (typeof endpoint !== 'string') return []
        // The App validates for the human's sake; the Host decides what is stored.
        return writeLink(scope, { endpoint: endpoint.trim() }, '地址保存失败')
      }),
      guard: safe((scope, event) => {
        const enabled = changed(event)
        if (typeof enabled !== 'boolean') return []
        const key = keyOf(scope)
        void deps.saveGuard(enabled).then(undefined, (error: unknown) => {
          refuse(key, `防降智设置保存失败：${messageOf(error)}`)
        })
        redrawView()
        return []
      }),
    },
  }
}
