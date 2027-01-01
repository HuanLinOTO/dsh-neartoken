/**
 * The NearToken account: one device authorization at a time, its poll loop, and
 * the stored key that a finished authorization leaves behind.
 *
 * The plugin never sees a password. {@link begin} asks the site for a code, the
 * human signs in on the site's own page, and this class polls until the site
 * hands back the key it minted — which is then the only thing written to the
 * credential store, under `<apiKeyRef>` (default `NEARTOKEN_API_KEY`).
 *
 * @module
 */
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type {
  BeginAuthorizationOutcome, NearTokenAccountSummary, NearTokenPendingAuthorization, NearTokenStatus,
  NearTokenUsageRange, NearTokenUsageState, NearTokenVoucher,
} from '../protocol.ts'
import { DeviceAuthorizationClient, type DeviceAuthorization, type DevicePollOutcome } from './device-flow.ts'
import { NewApiError, asObject, callNewApiBody, type JsonObject } from './new-api.ts'
import {
  NearTokenTopupError, nearTokenCreateTopup, nearTokenTopupInfo, type NearTokenTopupInfo, type NearTokenTopupOrder,
} from './topup.ts'
import { readUsage, type MoneyFormat } from './usage.ts'
import type { ReceiptData } from './session-billing.ts'

/** How the site's confirmation page names this plugin. */
const CLIENT_NAME = 'DSH 插件'

/** Name the site gives the token it mints, until an answer says otherwise. */
const DEFAULT_TOKEN_NAME = 'DSH'

/** How long one `/api/status` currency lookup stays fresh. */
const CURRENCY_TTL_MS = 300_000

/**
 * How often the wallet facts are re-read while a key is stored. Five minutes
 * matches how stale the card's money numbers may look on an open settings page.
 */
export const WALLET_REFRESH_MS = 300_000

/** The live wallet read: quota, spent quota, and the per-group vouchers. */
const DEVICE_WALLET_PATH = '/api/dsh/device/wallet'

/** Extra wait added after the site answers `slow_down`. */
const SLOW_DOWN_PENALTY_MS = 2_000

/**
 * File the granted account facts are kept in, inside the profile.
 *
 * The site's dashboard endpoints authenticate a browser session, not the relay
 * key this plugin holds, so the numbers cannot be read again afterwards. They
 * arrive exactly once — in the grant that minted the key — and are recorded
 * here so a restart still shows whose account this is.
 */
const SNAPSHOT_FILE = 'neartoken-account.json'

/** External facts the account reads from the plugin configuration. */
export interface NearTokenSite {
  /** Site root without a trailing slash. */
  baseURL: () => string
  /** Credential reference the adapter resolves, such as `NEARTOKEN_API_KEY`. */
  apiKeyRef: () => string
}

/** How the site formats quota, read from its public status endpoint. */
interface CurrencyInfo {
  /** Quota units per unit of currency. */
  readonly quotaPerUnit: number
  /** Multiplier from the site's base currency to its display currency. */
  readonly rate: number
  /** Whether amounts are shown in the display currency at all. */
  readonly display: boolean
}

/** One authorization attempt this account is currently polling. */
interface Attempt {
  readonly grant: DeviceAuthorization
  readonly controller: AbortController
}

/** One non-empty string member, or undefined. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** One finite number member, or undefined. */
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Read one settled usage record as the site returns it, from either the single
 * or the batch endpoint.
 * @returns the receipt, or `undefined` when the record carries no `quota`.
 */
function receiptOf(data: JsonObject | undefined): ReceiptData | undefined {
  const quota = num(data?.quota)
  if (quota === undefined) return undefined
  const group = text(data?.group)
  const groupRatio = num(data?.group_ratio)
  const frtMs = num(data?.frt_ms)
  const completionTokens = num(data?.completion_tokens)
  const useTime = num(data?.use_time)
  return {
    quota,
    ...(group !== undefined ? { group } : {}),
    ...(groupRatio !== undefined && groupRatio > 0 ? { groupRatio } : {}),
    ...(frtMs !== undefined && frtMs > 0 ? { frtMs } : {}),
    ...(completionTokens !== undefined && completionTokens > 0 ? { completionTokens } : {}),
    ...(useTime !== undefined && useTime > 0 ? { useTime } : {}),
  }
}
/**
 * The money one quota amount is worth, in the site's display currency.
 * @param quota - the raw quota units.
 * @param currency - the site's formatting facts.
 * @returns the unrounded value.
 */
function moneyValue(quota: number, currency: CurrencyInfo): number {
  const base = currency.quotaPerUnit > 0 ? quota / currency.quotaPerUnit : quota
  return currency.display && currency.rate > 0 ? base * currency.rate : base
}

/**
 * The symbol the site prints amounts with.
 * @param currency - the site's formatting facts.
 * @returns the symbol.
 */
function moneySymbol(currency: CurrencyInfo): string {
  return currency.display ? '￥' : '$'
}

/**
 * Format one quota amount the way the site's dashboard shows it.
 * @param quota - the raw quota units.
 * @param currency - the site's formatting facts.
 * @returns the amount with its symbol.
 */
function money(quota: number, currency: CurrencyInfo): string {
  return `${moneySymbol(currency)}${moneyValue(quota, currency).toFixed(2)}`
}

/**
 * Project one dashboard user object onto the card's fields.
 * @param user - the `user` a grant carried, or `/api/user/self`'s data.
 * @param currency - the site's formatting facts.
 * @returns the account summary; empty strings where the site omitted a field.
 */
function summarize(user: JsonObject | undefined, currency: CurrencyInfo): NearTokenAccountSummary {
  const username = text(user?.username) ?? ''
  return {
    username,
    displayName: text(user?.display_name) ?? username,
    group: text(user?.group) ?? '',
    balance: money(num(user?.quota) ?? 0, currency),
    used: money(num(user?.used_quota) ?? 0, currency),
  }
}

/**
 * Read one stored snapshot back into the card's fields.
 * @param record - the parsed snapshot file.
 * @returns the summary, or undefined when the file is not one.
 */
function asSummary(record: JsonObject): NearTokenAccountSummary | undefined {
  const fields = ['username', 'displayName', 'group', 'balance', 'used'] as const
  const read: string[] = []
  for (const field of fields) {
    const value = record[field]
    if (typeof value !== 'string') return undefined
    read.push(value)
  }
  const [username, displayName, group, balance, used] = read as [string, string, string, string, string]
  const summary: NearTokenAccountSummary = { username, displayName, group, balance, used }
  const vouchers = asVouchers(record.vouchers)
  return vouchers === undefined ? summary : { ...summary, vouchers }
}

/**
 * Read stored vouchers back, dropping every entry that is not one.
 * @param value - the snapshot's `vouchers` member.
 * @returns the vouchers, or undefined when the snapshot carries none (a grant
 * wrote it, or an older plugin version did).
 */
function asVouchers(value: unknown): readonly NearTokenVoucher[] | undefined {
  if (!Array.isArray(value)) return undefined
  const vouchers: NearTokenVoucher[] = []
  for (const item of value) {
    const credit = asObject(item)
    const group = text(credit?.group)
    const amount = text(credit?.amount)
    if (group === undefined || amount === undefined) continue
    vouchers.push({ group, groupId: num(credit?.groupId) ?? 0, amount })
  }
  return vouchers
}

/**
 * Render one attempt as the browser-facing pending record.
 * @param grant - the attempt's site-issued codes.
 * @returns the record the settings page shows.
 */
function pendingOf(grant: DeviceAuthorization): NearTokenPendingAuthorization {
  return {
    userCode: grant.userCode,
    verificationUri: grant.verificationUri,
    verificationUriComplete: grant.verificationUriComplete,
    expiresAt: grant.expiresAt,
  }
}

/**
 * Wait, unless the attempt is withdrawn first.
 * @param ms - how long to wait.
 * @param signal - withdraws the wait.
 * @returns after the wait elapses or the signal fires.
 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/**
 * Render one thrown value as the message the settings page shows.
 * @param error - whatever the attempt threw.
 * @returns the error's own message for a typed failure, its text otherwise.
 */
function messageOf(error: unknown): string {
  if (error instanceof HarnessError) return error.message
  return error instanceof Error ? error.message : String(error)
}

/** The NearToken account, one instance per plugin mount. */
export class NearTokenAccount {
  private readonly client: DeviceAuthorizationClient
  /** The authorization being polled, while one is. */
  private attempt: Attempt | undefined
  /** Account facts obtained by the last grant in this process. */
  private summary: NearTokenAccountSummary | undefined
  /** The read that restores those facts from the stored key, while one is running. */
  private summaryLoad: Promise<void> | undefined
  /** The last snapshot write, so two of them never race on one file. */
  private summaryWrite: Promise<void> = Promise.resolve()
  /** The site-side token name behind the stored key. */
  private tokenName = DEFAULT_TOKEN_NAME
  /** Why the last attempt ended without a key. */
  private error: string | undefined
  /** Cached `/api/status` currency facts. */
  private currency: { readonly at: number; readonly info: CurrencyInfo } | undefined
  /** Most recent balance reported by a per-request receipt. */
  private latestBalance: string | undefined
  /** Incremented on credential changes to ignore stale receipt responses. */
  private generation = 0

  /**
   * @param ctx - the owning plugin context, for the credentials service.
   * @param site - site root and the API key reference.
   * @param onGranted - called once a key has been stored, so the provider route can mount.
   */
  constructor(
    private readonly ctx: Context,
    private readonly site: NearTokenSite,
    private readonly onGranted: () => void,
  ) {
    this.client = new DeviceAuthorizationClient(site.baseURL)
  }

  /**
   * Whether an API key is stored, i.e. whether the provider route can serve.
   * @returns true when the credential resolves to a non-empty value.
   */
  async configured(): Promise<boolean> {
    return await this.read(this.site.apiKeyRef()) !== undefined
  }

  /** Read the stored relay API key, or undefined when disconnected. */
  async storedKey(): Promise<string | undefined> {
    return await this.read(this.site.apiKeyRef())
  }

  /** Latest known account balance string (prefers live receipt updates). */
  get balance(): string | undefined {
    return this.latestBalance ?? this.summary?.balance
  }

  /** Format one raw quota amount with four decimal places for per-request billing. */
  formatCost(quota: number | undefined): string | undefined {
    if (quota === undefined) return undefined
    const info = this.currency?.info ?? { quotaPerUnit: 1, rate: 1, display: false }
    if (info.quotaPerUnit <= 0) return `${quota.toLocaleString('en-US')} quota`
    return `${moneySymbol(info)}${moneyValue(quota, info).toFixed(4)}`
  }

  /**
   * Fetch one request's settled usage receipt from `/api/usage/token/request/:requestId`.
   * Also refreshes {@link balance} when the site includes `user_quota`.
   */
  async receipt(key: string, requestId: string): Promise<ReceiptData | undefined> {
    const generation = this.generation
    try {
      const body = await callNewApiBody({
        baseURL: this.site.baseURL(),
        path: `/api/usage/token/request/${encodeURIComponent(requestId)}`,
        method: 'GET',
        sessionToken: key,
      })
      if (generation !== this.generation || body.success !== true) return undefined
      const data = asObject(body.data)
      await this.noteRemaining(num(asObject(data?.user_quota)?.total_available), generation)
      return receiptOf(data)
    } catch {
      return undefined
    }
  }

  /**
   * Fetch the receipts of many requests with one `POST /api/usage/token/requests`.
   * Ids the site has not settled yet are absent from the result. Also refreshes
   * {@link balance} when the site includes `user_quota`.
   * @returns the receipts by request id; `'unsupported'` when the site has no
   *   batch endpoint (the caller then reads them one by one); `undefined` when the
   *   site could not be reached.
   */
  async receipts(key: string, requestIds: readonly string[]): Promise<ReadonlyMap<string, ReceiptData> | 'unsupported' | undefined> {
    const generation = this.generation
    let body: JsonObject
    try {
      body = await callNewApiBody({
        baseURL: this.site.baseURL(),
        path: '/api/usage/token/requests',
        method: 'POST',
        sessionToken: key,
        body: { request_ids: requestIds },
      })
    } catch (error) {
      return error instanceof NewApiError && error.code === 'NEW_API_UNREACHABLE' ? undefined : 'unsupported'
    }
    if (generation !== this.generation) return undefined
    const data = asObject(body.data)
    const items = data?.items
    if (body.success !== true || !Array.isArray(items)) return 'unsupported'
    const found = new Map<string, ReceiptData>()
    for (const item of items) {
      const entry = asObject(item)
      const id = text(entry?.request_id)
      const receipt = receiptOf(entry)
      if (id !== undefined && receipt !== undefined) found.set(id, receipt)
    }
    await this.noteRemaining(num(asObject(data?.user_quota)?.total_available), generation)
    return found
  }

  /**
   * Take the balance a usage read or echo reports, in raw quota units.
   * @param remaining - the site's `total_available`.
   * @param generation - the credential generation the read belongs to; a newer one drops it.
   */
  async noteRemaining(remaining: number | undefined, generation: number = this.generation): Promise<void> {
    if (remaining === undefined) return
    const info = await this.currencyInfo().catch(() => undefined)
    if (info === undefined || generation !== this.generation) return
    this.latestBalance = money(remaining, info)
  }
  /**
   * Read the site's top-up offer with the stored key.
   *
   * The site answers this only for a key its own device-authorization flow
   * minted, so a key pasted in from elsewhere is a reason the page can act on
   * rather than a bug.
   * @returns the amount ladder, the floor and the enabled gateway methods.
   * @throws {NearTokenTopupError} when the key is missing, refused, or the site is unreachable.
   */
  async topupInfo(): Promise<NearTokenTopupInfo> {
    const key = await this.read(this.site.apiKeyRef())
    if (key === undefined) throw new NearTokenTopupError('not-dsh')
    return await nearTokenTopupInfo(this.site.baseURL(), key)
  }

  /**
   * Start one top-up order.
   * @param amount - the amount the user picked, in the site's display currency.
   * @param paymentMethod - one gateway type from {@link topupInfo}.
   * @returns the order number and the site-relative checkout link.
   * @throws {NearTokenTopupError} when the key is missing, refused, or the site is unreachable.
   */
  async createTopup(amount: number, paymentMethod: string): Promise<NearTokenTopupOrder> {
    const key = await this.read(this.site.apiKeyRef())
    if (key === undefined) throw new NearTokenTopupError('not-dsh')
    return await nearTokenCreateTopup(this.site.baseURL(), key, amount, paymentMethod)
  }

  /**
   * Read the state the settings page draws: the key state, the account, and any
   * authorization still waiting for its human.
   * @returns the current status.
   */
  async status(): Promise<NearTokenStatus> {
    const configured = await this.configured()
    // A key stored by an earlier process outlives the grant that fetched it, so
    // the card's numbers have to be read back from the site at least once.
    if (configured) await this.loadSummary()
    const attempt = this.attempt
    const pending = attempt !== undefined && attempt.grant.expiresAt > Date.now()
      ? pendingOf(attempt.grant)
      : undefined
    return {
      configured,
      baseURL: this.site.baseURL(),
      tokenName: this.tokenName,
      ...configured && this.summary !== undefined ? { account: this.summary } : {},
      ...pending === undefined ? {} : { pending },
      ...this.error === undefined ? {} : { error: this.error },
    }
  }

  /**
   * Keep the card's money facts live: while a key is stored, re-read the site's
   * wallet endpoint on a fixed cadence, starting immediately.
   *
   * The grant that minted the key carried the account facts exactly once, and
   * wallet balances move with every billed request and every rebate — without
   * this the card would freeze at the moment of authorization forever.
   * @param intervalMs - cadence of one wallet read.
   */
  startWalletRefresh(intervalMs: number = WALLET_REFRESH_MS): void {
    this.ctx.effect(() => {
      const timer = setInterval(() => { void this.refreshWallet() }, intervalMs)
      return () => { clearInterval(timer) }
    }, 'neartoken: wallet refresh')
    void this.refreshWallet()
  }

  /**
   * Read the wallet once: balance, spent quota, and every per-group voucher,
   * formatted in the site's own display currency.
   *
   * A site that does not serve the endpoint yet (or one that cannot be reached)
   * keeps the last known facts: a refresh must never cost the card its numbers.
   * @returns after the read settles, either way.
   */
  async refreshWallet(): Promise<void> {
    const key = await this.read(this.site.apiKeyRef())
    if (key === undefined) return
    let body: JsonObject
    try {
      body = await callNewApiBody({
        baseURL: this.site.baseURL(),
        path: DEVICE_WALLET_PATH,
        method: 'GET',
        sessionToken: key,
      })
    } catch (_error) {
      // Unreachable site or wallet endpoint error.
      return
    }
    if (body.success !== true) return
    const data = asObject(body.data)
    const quota = num(data?.quota)
    const used = num(data?.used_quota)
    const credits = Array.isArray(data?.group_credits) ? data.group_credits : []
    if (quota === undefined && used === undefined && credits.length === 0) return
    // The summary names the account the numbers belong to; without it there is
    // nothing to fold the answer into yet.
    await this.loadSummary()
    const summary = this.summary
    if (summary === undefined) return
    let currency: CurrencyInfo
    try {
      currency = await this.currencyInfo()
    } catch (_error) {
      currency = { quotaPerUnit: 1, rate: 1, display: false }
    }
    const vouchers: NearTokenVoucher[] = []
    for (const item of credits) {
      const credit = asObject(item)
      const group = text(credit?.group)
      const amount = num(credit?.amount)
      if (group === undefined || amount === undefined || amount <= 0) continue
      vouchers.push({ group, groupId: num(credit?.group_id) ?? 0, amount: money(amount, currency) })
    }
    this.summary = {
      ...summary,
      ...quota !== undefined ? { balance: money(quota, currency) } : {},
      ...used !== undefined ? { used: money(used, currency) } : {},
      vouchers,
    }
    // The snapshot is the restart fallback; a fresh wallet keeps it fresh too.
    await this.persistSummary()
  }

  /**
   * The site's money format: the symbol its amounts carry, and the value one raw
   * quota unit is worth.
   *
   * The usage endpoint answers quota units, so the overview's amounts are scaled
   * here — the same facts the wallet card prints with, so the two blocks can
   * never disagree about what a number costs.
   * @returns the symbol and the conversion.
   */
  async moneyFormat(): Promise<MoneyFormat> {
    let currency: CurrencyInfo
    try {
      currency = await this.currencyInfo()
    } catch (_error) {
      // A site that cannot answer its own status formats raw quota, which is
      // what its dashboard falls back to as well.
      currency = { quotaPerUnit: 1, rate: 1, display: false }
    }
    return { symbol: moneySymbol(currency), value: (quota) => moneyValue(quota, currency) }
  }

  /**
   * Read one window of the account's usage: what it spent, how many tokens it
   * billed, and the per-model series the overview stacks by model.
   * @param range - the window to read.
   * @returns the window, or why there is none to draw.
   */
  async usage(range: NearTokenUsageRange): Promise<NearTokenUsageState> {
    const key = await this.read(this.site.apiKeyRef())
    // The page draws this block only while connected; a key that disappeared in
    // between reads as a site out of reach rather than as a site without data.
    if (key === undefined) return { available: false, reason: 'unreachable' }
    // The balance belongs to the wallet, not to the window: it is one read the
    // card already keeps live, so the overview carries it in rather than asking.
    await this.loadSummary()
    return await readUsage({
      baseURL: this.site.baseURL(),
      apiKey: key,
      balance: this.summary?.balance ?? '',
      format: await this.moneyFormat(),
    }, range)
  }

  /**
   * Start an authorization, or report the one already running.
   * @param affiliateCode - invite code a referring page left on the browser
   * window; forwarded so the site's own sign-up pages can bind the inviter.
   * An authorization already running keeps the code it was started with.
   * @returns the codes the human needs, or why the site refused to issue them.
   */
  async begin(affiliateCode?: string): Promise<BeginAuthorizationOutcome> {
    const running = this.attempt
    if (running !== undefined && running.grant.expiresAt > Date.now()) {
      return { status: 'pending', pending: pendingOf(running.grant) }
    }
    this.stop()
    this.error = undefined
    try {
      const grant = await this.client.authorize(CLIENT_NAME, affiliateCode)
      const attempt: Attempt = { grant, controller: new AbortController() }
      this.attempt = attempt
      void this.pollUntilSettled(attempt)
      return { status: 'pending', pending: pendingOf(grant) }
    } catch (error) {
      this.error = messageOf(error)
      return { status: 'failed', message: this.error }
    }
  }

  /**
   * Abandon the authorization in progress.
   * @returns after the poll loop stops; the site's own record expires on its own.
   */
  async cancel(): Promise<void> {
    this.stop()
    this.error = undefined
  }

  /**
   * Forget the stored key, and tell the site to revoke it.
   *
   * The revocation is best-effort: the credential this plugin holds is gone the
   * moment this resolves, and a site that cannot be reached must not leave the
   * user connected here.
   * @returns after the credential record is removed.
   */
  async signOut(): Promise<void> {
    this.stop()
    this.summary = undefined
    this.error = undefined
    await this.forgetSummary()
    const key = await this.read(this.site.apiKeyRef())
    await this.clear(this.site.apiKeyRef())
    this.generation += 1
    this.latestBalance = undefined
    if (key !== undefined) {
      void this.client.revoke(key).catch(() => {
        // The site keeps a token it never heard about; the local credential is
        // gone, which is what disconnecting means here.
      })
    }
  }

  /**
   * Poll the site until the human decides, the attempt expires, or it is withdrawn.
   * @param attempt - the authorization to poll.
   */
  private async pollUntilSettled(attempt: Attempt): Promise<void> {
    let delay = attempt.grant.intervalMs
    while (!attempt.controller.signal.aborted) {
      await sleep(delay, attempt.controller.signal)
      if (attempt.controller.signal.aborted) return
      if (Date.now() > attempt.grant.expiresAt) {
        this.settle(attempt, '授权已超时，请重新发起。')
        return
      }
      let outcome: DevicePollOutcome
      try {
        outcome = await this.client.poll(attempt.grant.deviceCode)
      } catch (error) {
        this.settle(attempt, messageOf(error))
        return
      }
      if (attempt.controller.signal.aborted) return
      switch (outcome.status) {
        case 'pending':
          continue
        case 'slow-down':
          delay += SLOW_DOWN_PENALTY_MS
          continue
        case 'denied':
          this.settle(attempt, '站点上拒绝了本次授权。')
          return
        case 'expired':
          this.settle(attempt, '授权已超时，请重新发起。')
          return
        case 'granted':
          await this.commit(attempt, outcome)
          return
      }
    }
  }

  /**
   * Store a granted key and announce the provider route.
   * @param attempt - the authorization that was granted.
   * @param outcome - the grant, with the key and the account it belongs to.
   */
  private async commit(attempt: Attempt, outcome: Extract<DevicePollOutcome, { status: 'granted' }>): Promise<void> {
    try {
      await this.write(this.site.apiKeyRef(), outcome.accessToken)
      this.generation += 1
      this.latestBalance = undefined
    } catch (error) {
      this.settle(attempt, messageOf(error))
      return
    }
    this.tokenName = outcome.tokenName
    try {
      this.summary = summarize(outcome.user, await this.currencyInfo())
    } catch (_error) {
      // Currency facts only decorate the card; the key is what matters and it
      // is already stored.
      this.summary = summarize(outcome.user, { quotaPerUnit: 1, rate: 1, display: false })
    }
    // The site will never hand these facts over again: its dashboard endpoints
    // take a browser session, not the relay key stored above.
    await this.persistSummary()
    this.clearAttempt(attempt)
    this.error = undefined
    this.onGranted()
  }

  /**
   * End one attempt with a message for the page.
   * @param attempt - the attempt that ended.
   * @param message - why it ended without a key.
   */
  private settle(attempt: Attempt, message: string): void {
    this.error = message
    this.clearAttempt(attempt)
  }

  /**
   * Retire one attempt if it is still the current one.
   * @param attempt - the attempt to retire.
   */
  private clearAttempt(attempt: Attempt): void {
    if (this.attempt === attempt) this.attempt = undefined
  }

  /** Withdraw whatever attempt is running. */
  private stop(): void {
    const attempt = this.attempt
    this.attempt = undefined
    attempt?.controller.abort()
  }

  /**
   * Restore the card's facts for a key that was stored before this process.
   *
   * One read per process: a grant fills the summary itself, and the settings
   * page asks for the status on every poll while an authorization waits, so a
   * second concurrent read would only repeat the first.
   * @returns after the read settles, whether or not it found anything.
   */
  private async loadSummary(): Promise<void> {
    if (this.summary !== undefined) return
    if (this.summaryLoad !== undefined) return this.summaryLoad
    this.summaryLoad = this.restoreSummary().finally(() => { this.summaryLoad = undefined })
    return this.summaryLoad
  }

  /** Where the account snapshot lives, when the composition exposes a profile. */
  private snapshotPath(): string | undefined {
    const profile = this.ctx.get('profileContext') as { home?: unknown } | undefined
    return typeof profile?.home === 'string' ? join(profile.home, SNAPSHOT_FILE) : undefined
  }

  /** Read the snapshot a previous process recorded when the grant arrived. */
  private async restoreSummary(): Promise<void> {
    const path = this.snapshotPath()
    if (path === undefined) return
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      // No snapshot yet is the normal state before a first connection.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.ctx.logger.warn('neartoken: could not read the stored account facts', error)
      }
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (_error) {
      // A damaged snapshot is dropped by the next grant; the card stays blank.
      return
    }
    const record = asObject(parsed)
    const summary = record === undefined ? undefined : asSummary(record)
    if (summary !== undefined) this.summary = summary
  }

  /**
   * Record the facts a grant carried, so they outlive this process.
   *
   * A grant and a wallet read can both want to store the card within the same
   * tick, so writes are queued behind one another and each lands atomically: a
   * reader (a restarted process) must never open a half-written file.
   * @returns after this write landed, or was found unnecessary.
   */
  private persistSummary(): Promise<void> {
    const write = this.summaryWrite.then(async () => {
      const path = this.snapshotPath()
      const summary = this.summary
      if (path === undefined || summary === undefined) return
      // The staging file sits beside the target, so the rename stays on one
      // filesystem and replaces the old snapshot in a single step.
      const staging = `${path}.tmp`
      try {
        await writeFile(staging, JSON.stringify(summary), 'utf8')
        await rename(staging, path)
      } catch (error) {
        this.ctx.logger.warn('neartoken: could not store the account facts', error)
      }
    })
    this.summaryWrite = write
    return write
  }

  /**
   * Drop the snapshot once the key it describes is gone.
   * @returns after the file is gone, behind any write still queued.
   */
  private forgetSummary(): Promise<void> {
    const remove = this.summaryWrite.then(async () => {
      const path = this.snapshotPath()
      if (path === undefined) return
      try {
        await unlink(path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.ctx.logger.warn('neartoken: could not remove the stored account facts', error)
        }
      }
    })
    this.summaryWrite = remove
    return remove
  }

  /** Read one credential reference, or undefined when nothing is stored. */
  private async read(ref: string): Promise<string | undefined> {
    const credentials = this.ctx.get('credentials')
    if (credentials === undefined) return undefined
    return text((await credentials.resolve(credentialRef(ref)))?.value)
  }

  /** Write one credential reference. */
  private async write(ref: string, value: string): Promise<void> {
    const credentials = this.ctx.get('credentials')
    if (credentials === undefined) {
      throw new NewApiError(
        `NearToken: this composition mounts no credentials service, so ${ref} has nowhere to go`,
        'NO_CREDENTIAL_STORE')
    }
    await credentials.set(credentialRef(ref), value)
  }

  /** Remove one credential reference. */
  private async clear(ref: string): Promise<void> {
    const credentials = this.ctx.get('credentials')
    if (credentials === undefined) return
    await credentials.unset(credentialRef(ref))
  }

  /**
   * The cached currency facts, read from the site when the cache is cold.
   * @returns the formatting facts.
   * @throws {NewApiError} when a cold read fails.
   */
  private async currencyInfo(): Promise<CurrencyInfo> {
    const cached = this.currency
    if (cached !== undefined && Date.now() - cached.at < CURRENCY_TTL_MS) return cached.info
    const data = asObject(await callNewApiBody({
      baseURL: this.site.baseURL(),
      path: '/api/status',
      method: 'GET',
    }).then(body => body.data))
    const info: CurrencyInfo = {
      // A site that reports nothing formats raw quota, which is what its own
      // dashboard falls back to as well.
      quotaPerUnit: num(data?.quota_per_unit) ?? 1,
      rate: num(data?.usd_exchange_rate) ?? 1,
      display: data?.display_in_currency === true,
    }
    this.currency = { at: Date.now(), info }
    return info
  }
}
