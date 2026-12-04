/**
 * The usage panel: the window it asks for, the switch that moves it, and the
 * three ways a read can come back short (a refusal, a throw, an empty window) —
 * all drawn from a cache, because `usage()` reaches the site twice per call and
 * a view function only gets three seconds.
 *
 * Assertions stay structural — component types, the binding a control writes,
 * the length of a series — because the drawing itself belongs to the App.
 */
import { describe, expect, it } from 'vitest'
import type { NearTokenUsageModel, NearTokenUsageRange, NearTokenUsageState } from '../../protocol.ts'
import type { DshGoCaps, DshGoDeps, DshGoEvent, DshGoPanelDef, DshGoScope, DshGoView } from './types.ts'
import { FRESH_MS, USAGE_PANEL_ID, storedRange, usagePanel, usageRangeKey, usageView } from './usage-panel.ts'

/** An App that draws v2 inputs. */
const CAPS: DshGoCaps = { protocol: 1, locale: 'zh', components: ['segmented', 'chart', 'list'] }

/** A panel opened from one conversation. */
const SCOPE: DshGoScope = { sessionId: 'session-a' }

/** Another conversation, to prove the windows do not leak between them. */
const OTHER: DshGoScope = { sessionId: 'session-b' }

/** Let every pending promise chain run to its end. */
async function flushFrame(): Promise<void> {
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  await new Promise<void>((resolve) => { setImmediate(resolve) })
}

/**
 * A promise that never settles, so a test can prove nothing waited on it.
 * @returns the pending promise.
 */
function never<T>(): Promise<T> {
  return new Promise<T>(() => {})
}

/** One model's totals. */
function model(name: string, tokens: number): NearTokenUsageModel {
  return { model: name, tokens, cost: tokens / 1_000 }
}

/**
 * A window that answered.
 * @param overrides - the members this case changes.
 * @returns the usage state.
 */
function windowOf(overrides: Partial<Extract<NearTokenUsageState, { available: true }>> = {}): NearTokenUsageState {
  return {
    available: true,
    range: 'day',
    start: 1_700_000_000,
    end: 1_700_082_400,
    bucketSeconds: 3_600,
    currency: '￥',
    spent: '￥1.20',
    balance: '￥10.00',
    tokens: 1_200,
    models: [model('gpt-4o', 900), model('claude-3', 300)],
    buckets: [
      { timestamp: 1_700_000_000, models: [model('gpt-4o', 600)] },
      { timestamp: 1_700_003_600, models: [] },
      { timestamp: 1_700_007_200, models: [model('claude-3', 600)] },
    ],
    ...overrides,
  } as NearTokenUsageState
}

/** One tap on the window switch. */
function rangeTap(value: string): DshGoEvent {
  return { surface: 'panel', id: USAGE_PANEL_ID, action: 'range', value: { value }, locale: 'zh' }
}

/** What one fake account answers and records. */
interface FakeAccount {
  readonly usage?: (range: NearTokenUsageRange) => Promise<NearTokenUsageState>
  readonly refresh?: (id: string) => void
  readonly now?: () => number
}

/**
 * The plugin half of the bridge, faked down to what the panel reads.
 * @param options - the members this case cares about.
 * @returns a deps object with every other member inert.
 */
function makeDeps(options: FakeAccount = {}): DshGoDeps {
  return {
    account: {
      status: async () => ({ configured: true, baseURL: 'https://neartoken.test', tokenName: 'DSH' }),
      begin: async () => ({ status: 'failed', message: '站点不可用' }),
      cancel: async () => {},
      signOut: async () => {},
      refreshWallet: async () => {},
      usage: options.usage ?? (async () => windowOf()),
    },
    catalog: async () => [],
    link: () => ({ direct: false, baseURL: '', directBaseURL: '', custom: false, customBaseURL: '', customSwitch: true }),
    saveLink: async () => {},
    guard: () => ({ enabled: false }),
    saveGuard: async () => {},
    saveGroup: async () => {},
    selectModel: async () => {},
    ...(options.refresh === undefined ? {} : { refresh: options.refresh }),
  }
}

/**
 * Ask a panel for its page, the way the bridge does — synchronously.
 * @param def - the panel definition.
 * @param scope - the surface asking.
 * @param caps - what the App can draw.
 * @returns the view tree.
 */
function viewOf(def: DshGoPanelDef, scope: DshGoScope = SCOPE, caps: DshGoCaps = CAPS): DshGoView {
  const view = def.view as unknown as (scope: DshGoScope, caps: DshGoCaps) => DshGoView
  return view(scope, caps)
}

/**
 * Ask twice: the first view starts the read, the second draws what it found.
 * @param def - the panel definition.
 * @param scope - the surface asking.
 * @param caps - what the App can draw.
 * @returns the view tree built from the cache.
 */
async function loadedView(def: DshGoPanelDef, scope: DshGoScope = SCOPE, caps: DshGoCaps = CAPS): Promise<DshGoView> {
  // `data` is where the App is already listening, so the first read starts
  // there; the view reads the cache only.
  const stop = def.data?.(scope, () => {}, { protocol: 1, locale: 'zh' })
  await flushFrame()
  if (typeof stop === 'function') stop()
  return viewOf(def, scope, caps)
}

/**
 * Every node of one tree, in document order.
 * @param view - the root node.
 * @returns the nodes.
 */
function nodesOf(view: DshGoView): DshGoView[] {
  const found: DshGoView[] = []
  const walk = (node: DshGoView): void => {
    found.push(node)
    const children = node.children
    if (Array.isArray(children)) for (const child of children) walk(child as DshGoView)
  }
  walk(view)
  return found
}

/**
 * The first node of one type.
 * @param view - the root node.
 * @param type - the component name.
 * @returns the node, or undefined.
 */
function nodeOf(view: DshGoView, type: string): DshGoView | undefined {
  return nodesOf(view).find((node) => node.type === type)
}

describe('usagePanel view', () => {
  it('draws the switch and a skeleton before the first answer lands', () => {
    const asked: NearTokenUsageRange[] = []
    const def = usagePanel(makeDeps({
      usage: (range) => {
        asked.push(range)
        return never()
      },
    }))
    const view = viewOf(def)
    expect(view instanceof Promise).toBe(false)
    expect(nodeOf(view, 'segmented')).toBeDefined()
    expect(nodeOf(view, 'callout')).toEqual({ type: 'callout', tone: 'info', text: '正在读取用量…' })
    // The read belongs to the subscription, not to the view.
    expect(asked).toEqual([])
    const stop = def.data?.(SCOPE, () => {}, { protocol: 1, locale: 'zh' })
    if (typeof stop === 'function') stop()
    expect(asked).toEqual(['day'])
    // A second subscription does not start a second read of the same window.
    const again = def.data?.(SCOPE, () => {}, { protocol: 1, locale: 'zh' })
    if (typeof again === 'function') again()
    expect(asked).toEqual(['day'])
  })

  it('asks for one redraw when the answer lands, and stays silent for the same answer', async () => {
    let asked = 0
    let refreshed = 0
    const def = usagePanel(makeDeps({
      usage: async () => {
        asked += 1
        return windowOf()
      },
      refresh: () => { refreshed += 1 },
    }))
    viewOf(def)
    const stop = def.data?.(SCOPE, () => {}, { protocol: 1, locale: 'zh' })
    await flushFrame()
    expect(asked).toBe(1)
    expect(refreshed).toBe(1)
    if (typeof stop === 'function') stop()
    // The same answer draws the same page: no further ask, no further read once
    // the cache is still fresh.
    viewOf(def)
    await flushFrame()
    expect(refreshed).toBe(1)
    expect(asked).toBe(1)
  })

  it('asks for the day until a window is picked', async () => {
    const asked: NearTokenUsageRange[] = []
    const def = usagePanel(makeDeps({
      usage: async (range) => {
        asked.push(range)
        return windowOf({ range })
      },
    }))
    const view = await loadedView(def)
    expect(asked).toEqual(['day'])
    const metrics = nodesOf(view).filter((node) => node.type === 'metric')
    expect(metrics.map((node) => [node.label, node.value])).toEqual([['消耗', '￥1.20'], ['Token', '1200']])
    const facts = nodeOf(view, 'keyValue')?.items as { label: string; value: string }[]
    expect(facts).toContainEqual({ label: '余额', value: '￥10.00' })
    const chart = nodeOf(view, 'chart')
    expect(chart?.kind).toBe('bar')
    expect(chart?.unit).toBe('token')
    expect((chart?.series as { values: number[] }[])[0]?.values).toEqual([600, 0, 600])
  })

  it('draws the switch as a bound v2 input the App can move', async () => {
    const view = await loadedView(usagePanel(makeDeps()))
    const control = nodeOf(view, 'segmented')
    expect(control?.bind).toBe('data.range')
    expect(control?.onChange).toBe('range')
    expect((control?.options as { value: string }[]).map((option) => option.value)).toEqual(['day', 'week', 'month'])
  })

  it('falls back to an option list on an App without stepped inputs', async () => {
    const view = await loadedView(usagePanel(makeDeps()), SCOPE, { protocol: 1, locale: 'zh' })
    const control = nodeOf(view, 'options')
    expect(control?.id).toBe('range')
    expect(control?.selected).toBe('day')
    expect(nodeOf(view, 'segmented')).toBeUndefined()
  })

  it('pushes the stored window to the switch binding', async () => {
    const def = usagePanel(makeDeps())
    let pushed: unknown
    def.data?.(SCOPE, (data) => { pushed = data }, { protocol: 1, locale: 'zh' })
    expect(pushed).toEqual({ range: 'day' })
    await flushFrame()
  })

  it('states a refusal in one line instead of drawing an empty chart', async () => {
    const view = await loadedView(usagePanel(makeDeps({
      usage: async () => ({ available: false, reason: 'unsupported' }),
    })))
    expect(nodeOf(view, 'callout')).toEqual({ type: 'callout', tone: 'warn', text: '站点未提供用量统计。' })
    expect(nodeOf(view, 'chart')).toBeUndefined()
  })

  it('reports a failed read as a bad callout', async () => {
    const view = await loadedView(usagePanel(makeDeps({
      usage: async () => { throw new Error('socket closed') },
    })))
    expect(nodeOf(view, 'callout')).toEqual({ type: 'callout', tone: 'bad', text: '用量读取失败：socket closed' })
    // A failure is not retried on every view: the cache holds the reason.
    expect(nodeOf(view, 'chart')).toBeUndefined()
  })

  it('says a quiet window is quiet', async () => {
    const view = await loadedView(usagePanel(makeDeps({
      usage: async () => windowOf({ tokens: 0, models: [], buckets: [], spent: '' }),
    })))
    expect(nodeOf(view, 'callout')).toEqual({ type: 'callout', tone: 'info', text: '这段时间没有用量。' })
    expect(nodeOf(view, 'chart')).toBeUndefined()
    const metrics = nodesOf(view).filter((node) => node.type === 'metric')
    expect(metrics.map((node) => node.value)).toEqual(['—', '0'])
  })

  it('folds a long window into at most sixty points', async () => {
    const buckets = Array.from({ length: 90 }, (_unused, at) => ({
      timestamp: 1_700_000_000 + at * 3_600,
      models: [model('gpt-4o', 10)],
    }))
    const view = await loadedView(usagePanel(makeDeps({
      usage: async () => windowOf({ buckets, tokens: 900 }),
    })))
    const values = (nodeOf(view, 'chart')?.series as { values: number[] }[])[0]?.values ?? []
    expect(values.length).toBeLessThanOrEqual(60)
    expect(values.length).toBe(45)
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(900)
  })

  it('keeps five models and folds the rest', async () => {
    const models = Array.from({ length: 7 }, (_unused, at) => model(`m${String(at)}`, 100 - at * 10))
    const view = await loadedView(usagePanel(makeDeps({
      usage: async () => windowOf({ models, tokens: 490 }),
    })))
    const rows = nodeOf(view, 'list')?.items as { title: string; trailing: string }[]
    expect(rows).toHaveLength(6)
    expect(rows[5]?.title).toBe('其他')
    expect(rows[0]?.title).toBe('m0')
  })
})

describe('usagePanel range switch', () => {
  it('stores the picked window per conversation and reads it on the next view', async () => {
    const clock = { time: 0 }
    const asked: NearTokenUsageRange[] = []
    const def = usagePanel(makeDeps({
      usage: async (range) => {
        asked.push(range)
        return windowOf({ range })
      },
      now: () => clock.time,
    }), { now: () => clock.time })

    await loadedView(def)
    expect(await def.actions?.range?.(SCOPE, rangeTap('week'))).toEqual([{ type: 'refresh', id: USAGE_PANEL_ID }])
    expect(storedRange(SCOPE)).toBe('week')
    // The new window has nothing cached yet, so the next view shows its skeleton
    // and starts one read of its own.
    expect(nodeOf(viewOf(def), 'callout')).toMatchObject({ tone: 'info' })
    await flushFrame()
    await loadedView(def)
    expect(asked).toEqual(['day', 'week'])
    // The other conversation keeps its own window.
    expect(storedRange(OTHER)).toBe('day')
    expect(usageRangeKey(OTHER)).toBe('session-b')
  })

  it('reads a window again once its answer is old', async () => {
    let now = 0
    let asked = 0
    const def = usagePanel(makeDeps({
      usage: async () => {
        asked += 1
        return windowOf()
      },
    }), { now: () => now })
    await loadedView(def)
    expect(asked).toBe(1)
    now += FRESH_MS - 1
    await loadedView(def)
    expect(asked).toBe(1)
    now += 2
    await loadedView(def)
    expect(asked).toBe(2)
  })

  it('reads a root panel under its own key', () => {
    expect(usageRangeKey({})).toBe('root')
    expect(storedRange({})).toBe('day')
  })

  it('ignores a tap that names no window', async () => {
    const def = usagePanel(makeDeps())
    // A conversation none of the other cases moved, so the window it reads is
    // the default rather than what one of them left behind.
    const fresh: DshGoScope = { sessionId: 'session-untouched' }
    expect(await def.actions?.range?.(fresh, rangeTap('year'))).toBeUndefined()
    expect(await def.actions?.range?.(fresh, { surface: 'panel', id: USAGE_PANEL_ID, locale: 'zh' })).toBeUndefined()
    expect(storedRange(fresh)).toBe('day')
  })

  it('reads the same value out of a draft tap', async () => {
    const def = usagePanel(makeDeps())
    const draft: DshGoEvent = {
      surface: 'panel',
      id: USAGE_PANEL_ID,
      action: 'range',
      value: { bind: 'data.range', value: 'month' },
      locale: 'zh',
    }
    expect(await def.actions?.range?.(OTHER, draft)).toEqual([{ type: 'refresh', id: USAGE_PANEL_ID }])
    expect(storedRange(OTHER)).toBe('month')
  })
})

describe('usageView', () => {
  it('draws one column window without inventing numbers', () => {
    const view = usageView({ range: 'day', caps: CAPS, state: windowOf({ balance: '' }), failure: undefined })
    const facts = nodeOf(view, 'keyValue')?.items as { label: string; value: string }[]
    expect(facts).toContainEqual({ label: '余额', value: '—' })
    expect(view.v).toBe(2)
  })
})
