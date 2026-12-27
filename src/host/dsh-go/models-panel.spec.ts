/**
 * The native models panel: the two tabs it draws, the taps it answers, and the
 * budget it has to stay inside. The App is replaced by its contract — a view is
 * what a view function returns, a tap is a handler call, and data is one emit.
 *
 * Two properties get their own tests because the bridge punishes missing them: a
 * view must answer from memory (its timeout counts as a violation), and a tap
 * must answer before the network call it starts.
 */
import { describe, expect, it } from 'vitest'
import type { NearTokenLinkPatch, NearTokenLinkState } from '../../protocol.ts'
import type { NearTokenRoute } from '../pricing.ts'
import { modelsPanel } from './models-panel.ts'
import type { DshGoCaps, DshGoDataCaps, DshGoDeps, DshGoEffect, DshGoEvent, DshGoScope, DshGoView } from './types.ts'

/** The view capabilities a panel view is handed. */
const CAPS: DshGoCaps = { protocol: 1, locale: 'zh-CN' }

/** The data capabilities a data function is handed. */
const DATA_CAPS: DshGoDataCaps = { protocol: 1, locale: 'zh-CN' }

/** Every component name a panel view may use (docs/plugins/components.md). */
const COMPONENTS = new Set([
  'stack', 'row', 'text', 'metric', 'chart', 'compare', 'steps', 'callout', 'options', 'confirm',
  'list', 'keyValue', 'progress', 'table', 'actions', 'image',
  'textField', 'number', 'stepper', 'toggle', 'slider', 'select', 'segmented', 'chips', 'date', 'time',
  'rating', 'form', 'tabs', 'collapsible', 'accordion', 'carousel', 'timeline', 'grid', 'badge', 'tag',
  'avatar', 'codeBlock', 'divider', 'spacer', 'emptyState', 'gallery',
])

/**
 * One catalog route, spelled the way the pricing adapter mints it.
 * @param group - the group name the site publishes.
 * @param model - the bare model name.
 * @param description - the ratio caption the catalog carries.
 * @param extra - further facts the site declared for this offering.
 * @returns the route.
 */
function route(
  group: string, model: string, description = '分组倍率 1x', extra: Partial<NearTokenRoute> = {},
): NearTokenRoute {
  return {
    id: `${group}::${model}`,
    name: `${model} @ ${group}`,
    description,
    group,
    model,
    ...extra,
  }
}

/**
 * The catalog the panel lists: two groups over the first model, one over the
 * second, and two families' groups over the third so a tier has somewhere to go.
 */
const CATALOG: readonly NearTokenRoute[] = [
  route('[低价] Grok', 'claude-opus-5-c', '分组倍率 0.4x', { contextWindow: 200_000, maxTokens: 64_000 }),
  route('default', 'claude-opus-5-c', '分组倍率 1x', { contextWindow: 200_000, maxTokens: 64_000 }),
  route('default', 'gpt-5.5', '分组倍率 1x', { contextWindow: 128_000, reasoning: ['low', 'high'] }),
  route('[低价][备用] GPT Pro', 'gpt-6-astra', '分组倍率 0.5x'),
  route('[官key] GPT', 'gpt-6-astra', '分组倍率 1.5x'),
]

/** The stored state the fake dependencies answer from and write to. */
interface Stored {
  direct: boolean
  baseURL: string
  directBaseURL: string
  custom: boolean
  customBaseURL: string
  customSwitch: boolean
  guard: boolean
}

/** Let the group write a tap queues run before the selection it precedes. */
function flush(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0) })
}

/** What one panel instance was asked to write. */
interface Calls {
  /** Every model switch, in order. */
  readonly selectModel: { sessionId?: string; model: string; reasoningEffort?: string }[]
  /** Every endpoint patch, in order. */
  readonly saveLink: NearTokenLinkPatch[]
  /** Every anti-degradation write, in order. */
  readonly saveGuard: boolean[]
  /** Every group choice, in order. */
  readonly saveGroup: { sessionId?: string; model: string; group: string; remember?: boolean }[]
  /** Every panel the plugin asked the App to redraw. */
  readonly refresh: string[]
}

/** What one test drives. */
interface Harness {
  readonly deps: DshGoDeps
  readonly panel: ReturnType<typeof modelsPanel>
  readonly calls: Calls
  readonly state: Stored
  /** Resolves when the plugin asks for the next redraw. */
  nextRefresh(): Promise<void>
  /** First open: draw the skeleton, let the load settle, then draw again. */
  open(scope?: DshGoScope): Promise<DshGoView>
}

/**
 * Build the dependencies a panel needs, recording every write and every redraw.
 * @param options - the catalog to answer with (or the function that answers),
 * a first read that fails, and stored settings.
 * @returns the harness.
 */
function harness(options: {
  routes?: readonly NearTokenRoute[]
  catalog?: () => Promise<readonly NearTokenRoute[]>
  failure?: Error
  link?: Partial<NearTokenLinkState>
  guard?: boolean
  preferredGroups?: Readonly<Record<string, string>>
  selectModel?: DshGoDeps['selectModel']
} = {}): Harness {
  const calls: Calls = { selectModel: [], saveLink: [], saveGuard: [], saveGroup: [], refresh: [] }
  const waiters: (() => void)[] = []
  const state: Stored = {
    direct: false,
    baseURL: 'https://neartoken.cc',
    directBaseURL: 'https://direct.neartoken.cc',
    custom: false,
    customBaseURL: '',
    customSwitch: true,
    guard: false,
    ...options.link,
    ...options.guard === undefined ? {} : { guard: options.guard },
  }
  const unused = async (): Promise<never> => { throw new Error('unused') }
  const deps: DshGoDeps = {
    account: {
      status: unused,
      begin: unused,
      cancel: unused,
      signOut: unused,
      refreshWallet: unused,
      usage: unused,
    },
    catalog: async () => {
      if (options.catalog !== undefined) return await options.catalog()
      if (options.failure !== undefined) throw options.failure
      return options.routes ?? CATALOG
    },
    link: () => ({
      direct: state.direct,
      baseURL: state.baseURL,
      directBaseURL: state.directBaseURL,
      custom: state.custom,
      customBaseURL: state.customBaseURL,
      customSwitch: state.customSwitch,
    }),
    saveLink: async (patch) => {
      calls.saveLink.push(patch)
      // The settings page refuses to point the model face at an address it has not stored.
      if (patch.custom === true && state.customBaseURL.trim() === '') {
        throw new Error('请先填写自定义端点地址')
      }
      if (patch.direct !== undefined) state.direct = patch.direct
      if (patch.custom !== undefined) state.custom = patch.custom
      if (patch.endpoint !== undefined) state.customBaseURL = patch.endpoint
      if (patch.customSwitch !== undefined) state.customSwitch = patch.customSwitch
    },
    guard: () => ({ enabled: state.guard }),
    saveGuard: async (enabled) => {
      calls.saveGuard.push(enabled)
      state.guard = enabled
    },
    saveGroup: async (sessionId, model, group, remember) => {
      calls.saveGroup.push({
        ...sessionId === undefined ? {} : { sessionId },
        model,
        group,
        ...remember === undefined ? {} : { remember },
      })
    },
    selectModel: async (sessionId, selection) => {
      calls.selectModel.push({ ...sessionId === undefined ? {} : { sessionId }, ...selection })
    },
    refresh: (panelId) => {
      calls.refresh.push(panelId)
      waiters.shift()?.()
    },
  }
  if (options.preferredGroups !== undefined) deps.preferredGroups = () => options.preferredGroups!
  if (options.selectModel !== undefined) deps.selectModel = options.selectModel
  const panel = modelsPanel(deps)
  const nextRefresh = (): Promise<void> => new Promise((resolve) => { waiters.push(resolve) })
  return {
    deps,
    panel,
    calls,
    state,
    nextRefresh,
    async open(scope: DshGoScope = {}) {
      const settled = nextRefresh()
      // The App fetches the view and subscribes to the data feed in that order;
      // the panel starts its first read from the subscription, so a test that
      // wants the loaded pickers must subscribe too.
      pushed(panel, scope)
      render(panel, scope)
      await settled
      return render(panel, scope)
    },
  }
}

/**
 * Draw one panel's view. The bridge calls a view function synchronously (an
 * async answer would be awaited, and this helper refuses to hide that).
 * @param panel - the panel definition.
 * @param scope - the conversation it is drawn for.
 * @returns the view tree.
 */
function render(panel: ReturnType<typeof modelsPanel>, scope: DshGoScope = {}): DshGoView {
  const view = panel.view
  if (typeof view !== 'function') return view
  const drawn = (view as unknown as (scope: DshGoScope, caps: DshGoCaps) => DshGoView)(scope, CAPS)
  if (typeof (drawn as unknown as { then?: unknown }).then === 'function') {
    throw new TypeError('the view answered a promise; the bridge budget leaves no room for one')
  }
  return drawn
}

/**
 * Answer with the data one panel pushes.
 * @param panel - the panel definition.
 * @param scope - the conversation it is pushed for.
 * @returns the snapshot the App would receive.
 */
function pushed(panel: ReturnType<typeof modelsPanel>, scope: DshGoScope = {}): DshGoView {
  let snapshot: DshGoView = {}
  if (panel.data === undefined) return snapshot
  panel.data(scope, (value) => { snapshot = value as DshGoView }, DATA_CAPS)
  return snapshot
}

/**
 * Tap one action of a panel. A tap answers with effects, never with a promise:
 * a handler that awaits the network would miss the tap's own window.
 * @param panel - the panel definition.
 * @param action - the action id the view names.
 * @param scope - the conversation it was tapped in.
 * @param value - the event's value member.
 * @returns the effects the handler returned.
 */
function tap(
  panel: ReturnType<typeof modelsPanel>, action: string, scope: DshGoScope = {}, value?: unknown,
): DshGoEffect[] {
  const handler = panel.actions?.[action]
  if (handler === undefined) throw new Error(`no handler for ${action}`)
  const event: DshGoEvent = {
    surface: 'panel', id: 'models', action, locale: 'zh-CN',
    ...value === undefined ? {} : { value },
  }
  const effects = handler(scope, event)
  if (typeof (effects as unknown as { then?: unknown }).then === 'function') {
    throw new TypeError('the handler answered a promise; the tap budget leaves no room for one')
  }
  return Array.isArray(effects) ? effects as DshGoEffect[] : []
}

/**
 * The tabs of one drawn view.
 * @param view - the view tree.
 * @returns the tab items, in order.
 */
function tabsOf(view: DshGoView): { label: string; children: DshGoView[] }[] {
  const tabs = (view.children as DshGoView[]).find(node => node.type === 'tabs')
  if (tabs === undefined) throw new Error('the panel draws no tabs')
  return tabs.items as { label: string; children: DshGoView[] }[]
}

/**
 * The children of one tab.
 * @param view - the view tree.
 * @param label - the tab's label.
 * @returns the tab's children, in order.
 */
function tabChildren(view: DshGoView, label: string): DshGoView[] {
  const item = tabsOf(view).find(entry => entry.label === label)
  if (item === undefined) throw new Error(`the panel draws no ${label} tab`)
  return item.children
}

/**
 * One component of a tab, by type.
 * @param children - the tab's children.
 * @param type - the component name.
 * @returns the first matching node.
 */
function nodeOf(children: readonly DshGoView[], type: string): DshGoView | undefined {
  return children.find(node => node.type === type)
}

/**
 * One picker of the model tab, by the field it is bound to.
 * @param view - the view tree.
 * @param bind - the bind path, e.g. `data.model`.
 * @returns the picker node.
 */
function pickerOf(view: DshGoView, bind: string): DshGoView | undefined {
  return tabChildren(view, '模型').find(node => node.bind === bind)
}

/**
 * The option labels of one picker.
 * @param picker - a select or segmented node.
 * @returns the labels, in option order.
 */
function labelsOf(picker: DshGoView | undefined): string[] {
  return ((picker?.options as { label: string }[] | undefined) ?? []).map(option => option.label)
}

/**
 * The option values of one picker.
 * @param picker - a select or segmented node.
 * @returns the values, in option order.
 */
function valuesOf(picker: DshGoView | undefined): string[] {
  return ((picker?.options as { value: string }[] | undefined) ?? []).map(option => option.value)
}

/**
 * Count the type-bearing nodes of one view, and its depth.
 * @param value - any value inside the view.
 * @param depth - the depth this value sits at.
 * @returns the node count and the deepest nesting of nodes.
 */
function weigh(value: unknown, depth = 0): { nodes: number; depth: number } {
  if (Array.isArray(value)) {
    return value.reduce((total, entry) => {
      const next = weigh(entry, depth)
      return { nodes: total.nodes + next.nodes, depth: Math.max(total.depth, next.depth) }
    }, { nodes: 0, depth: 0 })
  }
  if (typeof value !== 'object' || value === null) return { nodes: 0, depth: 0 }
  const record = value as Record<string, unknown>
  const own = typeof record.type === 'string' ? 1 : 0
  const inner = Object.entries(record)
    .filter(([key]) => key !== 'type')
    .reduce((total, [, entry]) => {
      const next = weigh(entry, depth + own)
      return { nodes: total.nodes + next.nodes, depth: Math.max(total.depth, next.depth) }
    }, { nodes: 0, depth: 0 })
  return { nodes: own + inner.nodes, depth: Math.max(depth + own, inner.depth) }
}

describe('modelsPanel: reading the catalog', () => {
  it('draws a skeleton and starts one read while the catalog hangs', () => {
    let reads = 0
    const hanging = new Promise<readonly NearTokenRoute[]>(() => {})
    const h = harness({ catalog: async () => { reads++; return await hanging } })
    const first = render(h.panel)
    // The read starts from the data subscription, which the App opens right after
    // it fetched the view; a second subscriber must not start another one.
    pushed(h.panel)
    const second = render(h.panel, { sessionId: 's-2' })
    pushed(h.panel, { sessionId: 's-2' })
    expect(tabChildren(first, '模型')).toEqual([{ type: 'callout', tone: 'info', text: '正在读取模型清单…' }])
    expect(tabChildren(second, '模型')).toEqual([{ type: 'callout', tone: 'info', text: '正在读取模型清单…' }])
    expect(reads).toBe(1)
    expect(h.calls.refresh).toEqual([])
  })

  it('reads the catalog once and asks for one redraw when it settles', async () => {
    let reads = 0
    const h = harness({ catalog: async () => { reads++; return CATALOG } })
    const settled = h.nextRefresh()
    pushed(h.panel)
    render(h.panel)
    pushed(h.panel, { sessionId: 's-2' })
    await settled
    expect(reads).toBe(1)
    expect(h.calls.refresh).toEqual(['models'])
    // The list leads with the newest line: gpt-6-astra, then Claude's current
    // generation, then the gpt-5.5 that is one generation behind it.
    expect(labelsOf(pickerOf(render(h.panel), 'data.model'))).toEqual(['GPT 6 Astra', 'GPT 5.5'])
  })

  it('states a failed read and offers to read again', async () => {
    const h = harness({ failure: new Error('pricing answered 500') })
    const view = await h.open()
    const children = tabChildren(view, '模型')
    expect(children[0]).toEqual({ type: 'callout', tone: 'bad', text: '读取模型清单失败：pricing answered 500' })
    expect(children[1]).toEqual({ type: 'actions', items: [{ label: '重新读取', action: 'reload' }] })
    expect(h.calls.refresh).toEqual(['models'])
    // The endpoint tab works without a catalog.
    expect(nodeOf(tabChildren(view, '端点'), 'form')).toBeDefined()
    expect(pushed(h.panel)).toEqual({ query: '', direct: false, custom: false, endpoint: '', guard: false })
  })

  it('re-reads the catalog when the reader is asked again', async () => {
    let attempts = 0
    const h = harness({
      catalog: async () => {
        attempts++
        if (attempts === 1) throw new Error('offline')
        return CATALOG
      },
    })
    const failed = await h.open()
    expect(String(nodeOf(tabChildren(failed, '模型'), 'callout')?.text)).toContain('offline')
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'reload')).toEqual([])
    await settled
    expect(attempts).toBe(2)
    expect(pickerOf(render(h.panel), 'data.model')).toBeDefined()
  })

  it('says so when the site publishes no model', async () => {
    const h = harness({ routes: [] })
    const view = await h.open()
    expect(tabChildren(view, '模型')[0]).toEqual({ type: 'callout', tone: 'info', text: '站点没有返回模型清单' })
  })
})

describe('modelsPanel: the two pickers', () => {
  it('draws the two tabs', async () => {
    const h = harness()
    expect(tabsOf(await h.open()).map(tab => tab.label)).toEqual(['模型', '端点'])
  })

  it('names every model the way the web picker does', async () => {
    const h = harness()
    const view = await h.open()
    const picker = pickerOf(view, 'data.model')
    expect(picker?.type).toBe('select')
    expect(picker?.label).toBe('模型')
    expect(picker?.onChange).toBe('model')
    // The list opens on the vendor of the model in use, and lists only its models.
    expect(valuesOf(picker)).toEqual(['gpt-6-astra', 'gpt-5.5'])
    expect(labelsOf(picker)).toEqual(['GPT 6 Astra', 'GPT 5.5'])
    expect(labelsOf(pickerOf(view, 'data.vendor'))).toEqual(['GPT', 'Claude'])
  })

  it('lists the catalog one vendor at a time, so every model stays reachable', async () => {
    const h = harness()
    const view = await h.open()
    const vendors = pickerOf(view, 'data.vendor')
    expect(vendors?.type).toBe('select')
    expect(vendors?.label).toBe('厂商')
    expect(vendors?.onChange).toBe('vendor')
    // A dropdown holds 24 options, so the level that keeps the whole catalog
    // reachable comes first; the model list then shows that vendor alone.
    expect(valuesOf(vendors)).toEqual(['gpt', 'claude'])
    expect(labelsOf(vendors)).toEqual(['GPT', 'Claude'])
    expect(valuesOf(pickerOf(view, 'data.model'))).toEqual(['gpt-6-astra', 'gpt-5.5'])
  })

  it('moves to the current model of the vendor it picked', async () => {
    const h = harness()
    await h.open()
    expect(tap(h.panel, 'vendor', {}, { bind: 'data.vendor', value: 'claude' })).toEqual([])
    // Claude's current model, routed to the tier the group in use stood for.
    // The group travels as its own write: the catalog lists a model once, so
    // the model id no longer carries it.
    await flush()
    expect(h.calls.saveGroup).toEqual([{ model: 'claude-opus-5-c', group: '[低价] Grok', remember: false }])
    expect(h.calls.selectModel).toEqual([{ model: 'claude-opus-5-c' }])
    expect(pushed(h.panel).vendor).toBe('claude')
    expect(valuesOf(pickerOf(render(h.panel), 'data.model'))).toEqual(['claude-opus-5-c'])
  })

  it('leaves the vendor level out when the catalog spans one vendor', async () => {
    const h = harness({ routes: [route('default', 'glm-5.3')] })
    expect(pickerOf(await h.open(), 'data.vendor')).toBeUndefined()
  })

  it('lists only the groups of the model in use, badges and ratio included', async () => {
    const h = harness()
    // The list opens on the newest model, which the two GPT groups offer; Claude's
    // groups belong to the other row and are not listed beside them.
    const picker = pickerOf(await h.open(), 'data.group')
    expect(picker?.type).toBe('select')
    expect(picker?.label).toBe('分组')
    expect(picker?.onChange).toBe('group')
    expect(valuesOf(picker)).toEqual(['[低价][备用] GPT Pro', '[官key] GPT'])
    expect(labelsOf(picker)).toEqual(['[低价][备用] GPT Pro · 0.5x', '[官key] GPT · 1.5x'])
  })

  it('omits the ratio caption for a group the site published none for', async () => {
    const h = harness({ routes: [route('default', 'glm-5.3', '分组倍率')] })
    expect(labelsOf(pickerOf(await h.open(), 'data.group'))).toEqual(['default'])
  })

  it('states the capacity of the offering in use', async () => {
    const h = harness()
    await h.open()
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'claude-opus-5-c' })
    const facts = nodeOf(tabChildren(render(h.panel), '模型'), 'keyValue')
    expect(facts?.items).toEqual([['上下文', '200K'], ['输出上限', '64K']])
  })

  it('offers the effort picker only for a model that declares levels', async () => {
    const h = harness()
    const quietly = tabChildren(await h.open(), '模型')
    expect(quietly.filter(node => node.bind === 'data.effort')).toEqual([])
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })
    const effort = pickerOf(render(h.panel), 'data.effort')
    expect(effort?.type).toBe('segmented')
    expect(valuesOf(effort)).toEqual(['low', 'high'])
  })

  it('points the whitelist back at the web page', async () => {
    const h = harness()
    const texts = tabChildren(await h.open(), '模型').filter(node => node.type === 'text')
    expect(texts.map(node => node.text)).toContain('要筛选模型清单，到网页版设置里勾选白名单')
  })
})

describe('modelsPanel: a catalog longer than one dropdown', () => {
  /** Thirty models in one group: more rows than a select may carry. */
  const many = Array.from({ length: 30 }, (_unused, index) => route('default', `model-${String(index).padStart(2, '0')}`))

  it('adds a search field and says how many models it had to leave out', async () => {
    const h = harness({ routes: many })
    const view = await h.open()
    const search = pickerOf(view, 'data.query')
    expect(search?.type).toBe('textField')
    expect(search?.label).toBe('搜索模型')
    expect(search?.onChange).toBe('query')
    expect(search?.placeholder).toBe('输入模型名片段')
    expect(valuesOf(pickerOf(view, 'data.model'))).toHaveLength(24)
    const notes = tabChildren(view, '模型').filter(node => node.type === 'callout')
    expect(notes).toEqual([
      { type: 'callout', tone: 'info', text: '匹配到 30 个模型，只列出前 24 个，输入更精确的片段' },
    ])
  })

  it('narrows the models by the typed text, case included', async () => {
    const h = harness({ routes: many })
    await h.open()
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'query', {}, { bind: 'data.query', value: 'MODEL-29' })).toEqual([])
    await settled
    expect(h.calls.refresh).toContain('models')
    const view = render(h.panel)
    // The match reads both spellings, and the model in use stays in the list.
    expect(labelsOf(pickerOf(view, 'data.model'))).toEqual(['Model 29'])
    expect(tabChildren(view, '模型').filter(node => node.type === 'callout')).toEqual([])
    expect(pushed(h.panel).query).toBe('MODEL-29')
  })

  it('keeps the model in use visible while the search excludes it', async () => {
    const h = harness({ routes: many })
    await h.open()
    // The list opens on the highest numbered row, which 'model-05' does not match.
    tap(h.panel, 'query', {}, { bind: 'data.query', value: 'model-05' })
    expect(valuesOf(pickerOf(render(h.panel), 'data.model'))).toEqual(['model-05', 'model-29'])
  })

  it('cuts the groups of one model too, in the same place', async () => {
    const groups = Array.from({ length: 30 }, (_unused, index) => route(`分组 ${index}`, 'glm-5.3'))
    const h = harness({ routes: groups })
    const view = await h.open()
    expect(valuesOf(pickerOf(view, 'data.model'))).toEqual(['glm-5.3'])
    expect(valuesOf(pickerOf(view, 'data.group'))).toHaveLength(24)
    expect(tabChildren(view, '模型').filter(node => node.type === 'callout')).toEqual([
      { type: 'callout', tone: 'info', text: '共 30 个分组，只列出前 24 个' },
    ])
  })
})

describe('modelsPanel: taps', () => {
  it('routes the conversation to the model the dropdown names', async () => {
    const h = harness()
    await h.open()
    const settled = h.nextRefresh()
    const effects = tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })
    await flush()
    expect(h.calls.selectModel).toEqual([
      { model: 'gpt-5.5', reasoningEffort: 'low' },
    ])
    // A change event carries no gesture: the answer asks for nothing, and the
    // redraw that rebuilds the group list follows on the host's own channel.
    expect(effects).toEqual([])
    await settled
    expect(h.calls.refresh).toContain('models')
  })

  it('pushes the group it picked before asking for the redraw that lists it', async () => {
    const h = harness()
    await h.open()
    // A view read answers with the data feed's last snapshot, not a fresh one, so
    // the snapshot has to move before the redraw is asked for — otherwise the new
    // group list arrives beside the old chosen group and the picker reads 选择.
    let snapshot: DshGoView = {}
    h.panel.data?.({}, (value) => { snapshot = value as DshGoView }, DATA_CAPS)
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-6-astra' })).toEqual([])
    expect(snapshot.group).toBe('[低价][备用] GPT Pro')
    await settled
  })

  it('keeps the tier when the new model is offered under another family', async () => {
    const h = harness()
    await h.open()
    // The group in use is [低价] Grok, which gpt-6-astra does not offer.
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-6-astra' })
    await flush()
    expect(h.calls.selectModel).toEqual([{ model: 'gpt-6-astra' }])
    expect(pushed(h.panel).group).toBe('[低价][备用] GPT Pro')
  })

  it('keeps the model when the group changes', async () => {
    const h = harness()
    await h.open()
    tap(h.panel, 'group', {}, { bind: 'data.group', value: '[官key] GPT' })
    await flush()
    expect(h.calls.saveGroup).toEqual([{ model: 'gpt-6-astra', group: '[官key] GPT', remember: true }])
    expect(h.calls.selectModel).toEqual([{ model: 'gpt-6-astra' }])
    expect(pushed(h.panel).model).toBe('gpt-6-astra')
  })

  it('selects the saved preferred group ref on open and when switching models, without overwriting on model switch', async () => {
    const h = harness({
      routes: [
        route('[低价][备用] GPT Pro', 'gpt-6-astra', '分组倍率 0.5x', { groupRef: '#2' }),
        route('[官key] GPT', 'gpt-6-astra', '分组倍率 1.5x', { groupRef: '#9' }),
        route('[低价] Grok', 'claude-opus-5-c', '分组倍率 0.4x', { groupRef: '#1' }),
        route('default', 'claude-opus-5-c', '分组倍率 1x', { groupRef: '#5' }),
      ],
      preferredGroups: { 'gpt-6-astra': '#9', 'claude-opus-5-c': '#5' },
    })
    await h.open()
    expect(pushed(h.panel).group).toBe('[官key] GPT')
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'claude-opus-5-c' })
    await flush()
    expect(pushed(h.panel).group).toBe('default')
    expect(h.calls.saveGroup).toEqual([{ model: 'claude-opus-5-c', group: 'default', remember: false }])
    tap(h.panel, 'group', {}, { bind: 'data.group', value: '[低价] Grok' })
    await flush()
    expect(h.calls.saveGroup[1]).toEqual({ model: 'claude-opus-5-c', group: '[低价] Grok', remember: true })
  })

  it('switches the effort of the model in use', async () => {
    const h = harness()
    await h.open()
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })
    tap(h.panel, 'effort', {}, { bind: 'data.effort', value: 'high' })
    await flush()
    expect(h.calls.selectModel[1]).toEqual({ model: 'gpt-5.5', reasoningEffort: 'high' })
  })

  it('answers a tap before the model switch answers', async () => {
    const h = harness({ selectModel: () => new Promise<void>(() => {}) })
    await h.open()
    // A hung switch must not keep the tap's own window waiting.
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })).toEqual([])
    await settled
  })

  it('carries the conversation id it was tapped in', async () => {
    const h = harness()
    const scope = { sessionId: 's-1' }
    await h.open(scope)
    tap(h.panel, 'model', scope, { bind: 'data.model', value: 'gpt-5.5' })
    await flush()
    expect(h.calls.selectModel).toEqual([{ sessionId: 's-1', model: 'gpt-5.5', reasoningEffort: 'low' }])
  })

  it('keeps each conversation\'s choice to itself', async () => {
    const h = harness()
    await h.open({ sessionId: 's-1' })
    tap(h.panel, 'model', { sessionId: 's-1' }, { bind: 'data.model', value: 'gpt-5.5' })
    expect(pushed(h.panel, { sessionId: 's-1' }).model).toBe('gpt-5.5')
    expect(pushed(h.panel, { sessionId: 's-2' }).model).toBe('gpt-6-astra')
  })

  it('reports a refused model switch on the next redraw', async () => {
    const h = harness({ selectModel: async () => { throw new Error('session/writer-held') } })
    await h.open()
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })).toEqual([])
    await settled
    expect(h.calls.refresh).toContain('models')
    expect(tabChildren(render(h.panel), '端点').at(-1))
      .toEqual({ type: 'callout', tone: 'warn', text: '切换失败：session/writer-held' })
  })

  it('ignores a tap whose value it cannot read', async () => {
    const h = harness()
    await h.open()
    expect(tap(h.panel, 'link-direct')).toEqual([])
    expect(tap(h.panel, 'guard', {}, { value: 'yes' })).toEqual([])
    expect(tap(h.panel, 'model', {}, {})).toEqual([])
    expect(tap(h.panel, 'group', {}, { bind: 'data.group', value: '' })).toEqual([])
    expect(tap(h.panel, 'query', {}, { bind: 'data.query', value: 7 })).toEqual([])
    expect(tap(h.panel, 'link-save', {}, {})).toEqual([])
    expect(h.calls.saveLink).toEqual([])
    expect(h.calls.saveGuard).toEqual([])
    expect(h.calls.selectModel).toEqual([])
  })
})

describe('modelsPanel: the endpoint tab', () => {
  it('states the three addresses', async () => {
    const h = harness()
    const facts = nodeOf(tabChildren(await h.open(), '端点'), 'keyValue')
    expect(facts?.items).toEqual([
      ['站点', 'https://neartoken.cc'],
      ['长连接端点', 'https://direct.neartoken.cc'],
      ['自定义端点', '未设置'],
    ])
  })

  it('writes the long-connection switch', async () => {
    const h = harness()
    await h.open()
    const settled = h.nextRefresh()
    const effects = tap(h.panel, 'link-direct', {}, { bind: 'data.direct', value: true })
    expect(h.calls.saveLink).toEqual([{ direct: true }])
    expect(h.state.direct).toBe(true)
    expect(effects).toEqual([])
    await settled
    expect(pushed(h.panel).direct).toBe(true)
  })

  it('writes the custom-endpoint switch', async () => {
    const h = harness({ link: { customBaseURL: 'https://api.example.com' } })
    await h.open()
    tap(h.panel, 'link-custom', {}, { bind: 'data.custom', value: true })
    expect(h.calls.saveLink).toEqual([{ custom: true }])
    expect(h.state.custom).toBe(true)
  })

  it('refuses to point the model face at an unstored address, and says why', async () => {
    const h = harness()
    await h.open()
    const settled = h.nextRefresh()
    expect(tap(h.panel, 'link-custom', {}, { bind: 'data.custom', value: true })).toEqual([])
    await settled
    expect(h.calls.saveLink).toEqual([{ custom: true }])
    expect(tabChildren(render(h.panel), '端点').at(-1))
      .toEqual({ type: 'callout', tone: 'warn', text: '端点设置保存失败：请先填写自定义端点地址' })
  })

  it('saves the custom address through the form', async () => {
    const h = harness()
    await h.open()
    const settled = h.nextRefresh()
    const effects = tap(h.panel, 'link-save', {}, { values: { 'data.endpoint': ' https://api.example.com ' } })
    expect(h.calls.saveLink).toEqual([{ endpoint: 'https://api.example.com' }])
    expect(h.state.customBaseURL).toBe('https://api.example.com')
    expect(effects).toEqual([])
    await settled
    expect(pushed(h.panel).endpoint).toBe('https://api.example.com')
  })

  it('writes the anti-degradation switch', async () => {
    const h = harness()
    await h.open()
    tap(h.panel, 'guard', {}, { bind: 'data.guard', value: true })
    expect(h.calls.saveGuard).toEqual([true])
    expect(h.state.guard).toBe(true)
  })
})

describe('modelsPanel: the view budget', () => {
  it('stays inside the panel limits and uses documented components only', async () => {
    const h = harness()
    const view = await h.open()
    expect(JSON.stringify(view).length).toBeLessThan(32 * 1024)
    const { nodes, depth } = weigh(view)
    expect(nodes).toBeLessThan(120)
    expect(depth).toBeLessThanOrEqual(8)
    const names = new Set<string>()
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) { for (const entry of value) walk(entry); return }
      if (typeof value !== 'object' || value === null) return
      const record = value as Record<string, unknown>
      if (typeof record.type === 'string') names.add(record.type)
      for (const entry of Object.values(record)) walk(entry)
    }
    walk(view)
    expect([...names].filter(name => !COMPONENTS.has(name))).toEqual([])
  })

  it('binds every input to its own field', async () => {
    const h = harness({ link: { customBaseURL: 'https://api.example.com' } })
    await h.open()
    tap(h.panel, 'model', {}, { bind: 'data.model', value: 'gpt-5.5' })
    const binds: string[] = []
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) { for (const entry of value) walk(entry); return }
      if (typeof value !== 'object' || value === null) return
      const record = value as Record<string, unknown>
      if (typeof record.bind === 'string') binds.push(record.bind)
      for (const entry of Object.values(record)) walk(entry)
    }
    walk(render(h.panel))
    expect(binds).toEqual(['data.vendor', 'data.model', 'data.group', 'data.effort', 'data.direct', 'data.custom', 'data.endpoint', 'data.guard'])
    expect(pushed(h.panel)).toEqual({
      query: '',
      vendor: 'gpt',
      model: 'gpt-5.5',
      group: 'default',
      effort: 'low',
      direct: false,
      custom: false,
      endpoint: 'https://api.example.com',
      guard: false,
    })
  })
})
