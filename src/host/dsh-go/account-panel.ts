/**
 * The account panel: the NearToken connection as one native page — the
 * disconnected offer, the device-authorization confirmation, and the connected
 * card with its money figures.
 *
 * Nothing on the tap or the view path touches the network. The bridge gives a
 * handler and a view function three seconds each and counts a timeout as a
 * violation, while `status()` reads credentials and `begin` / `signOut` reach
 * the site. So both paths only touch a cached snapshot: a view draws what the
 * cache holds (a skeleton while it holds nothing), a tap answers a toast, and
 * every read happens in the background — one `ensure` at a time — after which
 * the App is asked for the view again.
 *
 * @module
 */
import type { NearTokenPendingAuthorization, NearTokenStatus } from '../../protocol.ts'
import { scheduleRedraw } from './redraw.ts'
import type { DshGoCaps, DshGoDeps, DshGoEffect, DshGoHandler, DshGoPanelDef, DshGoScope, DshGoView } from './types.ts'

/** The panel id the bundle patch declares, and what every refresh effect names. */
export const ACCOUNT_PANEL_ID = 'account'

/** How often the watcher asks whether the phase moved. */
export const WATCH_INTERVAL_MS = 2_000

/** How old a snapshot may be before the next view asks for a fresh one. */
export const FRESH_MS = 30_000

/** The same, while an authorization is being confirmed: the grant can land at any moment. */
const PENDING_FRESH_MS = 2_000

/**
 * How long the watcher keeps looking when the site never stated an expiry: a
 * cache that never changes must not leave a timer alive forever.
 */
const WATCH_FALLBACK_MS = 15 * 60_000

/** What a tap says while the site is being asked. */
const CONNECTING = '正在连接 NearToken…'
const DISCONNECTING = '正在断开…'
const REFRESHING = '正在刷新余额…'

/** The one-line toast a copied address leaves behind. */
export const COPIED = '已复制'

/** The toast that stands in for a link the App refuses to open. */
export const MANUAL_OPEN = '地址已复制，请在浏览器中打开'

/** The longest failure one line states; a site's own message can be anything. */
const MAX_FAILURE_CHARS = 200

/**
 * One failure as a line the page can hold.
 * @param message - whatever the account or the site reported.
 * @returns the message, shortened to one readable line.
 */
function brief(message: string): string {
  const letters = [...message]
  if (letters.length <= MAX_FAILURE_CHARS) return message
  return `${letters.slice(0, MAX_FAILURE_CHARS - 1).join('')}…`
}

/**
 * One thrown value as the message the page shows.
 * @param error - whatever a step threw.
 * @returns its own message for an Error, its text otherwise.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Which of the three shapes the page is in. */
export type AccountPhase = 'idle' | 'pending' | 'connected'

/**
 * The shape one status reads as.
 * @param status - the account's current state.
 * @returns the page's phase.
 */
export function accountPhaseOf(status: NearTokenStatus): AccountPhase {
  if (status.pending !== undefined) return 'pending'
  return status.configured ? 'connected' : 'idle'
}

/**
 * What one cached snapshot would draw, as one comparable string.
 *
 * The page is a pure function of the snapshot, so two snapshots that draw the
 * same page must compare equal: only then can a background read that changed
 * nothing stay silent instead of making the App fetch the same view again.
 * @param status - the cached status, absent before the first read lands.
 * @param lastError - why the last tap started here failed.
 * @param readError - why the last background read failed.
 * @returns the summary.
 */
function summaryKey(
  status: NearTokenStatus | undefined,
  lastError: string | undefined,
  readError: string | undefined,
): string {
  const tail = `${lastError ?? ''}|${readError ?? ''}`
  if (status === undefined) return `none|${tail}`
  const account = status.account
  return [
    status.configured ? '1' : '0',
    status.baseURL,
    status.tokenName,
    status.error ?? '',
    status.pending === undefined
      ? ''
      : `${status.pending.userCode}|${status.pending.verificationUriComplete}|${String(status.pending.expiresAt)}`,
    account?.username ?? '',
    account?.displayName ?? '',
    account?.group ?? '',
    account?.balance ?? '',
    account?.used ?? '',
    tail,
  ].join('\u0000')
}

/**
 * The page a tap opens: the code-prefilled address when the site published one.
 * @param pending - the authorization in progress.
 * @returns the address to open, or to hand over for copying.
 */
export function confirmationUrl(pending: NearTokenPendingAuthorization): string {
  return pending.verificationUriComplete !== '' ? pending.verificationUriComplete : pending.verificationUri
}

/**
 * The address as an `https` link the App accepts.
 *
 * The bridge refuses anything else, and a site served over plain http during
 * development is a real case, so such an address is handed over for copying
 * instead of being dropped.
 * @param address - any address.
 * @returns the normalized https address, or undefined.
 */
function httpsOnly(address: string): string | undefined {
  try {
    const parsed = new URL(address)
    return parsed.protocol === 'https:' ? parsed.href : undefined
  } catch (_error) {
    return undefined
  }
}

/** The clock the watcher and the freshness loop read, injectable for tests. */
export interface AuthorizationWatchClock {
  /** Epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number
  /** Schedules one callback; defaults to `setTimeout`. */
  readonly setTimeout?: (callback: () => void, ms: number) => unknown
  /** Cancels a scheduled callback; defaults to `clearTimeout`. */
  readonly clearTimeout?: (handle: unknown) => void
}

/** What {@link createAuthorizationWatcher} takes. */
export interface AuthorizationWatcherOptions extends AuthorizationWatchClock {
  /** Gap between two phase reads; defaults to {@link WATCH_INTERVAL_MS}. */
  readonly intervalMs?: number
  /**
   * Where the phase comes from. A panel passes its own cache, so the watcher
   * never reaches the site; omitted, it reads `deps.account.status()`.
   */
  readonly status?: () => NearTokenStatus | undefined | Promise<NearTokenStatus | undefined>
}

/** A running watcher. */
export interface AuthorizationWatcher {
  /** Stop polling; a second call is a no-op. */
  stop(): void
}

/**
 * Watch one device authorization's phase until it moves.
 *
 * The acceptance side of the flow happens in the user's browser, so the only
 * thing this side can do is look again: it reads the phase every `intervalMs`,
 * and the first read that is no longer `pending` — a grant, a refusal, an
 * expiry — asks for one redraw, then stops. Reads are serial, so two of them
 * never overlap and a stopped watcher never schedules a third.
 * @param deps - the account to poll and the refresh to ask for.
 * @param options - the clock, the cadence and where the phase comes from.
 * @returns the watcher, already running.
 */
export function createAuthorizationWatcher(
  deps: DshGoDeps,
  options: AuthorizationWatcherOptions = {},
): AuthorizationWatcher {
  const intervalMs = options.intervalMs ?? WATCH_INTERVAL_MS
  const now = options.now ?? (() => Date.now())
  const schedule = options.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const unschedule = options.clearTimeout ?? ((handle: unknown) => { clearTimeout(handle as ReturnType<typeof setTimeout>) })
  let stopped = false
  let handle: unknown
  let phase: AccountPhase | undefined
  let deadline = now() + WATCH_FALLBACK_MS

  const stop = (): void => {
    if (stopped) return
    stopped = true
    if (handle !== undefined) unschedule(handle)
    handle = undefined
  }

  // The one announcement: the view's structure moved on, and this watcher is done.
  const settle = (): void => {
    if (stopped) return
    stop()
    deps.refresh?.(ACCOUNT_PANEL_ID)
  }

  const readPhase = async (): Promise<NearTokenStatus | undefined> => {
    try {
      return await (options.status !== undefined ? options.status() : deps.account.status())
    } catch (_error) {
      // A read that failed proves nothing about the authorization; try again.
      return undefined
    }
  }

  const tick = async (): Promise<void> => {
    if (stopped) return
    const status = await readPhase()
    if (stopped) return
    if (status !== undefined) {
      const current = accountPhaseOf(status)
      if (current !== phase) {
        // The first read only records where the page stands; a later one that
        // differs is the change the App has to draw.
        if (phase !== undefined) {
          settle()
          return
        }
        phase = current
        if (current !== 'pending') {
          settle()
          return
        }
      }
      const expiresAt = status.pending?.expiresAt
      if (expiresAt !== undefined) deadline = expiresAt
    }
    if (now() >= deadline) {
      settle()
      return
    }
    handle = schedule(() => { void tick() }, intervalMs)
  }

  void tick()
  return { stop }
}

/** The account's display label: the site's name, and the handle behind it. */
function accountLabel(status: NearTokenStatus): string {
  const account = status.account
  if (account === undefined) return '—'
  if (account.displayName === '' || account.displayName === account.username) return account.username
  return account.username === '' ? account.displayName : `${account.displayName} @${account.username}`
}

/** The confirmation in progress: the code, its lifetime and the two ways out. */
function pendingBody(pending: NearTokenPendingAuthorization): DshGoView[] {
  const minutes = Math.max(1, Math.round((pending.expiresAt - Date.now()) / 60_000))
  return [
    { type: 'text', text: '已发起授权，请在浏览器中确认。', tone: 'muted' },
    { type: 'text', text: pending.userCode, style: { size: 'display', weight: 'bold', align: 'center' } },
    { type: 'text', text: `本次确认 ${minutes} 分钟内有效`, tone: 'muted', style: { align: 'center' } },
    {
      type: 'actions',
      items: [
        { label: '打开浏览器确认', action: 'open', icon: 'external', style: 'primary' },
        { label: '复制链接', action: 'copy', icon: 'copy' },
      ],
    },
    { type: 'text', text: confirmationUrl(pending), tone: 'muted', style: { size: 'caption' } },
    { type: 'actions', items: [{ label: '取消', action: 'cancel', icon: 'clear' }] },
  ]
}

/** The connected card: what the wallet holds, whose it is, and what to do next. */
function connectedBody(status: NearTokenStatus): DshGoView[] {
  const account = status.account
  return [
    {
      type: 'row',
      children: [
        { type: 'metric', label: '剩余额度', value: account?.balance ?? '—' },
        { type: 'metric', label: '已用额度', value: account?.used ?? '—' },
      ],
    },
    {
      type: 'keyValue',
      items: [
        { label: '账号', value: accountLabel(status) },
        { label: '分组', value: account?.group === undefined || account.group === '' ? '—' : account.group },
        { label: 'API 令牌', value: status.tokenName },
      ],
    },
    {
      type: 'actions',
      items: [
        { label: '刷新余额', action: 'refresh', icon: 'refresh', style: 'primary' },
        { label: '断开连接', action: 'disconnect', icon: 'power' },
      ],
    },
  ]
}

/** The offer made before anything is connected. */
function disconnectedBody(status: NearTokenStatus): DshGoView[] {
  return [
    { type: 'text', text: '尚未连接 NearToken 账号。' },
    { type: 'text', text: status.baseURL, tone: 'muted', style: { size: 'caption' } },
    { type: 'actions', items: [{ label: '连接', action: 'connect', icon: 'link', style: 'primary' }] },
  ]
}

/**
 * The page before the first read lands.
 * @returns a one-line view; the App asks again once the cache is filled.
 */
export function accountSkeletonView(): DshGoView {
  return { v: 2, type: 'stack', children: [{ type: 'callout', tone: 'info', text: '正在读取连接状态…' }] }
}

/**
 * The page for one cached snapshot.
 * @param status - the account's current state.
 * @param failure - why the last tap or background read failed, when it did.
 * @returns the view tree; a reported failure rides at the top.
 */
export function accountView(status: NearTokenStatus, failure: string | undefined = undefined): DshGoView {
  const children: DshGoView[] = []
  const reported = status.error !== undefined && status.error !== '' ? status.error : failure
  if (reported !== undefined && reported !== '') {
    children.push({ type: 'callout', tone: 'bad', text: brief(reported) })
  }
  if (status.pending !== undefined) children.push(...pendingBody(status.pending))
  else if (status.configured) children.push(...connectedBody(status))
  else children.push(...disconnectedBody(status))
  return { v: 2, type: 'stack', children }
}

/** What {@link accountPanel} may be told, for tests that drive the clock. */
export interface AccountPanelOptions {
  /** The authorization watcher's clock, cadence and phase source. */
  readonly watch?: AuthorizationWatcherOptions
  /** The clock the freshness loop reads; defaults to the platform timers. */
  readonly clock?: AuthorizationWatchClock
}

/**
 * The account panel.
 *
 * One instance owns one cache, one authorization watcher and one freshness
 * loop, so a tap that starts a second attempt retires the previous timer before
 * another exists.
 * @param deps - the account and the way to ask the App to re-read the view.
 * @param options - the clocks; omitted outside tests.
 * @returns the panel definition the bundle patch registers.
 */
export function accountPanel(deps: DshGoDeps, options: AccountPanelOptions = {}): DshGoPanelDef {
  const clock = options.clock ?? {}
  const now = clock.now ?? (() => Date.now())
  const later = clock.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const cancelLater = clock.clearTimeout ?? ((handle: unknown) => { clearTimeout(handle as ReturnType<typeof setTimeout>) })

  /** The last status a background read landed; the view draws only this. */
  let cached: NearTokenStatus | undefined
  /** When that snapshot was read, for the staleness check. */
  let loadedAt: number | undefined
  /** Whether a read is on the wire, so a second one is not started. */
  let loading = false
  /** Why the last tap started here failed, until a later one succeeds. */
  let lastError: string | undefined
  /** Why the last background read failed, until one succeeds. */
  let readError: string | undefined
  /** What the App has already been shown or told about; a repeat stays silent. */
  let rendered = summaryKey(undefined, undefined, undefined)
  let watcher: AuthorizationWatcher | undefined

  const stopWatching = (): void => {
    watcher?.stop()
    watcher = undefined
  }

  /** Ask the App for a fresh view, unless it already has this one. */
  const announce = (): void => {
    const key = summaryKey(cached, lastError, readError)
    if (key === rendered) return
    rendered = key
    deps.refresh?.(ACCOUNT_PANEL_ID)
  }

  const startWatching = (): void => {
    stopWatching()
    watcher = createAuthorizationWatcher(
      // The watcher only looks at the cache; the freshness loop is what reads.
      { ...deps, refresh: () => { announce() } },
      { ...options.watch, status: () => cached },
    )
  }

  /**
   * Read the account once and fold the answer into the cache.
   *
   * The only place in this panel that waits for the site. Callers are always a
   * tap's promise chain, a view that found nothing cached, or the freshness
   * loop — never a path the bridge is timing.
   * @returns after the cache was updated, or the read failed.
   */
  const ensure = async (): Promise<void> => {
    if (loading) return
    loading = true
    try {
      cached = await deps.account.status()
      loadedAt = now()
      readError = undefined
      // An authorization that is gone (granted, refused, expired) has nothing
      // left to watch, so the timer never outlives the code it was watching.
      if (cached.pending === undefined) stopWatching()
    } catch (error) {
      readError = messageOf(error)
      loadedAt = now()
    } finally {
      loading = false
    }
    announce()
  }

  /**
   * Land one step's outcome, then read the account again.
   * @param step - the running request; nothing waits for it here.
   */
  const report = (step: Promise<unknown>): void => {
    void step.then(() => {
      lastError = undefined
      void ensure()
    }, (error: unknown) => {
      lastError = messageOf(error)
      announce()
    })
  }

  /** Whether the cache is old enough that the next view should refresh it. */
  const stale = (): boolean => {
    if (loadedAt === undefined) return true
    const window = cached?.pending === undefined ? FRESH_MS : PENDING_FRESH_MS
    return now() - loadedAt >= window
  }

  /** The pending record a copy or open tap works on, read from the cache alone. */
  const pendingNow = (): NearTokenPendingAuthorization | undefined => cached?.pending

  const actions: Record<string, DshGoHandler> = {
    /**
     * Start one device authorization.
     *
     * Asking the site for a code is a network round trip, so the tap answers a
     * toast and the answer lands later: a code starts the watcher, a refusal is
     * kept for the page to state, and either way the cache is read back.
     */
    connect(): DshGoEffect[] {
      stopWatching()
      void deps.account.begin().then((outcome) => {
        if (outcome.status === 'pending') {
          lastError = undefined
          startWatching()
        } else {
          lastError = outcome.message
        }
        void ensure()
      }, (error: unknown) => {
        lastError = messageOf(error)
        announce()
      })
      return [{ type: 'toast', text: CONNECTING }]
    },
    /** Abandon the authorization in progress; withdrawing it is local work. */
    async cancel(): Promise<DshGoEffect[]> {
      stopWatching()
      await deps.account.cancel()
      void ensure()
      return [{ type: 'refresh', id: ACCOUNT_PANEL_ID }]
    },
    /** Read the wallet again: the site moves these numbers with every request. */
    refresh(): DshGoEffect[] {
      report(deps.account.refreshWallet())
      return [{ type: 'toast', text: REFRESHING }]
    },
    /** Forget the stored key, and ask the site to revoke it. */
    disconnect(): DshGoEffect[] {
      stopWatching()
      report(deps.account.signOut())
      return [{ type: 'toast', text: DISCONNECTING }]
    },
    /** Hand the confirmation page to the App, which confirms the domain first. */
    open(): DshGoEffect[] | undefined {
      const pending = pendingNow()
      if (pending === undefined) return undefined
      const address = confirmationUrl(pending)
      const link = httpsOnly(address)
      if (link !== undefined) return [{ type: 'link', url: link }]
      return [{ type: 'copy', text: address }, { type: 'toast', text: MANUAL_OPEN }]
    },
    /** Put the confirmation address on the clipboard. */
    copy(): DshGoEffect[] | undefined {
      const pending = pendingNow()
      if (pending === undefined) return undefined
      return [{ type: 'copy', text: confirmationUrl(pending) }, { type: 'toast', text: COPIED }]
    },
  }

  return {
    // Pure cache read: no await, no request, so the view budget is the few
    // microseconds of building the tree no matter what the site is doing.
    view: (_scope: DshGoScope, _caps: DshGoCaps): DshGoView => {
      rendered = summaryKey(cached, lastError, readError)
      const status = cached
      // Nothing drawn yet. The read is started from `data`, never from here: a
      // view is fetched before the App subscribes to the feed, so a refresh that
      // fires while the first read is still running would reach no subscriber and
      // the panel would sit on its skeleton until it was reopened.
      if (status === undefined) return accountSkeletonView()
      if (stale()) void ensure()
      return accountView(status, lastError ?? readError)
    },
    // A live subscription is the panel saying "still open", so the freshness
    // loop lives exactly as long as the App keeps listening.
    data: (_scope: DshGoScope, emit) => {
      let stopped = false
      let handle: unknown
      const loop = async (): Promise<void> => {
        if (stopped) return
        if (cached === undefined) scheduleRedraw(deps.refresh, ACCOUNT_PANEL_ID)
        await ensure()
        if (stopped) return
        const phase = cached === undefined ? 'idle' : accountPhaseOf(cached)
        emit({ phase })
        handle = later(() => { void loop() }, phase === 'pending' ? PENDING_FRESH_MS : FRESH_MS)
      }
      void loop()
      return () => {
        stopped = true
        if (handle !== undefined) cancelLater(handle)
        handle = undefined
      }
    },
    actions,
  }
}
