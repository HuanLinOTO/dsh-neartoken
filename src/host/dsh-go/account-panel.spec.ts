/**
 * The account panel: the three shapes its page takes, the effects each tap
 * asks for, and the cache that keeps both paths off the network.
 *
 * The bridge gives a handler and a view three seconds each and counts a timeout
 * as a violation, so the cases below hold three facts at once: a view returns a
 * tree before any read finishes, a tap answers a toast before the site does, and
 * the App is asked for a fresh view exactly once per real change.
 *
 * The assertions are structural — which component types are there, which action
 * ids a button carries — because the page is JSON the App draws: a whole-tree
 * snapshot would break on every wording change while proving nothing extra.
 */
import { describe, expect, it } from 'vitest'
import type { BeginAuthorizationOutcome, NearTokenPendingAuthorization, NearTokenStatus } from '../../protocol.ts'
import type { DshGoCaps, DshGoDeps, DshGoEvent, DshGoPanelDef, DshGoScope, DshGoView } from './types.ts'
import {
  ACCOUNT_PANEL_ID, FRESH_MS, WATCH_INTERVAL_MS, accountPanel, accountPhaseOf, createAuthorizationWatcher,
} from './account-panel.ts'

/** What an App that can draw the whole v2 set reports. */
const CAPS: DshGoCaps = { protocol: 1, locale: 'zh', components: ['segmented', 'actions', 'keyValue'] }

/** A root panel: no conversation. */
const SCOPE: DshGoScope = {}

/** The site root every status names. */
const SITE = 'https://neartoken.test'

/** Nothing connected, nothing waiting. */
const IDLE: NearTokenStatus = { configured: false, baseURL: SITE, tokenName: 'DSH' }

/** One authorization a human still has to confirm. */
const PENDING: NearTokenPendingAuthorization = {
  userCode: 'K7QM-3XPD',
  verificationUri: `${SITE}/dsh/device`,
  verificationUriComplete: `${SITE}/dsh/device?user_code=K7QM-3XPD`,
  expiresAt: 600_000,
}

/** The page while that authorization runs. */
const WAITING: NearTokenStatus = { ...IDLE, pending: PENDING }

/** A stored key with the account it belongs to. */
const CONNECTED: NearTokenStatus = {
  configured: true,
  baseURL: SITE,
  tokenName: 'DSH',
  account: {
    username: 'tester',
    displayName: '测试账号',
    group: 'default',
    balance: '￥12.00',
    used: '￥3.50',
  },
}

/** One tap as the App sends it. */
const TAP: DshGoEvent = { surface: 'panel', id: ACCOUNT_PANEL_ID, locale: 'zh' }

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

/** What one fake account answers and records. */
interface FakeAccount {
  readonly status?: () => Promise<NearTokenStatus>
  readonly begin?: () => Promise<BeginAuthorizationOutcome>
  readonly cancel?: () => Promise<void>
  readonly signOut?: () => Promise<void>
  readonly refreshWallet?: () => Promise<void>
  readonly refresh?: (id: string) => void
}

/**
 * The plugin half of the bridge, faked down to what the panel reads.
 * @param options - the members this case cares about.
 * @returns a deps object with every other member inert.
 */
function makeDeps(options: FakeAccount = {}): DshGoDeps {
  return {
    account: {
      status: options.status ?? (async () => IDLE),
      begin: options.begin ?? (async () => ({ status: 'failed', message: '站点不可用' })),
      cancel: options.cancel ?? (async () => {}),
      signOut: options.signOut ?? (async () => {}),
      refreshWallet: options.refreshWallet ?? (async () => {}),
      usage: async () => ({ available: false, reason: 'unsupported' }),
    },
    catalog: async () => [],
    link: () => ({ direct: false, baseURL: SITE, directBaseURL: SITE, custom: false, customBaseURL: '', customSwitch: true }),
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
 * @returns the view tree.
 */
function viewOf(def: DshGoPanelDef, scope: DshGoScope = SCOPE): DshGoView {
  const view = def.view as unknown as (scope: DshGoScope, caps: DshGoCaps) => DshGoView
  return view(scope, CAPS)
}

/**
 * Ask twice: the first view starts the read, the second draws what it found.
 * @param def - the panel definition.
 * @param scope - the surface asking.
 * @returns the view tree built from the cache.
 */
/**
 * Subscribe to the panel's data feed once, the way the App does after it fetched
 * the view, and drop the subscription when the call returns.
 * @param def - the panel definition.
 * @param scope - the conversation it is drawn for.
 */
function pushOnce(def: DshGoPanelDef, scope: DshGoScope = SCOPE): void {
  const stop = def.data?.(scope, () => {}, { protocol: 1, locale: 'zh' })
  if (typeof stop === 'function') stop()
}

async function loadedView(def: DshGoPanelDef, scope: DshGoScope = SCOPE): Promise<DshGoView> {
  // The panel starts its first read from `data`, which is what the App has
  // subscribed to by then; the view itself never touches the network.
  const stop = def.data?.(scope, () => {}, { protocol: 1, locale: 'zh' })
  await flushFrame()
  if (typeof stop === 'function') stop()
  return viewOf(def, scope)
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
 * The action ids of every button on the page.
 * @param view - the root node.
 * @returns the ids, in the order they are drawn.
 */
function actionIds(view: DshGoView): string[] {
  return nodesOf(view)
    .filter((node) => node.type === 'actions')
    .flatMap((node) => (node.items as { action: string }[]).map((item) => item.action))
}

/**
 * One button as the view declares it.
 * @param view - the root node.
 * @param action - the action id to look up.
 * @returns the button, or undefined.
 */
function buttonOf(view: DshGoView, action: string): { label: string; style?: string } | undefined {
  return nodesOf(view)
    .filter((node) => node.type === 'actions')
    .flatMap((node) => node.items as { action: string; label: string; style?: string }[])
    .find((item) => item.action === action)
}

/** A clock a test drives by hand: no real timer ever fires. */
interface ManualClock {
  time: number
  readonly now: () => number
  readonly setTimeout: (callback: () => void, ms: number) => unknown
  readonly clearTimeout: (handle: unknown) => void
  /** Move time forward, running every timer that falls due, then let promises settle. */
  advance: (ms: number) => Promise<void>
}

/**
 * The injectable clock the panel reads.
 * @param start - the epoch milliseconds the test starts at.
 * @returns the clock.
 */
function manualClock(start = 0): ManualClock {
  let seq = 0
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>()
  const clock: ManualClock = {
    time: start,
    now: () => clock.time,
    setTimeout: (callback: () => void, ms: number) => {
      seq += 1
      timers.set(seq, { at: clock.time + ms, run: callback })
      return seq
    },
    clearTimeout: (handle: unknown) => { timers.delete(handle as number) },
    async advance(ms: number): Promise<void> {
      clock.time += ms
      // The loop's first round and the tap's own promise chain are still
      // settling: let both reach their next step before any timer is looked up.
      await flushFrame()
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= clock.time)
          .sort((left, right) => left[1].at - right[1].at)[0]
        if (due === undefined) break
        timers.delete(due[0])
        due[1].run()
        await flushFrame()
      }
    },
  }
  return clock
}

describe('accountPanel view', () => {
  it('draws a skeleton at once when nothing is cached yet', () => {
    let reads = 0
    const def = accountPanel(makeDeps({
      status: () => {
        reads += 1
        return never()
      },
    }))
    const view = viewOf(def)
    // The view is a tree, not a promise: the read is still hanging.
    expect(view instanceof Promise).toBe(false)
    expect(view.type).toBe('stack')
    expect((view.children as DshGoView[])[0]).toMatchObject({ type: 'callout', tone: 'info' })
    // The view starts nothing on its own: the read belongs to the subscription.
    expect(reads).toBe(0)
    pushOnce(def)
    expect(reads).toBe(1)
    viewOf(def)
    pushOnce(def)
    expect(reads).toBe(1)
  })

  it('starts no read and returns at once when the dependency never settles', async () => {
    const def = accountPanel(makeDeps({ status: () => never() }))
    const started = Date.now()
    for (let at = 0; at < 50; at += 1) expect(viewOf(def).type).toBe('stack')
    expect(Date.now() - started).toBeLessThan(1_000)
    await flushFrame()
  })

  it('asks for one redraw when the read lands, and stays silent for the same answer', async () => {
    const clock = manualClock()
    let refreshed = 0
    const def = accountPanel(makeDeps({
      status: async () => IDLE,
      refresh: () => { refreshed += 1 },
    }), { clock: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } })

    viewOf(def)
    await clock.advance(0)
    // Still nothing: a redraw asked for here would reach no subscriber yet.
    expect(refreshed).toBe(0)
    pushOnce(def)
    await clock.advance(0)
    expect(refreshed).toBe(1)
    // Same answer, same page: no second ask.
    await clock.advance(FRESH_MS)
    expect(refreshed).toBe(1)
    await clock.advance(FRESH_MS)
    expect(refreshed).toBe(1)
  })

  it('offers the connection when nothing is stored', async () => {
    const view = await loadedView(accountPanel(makeDeps()))
    expect(view.type).toBe('stack')
    expect(actionIds(view)).toEqual(['connect'])
    expect(buttonOf(view, 'connect')?.style).toBe('primary')
    expect(nodesOf(view).some((node) => node.text === '尚未连接 NearToken 账号。')).toBe(true)
    expect(nodesOf(view).some((node) => node.type === 'callout')).toBe(false)
  })

  it('draws the code, its lifetime and both ways out while waiting', async () => {
    const view = await loadedView(accountPanel(makeDeps({ status: async () => WAITING })))
    const code = nodesOf(view).find((node) => node.text === PENDING.userCode)
    expect(code?.type).toBe('text')
    expect((code?.style as { size?: string }).size).toBe('display')
    expect(actionIds(view)).toEqual(['open', 'copy', 'cancel'])
    // The address stays readable when the App cannot open a browser at all.
    expect(nodesOf(view).some((node) => node.text === PENDING.verificationUriComplete)).toBe(true)
    expect(nodesOf(view).some((node) => typeof node.text === 'string' && node.text.includes('分钟内有效'))).toBe(true)
  })

  it('draws the wallet, the account and the two next steps when connected', async () => {
    const view = await loadedView(accountPanel(makeDeps({ status: async () => CONNECTED })))
    const metrics = nodesOf(view).filter((node) => node.type === 'metric')
    expect(metrics.map((node) => [node.label, node.value])).toEqual([
      ['剩余额度', '￥12.00'],
      ['已用额度', '￥3.50'],
    ])
    const facts = nodesOf(view).find((node) => node.type === 'keyValue')?.items as { label: string; value: string }[]
    expect(facts).toContainEqual({ label: '账号', value: '测试账号 @tester' })
    expect(facts).toContainEqual({ label: 'API 令牌', value: 'DSH' })
    expect(actionIds(view)).toEqual(['refresh', 'disconnect'])
    expect(buttonOf(view, 'refresh')?.style).toBe('primary')
  })

  it('puts a reported failure at the top of the page', async () => {
    const view = await loadedView(accountPanel(makeDeps({
      status: async () => ({ ...IDLE, error: '站点上拒绝了本次授权。' }),
    })))
    expect((view.children as DshGoView[])[0]).toEqual({ type: 'callout', tone: 'bad', text: '站点上拒绝了本次授权。' })
  })

  it('reports the phase each status is in', () => {
    expect(accountPhaseOf(IDLE)).toBe('idle')
    expect(accountPhaseOf(WAITING)).toBe('pending')
    expect(accountPhaseOf(CONNECTED)).toBe('connected')
  })
})

describe('accountPanel actions', () => {
  it('answers the connect tap before the site does', () => {
    const def = accountPanel(makeDeps({ begin: () => never() }))
    // No await: the handler returned while the site was still being asked.
    expect(def.actions?.connect?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在连接 NearToken…' }])
  })

  it('answers the disconnect and balance taps at once too', () => {
    const def = accountPanel(makeDeps({
      signOut: () => never(),
      refreshWallet: () => never(),
    }))
    expect(def.actions?.disconnect?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在断开…' }])
    expect(def.actions?.refresh?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在刷新余额…' }])
  })

  it('lands the code in the cache and asks for the page once', async () => {
    const clock = manualClock()
    let refreshed = 0
    const def = accountPanel(makeDeps({
      status: async () => WAITING,
      begin: async () => ({ status: 'pending', pending: PENDING }),
      refresh: () => { refreshed += 1 },
    }), { clock: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } })

    viewOf(def)
    pushOnce(def)
    await clock.advance(0)
    const beforeTap = refreshed
    expect(def.actions?.connect?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在连接 NearToken…' }])
    await clock.advance(0)
    // The cache already held this page, so the code changed nothing to redraw.
    expect(refreshed).toBe(beforeTap)
    expect(actionIds(viewOf(def))).toEqual(['open', 'copy', 'cancel'])
  })

  it('reports a refused authorization on the page and redraws', async () => {
    let refreshed = 0
    const def = accountPanel(makeDeps({
      begin: async () => ({ status: 'failed', message: '站点拒绝了授权请求。' }),
      refresh: () => { refreshed += 1 },
    }))
    await loadedView(def)
    const beforeTap = refreshed
    expect(def.actions?.connect?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在连接 NearToken…' }])
    await flushFrame()
    expect(refreshed).toBe(beforeTap + 1)
    expect((viewOf(def).children as DshGoView[])[0]).toEqual({
      type: 'callout',
      tone: 'bad',
      text: '站点拒绝了授权请求。',
    })
  })

  it('keeps a refused sign-out on the page', async () => {
    let refreshed = 0
    const def = accountPanel(makeDeps({
      status: async () => CONNECTED,
      signOut: async () => { throw new Error('站点不可达') },
      refresh: () => { refreshed += 1 },
    }))
    await loadedView(def)
    const beforeTap = refreshed
    expect(def.actions?.disconnect?.(SCOPE, TAP)).toEqual([{ type: 'toast', text: '正在断开…' }])
    await flushFrame()
    expect(refreshed).toBe(beforeTap + 1)
    expect((viewOf(def).children as DshGoView[])[0]).toEqual({ type: 'callout', tone: 'bad', text: '站点不可达' })
  })

  it('clears that failure once a later connect works', async () => {
    const clock = manualClock()
    let mode: 'fail' | 'ok' = 'fail'
    const def = accountPanel(makeDeps({
      status: async () => (mode === 'ok' ? WAITING : IDLE),
      begin: async () => (mode === 'fail'
        ? { status: 'failed', message: '站点拒绝了授权请求。' }
        : { status: 'pending', pending: PENDING }),
    }), { clock: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } })

    await loadedView(def)
    def.actions?.connect?.(SCOPE, TAP)
    await clock.advance(0)
    expect((viewOf(def).children as DshGoView[])[0]).toEqual({
      type: 'callout',
      tone: 'bad',
      text: '站点拒绝了授权请求。',
    })

    mode = 'ok'
    def.actions?.connect?.(SCOPE, TAP)
    await clock.advance(0)
    expect((viewOf(def).children as DshGoView[])[0]).not.toMatchObject({ type: 'callout' })
  })

  it('cancels the authorization and redraws', async () => {
    let cancelled = 0
    const def = accountPanel(makeDeps({
      status: async () => WAITING,
      cancel: async () => { cancelled += 1 },
    }))
    await loadedView(def)
    expect(await def.actions?.cancel?.(SCOPE, TAP)).toEqual([{ type: 'refresh', id: ACCOUNT_PANEL_ID }])
    expect(cancelled).toBe(1)
  })

  it('hands the confirmation address over as a link and as copyable text', async () => {
    const def = accountPanel(makeDeps({ status: async () => WAITING }))
    await loadedView(def)
    expect(def.actions?.open?.(SCOPE, TAP)).toEqual([{ type: 'link', url: PENDING.verificationUriComplete }])
    expect(def.actions?.copy?.(SCOPE, TAP)).toEqual([
      { type: 'copy', text: PENDING.verificationUriComplete },
      { type: 'toast', text: '已复制' },
    ])
  })

  it('copies the address instead when the App would refuse it as a link', async () => {
    const plain: NearTokenPendingAuthorization = {
      ...PENDING,
      verificationUri: `http://127.0.0.1:3000/dsh/device`,
      verificationUriComplete: `http://127.0.0.1:3000/dsh/device?user_code=K7QM-3XPD`,
    }
    const def = accountPanel(makeDeps({ status: async () => ({ ...IDLE, pending: plain }) }))
    await loadedView(def)
    expect(def.actions?.open?.(SCOPE, TAP)).toEqual([
      { type: 'copy', text: plain.verificationUriComplete },
      { type: 'toast', text: '地址已复制，请在浏览器中打开' },
    ])
  })

})

describe('accountPanel freshness loop', () => {
  it('reads while the panel is open and stops when it closes', async () => {
    const clock = manualClock()
    let reads = 0
    const pushed: unknown[] = []
    const def = accountPanel(makeDeps({
      status: async () => {
        reads += 1
        return CONNECTED
      },
    }), { clock: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } })

    const cancel = def.data?.(SCOPE, (data) => { pushed.push(data) }, { protocol: 1, locale: 'zh' })
    await clock.advance(0)
    expect(reads).toBe(1)
    expect(pushed).toEqual([{ phase: 'connected' }])
    await clock.advance(FRESH_MS)
    expect(reads).toBe(2)
    expect(typeof cancel).toBe('function')
    ;(cancel as () => void)()
    await clock.advance(FRESH_MS * 4)
    expect(reads).toBe(2)
  })

  it('reads every two seconds while an authorization waits', async () => {
    const clock = manualClock()
    let reads = 0
    const def = accountPanel(makeDeps({
      status: async () => {
        reads += 1
        return WAITING
      },
    }), { clock: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout } })
    def.data?.(SCOPE, () => {}, { protocol: 1, locale: 'zh' })
    await clock.advance(0)
    expect(reads).toBe(1)
    await clock.advance(WATCH_INTERVAL_MS)
    expect(reads).toBe(2)
    await clock.advance(WATCH_INTERVAL_MS)
    expect(reads).toBe(3)
  })
})

describe('createAuthorizationWatcher', () => {
  it('asks for one redraw when the phase moves, then stops', async () => {
    const clock = manualClock()
    const answers = [WAITING, WAITING, CONNECTED]
    let reads = 0
    let refreshed = 0
    const deps = makeDeps({
      status: async () => answers[Math.min(reads++, answers.length - 1)] as NearTokenStatus,
      refresh: (id) => { expect(id).toBe(ACCOUNT_PANEL_ID); refreshed += 1 },
    })
    createAuthorizationWatcher(deps, {
      intervalMs: WATCH_INTERVAL_MS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    })
    await clock.advance(0)
    expect(refreshed).toBe(0)
    await clock.advance(WATCH_INTERVAL_MS)
    expect(refreshed).toBe(0)
    await clock.advance(WATCH_INTERVAL_MS)
    expect(refreshed).toBe(1)
    // A settled watcher neither polls nor announces again.
    await clock.advance(WATCH_INTERVAL_MS * 5)
    expect(refreshed).toBe(1)
    expect(reads).toBe(3)
  })

  it('reads the phase from a cache instead of the account when one is given', async () => {
    const clock = manualClock()
    let reads = 0
    let refreshed = 0
    let snapshot: NearTokenStatus | undefined = WAITING
    const deps = makeDeps({
      status: async () => {
        reads += 1
        return WAITING
      },
      refresh: () => { refreshed += 1 },
    })
    createAuthorizationWatcher(deps, {
      intervalMs: WATCH_INTERVAL_MS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      status: () => snapshot,
    })
    await clock.advance(0)
    await clock.advance(WATCH_INTERVAL_MS)
    expect(reads).toBe(0)
    expect(refreshed).toBe(0)
    snapshot = CONNECTED
    await clock.advance(WATCH_INTERVAL_MS)
    expect(refreshed).toBe(1)
    await clock.advance(WATCH_INTERVAL_MS * 3)
    expect(refreshed).toBe(1)
  })

  it('stops polling once it is told to', async () => {
    const clock = manualClock()
    let reads = 0
    let refreshed = 0
    const deps = makeDeps({
      status: async () => {
        reads += 1
        return WAITING
      },
      refresh: () => { refreshed += 1 },
    })
    const watcher = createAuthorizationWatcher(deps, {
      intervalMs: WATCH_INTERVAL_MS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    })
    await clock.advance(0)
    const afterFirst = reads
    watcher.stop()
    await clock.advance(WATCH_INTERVAL_MS * 3)
    expect(reads).toBe(afterFirst)
    expect(refreshed).toBe(0)
  })

  it('gives up when the site said the code expired', async () => {
    const clock = manualClock()
    let refreshed = 0
    const deps = makeDeps({
      status: async () => ({ ...IDLE, pending: { ...PENDING, expiresAt: WATCH_INTERVAL_MS * 2 } }),
      refresh: () => { refreshed += 1 },
    })
    createAuthorizationWatcher(deps, {
      intervalMs: WATCH_INTERVAL_MS,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    })
    await clock.advance(0)
    expect(refreshed).toBe(0)
    await clock.advance(WATCH_INTERVAL_MS * 3)
    expect(refreshed).toBe(1)
    await clock.advance(WATCH_INTERVAL_MS * 3)
    expect(refreshed).toBe(1)
  })
})
