/**
 * Independent Right-Sidebar Spotlight panel optimized for smooth 60/120fps scrolling:
 * - Level-1 consumes lightweight pre-folded summaries via incremental `afterSeq`
 *   polling and renders a single GPU-translated slice with 0 sticky layers.
 * - Level-2 fetches the full trace lazily by `callId` (with LRU cache) and uses a
 *   2-column split with ONLY 1 sticky gutter layer total for horizontal scroll.
 * - Hysteresis window bucketing cuts React commits during scroll by >10x, cached
 *   viewport dimensions eliminate scroll-time forced reflows, and long lines are
 *   display-capped to protect browser text shaping.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import type {
  SpotlightDiagnostics,
  SpotlightReason,
  SpotlightTrace,
  SpotlightTraceLine,
  SpotlightTraceSummary,
} from '../protocol.ts'
import type { NearTokenApi } from './api.ts'
import css from './SpotlightSidebarPanel.module.css'

const HEADER_HEIGHT = 36
const LINE_HEIGHT = 21
const FOLD_HEIGHT = 20
const SPACER_HEIGHT = 8
const BUFFER_ROWS = 24
const RECOMPUTE_MARGIN = 8
const POLL_MS = 1_500
const STICKY_BOTTOM_PX = 48
const MAX_CLIENT_TRACES = 100
const MAX_DETAIL_CACHE = 12
const DETAIL_LINE_MAX_CHARS = 1_200

const REASON_LABELS: Record<SpotlightReason, string> = {
  a: '得分命中',
  s: '结构保留',
  n: '意图点名',
  c: '邻域上下文',
  r: '已见去重',
  f: '结构折叠',
  b: '预算省略',
  '-': '未标记',
}

/** Precomputed frozen heatmap styles (0..100%) to avoid per-row allocations during scroll. */
const HEAT_STYLES: readonly (readonly [string, CSSProperties])[] = Array.from({ length: 101 }, (_, pct) => {
  const heat = pct / 100
  const alpha = (0.06 + Math.pow(heat, 1.5) * 0.72).toFixed(3)
  return [
    String(pct),
    {
      backgroundColor: `rgba(16, 185, 129, ${alpha})`,
      color: heat >= 0.78 ? '#ffffff' : 'var(--dsw-alias-label-primary, inherit)',
    },
  ] as const
})

const DROPPED_HEAT_STYLES: readonly (readonly [string, CSSProperties])[] = Array.from({ length: 101 }, (_, pct) => {
  const heat = pct / 100
  const alpha = (0.03 + Math.pow(heat, 1.5) * 0.34).toFixed(3)
  return [
    String(pct),
    {
      backgroundColor: `rgba(16, 185, 129, ${alpha})`,
      color: 'var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.6))',
    },
  ] as const
})

type ListVirtualItem =
  | { readonly kind: 'header'; readonly key: string; readonly height: number; readonly trace: SpotlightTraceSummary }
  | { readonly kind: 'line'; readonly key: string; readonly height: number; readonly line: SpotlightTraceLine }
  | { readonly kind: 'fold'; readonly key: string; readonly height: number; readonly traceId: string; readonly count: number; readonly fromNo: number; readonly toNo: number }
  | { readonly kind: 'spacer'; readonly key: string; readonly height: number }

function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms'
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(2)}s`
  return `${String(Math.round(ms))}ms`
}

function formatSavedTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return ''
  if (tokens >= 1_000) return `-${(tokens / 1_000).toFixed(1)}k`
  return `-${String(Math.round(tokens))}`
}

function formatDetailLine(text: string): string {
  if (text.length <= DETAIL_LINE_MAX_CHARS) return text
  return `${text.slice(0, DETAIL_LINE_MAX_CHARS)} … [+${String(text.length - DETAIL_LINE_MAX_CHARS)} chars]`
}

function heatCellProps(line: SpotlightTraceLine, muted = false): readonly [string, CSSProperties | undefined] {
  if (line.heat === null || !Number.isFinite(line.heat)) return ['·', undefined]
  const pct = Math.max(0, Math.min(100, Math.round(line.heat * 100)))
  const table = muted ? DROPPED_HEAT_STYLES : HEAT_STYLES
  return table[pct]!
}

function buildLineTooltip(line: SpotlightTraceLine): string {
  const reasonLabel = REASON_LABELS[line.why] ?? line.why
  if (line.score !== null && Number.isFinite(line.score)) {
    const heatPct = line.heat !== null && Number.isFinite(line.heat)
      ? Math.max(0, Math.min(100, Math.round(line.heat * 100)))
      : 0
    return `热度 ${String(heatPct)}% · 原始分 ${line.score.toFixed(4)} · ${reasonLabel} (${line.why})`
  }
  return `${reasonLabel} (${line.why})`
}

function setLazyLineTooltip(event: MouseEvent<HTMLElement>, line: SpotlightTraceLine): void {
  if (event.currentTarget.title === '') {
    event.currentTarget.title = buildLineTooltip(line)
  }
}

function findStartIndex(offsets: readonly number[], heights: readonly number[], scrollTop: number): number {
  let lo = 0
  let hi = offsets.length - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((offsets[mid] ?? 0) + (heights[mid] ?? 0) >= scrollTop) {
      ans = mid
      hi = mid - 1
    } else {
      lo = mid + 1
    }
  }
  return ans
}

function computeVisibleBounds(
  offsets: readonly number[],
  heights: readonly number[],
  scrollTop: number,
  viewportHeight: number,
): readonly [number, number] {
  const len = offsets.length
  if (len === 0) return [0, 0]
  const visStart = findStartIndex(offsets, heights, scrollTop)
  let visEnd = visStart
  const limitY = scrollTop + viewportHeight
  while (visEnd < len && (offsets[visEnd] ?? 0) <= limitY) visEnd++
  return [visStart, visEnd]
}

function computeDetailVisibleBounds(
  len: number,
  scrollTop: number,
  viewportHeight: number,
): readonly [number, number] {
  if (len === 0) return [0, 0]
  const visStart = Math.max(0, Math.min(len - 1, Math.floor(scrollTop / LINE_HEIGHT)))
  const visEnd = Math.min(len, Math.ceil((scrollTop + viewportHeight) / LINE_HEIGHT) + 1)
  return [visStart, visEnd]
}

/** Apply hysteresis so scrolling stays native without re-rendering React every single row. */
function nextWindowRange(
  prev: readonly [number, number],
  visStart: number,
  visEnd: number,
  len: number,
  force: boolean,
): readonly [number, number] {
  if (len === 0) return (prev[0] === 0 && prev[1] === 0) ? prev : [0, 0]
  if (!force) {
    const [curStart, curEnd] = prev
    const needStart = Math.max(0, visStart - RECOMPUTE_MARGIN)
    const needEnd = Math.min(len, visEnd + RECOMPUTE_MARGIN)
    if (curStart < curEnd && curStart <= needStart && curEnd >= needEnd && curEnd <= len) {
      return prev
    }
  }
  const nextStart = Math.max(0, visStart - BUFFER_ROWS)
  const nextEnd = Math.min(len, visEnd + BUFFER_ROWS)
  return (prev[0] === nextStart && prev[1] === nextEnd) ? prev : [nextStart, nextEnd]
}

/** Merge incremental trace summaries while preserving object identity for unchanged cards. */
function mergeSummaries(
  prev: readonly SpotlightTraceSummary[],
  incoming: readonly SpotlightTraceSummary[],
  incremental: boolean,
): readonly SpotlightTraceSummary[] {
  if (!incremental) {
    if (prev.length === 0) return incoming
    // Preserve references for unchanged callId+seq entries on full refresh too.
    const byId = new Map<string, SpotlightTraceSummary>()
    for (const item of prev) byId.set(item.callId, item)
    let changed = incoming.length !== prev.length
    const next = incoming.map((item, idx) => {
      const existing = byId.get(item.callId)
      if (existing !== undefined && existing.seq === item.seq) {
        if (prev[idx] !== existing) changed = true
        return existing
      }
      changed = true
      return item
    })
    return changed ? next : prev
  }
  if (incoming.length === 0) return prev
  const incomingIds = new Set(incoming.map(item => item.callId))
  const kept = prev.filter(item => !incomingIds.has(item.callId))
  const merged = [...kept, ...incoming]
  return merged.length > MAX_CLIENT_TRACES ? merged.slice(-MAX_CLIENT_TRACES) : merged
}

/** Lightweight Level-1 line row: 4 DOM nodes, CSS Grid, 0 sticky layers. */
const ListLineRow = memo(function ListLineRow({ line }: { readonly line: SpotlightTraceLine }) {
  const [heatText, scoreStyle] = heatCellProps(line, false)
  const handleMouseEnter = useCallback((event: MouseEvent<HTMLDivElement>) => {
    setLazyLineTooltip(event, line)
  }, [line])
  return (
    <div className={line.kept ? `${css.listLineRow} ${css.listLineKept}` : css.listLineRow}>
      <div className={css.scoreCell} style={scoreStyle} onMouseEnter={handleMouseEnter}>{heatText}</div>
      <div className={css.lineNo} onMouseEnter={handleMouseEnter}>{line.no}</div>
      <div className={css.listLineText}>{line.text}</div>
    </div>
  )
})

const TraceHeaderRow = memo(function TraceHeaderRow({
  trace, onOpen,
}: {
  readonly trace: SpotlightTraceSummary
  readonly onOpen: (callId: string) => void
}) {
  const savedLabel = formatSavedTokens(trace.savedTokens)
  const visibleSteps = trace.steps.filter(step => step !== 'none')
  return (
    <div
      role="button"
      tabIndex={0}
      className={css.cardHeader}
      title={`${trace.model} · ${trace.thinking} · ${visibleSteps.join(' + ') || 'none'} · 点击查看完整`}
      onClick={() => { onOpen(trace.callId) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(trace.callId)
        }
      }}
    >
      <div className={css.cardHeaderLeft}>
        <span className={css.toolBadge}>{trace.toolName}</span>
        {visibleSteps.slice(0, 2).map(step => (
          <span key={step} className={css.stepBadge}>{step}</span>
        ))}
        <span className={css.summary}>{trace.summary}</span>
      </div>
      <div className={css.cardHeaderRight}>
        {savedLabel !== '' ? <span className={css.savedBadge}>{savedLabel} tok</span> : null}
        <span className={css.cardStats}>{trace.keptLines}/{trace.totalLines}</span>
        <span className={css.latencyText}>{formatLatency(trace.latencyMs)}</span>
        <span className={css.chevron} aria-hidden="true">›</span>
      </div>
    </div>
  )
})

const FoldDividerRow = memo(function FoldDividerRow({
  traceId, count, fromNo, toNo, onOpen,
}: {
  readonly traceId: string
  readonly count: number
  readonly fromNo: number
  readonly toNo: number
  readonly onOpen: (callId: string) => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className={css.foldRow}
      title={`点击展开第 ${String(fromNo)}-${String(toNo)} 行`}
      onClick={() => { onOpen(traceId) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(traceId)
        }
      }}
    >
      ⋯ {count} 行 ({fromNo}–{toNo})
    </div>
  )
})

const DetailGutterRow = memo(function DetailGutterRow({ line }: { readonly line: SpotlightTraceLine }) {
  const [heatText, scoreStyle] = heatCellProps(line, !line.kept)
  const handleMouseEnter = useCallback((event: MouseEvent<HTMLDivElement>) => {
    setLazyLineTooltip(event, line)
  }, [line])
  return (
    <div
      className={line.kept ? `${css.gutterRow} ${css.gutterKept}` : `${css.gutterRow} ${css.gutterDropped}`}
      onMouseEnter={handleMouseEnter}
    >
      <div className={css.scoreCell} style={scoreStyle}>{heatText}</div>
      <div className={css.whyCell}>{line.why}</div>
      <div className={css.detailLineNo}>{line.no}</div>
    </div>
  )
})

const DetailCodeRow = memo(function DetailCodeRow({ line }: { readonly line: SpotlightTraceLine }) {
  return (
    <div className={line.kept ? `${css.codeRow} ${css.codeKept}` : `${css.codeRow} ${css.codeDropped}`}>
      {formatDetailLine(line.text)}
    </div>
  )
})

export function makeSpotlightSidebarPanel(api: NearTokenApi) {
  return memo(function SpotlightSidebarPanel(props: { readonly sessionId?: string }) {
    const sessionId = props.sessionId
    const [scopeAll, setScopeAll] = useState(sessionId === undefined)
    const [keptOnly, setKeptOnly] = useState(false)
    const [selectedCallId, setSelectedCallId] = useState<string | undefined>(undefined)
    const [summaries, setSummaries] = useState<readonly SpotlightTraceSummary[]>([])
    const [diag, setDiag] = useState<SpotlightDiagnostics | undefined>(undefined)
    const [detailTrace, setDetailTrace] = useState<SpotlightTrace | undefined>(undefined)
    const [detailLoading, setDetailLoading] = useState(false)
    const [range, setRange] = useState<readonly [number, number]>([0, 0])
    const [hasUnseenBelow, setHasUnseenBelow] = useState(false)

    const panelRef = useRef<HTMLDivElement | null>(null)
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const versionRef = useRef<number | undefined>(undefined)
    const afterSeqRef = useRef<number>(0)
    const isVisibleRef = useRef(true)
    const pinnedToBottomRef = useRef(true)
    const prevCountRef = useRef(0)
    const rafRef = useRef<number | undefined>(undefined)
    const viewportHeightRef = useRef(600)
    const totalHeightRef = useRef(0)
    const lastScrollTopRef = useRef(-1)
    const offsetsRef = useRef<readonly number[]>([])
    const heightsRef = useRef<readonly number[]>([])
    const detailLenRef = useRef(0)
    const inDetailRef = useRef(false)
    const detailCacheRef = useRef<Map<string, SpotlightTrace>>(new Map())

    const activeSessionFilter = scopeAll ? undefined : sessionId

    useEffect(() => {
      versionRef.current = undefined
      afterSeqRef.current = 0
      pinnedToBottomRef.current = true
      prevCountRef.current = 0
      setSelectedCallId(undefined)
      setDetailTrace(undefined)
      setSummaries([])
    }, [activeSessionFilter])

    const pullRef = useRef<() => Promise<void>>(async () => {})

    // Incremental, version-checked, visibility-aware polling.
    useEffect(() => {
      let alive = true
      const pull = async (): Promise<void> => {
        if (typeof document !== 'undefined' && document.hidden) return
        if (!isVisibleRef.current) return
        try {
          const res = await api.spotlightRecentTraces({
            sessionId: activeSessionFilter,
            version: versionRef.current,
            afterSeq: afterSeqRef.current > 0 ? afterSeqRef.current : undefined,
          })
          if (!alive) return
          versionRef.current = res.version
          if (!res.unchanged) {
            if (res.traces !== undefined) {
              const incoming = res.traces
              let maxSeq = res.incremental ? afterSeqRef.current : 0
              for (let i = 0; i < incoming.length; i++) {
                const seq = incoming[i]!.seq
                if (seq > maxSeq) maxSeq = seq
              }
              afterSeqRef.current = maxSeq
              setSummaries(prev => mergeSummaries(prev, incoming, res.incremental === true))
            }
            if (res.diag !== undefined) setDiag(res.diag)
          }
        } catch {
          // Transient poll errors never disturb the rendered list.
        }
      }
      pullRef.current = pull
      void pull()
      const timer = setInterval(() => { void pull() }, POLL_MS)
      return () => {
        alive = false
        clearInterval(timer)
      }
    }, [activeSessionFilter])

    // Pause polling while the sidebar tab is hidden; resume immediately when shown.
    useEffect(() => {
      const el = panelRef.current
      if (el === null || typeof IntersectionObserver === 'undefined') return
      const io = new IntersectionObserver((entries) => {
        const visible = entries.some(entry => entry.isIntersecting)
        const wasVisible = isVisibleRef.current
        isVisibleRef.current = visible
        if (visible && !wasVisible) {
          void pullRef.current()
        }
      })
      io.observe(el)
      return () => { io.disconnect() }
    }, [])

    const selectedSummary = useMemo(
      () => selectedCallId === undefined ? undefined : summaries.find(t => t.callId === selectedCallId),
      [summaries, selectedCallId],
    )

    // Lazy-load full per-line trace only when entering Level-2 detail view.
    useEffect(() => {
      if (selectedCallId === undefined) {
        setDetailTrace(undefined)
        setDetailLoading(false)
        return
      }
      const cached = detailCacheRef.current.get(selectedCallId)
      if (cached !== undefined) {
        setDetailTrace(cached)
        setDetailLoading(false)
        return
      }
      let alive = true
      setDetailTrace(undefined)
      setDetailLoading(true)
      void api.spotlightTrace(selectedCallId).then((trace) => {
        if (!alive) return
        if (trace !== undefined) {
          const cache = detailCacheRef.current
          if (cache.has(trace.callId)) cache.delete(trace.callId)
          cache.set(trace.callId, trace)
          while (cache.size > MAX_DETAIL_CACHE) {
            const oldest = cache.keys().next().value
            if (oldest === undefined) break
            cache.delete(oldest)
          }
          setDetailTrace(trace)
        }
        setDetailLoading(false)
      }).catch(() => {
        if (alive) setDetailLoading(false)
      })
      return () => { alive = false }
    }, [selectedCallId])

    const inDetail = selectedCallId !== undefined

    // Level-1 flat items (built directly from pre-folded summary rows; skipped while in Level-2).
    const listLayout = useMemo(() => {
      if (inDetail) {
        return { items: [] as readonly ListVirtualItem[], offsets: [] as readonly number[], heights: [] as readonly number[], totalHeight: 0 }
      }
      const flat: ListVirtualItem[] = []
      const offs: number[] = []
      const hs: number[] = []
      let y = 0

      for (let tIdx = 0; tIdx < summaries.length; tIdx++) {
        const trace = summaries[tIdx]!
        offs.push(y)
        hs.push(HEADER_HEIGHT)
        flat.push({ kind: 'header', key: `h:${trace.callId}`, height: HEADER_HEIGHT, trace })
        y += HEADER_HEIGHT

        const rows = trace.rows
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]!
          if (row.kind === 'fold') {
            offs.push(y)
            hs.push(FOLD_HEIGHT)
            flat.push({
              kind: 'fold',
              key: `f:${trace.callId}:${String(row.fromNo)}-${String(row.toNo)}`,
              height: FOLD_HEIGHT,
              traceId: trace.callId,
              count: row.count,
              fromNo: row.fromNo,
              toNo: row.toNo,
            })
            y += FOLD_HEIGHT
          } else {
            offs.push(y)
            hs.push(LINE_HEIGHT)
            flat.push({
              kind: 'line',
              key: `l:${trace.callId}:${String(row.line.no)}`,
              height: LINE_HEIGHT,
              line: row.line,
            })
            y += LINE_HEIGHT
          }
        }

        if (tIdx < summaries.length - 1) {
          offs.push(y)
          hs.push(SPACER_HEIGHT)
          flat.push({ kind: 'spacer', key: `s:${trace.callId}`, height: SPACER_HEIGHT })
          y += SPACER_HEIGHT
        }
      }

      return { items: flat, offsets: offs, heights: hs, totalHeight: y }
    }, [summaries, inDetail])

    // Level-2 fixed-height lines array (O(1) offset lookup, zero offset array allocation).
    const detailLines = useMemo<readonly SpotlightTraceLine[]>(() => {
      if (!inDetail || detailTrace === undefined) return []
      return keptOnly ? detailTrace.lines.filter(line => line.kept) : detailTrace.lines
    }, [inDetail, detailTrace, keptOnly])

    const totalHeight = inDetail ? detailLines.length * LINE_HEIGHT : listLayout.totalHeight

    inDetailRef.current = inDetail
    offsetsRef.current = listLayout.offsets
    heightsRef.current = listLayout.heights
    detailLenRef.current = detailLines.length
    totalHeightRef.current = totalHeight

    const syncRange = useCallback((force = false) => {
      const el = viewportRef.current
      if (el === null) return
      const scrollTop = el.scrollTop
      const vh = Math.max(120, viewportHeightRef.current)
      if (inDetailRef.current) {
        const len = detailLenRef.current
        const [visStart, visEnd] = computeDetailVisibleBounds(len, scrollTop, vh)
        setRange(prev => nextWindowRange(prev, visStart, visEnd, len, force))
      } else {
        const offsets = offsetsRef.current
        const [visStart, visEnd] = computeVisibleBounds(offsets, heightsRef.current, scrollTop, vh)
        setRange(prev => nextWindowRange(prev, visStart, visEnd, offsets.length, force))
      }
    }, [])

    useEffect(() => {
      lastScrollTopRef.current = -1
      syncRange(true)
    }, [listLayout.items, detailLines, inDetail, syncRange])

    useEffect(() => {
      const el = viewportRef.current
      if (el === null) return
      viewportHeightRef.current = Math.max(120, el.clientHeight)
      syncRange(true)
      if (typeof ResizeObserver === 'undefined') return
      const ro = new ResizeObserver((entries) => {
        const h = entries[0]?.contentRect.height ?? el.clientHeight
        viewportHeightRef.current = Math.max(120, h)
        syncRange(true)
      })
      ro.observe(el)
      return () => { ro.disconnect() }
    }, [syncRange, inDetail])

    useEffect(() => () => {
      if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current)
    }, [])

    const onScroll = useCallback(() => {
      if (rafRef.current !== undefined) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = undefined
        const el = viewportRef.current
        if (el === null) return
        const scrollTop = el.scrollTop
        // Ignore pure horizontal scrolls completely (zero layout reads, zero state work).
        if (scrollTop === lastScrollTopRef.current) return
        lastScrollTopRef.current = scrollTop
        syncRange(false)
        if (inDetailRef.current) return
        const distFromBottom = totalHeightRef.current - (scrollTop + viewportHeightRef.current)
        const nearBottom = distFromBottom <= STICKY_BOTTOM_PX
        pinnedToBottomRef.current = nearBottom
        if (nearBottom) setHasUnseenBelow(false)
      })
    }, [syncRange])

    const openDetail = useCallback((callId: string) => {
      setSelectedCallId(callId)
      lastScrollTopRef.current = -1
      if (viewportRef.current !== null) {
        viewportRef.current.scrollTop = 0
        viewportRef.current.scrollLeft = 0
      }
    }, [])

    const closeDetail = useCallback(() => {
      setSelectedCallId(undefined)
      pinnedToBottomRef.current = true
      lastScrollTopRef.current = -1
      requestAnimationFrame(() => {
        if (viewportRef.current !== null) {
          viewportRef.current.scrollTop = totalHeightRef.current
          viewportRef.current.scrollLeft = 0
          syncRange(true)
        }
      })
    }, [syncRange])

    const scrollToBottom = useCallback(() => {
      const el = viewportRef.current
      if (el === null) return
      el.scrollTop = totalHeightRef.current
      pinnedToBottomRef.current = true
      setHasUnseenBelow(false)
      lastScrollTopRef.current = el.scrollTop
      syncRange(true)
    }, [syncRange])

    useEffect(() => {
      if (inDetail) return
      const el = viewportRef.current
      if (el === null) return
      const grew = summaries.length > prevCountRef.current
      prevCountRef.current = summaries.length
      if (!grew) return
      if (pinnedToBottomRef.current) {
        requestAnimationFrame(() => {
          if (viewportRef.current !== null) {
            viewportRef.current.scrollTop = totalHeightRef.current
            lastScrollTopRef.current = viewportRef.current.scrollTop
            syncRange(true)
          }
        })
        setHasUnseenBelow(false)
      } else {
        setHasUnseenBelow(true)
      }
    }, [summaries.length, totalHeight, inDetail, syncRange])

    // Level-2 Detail Page
    if (inDetail) {
      const headerMeta = detailTrace ?? selectedSummary
      const savedLabel = headerMeta === undefined ? '' : formatSavedTokens(headerMeta.savedTokens)
      const startIdx = Math.min(range[0], detailLines.length)
      const endIdx = Math.min(range[1], detailLines.length)
      const visibleLines = detailLines.slice(startIdx, endIdx)
      const sliceTop = startIdx * LINE_HEIGHT

      return (
        <div ref={panelRef} className={css.panel}>
          <div className={css.toolbar}>
            <div className={css.toolbarLeft}>
              <button type="button" className={css.backBtn} onClick={closeDetail}>
                ← 返回
              </button>
              {headerMeta === undefined ? null : (
                <>
                  <span className={css.toolBadge}>{headerMeta.toolName}</span>
                  <span className={css.toolbarTitle} title={headerMeta.summary}>{headerMeta.summary}</span>
                </>
              )}
            </div>
            <div className={css.toolbarRight}>
              {savedLabel !== '' ? <span className={css.savedBadge}>{savedLabel} tok</span> : null}
              {headerMeta === undefined ? null : (
                <>
                  <span className={css.cardStats}>{headerMeta.keptLines}/{headerMeta.totalLines}</span>
                  <span className={css.latencyText}>{formatLatency(headerMeta.latencyMs)}</span>
                </>
              )}
              <div className={css.segmented}>
                <button
                  type="button"
                  className={!keptOnly ? `${css.segBtn} ${css.segBtnActive}` : css.segBtn}
                  onClick={() => { setKeptOnly(false) }}
                >
                  全部
                </button>
                <button
                  type="button"
                  className={keptOnly ? `${css.segBtn} ${css.segBtnActive}` : css.segBtn}
                  onClick={() => { setKeptOnly(true) }}
                >
                  采用
                </button>
              </div>
            </div>
          </div>

          <div ref={viewportRef} className={css.viewportDetail} onScroll={onScroll}>
            {detailLoading && detailTrace === undefined ? (
              <div className={css.empty}>加载完整行记录…</div>
            ) : detailTrace === undefined ? (
              <div className={css.empty}>未找到该次调用的详细记录</div>
            ) : (
              <div className={css.detailCanvas} style={{ height: `${String(totalHeight)}px` }}>
                {sliceTop > 0 ? <div style={{ height: `${String(sliceTop)}px` }} aria-hidden="true" /> : null}
                <div className={css.detailSlice}>
                  <div className={css.detailGutter}>
                    {visibleLines.map(line => (
                      <DetailGutterRow key={`g:${String(line.no)}`} line={line} />
                    ))}
                  </div>
                  <div className={css.detailCode}>
                    {visibleLines.map(line => (
                      <DetailCodeRow key={`c:${String(line.no)}`} line={line} />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )
    }

    // Level-1 List Page
    const latestTrace = summaries.at(-1)
    const startIdx = Math.min(range[0], listLayout.items.length)
    const endIdx = Math.min(range[1], listLayout.items.length)
    const visibleItems = listLayout.items.slice(startIdx, endIdx)
    const sliceTop = listLayout.offsets[startIdx] ?? 0

    return (
      <div ref={panelRef} className={css.panel}>
        <div className={css.toolbar}>
          <div className={css.toolbarLeft}>
            <span className={css.toolbarTitle}>Spotlight</span>
            <span className={css.countPill}>{summaries.length}</span>
          </div>
          <div className={css.toolbarRight}>
            {latestTrace === undefined ? null : (
              <span className={css.latencyText} title="最近一次 Spotlight 耗时">
                {formatLatency(latestTrace.latencyMs)}
              </span>
            )}
            {sessionId === undefined ? null : (
              <div className={css.segmented}>
                <button
                  type="button"
                  className={!scopeAll ? `${css.segBtn} ${css.segBtnActive}` : css.segBtn}
                  onClick={() => { setScopeAll(false) }}
                >
                  本会话
                </button>
                <button
                  type="button"
                  className={scopeAll ? `${css.segBtn} ${css.segBtnActive}` : css.segBtn}
                  onClick={() => { setScopeAll(true) }}
                >
                  全部
                </button>
              </div>
            )}
          </div>
        </div>

        <div ref={viewportRef} className={css.viewportList} onScroll={onScroll}>
          {summaries.length === 0 ? (
            <div className={css.empty}>
              <div>
                <div>等待 spotlight 工具调用…</div>
                {diag?.lastError !== undefined ? (
                  <div className={css.diagError}>
                    {diag.lastTool ?? 'spotlight'}: {diag.lastError}
                  </div>
                ) : diag !== undefined && diag.seenCalls > 0 ? (
                  <div className={css.diagMuted}>
                    已观测 {diag.seenCalls} 次调用{diag.lastSkipReason === undefined ? '' : ` · 最近跳过: ${diag.lastTool ?? ''} (${diag.lastSkipReason})`}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className={css.listCanvas} style={{ height: `${String(totalHeight)}px` }}>
              <div className={css.listSlice} style={{ transform: `translate3d(0, ${String(sliceTop)}px, 0)` }}>
                {visibleItems.map((item) => {
                  if (item.kind === 'spacer') return <div key={item.key} className={css.cardSpacer} />
                  if (item.kind === 'header') {
                    return <TraceHeaderRow key={item.key} trace={item.trace} onOpen={openDetail} />
                  }
                  if (item.kind === 'fold') {
                    return (
                      <FoldDividerRow
                        key={item.key}
                        traceId={item.traceId}
                        count={item.count}
                        fromNo={item.fromNo}
                        toNo={item.toNo}
                        onOpen={openDetail}
                      />
                    )
                  }
                  return <ListLineRow key={item.key} line={item.line} />
                })}
              </div>
            </div>
          )}
        </div>

        {hasUnseenBelow ? (
          <button type="button" className={css.jumpBottom} onClick={scrollToBottom}>
            ↓ 最新
          </button>
        ) : null}
      </div>
    )
  })
}
