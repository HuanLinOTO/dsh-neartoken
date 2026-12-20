/**
 * The NearToken settings page: connect the plugin to the site's account through
 * the site's own device-authorization flow, show whose account is connected, and
 * disconnect.
 *
 * The page never asks for a password. It shows the short code the site issued,
 * offers the site's confirmation page, and re-reads the Host while the Host polls
 * — the key and the provider insertion both happen on the Host side of a grant.
 */
import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Button, Checkbox, Input, SegmentedControl, Switch, Tag, Tooltip,
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCopyOutlineRegular, IconRefreshOutlineRegular,
  IconRightUpOutlineRegular, IconSearchOutlineRegular, IconUserOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { readAffiliateCode } from '../affiliate.ts'
import { computeAmountError, SPOTLIGHT_THINKING_LEVELS, USAGE_RANGES } from '../protocol.ts'
import type {
  NearTokenImageModelEntry, NearTokenImagesState, NearTokenLinkPatch, NearTokenLinkState, NearTokenModelEntry,
  NearTokenModelMeta, NearTokenModelsState, NearTokenPrivacyPatch, NearTokenPrivacyState, NearTokenSpotlightState,
  NearTokenStatus, NearTokenTopupInfo, NearTokenUsageModel, NearTokenUsageRange, NearTokenUsageState,
  NearTokenUsageWindow, SpotlightThinking,
} from '../protocol.ts'
import { NearTokenTopupRefusal, type NearTokenApi } from './api.ts'
import { parseGroupLabel } from './groups.ts'
import { GroupTag, RatioChip } from './group-tags.tsx'
import type { GroupKey } from './locales.ts'
import css from './NearTokenSection.module.css'

/** How often the page re-reads the Host while an authorization is pending. */
const PENDING_REFRESH_MS = 1_500

/**
 * How often the page re-reads the Host while connected, so the card shows the
 * wallet numbers the Host re-reads at the same cadence.
 */
const CONNECTED_REFRESH_MS = 300_000

/** How long a burst of checkbox clicks waits before one save is written. */
const AUTOSAVE_DELAY_MS = 400

/** How long the copy button acknowledges a copied address before resetting. */
const COPIED_RESET_MS = 2_000

/** How many model bands the usage stack draws before folding the rest into one. */
const SERIES_LIMIT = 5

/**
 * How many labels each window's time axis shows: a day fits whole hours, a week
 * needs the date beside them, a month only the date.
 */
const AXIS_LABELS: Readonly<Record<NearTokenUsageRange, number>> = { day: 7, week: 5, month: 7 }

/** The stack's drawing surface; the svg stretches it to the card's width. */
const CHART_WIDTH = 320

/** Height of that surface, in the same units as {@link CHART_WIDTH}. */
const CHART_HEIGHT = 100

/**
 * One fill per band, in stack order. The swatch in the legend reads the same
 * tone through `background-color`, so a series is defined once here; the last
 * tone is the folded "other" band.
 */
const SERIES_TONES = [css.series0, css.series1, css.series2, css.series3, css.series4, css.series5]

/** What this section receives from its registration. */
export interface NearTokenSectionInjected {
  /** The Host's four routes. */
  api: NearTokenApi
  /** Bound translate for this plugin's dictionary. */
  t: (key: GroupKey, vars?: Record<string, string>) => string
}

/** Full component props: the section owner share plus this section's injected face. */
export type NearTokenSectionProps = PropsRuntime<'settings.section'> & NearTokenSectionInjected

/**
 * Render the NearToken settings page.
 * @param props - the injected route carrier and translate, plus slot owner props.
 * @returns the section element tree.
 */
export function NearTokenSection({ api, t }: NearTokenSectionProps) {
  const [status, setStatus] = useState<NearTokenStatus | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  /**
   * Whether the card's money facts are being re-read right now. Kept apart from
   * `busy`: a balance read must not disable the buttons beside it.
   */
  const [walletBusy, setWalletBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  /** Whether the confirmation address was just copied to the clipboard. */
  const [copied, setCopied] = useState(false)

  /** Re-read the Host state and publish it. */
  const refresh = useCallback(async (): Promise<void> => {
    try {
      setStatus(await api.status())
    } catch (failure: unknown) {
      setError(t('account.failed', { message: messageOf(failure) }))
    }
  }, [api, t])

  // The page opens on whatever the Host already knows, so a reload neither
  // restarts a pending authorization nor forgets a finished one.
  useEffect(() => {
    void refresh()
  }, [refresh])

  const pendingCode = status?.pending?.userCode
  const waiting = pendingCode !== undefined
  // A new attempt offers a new address, so the copy acknowledgement starts over.
  useEffect(() => { setCopied(false) }, [pendingCode])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => { setCopied(false) }, COPIED_RESET_MS)
    return () => { clearTimeout(timer) }
  }, [copied])
  // While the Host polls the site, the page polls the Host: the grant, the
  // refusal, and the expiry all arrive as a changed status.
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => { void refresh() }, PENDING_REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [waiting, pendingCode, refresh])

  // While connected, the Host refreshes the wallet on its own cadence; the
  // page re-reads the status at the same rate so those numbers reach the card.
  const connected = status?.configured === true
  useEffect(() => {
    if (!connected) return
    const timer = setInterval(() => { void refresh() }, CONNECTED_REFRESH_MS)
    return () => { clearInterval(timer) }
  }, [connected, refresh])

  /** Run one Host call with the busy flag and the error channel wired. */
  const run = useCallback(async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (failure: unknown) {
      setError(t('account.failed', { message: messageOf(failure) }))
    } finally {
      setBusy(false)
    }
  }, [t])

  const connect = (): void => {
    void run(async () => {
      // A referring page may have left an invite code on this window; it goes
      // along to the site's own sign-up pages, which bind the inviter from it.
      const outcome = await api.begin(readAffiliateCode(globalThis))
      if (outcome.status === 'failed') setError(t('account.failed', { message: outcome.message }))
      await refresh()
    })
  }
  const cancel = (): void => {
    void run(async () => {
      await api.cancel()
      await refresh()
    })
  }

  /**
   * Hand the confirmation page to the user's own browser, through the Host: a
   * window the page opens stays inside the shell hosting it — a desktop build
   * shows another application window, and macOS may refuse outright. The
   * address is printed below as well, for a machine with no launcher at all.
   */
  const openAddress = (): void => {
    void (async (): Promise<void> => {
      setError(undefined)
      try {
        await api.openBrowser()
      } catch (failure: unknown) {
        setError(t('account.openFailed', { message: messageOf(failure) }))
      }
    })()
  }

  /**
   * Copy the confirmation address, for a machine where nothing can be launched.
   */
  const copyAddress = (): void => {
    const address = status?.pending?.verificationUriComplete
    if (address === undefined) return
    void (async (): Promise<void> => {
      try {
        await navigator.clipboard.writeText(address)
        setCopied(true)
      } catch {
        setError(t('account.copyFailed'))
      }
    })()
  }
  const signOut = (): void => {
    void run(async () => {
      await api.signOut()
      await refresh()
    })
  }

  /**
   * Ask the Host to re-read the wallet now, and publish the state it answers
   * with: the same read the Host runs on its own cadence, taken early.
   */
  const refreshWallet = (): void => {
    void (async (): Promise<void> => {
      setWalletBusy(true)
      setError(undefined)
      try {
        setStatus(await api.refreshAccount())
      } catch (failure: unknown) {
        setError(t('account.failed', { message: messageOf(failure) }))
      } finally {
        setWalletBusy(false)
      }
    })()
  }

  const account = status?.account
  const pending = status?.pending
  const avatarSource = account?.displayName || account?.username
  const avatarInitial = avatarSource?.trim().slice(0, 1).toUpperCase()
  // The empty-voucher sentence owns the link position, so a language that puts
  // it elsewhere only edits its own dictionary entry.
  const [vouchersBefore = '', vouchersAfter = ''] = t('account.vouchersEmpty').split('{link}')
  const minutes = pending === undefined ? 0 : Math.max(1, Math.round((pending.expiresAt - Date.now()) / 60_000))
  const pendingBlock = pending === undefined
    ? null
    : (
      <div className={css.insetPanel}>
        <p className={css.hint}>{t('account.waiting')}</p>
        <div className={css.codeRow}>
          <span className={css.label}>{t('account.userCode')}</span>
          <code className={css.code}>{pending.userCode}</code>
        </div>
        <div className={css.actions}>
          <Button variant="primary" size="sm" onClick={openAddress}>
            {t('account.openBrowser')}
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={cancel}>
            {busy ? t('account.cancelling') : t('account.cancel')}
          </Button>
        </div>
        {/* Some platforms (macOS among them) let the automatic
            browser launch do nothing, so the address is also handed
            over as selectable text that can be copied by hand. */}
        <div className={css.linkRow}>
          <span className={css.label}>{t('account.manualLink')}</span>
          <div className={css.linkLine}>
            <a
              className={css.link}
              href={pending.verificationUriComplete}
              target="_blank"
              rel="noopener noreferrer"
            >
              {pending.verificationUriComplete}
            </a>
            <Button
              variant="outline"
              size="sm"
              icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
              onClick={copyAddress}
            >
              {copied ? t('account.copied') : t('account.copyLink')}
            </Button>
          </div>
        </div>
        <p className={css.hint}>{t('account.expiresIn', { minutes: String(minutes) })}</p>
      </div>
    )

  return (
    <div className={css.section}>
      <h2 className={css.title}>{t('account.title')}</h2>
      {status === undefined
        ? (
          <section className={css.card}>
            <p className={css.hint}>{t('account.loading')}</p>
          </section>
        )
        : status.configured
          ? (
            <section className={css.card}>
              <div className={css.identityRow}>
                <span className={css.avatar} aria-hidden="true">
                  {avatarInitial !== undefined && avatarInitial !== ''
                    ? avatarInitial
                    : <IconUserOutlineRegular size={16} />}
                </span>
                <div className={css.identityCopy}>
                  <div className={css.identityHead}>
                    <span className={css.accountName}>{account?.displayName ?? 'NearToken'}</span>
                    <Tag tone="success">{t('account.connected')}</Tag>
                  </div>
                  {account === undefined ? null : <span className={css.handle}>@{account.username}</span>}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className={css.signOutBtn}
                  disabled={busy}
                  onClick={signOut}
                >
                  {busy ? t('account.signingOut') : t('account.signOut')}
                </Button>
              </div>
              <div className={css.divider} />
              <dl className={css.heroMetrics}>
                <div className={css.heroMetric}>
                  <dt className={css.metricLabel}>{t('account.balance')}</dt>
                  <dd className={`${css.metricValue} ${css.valueRow}`}>
                    <span>{account?.balance ?? '—'}</span>
                    <Tooltip label={walletBusy ? t('account.refreshing') : t('account.refresh')} side="top" portal>
                      <button
                        type="button"
                        className={css.iconBtn}
                        disabled={walletBusy}
                        onClick={refreshWallet}
                        aria-label={walletBusy ? t('account.refreshing') : t('account.refresh')}
                      >
                        <IconRefreshOutlineRegular
                          size={14}
                          className={walletBusy ? css.spin : undefined}
                        />
                      </button>
                    </Tooltip>
                  </dd>
                </div>
                <div className={css.heroMetric}>
                  <dt className={css.metricLabel}>{t('account.used')}</dt>
                  <dd className={css.metricValue}>{account?.used ?? '—'}</dd>
                </div>
              </dl>
              <div className={css.divider} />
              <dl className={css.detailList}>
                <div className={css.detailRow}>
                  <dt className={css.detailLabel}>{t('account.group')}</dt>
                  <dd className={css.detailValue}>{account?.group ?? '—'}</dd>
                </div>
                <div className={css.detailRow}>
                  <dt className={css.detailLabel}>{t('account.token')}</dt>
                  <dd className={css.detailValue}>{status.tokenName}</dd>
                </div>
                {account !== undefined && (account.vouchers?.length ?? 0) > 0
                  ? (
                    <div className={`${css.detailRow} ${css.detailRowTop}`}>
                      <dt className={css.detailLabel}>{t('account.vouchers')}</dt>
                      <dd className={css.voucherList}>
                        {account.vouchers?.map(voucher => (
                          <span key={`${voucher.groupId}:${voucher.group}`} className={css.voucherRow}>
                            <span className={css.voucherGroup}>{voucher.group}</span>
                            <span className={css.voucherAmount}>{voucher.amount}</span>
                          </span>
                        ))}
                      </dd>
                    </div>
                  )
                  : account !== undefined
                    ? (
                      <div className={`${css.detailRow} ${css.detailRowTop}`}>
                        <dt className={css.detailLabel}>{t('account.vouchers')}</dt>
                        <dd className={css.voucherEmpty}>
                          {vouchersBefore}
                          <a className={css.inviteLink} href={`${status.baseURL}/wallet`} target="_blank" rel="noreferrer">
                            <span>{t('account.vouchersInvite')}</span>
                            <IconRightUpOutlineRegular size={12} />
                          </a>
                          {vouchersAfter}
                        </dd>
                      </div>
                    )
                    : null}
              </dl>
              {pendingBlock ?? <TopupPanel api={api} t={t} busy={busy} onReauthorize={connect} />}
            </section>
          )
          : (
            <section className={css.card}>
              <div className={css.identityRow}>
                <span className={css.avatar} aria-hidden="true">
                  <IconUserOutlineRegular size={16} />
                </span>
                <div className={css.identityCopy}>
                  <div className={css.identityHead}>
                    <span className={css.accountName}>{t('account.title')}</span>
                    <Tag tone="neutral">{t('account.disconnected')}</Tag>
                  </div>
                  <span className={css.handle}>{t('account.site')}：{status.baseURL}</span>
                </div>
              </div>
              {pendingBlock ?? (
                <div className={css.actions}>
                  <Button variant="primary" disabled={busy} onClick={connect}>
                    {busy ? t('account.connecting') : t('account.connect')}
                  </Button>
                </div>
              )}
            </section>
          )}
      {error === undefined ? null : <p className={css.notice}>{error}</p>}
      {status?.error === undefined ? null : <p className={css.notice}>{t('account.failed', { message: status.error })}</p>}
      {status?.configured === true ? <NearTokenUsage api={api} t={t} /> : null}
      <EndpointSettings api={api} t={t} />
      <PrivacySettings api={api} t={t} />
      {status?.configured === true ? <ModelWhitelist api={api} t={t} /> : null}
      {status?.configured === true ? <ImageGeneration api={api} t={t} /> : null}
      {status?.configured === true ? <SpotlightSettings api={api} t={t} /> : null}
    </div>
  )
}

/**
 * Which origin the model-facing requests leave from: the site root, the direct
 * endpoint, or an address the reader types. The page's own carrier always stays
 * on the site root — only `/v1` follows this switch — so moving it never cuts
 * the page off.
 *
 * The stored side is a Host fact, so it is read once on mount rather than
 * derived from anything on screen.
 * @param props - the injected route carrier and translate.
 * @returns the endpoint settings card, or null when the host omits the route.
 */
function EndpointSettings({ api, t }: NearTokenSectionInjected) {
  const [link, setLink] = useState<NearTokenLinkState | undefined>(undefined)
  /** Whether a switch write is on the wire. */
  const [busy, setBusy] = useState(false)
  /** Why the last write was refused; cleared by the next one. */
  const [error, setError] = useState<string | undefined>(undefined)
  /** Whether the address row is open without a custom endpoint being in use yet. */
  const [editing, setEditing] = useState(false)
  /** What the address row holds while it is open. */
  const [draft, setDraft] = useState('')

  useEffect(() => {
    let live = true
    void api.link().then((next) => {
      if (!live) return
      setLink(next)
      // A Host that predates the custom endpoint answers neither field, so the
      // row starts empty instead of holding undefined.
      setDraft(next.customBaseURL ?? '')
    }, () => {
      // A route the Host does not serve leaves the card out rather than
      // offering a switch whose every click would be refused.
    })
    return () => { live = false }
  }, [api])

  /**
   * Store one move. The switch shows it at once and takes it back if the Host
   * refused, so a click always answers instead of leaving the reader guessing
   * whether it landed.
   * @param patch - the endpoint fields to store.
   * @param done - runs once the Host accepted the write.
   */
  const save = (patch: NearTokenLinkPatch, done?: () => void): void => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    void api.saveLink(patch).then(() => {
      setBusy(false)
      if (patch.endpoint !== undefined) setDraft(patch.endpoint)
      setLink(current => current === undefined ? current : {
        ...current,
        ...patch.direct === undefined ? {} : { direct: patch.direct },
        ...patch.custom === undefined ? {} : { custom: patch.custom },
        ...patch.endpoint === undefined ? {} : { customBaseURL: patch.endpoint },
        ...patch.customSwitch === undefined ? {} : { customSwitch: patch.customSwitch },
      })
      done?.()
    }, (failure: unknown) => {
      // The stored switch did not move, so the menu goes back with it.
      setBusy(false)
      setError(t('link.failed', { message: messageOf(failure) }))
    })
  }

  /** Store what the address row holds as the custom endpoint. */
  const submitCustom = (): void => {
    const address = draft.trim()
    if (address === '') {
      setError(t('link.customEmpty'))
      return
    }
    save({ endpoint: address, custom: true }, () => { setEditing(false) })
  }

  if (link === undefined) return null
  const custom = link.custom === true
  const customAddress = link.customBaseURL ?? ''
  const options = [
    { key: 'site', label: hostOf(link.baseURL), on: !custom && !link.direct, patch: { direct: false, custom: false } },
    { key: 'direct', label: hostOf(link.directBaseURL), on: !custom && link.direct, patch: { direct: true, custom: false } },
    { key: 'custom', label: t('link.custom'), on: custom, patch: { custom: true } },
  ] satisfies { key: string; label: string; on: boolean; patch: NearTokenLinkPatch }[]

  return (
    <section className={css.card}>
      <div className={css.settingRow}>
        <span className={css.settingLabel}>{t('link.origin')}</span>
        <div className={css.segmented} role="group" aria-label={t('link.label')}>
          {options.map(option => (
            <button
              key={option.key}
              type="button"
              className={option.on ? `${css.segment} ${css.segmentOn}` : css.segment}
              aria-pressed={option.on}
              disabled={busy}
              onClick={() => {
                if (option.key !== 'custom') {
                  setEditing(false)
                  setDraft(customAddress)
                  save(option.patch)
                  return
                }
                // A stored address switches straight on; without one the address
                // row opens instead of storing a switch that points nowhere.
                setEditing(true)
                if (customAddress.trim() !== '') save(option.patch)
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {editing || custom
        ? (
          <div className={css.endpointRow}>
            <Input
              className={css.endpointInput}
              type="url"
              inputMode="url"
              value={draft}
              placeholder={t('link.customPlaceholder')}
              aria-label={t('link.custom')}
              disabled={busy}
              onChange={(event) => { setDraft(event.target.value) }}
              onKeyDown={(event) => { if (event.key === 'Enter') submitCustom() }}
            />
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={submitCustom}
            >
              {t('link.save')}
            </Button>
          </div>
        )
        : null}
      <div className={css.divider} />
      <div className={css.settingRow}>
        <span className={css.settingLabel}>{t('link.seatSwitch')}</span>
        <Switch
          checked={link.customSwitch ?? true}
          disabled={busy}
          label={t('link.seatSwitch')}
          onChange={(next) => { save({ customSwitch: next }) }}
        />
      </div>
      {error === undefined ? null : <p className={css.notice} role="status">{error}</p>}
    </section>
  )
}

/**
 * The host one origin names, without its scheme.
 * @param url - an absolute origin.
 * @returns the host, or the URL itself when it does not parse.
 */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch (_error) {
    return url
  }
}

/**
 * The usage overview: what the account spent and billed over one window, with
 * the per-model stack behind those numbers.
 *
 * The window is re-read whenever the range switch moves. A site that predates
 * the endpoint, or one out of reach, answers a reason instead of a window, so
 * the card states it in one quiet line rather than drawing an empty chart that
 * would read as "nothing billed".
 * @param props - the injected route carrier and translate.
 * @returns the usage card.
 */
function NearTokenUsage({ api, t }: NearTokenSectionInjected) {
  const usageId = useId()
  const [range, setRange] = useState<NearTokenUsageRange>('day')
  const [state, setState] = useState<NearTokenUsageState | undefined>(undefined)
  /** Whether the window on screen is still on the wire. */
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    // An answer for a window the switch has already left must not replace the
    // one on screen, so a stale reply is dropped by its own flag.
    let live = true
    setLoading(true)
    setError(undefined)
    void (async (): Promise<void> => {
      try {
        const answer = await api.usage(range)
        if (live) setState(answer)
      } catch (failure: unknown) {
        if (live) setError(t('usage.failed', { message: messageOf(failure) }))
      } finally {
        if (live) setLoading(false)
      }
    })()
    return () => { live = false }
  }, [api, range, t])

  const shown = state?.available === true ? state : undefined
  return (
    <section className={css.card}>
      <div className={css.cardHeadRow}>
        <span className={css.cardTitle}>{t('usage.title')}</span>
        <SegmentedControl
          id={usageId}
          label={t('usage.title')}
          value={range}
          options={USAGE_RANGES.map(option => ({ value: option, label: t(`usage.range.${option}`) }))}
          onChange={setRange}
          className={css.usageControl}
        />
      </div>
      <div
        id={`${usageId}-${range}-panel`}
        role="tabpanel"
        aria-labelledby={`${usageId}-${range}`}
        className={css.usageBody}
      >
        {loading
          ? <p className={css.hint}>{t('usage.loading')}</p>
          : error !== undefined
            ? <p className={css.notice}>{error}</p>
            : state?.available === false
              ? <p className={css.hint}>{t(state.reason === 'unsupported' ? 'usage.unsupported' : 'usage.unreachable')}</p>
              : shown === undefined ? null : <UsageStack usage={shown} t={t} />}
      </div>
    </section>
  )
}

/**
 * One window drawn: the two totals, then the money stack those totals came from.
 *
 * The stack sits in its own inset panel between a money scale down the left edge
 * and a time axis under the plot, so the drawing answers "when" and "how much"
 * without a caption. Bands stack bottom up by what each model cost; the legend
 * names them and repeats each one's money.
 * @param props - the window to draw and the translate.
 * @returns the totals with the panel under them.
 */
function UsageStack({ usage, t }: { usage: NearTokenUsageWindow; t: NearTokenSectionInjected['t'] }) {
  // The leading models keep their own band; everything past them shares the
  // folded one, so a site with dozens of models still reads as one picture.
  const folded = usage.models.length > SERIES_LIMIT
  const named = usage.models.slice(0, SERIES_LIMIT).map(entry => entry.model)
  const series: { model: string; cost: number }[] = usage.models
    .slice(0, SERIES_LIMIT)
    .map(entry => ({ model: entry.model, cost: entry.cost }))
  if (folded) {
    series.push({
      model: t('usage.other'),
      cost: usage.models.slice(SERIES_LIMIT).reduce((sum, entry) => sum + entry.cost, 0),
    })
  }
  const columns = usage.buckets.map((bucket) => {
    const column = series.map(() => 0)
    for (const entry of bucket.models) {
      const at = named.indexOf(entry.model)
      if (at >= 0) column[at] += entry.cost
      // A name none of the leading bands carries belongs to the folded band;
      // with no folded band there is nowhere to draw it.
      else if (folded) column[column.length - 1] += entry.cost
    }
    return column
  })
  const { paths, peak } = stackPaths(columns)
  // A window the site billed nothing in is the one case the drawing cannot
  // speak for, so the card says it in words instead. Tokens alone do not prove
  // it empty: a picture model bills money and may report no text tokens.
  if (paths.length === 0 || (usage.tokens === 0 && peak === 0)) return <p className={css.hint}>{t('usage.empty')}</p>

  // The site's snapshot can arrive without its money figures; an empty amount
  // then drops out rather than leaving an empty pair of brackets behind.
  const spent = usage.spent === '' ? '—' : usage.spent
  const width = CHART_WIDTH / usage.buckets.length
  // Four marks on the money scale, read from the top: the peak the stack is
  // scaled to, then two thirds, one third, and zero. The plot draws the same
  // four as grid lines.
  const ticks = [1, 2 / 3, 1 / 3, 0].map(part => peak * part)
  // One precision for the whole axis: decimals that change part-way down the
  // scale read as a mistake rather than as detail.
  const tickLabel = moneyScale(peak, usage.currency)
  const labels = axisIndexes(usage.buckets.length, AXIS_LABELS[usage.range])
  return (
    <>
      <dl className={css.heroMetrics}>
        <div className={css.heroMetric}>
          <dt className={css.metricLabel}>{t('usage.spent')}</dt>
          <dd className={css.metricValue}>
            {spent}
            {usage.balance === '' ? null : (
              <span className={css.tally}>{t('usage.balance', { balance: usage.balance })}</span>
            )}
          </dd>
        </div>
        <div className={css.heroMetric}>
          <dt className={css.metricLabel}>{t('usage.tokens')}</dt>
          <dd className={css.metricValue}>{formatTokens(usage.tokens)}</dd>
        </div>
      </dl>
      <div className={css.plotPanel}>
        <div className={css.plotRow}>
          <div className={css.yScale}>
            {ticks.map((tick, step) => {
              // The end marks tuck inward, so neither runs past the panel edge.
              const shift = step === 0 ? 'none' : step === ticks.length - 1 ? 'translateY(-100%)' : 'translateY(-50%)'
              return (
                <span
                  key={String(step)}
                  className={css.yTick}
                  style={{ top: `${String((step / (ticks.length - 1)) * 100)}%`, transform: shift }}
                >
                  {tickLabel(tick)}
                </span>
              )
            })}
          </div>
          <div className={css.plot}>
            {[0, 1, 2].map(step => (
              <span
                key={String(step)}
                className={css.gridLine}
                style={{ top: `${String((step / 3) * 100)}%` }}
              />
            ))}
            {/* The zero line rides the plot's own edge, one shade firmer. */}
            <span className={`${css.gridLine} ${css.gridBase}`} />
            <svg
              className={css.chart}
              viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={t('usage.title')}
            >
              {paths.map((path, index) => (
                <path key={String(index)} className={SERIES_TONES[index]} d={path} />
              ))}
              {/* One invisible column per bucket: its native hint names the
                  moment, its money, and the tokens behind it. */}
              {usage.buckets.map((bucket, index) => {
                const totals = bucketTotals(bucket.models)
                return (
                  <rect
                    key={String(bucket.timestamp)}
                    className={css.hit}
                    x={String(index * width)}
                    y="0"
                    width={String(width)}
                    height={String(CHART_HEIGHT)}
                  >
                    <title>
                      {t('usage.bucketTitle', {
                        time: bucketLabel(bucket.timestamp, usage.range),
                        money: money(totals.cost, usage.currency),
                        tokens: formatTokens(totals.tokens),
                      })}
                    </title>
                  </rect>
                )
              })}
            </svg>
          </div>
        </div>
        <div className={css.axisRow}>
          <span aria-hidden="true" />
          <div className={css.axis}>
            {labels.map((index, at) => {
              const bucket = usage.buckets[index]
              if (bucket === undefined) return null
              // Inner labels sit on their bucket's centre; the first and last
              // hug the plot's edges so the panel never clips them.
              const place = at === 0
                ? { left: '0' }
                : at === labels.length - 1
                  ? { right: '0' }
                  : {
                    left: `${String(((index + 0.5) / usage.buckets.length) * 100)}%`,
                    transform: 'translateX(-50%)',
                  }
              return (
                <span key={String(bucket.timestamp)} className={css.axisLabel} style={place}>
                  {bucketLabel(bucket.timestamp, usage.range)}
                </span>
              )
            })}
          </div>
        </div>
      </div>
      <div className={css.legend}>
        {series.map((entry, index) => (
          <span key={String(index)} className={css.legendItem}>
            <span className={`${css.swatch} ${SERIES_TONES[index]}`} aria-hidden="true" />
            <span className={css.legendName}>{entry.model}</span>
            <span className={css.legendCost}>{`${usage.currency}${entry.cost.toFixed(2)}`}</span>
          </span>
        ))}
      </div>
    </>
  )
}

/**
 * Draw the stack as an area: one band per series, one vertex per bucket.
 *
 * A bucket's total is drawn at that bucket's own centre and the neighbours are
 * joined straight, so a band reads as a curve instead of a flight of steps. The
 * first and last buckets are carried out to the canvas edges, which leaves no
 * notch at either end; a window of one bucket collapses to a full-width
 * rectangle.
 * @param columns - per bucket, the money each series cost, in stack order.
 * @returns the closed area path per series, bottom band first, and the peak the
 *   whole drawing was scaled to.
 */
function stackPaths(columns: readonly (readonly number[])[]): { paths: string[]; peak: number } {
  const bands = columns[0]?.length ?? 0
  // Per bucket, the running total of the stack up to and including each band:
  // a band's floor is the band below it, its ceiling this same value.
  const cumulative = columns.map((column) => {
    const sums: number[] = []
    let sum = 0
    for (const value of column) {
      sum += value
      sums.push(sum)
    }
    return sums
  })
  const peak = cumulative.reduce((max, sums) => Math.max(max, sums[sums.length - 1] ?? 0), 0)
  if (bands === 0 || columns.length === 0) return { paths: [], peak }
  const columnWidth = CHART_WIDTH / columns.length
  /** Where each bucket's vertex sits: its own centre, edges are added below. */
  const centres = columns.map((_, index) => ((index + 0.5) * columnWidth).toFixed(2))
  /**
   * One cumulative amount on the drawing grid. A window that billed nothing
   * still draws — flat on the base line — rather than claiming the axis is
   * broken.
   */
  const scale = peak === 0 ? 1 : peak
  const y = (value: number): string => (CHART_HEIGHT - (value / scale) * CHART_HEIGHT).toFixed(2)
  /** The band's own level at one bucket; the bottom band sits on zero. */
  const level = (bucket: number, band: number): string =>
    y(band === 0 ? 0 : cumulative[bucket]?.[band - 1] ?? 0)
  const paths: string[] = []
  for (let band = 0; band < bands; band += 1) {
    // The band's top: every bucket's cumulative total, carried out to both edges.
    const top = [
      `0.00,${y(cumulative[0]?.[band] ?? 0)}`,
      ...centres.map((x, bucket) => `${x},${y(cumulative[bucket]?.[band] ?? 0)}`),
      `${CHART_WIDTH.toFixed(2)},${y(cumulative[cumulative.length - 1]?.[band] ?? 0)}`,
    ]
    // Its bottom: the band below at those same places, walked back right to left.
    const bottom = [
      `${CHART_WIDTH.toFixed(2)},${level(cumulative.length - 1, band)}`,
      ...centres.map((x, bucket) => `${x},${level(bucket, band)}`).reverse(),
      `0.00,${level(0, band)}`,
    ]
    paths.push(`M${top.join(' L')} L${bottom.join(' L')} Z`)
  }
  return { paths, peak }
}

/**
 * Pick the buckets to label: an even stride from the first bucket, the last
 * bucket closing the run.
 *
 * The stride rounds up, so a day of hourly buckets lands on whole hours
 * (00:00 / 06:00 / 12:00 / 18:00 / 23:00) instead of drifting off the rhythm.
 * @param count - how many buckets the window has.
 * @param wanted - how many labels the window's axis asks for.
 * @returns the bucket indexes to label, ascending.
 */
function axisIndexes(count: number, wanted: number): readonly number[] {
  if (count <= wanted) return Array.from({ length: count }, (_, index) => index)
  const last = count - 1
  const step = Math.max(1, Math.ceil(last / (wanted - 1)))
  const picked: number[] = []
  for (let index = 0; index < last; index += step) picked.push(index)
  // The last bucket closes the axis; when the stride already reached it, the
  // repeat drops out rather than printing two labels on one spot.
  picked.push(last)
  return picked.filter((index, at) => at === 0 || index !== picked[at - 1])
}

/**
 * Format one bucket's start for the axis and for its hover hint.
 *
 * The window decides how much of the moment the label has to carry: a day needs
 * only the hour, a week needs the date as well, a month only the date.
 * @param timestamp - bucket start, epoch seconds.
 * @param range - the window this bucket belongs to.
 * @returns `HH:00`, `MM-DD HH:00`, or `MM-DD`.
 */
function bucketLabel(timestamp: number, range: NearTokenUsageRange): string {
  const at = new Date(timestamp * 1000)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const clock = `${pad(at.getHours())}:00`
  const day = `${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  if (range === 'day') return clock
  return range === 'week' ? `${day} ${clock}` : day
}

/**
 * Format a token count for the overview: millions and thousands as one decimal
 * suffix, anything smaller verbatim.
 * @param tokens - the count to render.
 * @returns the short form.
 */
function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`
  return String(tokens)
}

/**
 * Sum one bucket's per-model rows.
 * @param models - the bucket's rows, one per model billed in it.
 * @returns the bucket's money and tokens.
 */
function bucketTotals(models: readonly NearTokenUsageModel[]): { cost: number; tokens: number } {
  let cost = 0
  let tokens = 0
  for (const entry of models) {
    cost += entry.cost
    tokens += entry.tokens
  }
  return { cost, tokens }
}

/**
 * Format one money figure for the plot's scale: thousands as `k`, a whole
 * figure from ten up, two decimals below that.
 * @param value - the amount, in the site's display currency.
 * @param currency - that currency's symbol, as the window carries it.
 * @returns the compact label.
 */
function money(value: number, currency: string): string {
  if (value >= 1_000) return `${currency}${(value / 1_000).toFixed(1)}k`
  if (value >= 10) return `${currency}${value.toFixed(0)}`
  return `${currency}${value.toFixed(2)}`
}

/**
 * Build the plot's money scale: one precision for every mark of one axis,
 * decided by the peak.
 *
 * Thousands fold into `k`; a zero stays a plain zero, so the base line never
 * reads `0.0k`.
 * @param peak - the largest amount the window drew.
 * @param currency - the symbol the window carries.
 * @returns the formatter for that axis's marks.
 */
function moneyScale(peak: number, currency: string): (value: number) => string {
  if (peak >= 1_000) return (value) => value === 0 ? `${currency}0` : `${currency}${(value / 1_000).toFixed(1)}k`
  if (peak >= 10) return (value) => `${currency}${value.toFixed(0)}`
  return (value) => `${currency}${value.toFixed(2)}`
}

/**
 * The model whitelist block: which of the site's models the provider keeps in
 * the model picker, edited through the same-origin models carrier.
 *
 * An empty stored list means "no whitelist", so the boxes start all checked —
 * that is what the picker currently shows. Saving an empty list is refused
 * here, because it would read as the same "no whitelist" state; "Show all"
 * (which saves exactly that) is the explicit way back to the whole catalog.
 * @param props - the injected route carrier and translate.
 * @returns the whitelist block.
 */
function ModelWhitelist({ api, t }: NearTokenSectionInjected) {
  const [state, setState] = useState<NearTokenModelsState | undefined>(undefined)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  /** Why the last edit could not be applied; cleared by the next one. */
  const [notice, setNotice] = useState<string | undefined>(undefined)
  /** Whether the list itself is showing; the card opens collapsed. */
  const [open, setOpen] = useState(false)
  /** The queued save, while a burst of clicks is still settling. */
  const pending = useRef<number | undefined>(undefined)
  /** The stored per-model meta overrides, mirrored from the host answer. */
  const [meta, setMeta] = useState<Readonly<Record<string, NearTokenModelMeta>>>({})
  /** The model whose meta editor is open; one editor at a time. */
  const [editing, setEditing] = useState<string | undefined>(undefined)
  /** The editor's draft: strings for the numeric fields, boxes for the modalities. */
  const [draft, setDraft] = useState<{ contextWindow: string; maxTokens: string; text: boolean; image: boolean; audio: boolean }>({
    contextWindow: '', maxTokens: '', text: true, image: false, audio: false,
  })
  // The row whose group detail is showing, positioned in viewport coordinates:
  // the list scrolls, so the panel must escape its clip box rather than live in
  // the row's flow.
  const [tip, setTip] = useState<{ entry: NearTokenModelEntry; top: number; left: number } | undefined>(undefined)

  /** Publish one host answer: the boxes show the stored list, or all when none is stored. */
  const adopt = useCallback((next: NearTokenModelsState): void => {
    setState(next)
    setSelected(new Set(next.enabled.length === 0 ? next.models.map(entry => entry.model) : next.enabled))
    setMeta(next.meta)
  }, [])

  const load = useCallback(async (): Promise<void> => {
    try {
      adopt(await api.models())
    } catch (failure: unknown) {
      setError(t('whitelist.failed', { message: messageOf(failure) }))
    }
  }, [adopt, api, t])

  useEffect(() => { void load() }, [load])

  const models = state?.models ?? []
  const needle = query.trim().toLowerCase()
  const visible = needle === ''
    ? models
    : models.filter(entry => entry.model.toLowerCase().includes(needle))

  /** Cancel the pending save, if one is queued. */
  const cancelPending = useCallback((): void => {
    if (pending.current === undefined) return
    window.clearTimeout(pending.current)
    pending.current = undefined
  }, [])

  // A queued save must not outlive the page it belongs to.
  useEffect(() => cancelPending, [cancelPending])

  /**
   * Apply an edit to the boxes and queue one save.
   *
   * The list is stored as it is edited — there is no Save button to forget —
   * so the delay only coalesces a burst of clicks into one profile write.
   */
  const edit = (next: ReadonlySet<string>): void => {
    setSaved(false)
    setNotice(undefined)
    setSelected(next)
    cancelPending()
    // Catalog order, not click order: the stored list reads like the picker.
    const enabled = models.filter(entry => next.has(entry.model)).map(entry => entry.model)
    pending.current = window.setTimeout(() => {
      pending.current = undefined
      void persist(enabled)
    }, AUTOSAVE_DELAY_MS)
  }

  const toggle = (model: string): void => {
    const next = new Set(selected)
    if (next.has(model)) next.delete(model)
    else next.add(model)
    // An empty list means "no whitelist", i.e. show everything — the opposite
    // of what unchecking the last box asks for.
    if (next.size === 0) {
      setNotice(t('whitelist.keepOne'))
      return
    }
    edit(next)
  }
  /** Show one row's groups just below it, above it when there is no room. */
  const showTip = (entry: NearTokenModelEntry, anchor: HTMLElement): void => {
    const rect = anchor.getBoundingClientRect()
    const height = Math.min(240, 34 + entry.groups.length * 20)
    const below = rect.bottom + 6
    setTip({
      entry,
      top: below + height > window.innerHeight ? Math.max(12, rect.top - height - 6) : below,
      left: Math.max(12, Math.min(rect.left + 24, window.innerWidth - 292)),
    })
  }
  const checkVisible = (): void => {
    edit(new Set([...selected, ...visible.map(entry => entry.model)]))
  }
  /**
   * Empty the boxes the filter is showing.
   *
   * An emptied selection cannot be saved as such: an empty stored list means
   * "no whitelist", i.e. show every model, which is the opposite of the click.
   * So the boxes empty at once and the saved list is left alone; the next check
   * box saves the set the user actually wants, and "Show all" is the way back.
   */
  const uncheckVisible = (): void => {
    const hidden = new Set(visible.map(entry => entry.model))
    const next = new Set([...selected].filter(model => !hidden.has(model)))
    if (next.size > 0) {
      edit(next)
      return
    }
    cancelPending()
    setSaved(false)
    setSelected(next)
    setNotice(t('whitelist.cleared'))
  }

  /**
   * Write one list to the Host, which re-declares the provider route so the
   * model picker refetches without a page reload.
   * @param enabled - the model names to keep visible; empty restores everything.
   */
  const persist = useCallback(async (enabled: readonly string[]): Promise<void> => {
    setSaving(true)
    setError(undefined)
    try {
      await api.saveModels(enabled)
      setSaved(true)
    } catch (failure: unknown) {
      setError(t('whitelist.failed', { message: messageOf(failure) }))
    } finally {
      setSaving(false)
    }
  }, [api, t])

  /** Restore the whole catalog: nothing hidden, nothing stored. */
  const showEverything = (): void => {
    cancelPending()
    setSelected(new Set(models.map(entry => entry.model)))
    void persist([])
  }

  /**
   * Open one model's meta editor, seeded from its stored override or the site declaration.
   * @param entry - the model row the editor belongs to.
   */
  const openEditor = (entry: NearTokenModelEntry): void => {
    const stored = meta[entry.model]
    const initialInput = stored?.input ?? entry.input
    setEditing(entry.model)
    setNotice(undefined)
    setDraft({
      contextWindow: stored?.contextWindow === undefined ? '' : String(stored.contextWindow),
      maxTokens: stored?.maxTokens === undefined ? '' : String(stored.maxTokens),
      text: initialInput === undefined || initialInput.length === 0 ? true : initialInput.includes('text'),
      image: initialInput === undefined || initialInput.length === 0 ? false : initialInput.includes('image'),
      audio: initialInput === undefined || initialInput.length === 0 ? false : initialInput.includes('audio'),
    })
  }

  /**
   * Write one model's override away, or remove it.
   *
   * The numeric fields stay unoverridden when left blank; the modality boxes
   * always state their whole set, because a box cannot tell "left alone" from
   * "chosen".
   * @param model - the bare model name.
   * @param facts - the override to store, or undefined to remove the entry.
   */
  const persistMeta = (model: string, facts: NearTokenModelMeta | undefined): void => {
    const next: Record<string, NearTokenModelMeta> = { ...meta }
    if (facts === undefined) delete next[model]
    else next[model] = facts
    const enabled = models.filter(entry => selected.has(entry.model)).map(entry => entry.model)
    setSaving(true)
    setError(undefined)
    void (async () => {
      try {
        await api.saveModels(enabled, next)
        setMeta(next)
        setEditing(undefined)
        setSaved(true)
      } catch (failure: unknown) {
        setError(t('whitelist.failed', { message: messageOf(failure) }))
      } finally {
        setSaving(false)
      }
    })()
  }

  /** Validate the draft and write it; a refusal explains itself inline. */
  const saveEditor = (entry: NearTokenModelEntry): void => {
    const contextWindow = draft.contextWindow.trim()
    const maxTokens = draft.maxTokens.trim()
    const context = contextWindow === '' ? undefined : Number(contextWindow)
    const output = maxTokens === '' ? undefined : Number(maxTokens)
    if ((context !== undefined && (!Number.isSafeInteger(context) || context <= 0))
      || (output !== undefined && (!Number.isSafeInteger(output) || output <= 0))) {
      setNotice(t('meta.badNumber'))
      return
    }
    if (!draft.text && !draft.image && !draft.audio) {
      setNotice(t('meta.needModality'))
      return
    }
    const input: ('text' | 'image' | 'audio')[] = [
      ...(draft.text ? ['text' as const] : []), ...(draft.image ? ['image' as const] : []), ...(draft.audio ? ['audio' as const] : []),
    ]
    persistMeta(entry.model, {
      ...context === undefined ? {} : { contextWindow: context },
      ...output === undefined ? {} : { maxTokens: output },
      input,
    })
  }

  return (
    <section className={css.card}>
      <button
        type="button"
        className={css.cardToggle}
        aria-expanded={open}
        aria-label={t(open ? 'card.collapse' : 'card.expand')}
        onClick={() => { setOpen((current) => !current) }}
      >
        <span className={css.cardTitle}>{t('whitelist.title')}</span>
        <span className={css.count}>
          <span className={css.countTotal}>{t('whitelist.count', { total: String(models.length) })}</span>
          <span className={css.countDot} aria-hidden="true" />
          <span className={css.countPicked}>{t('whitelist.picked', { selected: String(selected.size) })}</span>
        </span>
        <IconChevronDownOutlineRegular
          className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron}
          size={14}
        />
      </button>
      {!open ? null : (
        <div className={css.cardBody}>
          <p className={css.intro}>{t('whitelist.intro')}</p>
          {state === undefined
            ? (error === undefined ? <p className={css.hint}>{t('whitelist.loading')}</p> : null)
            : (
              <div className={css.form}>
                <Input
                  icon={<IconSearchOutlineRegular size={14} />}
                  className={css.searchInput}
                  type="search"
                  value={query}
                  placeholder={t('whitelist.search')}
                  aria-label={t('whitelist.search')}
                  onChange={(event) => { setQuery(event.target.value) }}
                />
                <div className={css.toolbar}>
                  <Button variant="outline" size="sm" disabled={saving || visible.length === 0} onClick={checkVisible}>
                    {t('whitelist.selectAll')}
                  </Button>
                  <Button variant="outline" size="sm" disabled={saving || visible.length === 0} onClick={uncheckVisible}>
                    {t('whitelist.clear')}
                  </Button>
                  <Button variant="outline" size="sm" disabled={saving} onClick={showEverything}>
                    {t('whitelist.reset')}
                  </Button>
                  <span className={saved && !saving ? css.savedText : css.autosave} aria-live="polite">
                    {saving ? t('whitelist.saving') : saved ? t('whitelist.autoSaved') : ''}
                  </span>
                </div>
                {models.length === 0
                  ? <p className={css.hint}>{t('whitelist.empty')}</p>
                  : (
                    <div className={css.list} onScroll={() => { setTip(undefined) }}>
                      {visible.length === 0
                        ? <p className={css.hint}>{t('whitelist.noMatch')}</p>
                        : visible.map(entry => (
                          <Fragment key={entry.model}>
                            <div
                              className={css.modelRow}
                              onMouseEnter={(event) => { showTip(entry, event.currentTarget) }}
                              onMouseLeave={() => { setTip(undefined) }}
                            >
                              <Checkbox
                                className={css.rowCheck}
                                label={entry.model}
                                checked={selected.has(entry.model)}
                                onChange={() => { toggle(entry.model) }}
                              />
                              <span className={css.rowMeta}>
                                {entry.groups.length === 0 ? null : (
                                  <span>{t('whitelist.groupsCount', { count: String(entry.groups.length) })}</span>
                                )}
                                {entry.minRatio === undefined ? null : (
                                  <>
                                    <span className={css.rowRatio}>{t('whitelist.minRatio')}</span>
                                    <RatioChip ratio={String(entry.minRatio) + 'x'} />
                                  </>
                                )}
                              </span>
                              <button
                                type="button"
                                className={meta[entry.model] === undefined ? css.metaBtn : `${css.metaBtn} ${css.metaBtnOn}`}
                                onClick={() => {
                                  if (editing === entry.model) setEditing(undefined)
                                  else openEditor(entry)
                                }}
                              >
                                {meta[entry.model] === undefined ? t('meta.edit') : t('meta.overridden')}
                              </button>
                            </div>
                            {editing !== entry.model ? null : (
                              <div className={css.metaEditor}>
                                <div className={css.metaHead}>
                                  <span className={css.metaTitle}>{t('meta.editorTitle')}</span>
                                  <span className={css.metaIntro}>{t('meta.editorIntro')}</span>
                                </div>
                                <label className={css.metaField}>
                                  <span className={css.metaLabel}>{t('meta.contextWindow')}</span>
                                  <input
                                    className={css.metaInput}
                                    type="number"
                                    min={1}
                                    step={1}
                                    value={draft.contextWindow}
                                    placeholder={entry.contextWindow === undefined ? t('meta.undeclared') : String(entry.contextWindow)}
                                    onChange={(event) => { setDraft((current) => ({ ...current, contextWindow: event.target.value })) }}
                                  />
                                  <span className={css.metaHint}>
                                    {entry.contextWindow === undefined ? t('meta.undeclared') : t('meta.declaredContext', { value: String(entry.contextWindow) })}
                                  </span>
                                </label>
                                <label className={css.metaField}>
                                  <span className={css.metaLabel}>{t('meta.maxTokens')}</span>
                                  <input
                                    className={css.metaInput}
                                    type="number"
                                    min={1}
                                    step={1}
                                    value={draft.maxTokens}
                                    placeholder={entry.maxTokens === undefined ? t('meta.undeclared') : String(entry.maxTokens)}
                                    onChange={(event) => { setDraft((current) => ({ ...current, maxTokens: event.target.value })) }}
                                  />
                                  <span className={css.metaHint}>
                                    {entry.maxTokens === undefined ? t('meta.undeclared') : t('meta.declaredMaxTokens', { value: String(entry.maxTokens) })}
                                  </span>
                                </label>
                                <div className={`${css.metaField} ${css.metaFieldWide}`}>
                                  <span className={css.metaLabel}>{t('meta.input')}</span>
                                  <div className={css.metaChecksWrap}>
                                    <span className={css.metaChecks}>
                                      <Checkbox
                                        className={css.metaCheck}
                                        label={t('meta.inputText')}
                                        checked={draft.text}
                                        onChange={(checked) => { setDraft((current) => ({ ...current, text: checked })) }}
                                      />
                                      <Checkbox
                                        className={css.metaCheck}
                                        label={t('meta.inputImage')}
                                        checked={draft.image}
                                        onChange={(checked) => { setDraft((current) => ({ ...current, image: checked })) }}
                                      />
                                      <Checkbox
                                        className={css.metaCheck}
                                        label={t('meta.inputAudio')}
                                        checked={draft.audio}
                                        onChange={(checked) => { setDraft((current) => ({ ...current, audio: checked })) }}
                                      />
                                    </span>
                                    <span className={css.metaHint}>
                                      {entry.input === undefined || entry.input.length === 0
                                        ? t('meta.undeclared')
                                        : t('meta.declaredInput', { value: entry.input.join(' + ') })}
                                    </span>
                                  </div>
                                </div>
                                <div className={css.metaActions}>
                                  <Button variant="primary" size="sm" disabled={saving} onClick={() => { saveEditor(entry) }}>
                                    {saving ? t('meta.saving') : t('meta.save')}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={saving || meta[entry.model] === undefined}
                                    onClick={() => { persistMeta(entry.model, undefined) }}
                                  >
                                    {t('meta.clear')}
                                  </Button>
                                  <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setEditing(undefined) }}>
                                    {t('meta.cancel')}
                                  </Button>
                                </div>
                              </div>
                            )}
                          </Fragment>
                        ))}
                      {tip === undefined ? null : (
                        <div className={css.tip} style={{ top: tip.top, left: tip.left }} role="tooltip">
                          <span className={css.tipTitle}>{t('whitelist.groupsTitle')}</span>
                          {tip.entry.groups.map(group => {
                            const parsed = parseGroupLabel(group.group)
                            return (
                              <span key={group.group} className={css.tipRow}>
                                <span className={css.tipGroup}>
                                  {parsed.badges.map(badge => (
                                    <GroupTag key={badge.text} text={badge.text} tone={badge.tone} />
                                  ))}
                                  <span className={css.tipGroupName}>{parsed.label}</span>
                                </span>
                                {group.ratio === undefined ? null : <RatioChip ratio={group.ratio} />}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}
                <p className={css.hint}>{t('whitelist.hint')}</p>
                {notice === undefined ? null : <p className={css.notice}>{notice}</p>}
              </div>
            )}
          {error === undefined ? null : <p className={css.notice}>{error}</p>}
        </div>
      )}
    </section>
  )
}

/**
 * The masking switch: what a request carries instead of the private values in it.
 *
 * The buckets save on the click that moves them — a switch is a preference, not a
 * form — while the two word lists wait for their own save, because a textarea
 * cannot half-save its lines.
 * @param props - the injected route carrier and translate.
 * @returns the masking card.
 */
function PrivacySettings({ api, t }: NearTokenSectionInjected) {
  const [state, setState] = useState<NearTokenPrivacyState | undefined>(undefined)
  const [words, setWords] = useState('')
  const [allow, setAllow] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [open, setOpen] = useState(false)

  const adopt = useCallback((next: NearTokenPrivacyState): void => {
    setState(next)
    setWords(next.words.join('\n'))
    setAllow(next.allow.join('\n'))
  }, [])

  useEffect(() => {
    let live = true
    void api.privacy(undefined).then((next) => { if (live) adopt(next) }, () => { /* the next visit retries */ })
    return () => { live = false }
  }, [adopt, api])

  /** Write one patch and publish the Host's answer into the controls. */
  const save = async (patch: NearTokenPrivacyPatch, notifySaved = false): Promise<void> => {
    setBusy(true)
    setError(undefined)
    if (notifySaved) setSaved(false)
    try {
      await api.savePrivacy(patch)
      adopt(await api.privacy(undefined))
      if (notifySaved) setSaved(true)
    } catch (failure: unknown) {
      setError(t('privacy.failed', { message: messageOf(failure) }))
    } finally {
      setBusy(false)
    }
  }

  /** The buckets, in the order a request walks them. */
  const buckets = [
    { key: 'secrets', on: state?.secrets === true, label: t('privacy.secrets') },
    { key: 'personal', on: state?.personal === true, label: t('privacy.personal') },
    { key: 'paths', on: state?.paths === true, label: t('privacy.paths') },
  ] as const

  const dirty = state !== undefined && (words !== state.words.join('\n') || allow !== state.allow.join('\n'))

  return (
    <section className={css.card}>
      <div className={css.cardHeadRow}>
        <button
          type="button"
          className={css.cardToggle}
          aria-expanded={open}
          onClick={() => { setOpen((current) => !current) }}
        >
          <span className={css.cardTitle}>{t('privacy.title')}</span>
          {state !== undefined && state.total > 0 ? (
            <span className={css.count}>
              <span>{t('privacy.counts', { count: String(state.total) })}</span>
            </span>
          ) : null}
        </button>
        <Switch
          checked={state?.enabled === true}
          disabled={busy || state === undefined}
          label={t('privacy.enabled')}
          onChange={(next) => { void save({ enabled: next }) }}
        />
        <button
          type="button"
          className={css.chevronBtn}
          aria-expanded={open}
          aria-label={t(open ? 'card.collapse' : 'card.expand')}
          onClick={() => { setOpen((current) => !current) }}
        >
          <IconChevronDownOutlineRegular
            className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron}
            size={14}
          />
        </button>
      </div>
      {!open ? null : (
        <div className={css.cardBody}>
          {state === undefined
            ? <p className={css.hint}>{t('whitelist.loading')}</p>
            : (
              <div className={css.form}>
                <div className={css.settingList}>
                  {buckets.map(bucket => (
                    <div key={bucket.key} className={css.settingRow}>
                      <span className={css.settingLabel}>{bucket.label}</span>
                      <Switch
                        checked={bucket.on}
                        disabled={busy || !state.enabled}
                        label={bucket.label}
                        onChange={(next) => { void save({ [bucket.key]: next }) }}
                      />
                    </div>
                  ))}
                </div>
                <div className={css.wordGrid}>
                  <div className={css.wordField}>
                    <label className={css.label} htmlFor="neartoken-privacy-words">{t('privacy.words')}</label>
                    <textarea
                      id="neartoken-privacy-words"
                      className={css.textarea}
                      rows={3}
                      value={words}
                      placeholder={t('privacy.wordsPlaceholder')}
                      onChange={(event) => { setWords(event.target.value); setSaved(false) }}
                    />
                  </div>
                  <div className={css.wordField}>
                    <label className={css.label} htmlFor="neartoken-privacy-allow">{t('privacy.allow')}</label>
                    <textarea
                      id="neartoken-privacy-allow"
                      className={css.textarea}
                      rows={3}
                      value={allow}
                      placeholder={t('privacy.allowPlaceholder')}
                      onChange={(event) => { setAllow(event.target.value); setSaved(false) }}
                    />
                  </div>
                </div>
                <div className={css.actions}>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || !dirty}
                    onClick={() => { void save({ words: linesOf(words), allow: linesOf(allow) }, true) }}
                  >
                    {t('link.save')}
                  </Button>
                  {saved && !dirty ? <span className={css.savedText}>{t('privacy.saved')}</span> : null}
                </div>
              </div>
            )}
          {error === undefined ? null : <p className={css.notice}>{error}</p>}
        </div>
      )}
    </section>
  )
}

/**
 * The non-empty lines of one word list.
 * @param text - what the reader typed.
 * @returns the trimmed, non-empty entries.
 */
function linesOf(text: string): string[] {
  return text.split('\n').map(line => line.trim()).filter(line => line !== '')
}

/**
 * The image-generation card: the `generate_image` tool's switch and, per picture
 * model, the group its requests route through.
 *
 * Unlike the whitelist this block saves on a button, not on every click: the two
 * members describe one setting, and a group choice made before the model is
 * checked would otherwise be written as nothing.
 * @param props - the injected route carrier and translate.
 * @returns the image-generation block.
 */
function ImageGeneration({ api, t }: NearTokenSectionInjected) {
  const [state, setState] = useState<NearTokenImagesState | undefined>(undefined)
  const [enabled, setEnabled] = useState(false)
  const [selection, setSelection] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  /** Whether the controls are showing; the card opens collapsed. */
  const [open, setOpen] = useState(false)

  /** Publish one host answer into the controls. */
  const adopt = useCallback((next: NearTokenImagesState): void => {
    setState(next)
    setEnabled(next.enabled)
    setSelection({ ...next.selection })
    setDirty(false)
  }, [])

  const load = useCallback(async (): Promise<void> => {
    try {
      adopt(await api.images())
    } catch (failure: unknown) {
      setError(t('images.failed', { message: messageOf(failure) }))
    }
  }, [adopt, api, t])

  useEffect(() => { void load() }, [load])

  const models = state?.models ?? []
  const enabledCount = Object.keys(selection).length

  /** Check or uncheck one model; the first group of a newly checked model is its route. */
  const toggle = (model: string, groups: NearTokenImageModelEntry['groups']): void => {
    setSaved(false)
    setDirty(true)
    setSelection((current) => {
      if (current[model] !== undefined) {
        const next = { ...current }
        delete next[model]
        return next
      }
      const first = groups[0]?.group
      return first === undefined ? current : { ...current, [model]: first }
    })
  }

  const chooseGroup = (model: string, group: string): void => {
    setSaved(false)
    setDirty(true)
    setSelection(current => ({ ...current, [model]: group }))
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    setSaved(false)
    try {
      await api.saveImages({ enabled, models: selection })
      setSaved(true)
      setDirty(false)
    } catch (failure: unknown) {
      setError(t('images.failed', { message: messageOf(failure) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={css.card}>
      <button
        type="button"
        className={css.cardToggle}
        aria-expanded={open}
        aria-label={t(open ? 'card.collapse' : 'card.expand')}
        onClick={() => { setOpen((current) => !current) }}
      >
        <span className={css.cardTitle}>{t('images.title')}</span>
        <span className={css.count}>
          <span className={css.countTotal}>{t('images.count', { total: String(models.length) })}</span>
          <span className={css.countDot} aria-hidden="true" />
          <span className={css.countPicked}>{t('images.picked', { selected: String(enabledCount) })}</span>
        </span>
        <IconChevronDownOutlineRegular
          className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron}
          size={14}
        />
      </button>
      {!open ? null : (
        <div className={css.cardBody}>
          <p className={css.intro}>{t('images.intro')}</p>
          {state === undefined
            ? (error === undefined ? <p className={css.hint}>{t('images.loading')}</p> : null)
            : (
              <div className={css.form}>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('images.enable')}</span>
                  <Switch
                    checked={enabled}
                    label={t('images.enable')}
                    onChange={(next) => { setSaved(false); setDirty(true); setEnabled(next) }}
                  />
                </div>
                {models.length === 0
                  ? <p className={css.hint}>{t('images.empty')}</p>
                  : (
                    <div className={css.list}>
                      {models.map(entry => (
                        <div key={entry.model} className={css.imageRow}>
                          <Checkbox
                            className={css.rowCheck}
                            label={entry.model}
                            checked={selection[entry.model] !== undefined}
                            onChange={() => { toggle(entry.model, entry.groups) }}
                          />
                          <select
                            className={css.selectInput}
                            aria-label={t('images.groupAria', { model: entry.model })}
                            disabled={selection[entry.model] === undefined}
                            value={selection[entry.model] ?? entry.groups[0]?.group ?? ''}
                            onChange={(event) => { chooseGroup(entry.model, event.target.value) }}
                          >
                            {entry.groups.map(group => (
                              <option key={group.group} value={group.group}>
                                {group.group}{group.ratio === undefined ? '' : ` · ${group.ratio}`}
                              </option>
                            ))}
                          </select>
                          <Tag tone="neutral">
                            {t(entry.channel === 'images'
                              ? 'images.channel.images'
                              : entry.channel === 'genai' ? 'images.channel.genai' : 'images.channel.chat')}
                          </Tag>
                        </div>
                      ))}
                    </div>
                  )}
                <div className={css.toolbar}>
                  <Button variant="primary" size="sm" disabled={busy || !dirty} onClick={() => { void save() }}>
                    {busy ? t('images.saving') : t('images.save')}
                  </Button>
                  <span className={saved && !dirty ? css.savedText : css.autosave} aria-live="polite">
                    {dirty ? t('images.dirty') : saved ? t('images.saved') : ''}
                  </span>
                </div>
                <p className={css.hint}>{t('images.hint')}</p>
                {error === undefined ? null : <p className={css.notice}>{error}</p>}
              </div>
            )}
        </div>
      )}
    </section>
  )
}

/**
 * Render one thrown value as the message the page shows.
 * @param error - whatever the call threw.
 * @returns the error's message, or its text.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The top-up block: pick an amount, start an Epay order, and let the Host hand
 * the site's checkout page to the user's own browser.
 *
 * The site only starts orders for a key its device flow minted. When this key is
 * not one, the block offers the reconnect path instead of a payment button — the
 * only fix the user can act on.
 * @param props - the injected route carrier and the reconnect callback.
 * @returns the block, or nothing when the site sells no top-ups.
 */
function TopupPanel({
  api, t, busy: authBusy, onReauthorize,
}: {
  api: NearTokenApi
  t: NearTokenSectionInjected['t']
  busy: boolean
  onReauthorize: () => void
}) {
  const [offer, setOffer] = useState<NearTokenTopupInfo | undefined>(undefined)
  const [needsReauthorize, setNeedsReauthorize] = useState(false)
  const [picked, setPicked] = useState<number | undefined>(undefined)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | undefined>(undefined)

  useEffect(() => {
    let live = true
    void (async (): Promise<void> => {
      try {
        const answer = await api.topupInfo()
        if (!live) return
        setOffer(answer)
        setNeedsReauthorize(false)
      } catch (failure: unknown) {
        if (!live) return
        if (failure instanceof NearTokenTopupRefusal && failure.code === 'not-dsh') setNeedsReauthorize(true)
      }
    })()
    return () => { live = false }
  }, [api])

  const trimmed = typed.trim()
  const amount = picked ?? (trimmed === '' ? undefined : Number(trimmed))
  const refusal = amount === undefined || offer === undefined
    ? undefined
    : computeAmountError(amount, offer.minTopup)

  const pay = (): void => {
    if (offer === undefined || amount === undefined || refusal !== undefined) return
    const method = offer.methods[0]
    if (method === undefined) return
    void (async (): Promise<void> => {
      setBusy(true)
      setNotice(undefined)
      try {
        await api.startTopup(amount, method.type)
        setNotice(t('topup.opened'))
      } catch (failure: unknown) {
        if (failure instanceof NearTokenTopupRefusal && failure.code === 'not-dsh') setNeedsReauthorize(true)
        else setNotice(failure instanceof Error ? failure.message : t('topup.failed'))
      } finally {
        setBusy(false)
      }
    })()
  }

  if (needsReauthorize) {
    return (
      <div className={css.topup}>
        <div className={css.divider} />
        <div className={css.actions}>
          <span className={css.hint}>{t('topup.reauthHint')}</span>
          <Button variant="primary" size="sm" disabled={authBusy} onClick={onReauthorize}>
            {authBusy ? t('account.connecting') : t('topup.reauth')}
          </Button>
        </div>
      </div>
    )
  }
  if (offer === undefined || !offer.enabled) return null

  return (
    <div className={css.topup}>
      <div className={css.divider} />
      <span className={css.label}>{t('topup.label')}</span>
      <div className={css.topupChips}>
        {offer.amountOptions.map(option => (
          <button
            key={option}
            type="button"
            aria-pressed={picked === option}
            className={picked === option ? `${css.topupChip} ${css.topupChipActive}` : css.topupChip}
            onClick={() => { setPicked(option); setTyped('') }}
          >
            {String(option)}
          </button>
        ))}
      </div>
      <div className={css.topupBar}>
        <Input
          type="text"
          inputMode="numeric"
          className={css.topupInput}
          value={typed}
          placeholder={t('topup.customPlaceholder', { min: String(offer.minTopup) })}
          onChange={(event) => { setTyped(event.target.value); setPicked(undefined) }}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={busy || amount === undefined || refusal !== undefined}
          onClick={pay}
        >
          {busy ? t('topup.paying') : t('topup.pay')}
        </Button>
      </div>
      {refusal === undefined ? null : <p className={css.notice}>{refusal}</p>}
      {notice === undefined ? null : <p className={css.hint}>{notice}</p>}
    </div>
  )
}

/**
 * Spotlight settings card: enable toggle, model/group selector, effort level
 * (`low` / `medium` / `max`), score threshold, min-chars budget, and probe test.
 */
function SpotlightSettings({ api, t }: NearTokenSectionInjected) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<NearTokenSpotlightState | undefined>(undefined)
  const [enabled, setEnabled] = useState(false)
  const [showVisualization, setShowVisualization] = useState(true)
  const [model, setModel] = useState('Whiskers')
  const [group, setGroup] = useState('')
  const [thinking, setThinking] = useState<SpotlightThinking>('med')
  const [budgetChars, setBudgetChars] = useState('3000')
  const [busy, setBusy] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeMsg, setProbeMsg] = useState<string | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const adopt = useCallback((next: NearTokenSpotlightState) => {
    setState(next)
    setEnabled(next.enabled)
    setShowVisualization(next.showVisualization)
    setModel(next.model)
    setGroup(next.group)
    setThinking(next.thinking)
    setBudgetChars(String(next.budgetChars ?? 3_000))
  }, [])

  useEffect(() => {
    let alive = true
    void api.spotlight().then((next) => {
      if (alive) adopt(next)
    }).catch((failure: unknown) => {
      if (alive) setError(t('spotlight.failed', { message: messageOf(failure) }))
    })
    return () => { alive = false }
  }, [api, adopt, t])

  const modelEntries = state?.models ?? []
  const activeEntry = modelEntries.find(entry => entry.model === model)
  const groups = activeEntry?.groups ?? []
  const efforts = activeEntry?.thinkingLevels ?? SPOTLIGHT_THINKING_LEVELS

  const save = async (): Promise<void> => {
    setBusy(true)
    setSaved(false)
    setError(undefined)
    try {
      const parsedBudget = Math.max(400, Math.min(20_000, Number.parseInt(budgetChars, 10) || 3_000))
      const next = await api.saveSpotlight({
        enabled,
        showVisualization,
        model: model.trim() || 'Whiskers',
        group,
        thinking,
        budgetChars: parsedBudget,
      })
      adopt(next)
      setSaved(true)
    } catch (failure: unknown) {
      setError(t('spotlight.failed', { message: messageOf(failure) }))
    } finally {
      setBusy(false)
    }
  }

  const probe = async (): Promise<void> => {
    setProbing(true)
    setProbeMsg(undefined)
    setError(undefined)
    try {
      const res = await api.probeSpotlight(model, group)
      if (res.ok) {
        setProbeMsg(t('spotlight.probeOk', { status: String(res.status) }))
      } else {
        setProbeMsg(t('spotlight.probeFail', { status: String(res.status), message: res.message ?? res.error ?? '' }))
      }
    } catch (failure: unknown) {
      setError(t('spotlight.failed', { message: messageOf(failure) }))
    } finally {
      setProbing(false)
    }
  }

  return (
    <section className={css.card}>
      <button
        type="button"
        className={css.cardToggle}
        aria-expanded={open}
        aria-label={t(open ? 'card.collapse' : 'card.expand')}
        onClick={() => { setOpen(current => !current) }}
      >
        <span className={css.cardTitle}>{t('spotlight.title')}</span>
        <span className={css.count}>
          <span className={css.countPicked}>{t(enabled ? 'spotlight.on' : 'spotlight.off')}</span>
          <span className={css.countDot} aria-hidden="true" />
          <span className={css.countTotal}>{model} · {thinking}</span>
        </span>
        <IconChevronDownOutlineRegular
          className={open ? `${css.chevron} ${css.chevronOpen}` : css.chevron}
          size={14}
        />
      </button>
      {!open ? null : (
        <div className={css.cardBody}>
          <p className={css.intro}>{t('spotlight.intro')}</p>
          {state === undefined
            ? (error === undefined ? <p className={css.hint}>{t('spotlight.loading')}</p> : null)
            : (
              <div className={css.form}>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.enable')}</span>
                  <Switch
                    checked={enabled}
                    label={t('spotlight.enable')}
                    onChange={(next) => { setSaved(false); setEnabled(next) }}
                  />
                </div>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.showVisualization')}</span>
                  <Switch
                    checked={showVisualization}
                    label={t('spotlight.showVisualization')}
                    onChange={(next) => { setSaved(false); setShowVisualization(next) }}
                  />
                </div>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.model')}</span>
                  <select
                    className={css.selectInput}
                    value={model}
                    onChange={(event) => {
                      setSaved(false)
                      setModel(event.target.value)
                      setGroup('')
                    }}
                  >
                    {modelEntries.length === 0
                      ? <option value={model}>{model}</option>
                      : modelEntries.map(entry => (
                        <option key={entry.model} value={entry.model}>{entry.model}</option>
                      ))}
                  </select>
                </div>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.group')}</span>
                  <select
                    className={css.selectInput}
                    value={group}
                    onChange={(event) => { setSaved(false); setGroup(event.target.value) }}
                  >
                    <option value="">{t('spotlight.groupAuto')}</option>
                    {groups.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.thinking')}</span>
                  <select
                    className={css.selectInput}
                    value={thinking}
                    onChange={(event) => {
                      setSaved(false)
                      setThinking(event.target.value as SpotlightThinking)
                    }}
                  >
                    {efforts.map(level => (
                      <option key={level} value={level}>{level}</option>
                    ))}
                  </select>
                </div>
                <div className={css.settingRow}>
                  <span className={css.settingLabel}>{t('spotlight.budgetChars')}</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={budgetChars}
                    onChange={(event) => { setSaved(false); setBudgetChars(event.target.value) }}
                  />
                </div>
                <div className={css.actions}>
                  <Button variant="primary" size="sm" disabled={busy} onClick={save}>
                    {busy ? t('spotlight.saving') : t('spotlight.save')}
                  </Button>
                  <Button size="sm" disabled={probing} onClick={probe}>
                    {probing ? t('spotlight.probing') : t('spotlight.probe')}
                  </Button>
                  {saved ? <span className={css.hint}>{t('spotlight.saved')}</span> : null}
                </div>
                {probeMsg === undefined ? null : <p className={css.hint}>{probeMsg}</p>}
              </div>
            )}
          {error === undefined ? null : <p className={css.notice}>{error}</p>}
        </div>
      )}
    </section>
  )
}
