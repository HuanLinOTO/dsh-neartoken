/**
 * The usage panel: one window of what the account spent and billed, with the
 * per-bucket token series and the models behind it.
 *
 * Like the account page, the view path stays off the network: `usage()` reads
 * the wallet and the usage endpoint, so a view only draws the snapshot the last
 * background read landed (a one-line skeleton while there is none) and asks for
 * a redraw once the read settles. Each conversation keeps its own window, and a
 * root panel keeps one too, because the same panel opens from several places.
 *
 * @module
 */
import { USAGE_RANGES, isUsageRange } from '../../protocol.ts'
import type {
  NearTokenUsageBucket, NearTokenUsageRange, NearTokenUsageState, NearTokenUsageWindow,
} from '../../protocol.ts'
import { scheduleRedraw } from './redraw.ts'
import type { DshGoCaps, DshGoDeps, DshGoEffect, DshGoEvent, DshGoHandler, DshGoPanelDef, DshGoScope, DshGoView } from './types.ts'

/** The panel id the bundle patch declares, and what every refresh effect names. */
export const USAGE_PANEL_ID = 'usage'

/** How many points one series may carry, which is the chart's own ceiling. */
const MAX_POINTS = 60

/** How many models keep their own row before the rest fold into one. */
const MAX_MODEL_ROWS = 5

/** The window a panel shows before anyone picked one. */
const DEFAULT_RANGE: NearTokenUsageRange = 'day'

/** How old a snapshot may be before the next view asks for a fresh one. */
export const FRESH_MS = 30_000

/** The longest failure one line states; a thrown value can be anything. */
const MAX_FAILURE_CHARS = 200

/** The label each window carries in the switch. */
const RANGE_LABELS: Readonly<Record<NearTokenUsageRange, string>> = { day: '日', week: '周', month: '月' }

/** The window each scope last picked, keyed by conversation. */
const ranges = new Map<string, NearTokenUsageRange>()

/**
 * One failure as a line the page can hold.
 * @param message - whatever the read threw.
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

/**
 * The state key one scope stores its window under.
 * @param scope - where the panel is drawn.
 * @returns the conversation id, or `root` for a panel with no conversation.
 */
export function usageRangeKey(scope: DshGoScope): string {
  return scope.sessionId ?? 'root'
}

/**
 * The window a scope is looking at.
 * @param scope - where the panel is drawn.
 * @returns the picked window, or the day before any pick.
 */
export function storedRange(scope: DshGoScope): NearTokenUsageRange {
  return ranges.get(usageRangeKey(scope)) ?? DEFAULT_RANGE
}

/**
 * Remember one scope's window.
 * @param scope - where the pick happened.
 * @param range - the window to show next.
 */
function storeRange(scope: DshGoScope, range: NearTokenUsageRange): void {
  ranges.set(usageRangeKey(scope), range)
}

/** The window one tap picked.
 *
 * A `segmented` control answers `{ bind, value }` (its field's draft) while an
 * `options` list answers `{ value }`; both carry the picked window under the
 * same key, so one reader serves both.
 */
function rangeOf(event: DshGoEvent): NearTokenUsageRange | undefined {
  const value = event.value
  if (typeof value !== 'object' || value === null) return undefined
  const picked = (value as { value?: unknown }).value
  return isUsageRange(picked) ? picked : undefined
}

/**
 * What one cached answer would draw, as one comparable string.
 *
 * A read that changed nothing must stay silent: the App would otherwise fetch
 * the same page every few seconds for no reason.
 * @param range - the window the answer belongs to.
 * @param state - the cached answer, absent before the first read lands.
 * @param failure - why the last read of this window failed.
 * @returns the summary.
 */
function usageKey(
  range: NearTokenUsageRange,
  state: NearTokenUsageState | undefined,
  failure: string | undefined,
): string {
  if (failure !== undefined) return `${range}|fail|${failure}`
  if (state === undefined) return `${range}|none`
  if (state.available === false) return `${range}|refused|${state.reason}`
  const models = state.models.map((entry) => `${entry.model}:${String(entry.tokens)}`).join(',')
  const buckets = state.buckets.map((bucket) => String(bucketTokens(bucket))).join(',')
  return `${range}|${state.spent}|${state.balance}|${String(state.tokens)}|${models}|${buckets}`
}

/** One digit, padded. */
function two(value: number): string {
  return value < 10 ? `0${String(value)}` : String(value)
}

/** The clock time a bucket starts at, in the reading device's own zone. */
function clockLabel(seconds: number): string {
  const at = new Date(seconds * 1_000)
  return `${two(at.getHours())}:${two(at.getMinutes())}`
}

/** The calendar day a bucket starts on. */
function dayLabel(seconds: number): string {
  const at = new Date(seconds * 1_000)
  return `${String(at.getMonth() + 1)}/${String(at.getDate())}`
}

/**
 * One bucket's axis label.
 * @param seconds - bucket start, epoch seconds.
 * @param range - the window the bucket belongs to.
 * @returns a clock for a day, a date otherwise.
 */
function bucketLabel(seconds: number, range: NearTokenUsageRange): string {
  return range === 'day' ? clockLabel(seconds) : dayLabel(seconds)
}

/** The tokens one bucket billed. */
function bucketTokens(bucket: NearTokenUsageBucket): number {
  return bucket.models.reduce((sum, entry) => sum + entry.tokens, 0)
}

/**
 * A token count as one short string.
 * @param tokens - the count.
 * @returns the count, folded to 万 above ten thousand.
 */
function formatTokens(tokens: number): string {
  if (tokens < 10_000) return String(tokens)
  return `${(tokens / 10_000).toFixed(1)} 万`
}

/** One series, ready for the chart. */
interface Points {
  readonly labels: string[]
  readonly values: number[]
}

/**
 * The buckets as at most {@link MAX_POINTS} points.
 *
 * A month of hourly buckets is more points than one drawing may carry, so
 * neighbouring buckets fold together; the folded point keeps the first label of
 * its group and the summed tokens behind it.
 * @param buckets - the window's buckets, oldest first.
 * @param range - the window they belong to.
 * @returns the labels and the values, of equal length.
 */
function pointsOf(buckets: readonly NearTokenUsageBucket[], range: NearTokenUsageRange): Points {
  const stride = Math.max(1, Math.ceil(buckets.length / MAX_POINTS))
  const labels: string[] = []
  const values: number[] = []
  for (let at = 0; at < buckets.length; at += stride) {
    const bucket = buckets[at]
    if (bucket === undefined) break
    labels.push(bucketLabel(bucket.timestamp, range))
    values.push(buckets.slice(at, at + stride).reduce((sum, entry) => sum + bucketTokens(entry), 0))
  }
  return { labels, values }
}

/**
 * One model's share of the window.
 * @param tokens - what it billed.
 * @param total - what the whole window billed.
 * @returns a percentage, or the raw count when no token was billed at all.
 */
function shareLabel(tokens: number, total: number): string {
  if (total <= 0) return formatTokens(tokens)
  return `${String(Math.round((tokens / total) * 100))}%`
}

/**
 * The models as rows, largest first, with the tail folded into one.
 * @param models - the window's per-model totals.
 * @returns at most {@link MAX_MODEL_ROWS} named rows plus the folded one.
 */
function modelRows(models: NearTokenUsageWindow['models']): DshGoView[] {
  const ranked = [...models].sort((left, right) => right.tokens - left.tokens)
  const total = ranked.reduce((sum, entry) => sum + entry.tokens, 0)
  const rows: DshGoView[] = ranked
    .slice(0, MAX_MODEL_ROWS)
    .map((entry) => ({ title: entry.model, trailing: shareLabel(entry.tokens, total) }))
  const rest = ranked.slice(MAX_MODEL_ROWS)
  if (rest.length > 0) {
    rows.push({
      title: '其他',
      trailing: shareLabel(rest.reduce((sum, entry) => sum + entry.tokens, 0), total),
    })
  }
  return rows
}

/** The range switch: a v2 segmented control, or the v1 option list an older App can draw. */
function rangeControl(range: NearTokenUsageRange, caps: DshGoCaps | undefined): DshGoView {
  const options = USAGE_RANGES.map((option) => ({ label: RANGE_LABELS[option], value: option }))
  if (caps?.components?.includes('segmented') === true) {
    // A v2 input is editable only through a writable binding, so the stored
    // window is what the panel's data function pushes to this path.
    return { type: 'segmented', label: '区间', options, bind: 'data.range', onChange: 'range' }
  }
  // An App without stepped inputs draws the same choice as one option list, and
  // answers the same `{ value }` shape.
  return { type: 'options', id: 'range', options, selected: range }
}

/** The numbers of one window that answered. */
function windowBody(usage: NearTokenUsageWindow): DshGoView[] {
  const body: DshGoView[] = [
    {
      type: 'row',
      children: [
        { type: 'metric', label: '消耗', value: usage.spent === '' ? '—' : usage.spent },
        { type: 'metric', label: 'Token', value: formatTokens(usage.tokens) },
      ],
    },
    {
      type: 'keyValue',
      items: [
        { label: '余额', value: usage.balance === '' ? '—' : usage.balance },
        { label: '区间', value: `${dayLabel(usage.start)} – ${dayLabel(usage.end)}` },
      ],
    },
  ]
  // A window the site billed nothing in is the one case the drawing cannot
  // speak for, so the page says it in words instead.
  if (usage.tokens === 0 && usage.models.length === 0) {
    body.push({ type: 'callout', tone: 'info', text: '这段时间没有用量。' })
    return body
  }
  const points = pointsOf(usage.buckets, usage.range)
  if (points.values.length > 0) {
    body.push({
      type: 'chart',
      kind: 'bar',
      categories: points.labels,
      series: [{ name: 'Token', values: points.values }],
      unit: 'token',
    })
  }
  const rows = modelRows(usage.models)
  if (rows.length > 0) body.push({ type: 'list', items: rows })
  return body
}

/** What one view request knows. */
interface UsageViewInput {
  readonly range: NearTokenUsageRange
  readonly caps: DshGoCaps | undefined
  readonly state: NearTokenUsageState | undefined
  readonly failure: string | undefined
}

/**
 * The page before the first read of this window lands.
 * @returns a one-line view carrying the switch, so the window can still be moved.
 */
export function usageSkeletonView(range: NearTokenUsageRange, caps: DshGoCaps | undefined): DshGoView {
  return {
    v: 2,
    type: 'stack',
    children: [
      rangeControl(range, caps),
      { type: 'callout', tone: 'info', text: '正在读取用量…' },
    ],
  }
}

/**
 * The page for one cached answer.
 * @param input - the window, the App's capabilities, and what the read answered.
 * @returns the view tree; a refusal or a throw is one line under the switch.
 */
export function usageView(input: UsageViewInput): DshGoView {
  const children: DshGoView[] = [rangeControl(input.range, input.caps)]
  if (input.failure !== undefined) {
    children.push({ type: 'callout', tone: 'bad', text: `用量读取失败：${brief(input.failure)}` })
  } else if (input.state === undefined) {
    children.push({ type: 'callout', tone: 'warn', text: '暂时无法从站点读取用量。' })
  } else if (input.state.available === false) {
    children.push({
      type: 'callout',
      tone: 'warn',
      text: input.state.reason === 'unsupported' ? '站点未提供用量统计。' : '暂时无法从站点读取用量。',
    })
  } else {
    children.push(...windowBody(input.state))
  }
  return { v: 2, type: 'stack', children }
}

/** What {@link usagePanel} may be told, for tests that drive the clock. */
export interface UsagePanelOptions {
  /** Epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number
}

/**
 * The usage panel.
 * @param deps - the account and the way to ask the App to re-read the view.
 * @param options - the clock; omitted outside tests.
 * @returns the panel definition the bundle patch registers.
 */
export function usagePanel(deps: DshGoDeps, options: UsagePanelOptions = {}): DshGoPanelDef {
  const now = options.now ?? (() => Date.now())
  /** The last answer of each window, shared by every surface asking for it. */
  const snapshots = new Map<NearTokenUsageRange, NearTokenUsageState>()
  /** Why the last read of one window failed. */
  const failures = new Map<NearTokenUsageRange, string>()
  /** When each window was read, for the staleness check. */
  const readAt = new Map<NearTokenUsageRange, number>()
  /** The windows with a read on the wire, so a second one is not started. */
  const reading = new Set<NearTokenUsageRange>()
  /** What the App has already been shown or told about, per window. */
  const rendered = new Map<NearTokenUsageRange, string>()

  const announce = (range: NearTokenUsageRange): void => {
    const key = usageKey(range, snapshots.get(range), failures.get(range))
    if (rendered.get(range) === key) return
    rendered.set(range, key)
    deps.refresh?.(USAGE_PANEL_ID)
  }

  /**
   * Read one window and fold the answer into the cache.
   *
   * The only place in this panel that waits for the site; callers are a view
   * that found nothing (or something old) and the data subscription, never a
   * path the bridge is timing.
   * @param range - the window to read.
   * @returns after the cache was updated, or the read failed.
   */
  const ensure = async (range: NearTokenUsageRange): Promise<void> => {
    if (reading.has(range)) return
    reading.add(range)
    try {
      const answer = await deps.account.usage(range)
      snapshots.set(range, answer)
      failures.delete(range)
      readAt.set(range, now())
    } catch (error) {
      failures.set(range, messageOf(error))
      readAt.set(range, now())
    } finally {
      reading.delete(range)
    }
    announce(range)
  }

  /** Whether a window's answer is old enough that the next view should refresh it. */
  const stale = (range: NearTokenUsageRange): boolean => {
    const at = readAt.get(range)
    return at === undefined || now() - at >= FRESH_MS
  }

  const actions: Record<string, DshGoHandler> = {
    /** Move the switch; the page redraws from the newly stored window. */
    range(scope: DshGoScope, event: DshGoEvent): DshGoEffect[] | undefined {
      const picked = rangeOf(event)
      if (picked === undefined) return undefined
      storeRange(scope, picked)
      // The window may already be cached; a view that finds it old asks anyway.
      return [{ type: 'refresh', id: USAGE_PANEL_ID }]
    },
  }

  return {
    // Pure cache read: the only work here is building the tree.
    view: (scope: DshGoScope, caps: DshGoCaps): DshGoView => {
      const range = storedRange(scope)
      const state = snapshots.get(range)
      const failure = failures.get(range)
      rendered.set(range, usageKey(range, state, failure))
      // Nothing drawn yet: the read is started from `data` (see the note there),
      // because a view is fetched before the App subscribes to the feed.
      if (state === undefined && failure === undefined) return usageSkeletonView(range, caps)
      if (stale(range)) void ensure(range)
      return usageView({ range, caps, state, failure })
    },
    // The switch is a bound v2 input: the App reads the stored window from here
    // and keeps its local draft on the same path. A subscription also means the
    // panel is open, so the current window is read at least once.
    data: (scope, emit) => {
      const range = storedRange(scope)
      emit({ range })
      // The first read starts here, and one redraw is scheduled just after the
      // subscription exists; a refresh fired while the view response was still
      // being built would reach nobody.
      if (snapshots.get(range) === undefined) scheduleRedraw(deps.refresh, USAGE_PANEL_ID)
      if (snapshots.get(range) === undefined || stale(range)) void ensure(range)
    },
    actions,
  }
}
