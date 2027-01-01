/**
 * Composer dock billing pill and popover for NearToken sessions.
 *
 * Uses DSH's native `--dsw-*` tokens from `StatsPills.module.css` and
 * `stat-dialog.module.css`. Lists calls chronologically so the newest entry
 * stays at the bottom inside a fixed max-height scroll viewport.
 *
 * @module
 */
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type ComponentType, type KeyboardEvent, type ReactNode,
} from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { BillingCall, BillingState, SessionBill } from '../protocol.ts'
import type { NearTokenApi } from './api.ts'
import { parseGroupLabel } from './groups.ts'
import { GroupTag, RatioChip } from './group-tags.tsx'
import { NS, type GroupKey } from './locales.ts'
import { CALL_ROW_HEIGHT, layoutRows, rowsInView, visibleSeqRange, withOverscan } from './billing-rows.ts'
import styles from './BillingDock.module.css'

const PROVIDER_ID = 'neartoken'
const POLL_INTERVAL_MS = 1500
/** The popover's list height before it is measured; matches .calls max-height. */
const VIEWPORT_HEIGHT = 280
/** How long the visible range must hold still before the site is asked about it. */
const VISIBLE_SETTLE_MS = 200

type Translate = (key: GroupKey, params?: Record<string, string>) => string

interface ModelSelectionSnapshot {
  readonly current?: { readonly provider?: string; readonly model?: string }
  readonly selected?: { readonly provider?: string; readonly model?: string }
}

interface ModelDirectoryStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): ModelSelectionSnapshot
}

interface BillingDockProps {
  readonly sessionId: string
  readonly api: NearTokenApi
  readonly t: Translate
  readonly directory: ModelDirectoryStore
  readonly useSession: <T>(selector: (state: { running: boolean }) => T) => T
  readonly useDocumentPortal: () => ComponentType<{
    readonly children: ReactNode
    readonly onKeyDownCapture?: (event: KeyboardEvent) => void
  }>
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function WalletIcon(): ReactNode {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    >
      <path d="M12 5V2L2.5 4a1.4 1.4 0 0 0-1 1.5v7A1.5 1.5 0 0 0 3 14h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H2" />
      <rect x="9" y="8" width="6" height="3.5" rx="1" />
    </svg>
  )
}

function readSelected(store: ModelDirectoryStore): { provider: string; model: string } | null {
  const snapshot = store.getSnapshot()
  const picked = snapshot.selected ?? snapshot.current
  if (picked?.provider !== PROVIDER_ID || typeof picked.model !== 'string' || picked.model === '') {
    return null
  }
  return { provider: picked.provider, model: picked.model }
}

function formatRatio(ratio: number): string {
  return `${Number(ratio.toFixed(4))}x`
}

function formatTtft(sec: number): string {
  return `${sec.toFixed(sec >= 10 ? 1 : 2)}s`
}

function formatTps(tps: number): string {
  return String(Math.round(tps))
}

function CallRow({ call, t }: { readonly call: BillingCall; readonly t: Translate }): ReactNode {
  const parsedGroup = call.group !== undefined ? parseGroupLabel(call.group) : undefined
  const showOriginal = call.originalCost !== undefined && call.groupRatio !== undefined && call.groupRatio !== 1
  const showGroup = parsedGroup !== undefined || (call.groupRatio !== undefined && call.groupRatio > 0)

  return (
    <div className={styles.call}>
      <div className={styles.callLeft}>
        <div className={styles.callModel}>{call.model}</div>
        <div className={styles.metaLeft}>
          <time title={new Date(call.time).toLocaleString()}>
            {clock.format(call.time)}
          </time>
          {call.ttftSec !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>TTFT {formatTtft(call.ttftSec)}</span>
            </>
          )}
          {call.tps !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>TPS {formatTps(call.tps)}</span>
            </>
          )}
        </div>
      </div>
      <div className={styles.callRight}>
        <span className={styles.callCost}>
          {call.pending ? t('bill.pending') : (call.cost ?? t('bill.missing'))}
        </span>
        {(showOriginal || showGroup) && (
          <div className={styles.metaRight}>
            {showOriginal && (
              <span className={styles.originalCost}>{call.originalCost}</span>
            )}
            {showOriginal && showGroup && <span aria-hidden="true">·</span>}
            {showGroup && (
              <span className={styles.groupBadgeWrap}>
                {parsedGroup?.badges.map((badge, i) => (
                  <GroupTag key={i} text={badge.text} tone={badge.tone} />
                ))}
                {parsedGroup !== undefined && parsedGroup.label !== '' && (
                  <span>{parsedGroup.label}</span>
                )}
                {call.groupRatio !== undefined && call.groupRatio > 0 && (
                  <RatioChip ratio={formatRatio(call.groupRatio)} />
                )}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function BillDetails({ bill, balance, t, onVisible }: {
  readonly bill: SessionBill
  readonly balance?: string
  readonly t: Translate
  readonly onVisible: (range: { readonly from: number; readonly to: number } | undefined) => void
}): ReactNode {
  const count = String(bill.count)
  const listRef = useRef<HTMLDivElement>(null)
  const layout = useMemo(() => layoutRows(bill.turns), [bill.turns])
  const [scroll, setScroll] = useState({ top: 0, viewport: VIEWPORT_HEIGHT })
  const stickRef = useRef(true)

  const measure = (): void => {
    const el = listRef.current
    if (el === null) return
    // A reader who has scrolled away from the bottom keeps their place when a
    // new call arrives; one who is at the bottom follows the newest call.
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < CALL_ROW_HEIGHT
    setScroll({ top: el.scrollTop, viewport: el.clientHeight || VIEWPORT_HEIGHT })
  }

  useLayoutEffect(() => {
    const el = listRef.current
    if (el === null) return
    if (stickRef.current) el.scrollTop = el.scrollHeight
    setScroll({ top: el.scrollTop, viewport: el.clientHeight || VIEWPORT_HEIGHT })
  }, [layout.height])

  const inView = rowsInView(layout.rows, scroll.top, scroll.viewport)
  const seen = visibleSeqRange(layout.rows, inView)
  const seenFrom = seen?.from
  const seenTo = seen?.to
  // The site is asked about the rows on screen once the reader stops scrolling,
  // so a fling past two hundred rows asks about none of them.
  useEffect(() => {
    const timer = setTimeout(() => {
      onVisible(seenFrom === undefined || seenTo === undefined ? undefined : { from: seenFrom, to: seenTo })
    }, VISIBLE_SETTLE_MS)
    return () => { clearTimeout(timer) }
  }, [seenFrom, seenTo, onVisible])

  const drawn = withOverscan(inView, layout.rows.length)

  return (
    <>
      <div className={styles.summary}>
        <span>
          {bill.settled === bill.count
            ? t('bill.count', { count })
            : t('bill.settled', { settled: String(bill.settled), count })}
        </span>
        {balance !== undefined && balance !== '' && (
          <span>{t('bill.balance')} {balance}</span>
        )}
      </div>
      {bill.count === 0 && (
        <div className={styles.empty}>{t('bill.empty')}</div>
      )}
      {bill.count > 0 && (
        <div ref={listRef} className={styles.calls} tabIndex={0} onScroll={measure}>
          <div className={styles.vlist} style={{ height: layout.height }}>
            {layout.rows.slice(drawn.start, drawn.end).map((row) => {
              const style: CSSProperties = { top: row.top, height: row.height }
              if (row.kind === 'call') {
                return (
                  <div key={row.key} className={styles.vrow} style={style}>
                    <CallRow call={row.call} t={t} />
                  </div>
                )
              }
              const label = row.turn === undefined ? t('bill.other') : t('bill.turn', { turn: String(row.turn) })
              return (
                <div key={row.key} className={`${styles.vrow} ${styles.vhead}`} style={style}>
                  <div className={styles.subtotal}>
                    <span>{label} · {t('bill.count', { count: String(row.count) })}</span>
                    <span>{row.cost ?? '—'}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {bill.since !== undefined && (
        <div className={styles.since}>
          {t('bill.since', { time: new Date(bill.since).toLocaleString() })}
        </div>
      )}
    </>
  )
}
function BillingDock(props: BillingDockProps): ReactNode {
  const { sessionId, api, t, directory, useSession, useDocumentPortal } = props
  const running = useSession(state => state.running)
  const snapshot = useSyncExternalStore(
    listener => directory.subscribe(listener),
    () => directory.getSnapshot(),
  )
  const selected = readSelected({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const model = selected?.model

  const [open, setOpen] = useState(false)
  const [state, setState] = useState<BillingState | null>(null)
  const [error, setError] = useState<string | undefined>(undefined)
  const [visible, setVisible] = useState<{ readonly from: number; readonly to: number } | undefined>(undefined)
  const onVisible = useCallback((range: { readonly from: number; readonly to: number } | undefined): void => {
    setVisible(prev => (prev?.from === range?.from && prev?.to === range?.to ? prev : range))
  }, [])

  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const revisionRef = useRef(0)
  const openRef = useRef(false)
  openRef.current = open
  const visibleRef = useRef(visible)
  visibleRef.current = visible

  const id = `neartoken-bill-${useId().replace(/[^a-z0-9]/gi, '')}`
  const anchorStyle = { '--panel-anchor': `--${id}` } as CSSProperties
  const Portal = useDocumentPortal()

  useEffect(() => {
    setOpen(false)
  }, [sessionId, selected?.provider])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target !== null && (buttonRef.current?.contains(target) || menuRef.current?.contains(target))) {
        return
      }
      setOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  useEffect(() => {
    if (model === undefined) {
      revisionRef.current += 1
      setState(null)
      setError(undefined)
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const load = async (): Promise<void> => {
      const reqId = ++revisionRef.current
      let next: BillingState | undefined
      try {
        // Only an open popover asks for the rows, and only the ones on screen;
        // the dock's own summary never makes the host call the site.
        next = openRef.current
          ? await api.billing({ sessionId, model, billing: 'update', ...(visibleRef.current !== undefined ? { visible: visibleRef.current } : {}) })
          : await api.billing({ sessionId, model })
        if (!cancelled && reqId === revisionRef.current) {
          setState(next)
          setError(undefined)
        }
      } catch (err) {
        if (!cancelled && reqId === revisionRef.current) {
          setError(err instanceof Error ? err.message : String(err))
        }
      } finally {
        if (!cancelled && reqId === revisionRef.current && (running || next?.settling === true)) {
          timer = setTimeout(() => { void load() }, POLL_INTERVAL_MS)
        }
      }
    }

    void load()
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [api, sessionId, model, running, open, visible])

  if (selected === null || state === null) return null

  const cost = state.pending ? t('bill.pending') : (state.cost ?? '—')
  const title = [
    t('bill.title'),
    `${t('bill.cost')} ${cost}`,
    state.balance ? `${t('bill.balance')} ${state.balance}` : '',
  ].filter(Boolean).join(' · ')

  const onKeyDownCapture = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <span className={styles.anchor} style={anchorStyle}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.pill}
        title={open ? undefined : title}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(prev => !prev)}
      >
        <WalletIcon />
        <span className={styles.reading}>
          <span>{t('bill.cost')} {cost}</span>
          {state.balance !== undefined && state.balance !== '' && (
            <>
              <span className={styles.sep} aria-hidden="true">·</span>
              <span>{t('bill.balance')} {state.balance}</span>
            </>
          )}
        </span>
      </button>
      {open && (
        <Portal onKeyDownCapture={onKeyDownCapture}>
          <div
            ref={menuRef}
            id={id}
            role="dialog"
            aria-label={t('bill.title')}
            style={anchorStyle}
            className={styles.panel}
          >
            <div className={styles.title}>
              <span className={styles.titleLabel}>
                <WalletIcon />
                <span>{t('bill.title')}</span>
              </span>
              <span className={styles.titleValue}>{state.billing?.total ?? '—'}</span>
            </div>
            <div className={styles.titleRule} />
            {error !== undefined && (
              <div role="alert" className={styles.warning}>{error}</div>
            )}
            {state.billing !== undefined ? (
              <BillDetails bill={state.billing} balance={state.balance} t={t} onVisible={onVisible} />
            ) : error === undefined ? (
              <div className={styles.empty}>{t('bill.loading')}</div>
            ) : null}
          </div>
        </Portal>
      )}
    </span>
  )
}

/** Register the NearToken composer-dock billing pill and popover. */
export function registerBillingDock(scope: ClientContext, api: NearTokenApi, t: Translate): void {
  const DockEntry = (props: {
    readonly sessionId: string
    readonly useSession: BillingDockProps['useSession']
    readonly useDocumentPortal: BillingDockProps['useDocumentPortal']
  }): ReactNode => {
    const directory = scope.modelDirectories.directoryFor(
      props.sessionId as Parameters<typeof scope.modelDirectories.directoryFor>[0],
    ).store as unknown as ModelDirectoryStore
    return (
      <BillingDock
        sessionId={props.sessionId}
        api={api}
        t={t}
        directory={directory}
        useSession={props.useSession}
        useDocumentPortal={props.useDocumentPortal}
      />
    )
  }
  scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
    name: 'conversation.composer.dock',
    id: 'neartoken-billing',
    order: 2,
    locale: NS,
  }, DockEntry as never))
}
