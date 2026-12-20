/**
 * Stencil Spotlight (`/v1/spotlight`) HTTP client over one New API deployment.
 *
 * Aligns with OMP's `SpotlightClient`:
 * - Uses completion-style probes (`The most important line in this output is: `
 *   or `To get {intent}, the key line is: `) under question id `line`.
 * - Sends `X-Session-ID` and `X-Stencil-Client`.
 * - Compresses request bodies >= 16 KiB with `zstd` when supported by Node/Bun.
 * - Filters blank lines before ranking and realigns scores back onto all lines.
 *
 * @module
 */
import { zstdCompressSync } from 'node:zlib'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import { clientHeaders } from '../client-identity.ts'
import {
  normalizeSpotlightThinking,
  SPOTLIGHT_THINKING_LEVELS,
  type NearTokenSpotlightModelEntry,
  type NearTokenSpotlightProbeResult,
  type SpotlightThinking,
} from '../protocol.ts'
import type { NearTokenRoute } from './pricing.ts'
import { shapeProbeFor } from './spotlight/context.ts'
import { scorableLines } from './spotlight/lines.ts'

/** Default Spotlight model name when none is explicitly configured. */
export const SPOTLIGHT_DEFAULT_MODEL = 'Whiskers'

/** Relay path below the model-facing origin. */
const SPOTLIGHT_ROUTE = '/v1/spotlight'

/** How long a `402`/`403` probe denial is cached to avoid spamming the gateway. */
const PROBE_DENY_CACHE_MS = 6 * 60 * 60 * 1000

/** How long a successful probe is cached. */
const PROBE_OK_CACHE_MS = 5 * 60 * 1000

/** Default timeout for `GET /v1/spotlight`. */
const PROBE_TIMEOUT_MS = 5_000

/** OMP question key sent in `POST /v1/spotlight`. */
const QUESTION_ID = 'line'

/** Compress JSON request bodies at or above 16 KiB with zstd (matches OMP client). */
const ZSTD_MIN_BYTES = 16 * 1024

/** Whether a catalog route serves Spotlight. */
export function isSpotlightRoute(route: NearTokenRoute): boolean {
  if (route.model.toLowerCase() === SPOTLIGHT_DEFAULT_MODEL.toLowerCase()) return true
  return route.endpoints?.some(ep => ep.toLowerCase() === 'spotlight') ?? false
}

/** Collect available Spotlight models and their groups from the unfiltered catalog. */
export function spotlightCatalogModels(routes: readonly NearTokenRoute[]): NearTokenSpotlightModelEntry[] {
  const byModel = new Map<string, { model: string; groups: string[]; thinkingLevels: Set<SpotlightThinking> }>()
  for (const route of routes) {
    if (!isSpotlightRoute(route)) continue
    let entry = byModel.get(route.model)
    if (entry === undefined) {
      entry = { model: route.model, groups: [], thinkingLevels: new Set() }
      byModel.set(route.model, entry)
    }
    if (!entry.groups.includes(route.group)) entry.groups.push(route.group)
    for (const level of route.reasoning ?? []) {
      const normalized = normalizeSpotlightThinking(level)
      if (normalized !== undefined) entry.thinkingLevels.add(normalized)
    }
  }
  return [...byModel.values()].map(entry => ({
    model: entry.model,
    groups: entry.groups,
    thinkingLevels: entry.thinkingLevels.size > 0
      ? SPOTLIGHT_THINKING_LEVELS.filter(level => entry.thinkingLevels.has(level))
      : SPOTLIGHT_THINKING_LEVELS,
  }))
}

/**
 * Resolve the route `(model, group, groupRef)` for one Spotlight call.
 */
export function resolveSpotlightRoute(
  routes: readonly NearTokenRoute[],
  requestedModel = '',
  requestedGroup = '',
): { readonly model: string; readonly group: string; readonly groupRef?: string } | undefined {
  const candidates = routes.filter(isSpotlightRoute)
  if (candidates.length === 0) return undefined

  const wantedModel = requestedModel.trim()
  const modelMatches = wantedModel === ''
    ? candidates
    : candidates.filter(route => route.model.toLowerCase() === wantedModel.toLowerCase())
  const pool = modelMatches.length > 0 ? modelMatches : (wantedModel === '' ? candidates : [])
  if (pool.length === 0) return undefined

  const wantedGroup = requestedGroup.trim()
  const chosen = wantedGroup === ''
    ? pool[0]
    : pool.find(route => route.group === wantedGroup)
  if (chosen === undefined) return undefined

  return chosen.groupRef === undefined
    ? { model: chosen.model, group: chosen.group }
    : { model: chosen.model, group: chosen.group, groupRef: chosen.groupRef }
}

/** Clamp a raw finite score into `[0, 1]`. */
export function clampSpotlightScore(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/** External facts read at call time. */
export interface SpotlightClientDeps {
  /** Model-facing origin without a trailing slash. */
  readonly baseURL: () => string
  /** Stored API key. */
  readonly apiKey: () => Promise<string | undefined>
  /** Unfiltered catalog routes. */
  readonly routes: () => Promise<readonly NearTokenRoute[]>
  /** Default timeout for `POST /v1/spotlight` in milliseconds. */
  readonly timeoutMs: () => number
  /** HTTP carrier (injectable for tests). */
  readonly fetch?: typeof fetch
}

/** Input payload for one Spotlight scoring call. */
export interface SpotlightScoreRequest {
  readonly model?: string
  readonly group?: string
  readonly thinking: SpotlightThinking
  readonly sessionId?: string
  readonly state: {
    readonly task?: string
    readonly commands?: readonly string[]
    readonly said?: string
    readonly intent?: string
  }
  readonly source: string
  /** All lines (blank lines are filtered automatically before sending and realigned as `null`). */
  readonly items: readonly string[]
  /** Optional explicit probe override; defaults to OMP `shapeProbeFor(state.intent)`. */
  readonly probeQuestion?: string
  readonly signal?: AbortSignal
}

/** Parsed response from one Spotlight scoring call. */
export interface SpotlightScoreResponse {
  readonly model: string
  readonly group: string
  /** Per-input-line score (`null` for blank lines that were not sent). */
  readonly scores: readonly (number | null)[]
  readonly inputTokens: number
  readonly costUsd?: string
  readonly requestId?: string
  readonly latencyMs: number
}

function combineSignals(caller: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(`spotlight timed out after ${String(timeoutMs)}ms`))
  }, Math.max(100, timeoutMs))
  const onAbort = () => { controller.abort(caller?.reason) }
  if (caller !== undefined) {
    if (caller.aborted) controller.abort(caller.reason)
    else caller.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      caller?.removeEventListener('abort', onAbort)
    },
  }
}

function maybeCompressBody(jsonText: string): { readonly body: string | Uint8Array; readonly contentEncoding?: 'zstd' } {
  if (Buffer.byteLength(jsonText, 'utf8') < ZSTD_MIN_BYTES) {
    return { body: jsonText }
  }
  try {
    if (typeof zstdCompressSync === 'function') {
      const compressed = zstdCompressSync(Buffer.from(jsonText, 'utf8'))
      return { body: compressed, contentEncoding: 'zstd' }
    }
  } catch {
    // Fall back to uncompressed JSON if runtime lacks zstd.
  }
  return { body: jsonText }
}

/** Reusable HTTP client for `/v1/spotlight`. */
export class NearTokenSpotlightClient {
  private probeCache: { at: number; key: string; result: NearTokenSpotlightProbeResult } | undefined

  constructor(private readonly deps: SpotlightClientDeps) {}

  private buildHeaders(apiKey: string, groupRef?: string, sessionId?: string): Record<string, string> {
    return {
      ...attributionHeaders(),
      ...clientHeaders(),
      Authorization: `Bearer ${apiKey}`,
      'X-Stencil-Client': 'dsh-neartoken',
      ...(groupRef === undefined ? {} : { 'x-neartoken-group': groupRef }),
      ...(sessionId === undefined || sessionId === '' ? {} : { 'X-Session-ID': sessionId }),
    }
  }

  /** Check whether the current account/route can access `/v1/spotlight`. */
  async probe(requestedModel = '', requestedGroup = '', force = false): Promise<NearTokenSpotlightProbeResult> {
    const apiKey = await this.deps.apiKey()
    if (apiKey === undefined || apiKey === '') {
      return { ok: false, status: 401, error: 'unauthorized', message: 'not signed in' }
    }
    const routes = await this.deps.routes()
    const resolved = resolveSpotlightRoute(routes, requestedModel, requestedGroup)
    if (resolved === undefined) {
      return { ok: false, status: 404, error: 'model_not_found', message: 'no spotlight route in catalog' }
    }

    const cacheKey = `${this.deps.baseURL()}|${resolved.model}|${resolved.group}`
    const now = Date.now()
    if (!force && this.probeCache !== undefined && this.probeCache.key === cacheKey) {
      const ttl = this.probeCache.result.ok ? PROBE_OK_CACHE_MS : PROBE_DENY_CACHE_MS
      if (now - this.probeCache.at < ttl) {
        return { ...this.probeCache.result, cached: true }
      }
    }

    const carrier = this.deps.fetch ?? fetch
    const { signal, cleanup } = combineSignals(undefined, PROBE_TIMEOUT_MS)
    try {
      const response = await carrier(`${this.deps.baseURL()}${SPOTLIGHT_ROUTE}`, {
        method: 'GET',
        headers: this.buildHeaders(apiKey, resolved.groupRef),
        signal,
      })
      if (response.status === 204 || response.ok) {
        const result: NearTokenSpotlightProbeResult = { ok: true, status: response.status }
        this.probeCache = { at: now, key: cacheKey, result }
        return result
      }
      const body = await response.json().catch(() => ({})) as { error?: unknown; message?: unknown }
      const result: NearTokenSpotlightProbeResult = {
        ok: false,
        status: response.status,
        error: typeof body.error === 'string' ? body.error : undefined,
        message: typeof body.message === 'string' ? body.message : response.statusText,
      }
      if (response.status === 402 || response.status === 403) {
        this.probeCache = { at: now, key: cacheKey, result }
      }
      return result
    } catch (error) {
      return {
        ok: false,
        status: 0,
        error: 'network_error',
        message: error instanceof Error ? error.message : String(error),
      }
    } finally {
      cleanup()
    }
  }

  /** Score non-blank `items` against the OMP probe via `POST /v1/spotlight`. */
  async score(req: SpotlightScoreRequest): Promise<SpotlightScoreResponse> {
    const apiKey = await this.deps.apiKey()
    if (apiKey === undefined || apiKey === '') {
      throw new Error('spotlight: not signed in')
    }
    const routes = await this.deps.routes()
    const resolved = resolveSpotlightRoute(routes, req.model ?? '', req.group ?? '')
    if (resolved === undefined) {
      throw new Error('spotlight: no matching route in catalog')
    }

    const { items: nonBlankItems, align } = scorableLines(req.items)
    if (nonBlankItems.length === 0) {
      return {
        model: resolved.model,
        group: resolved.group,
        scores: align([]),
        inputTokens: 0,
        latencyMs: 0,
      }
    }

    const cacheKey = `${this.deps.baseURL()}|${resolved.model}|${resolved.group}`
    if (this.probeCache !== undefined && this.probeCache.key === cacheKey && !this.probeCache.result.ok) {
      if (Date.now() - this.probeCache.at < PROBE_DENY_CACHE_MS && (this.probeCache.result.status === 402 || this.probeCache.result.status === 403)) {
        throw new Error(`spotlight denied (${String(this.probeCache.result.status)}): ${this.probeCache.result.message ?? 'unavailable'}`)
      }
    }

    const probe = req.probeQuestion ?? shapeProbeFor(req.state.intent ?? '')
    const wireState: Record<string, unknown> = {
      task: req.state.task ?? '',
      commands: req.state.commands ?? [],
      said: req.state.said ?? '',
      intent: req.state.intent ?? '',
    }
    const payloadJson = JSON.stringify({
      model: resolved.model,
      state: wireState,
      source: req.source,
      items: nonBlankItems,
      questions: {
        [QUESTION_ID]: { probe },
      },
      thinking: normalizeSpotlightThinking(req.thinking) ?? 'med',
    })
    const { body, contentEncoding } = maybeCompressBody(payloadJson)

    const carrier = this.deps.fetch ?? fetch
    const timeoutMs = this.deps.timeoutMs()
    const { signal, cleanup } = combineSignals(req.signal, timeoutMs)
    const started = Date.now()
    try {
      const response = await carrier(`${this.deps.baseURL()}${SPOTLIGHT_ROUTE}`, {
        method: 'POST',
        headers: {
          ...this.buildHeaders(apiKey, resolved.groupRef, req.sessionId),
          'Content-Type': 'application/json',
          ...(contentEncoding === undefined ? {} : { 'Content-Encoding': contentEncoding }),
        },
        body: body as BodyInit,
        signal,
      })

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({})) as { error?: unknown; message?: unknown }
        const message = typeof errBody.message === 'string' ? errBody.message : response.statusText
        if (response.status === 402 || response.status === 403) {
          this.probeCache = {
            at: Date.now(),
            key: cacheKey,
            result: {
              ok: false,
              status: response.status,
              error: typeof errBody.error === 'string' ? errBody.error : undefined,
              message,
            },
          }
        }
        throw new Error(`spotlight HTTP ${String(response.status)}: ${message}`)
      }

      const payload = await response.json() as {
        answers?: Record<string, { scores?: unknown[] }>
        usage?: { input_tokens?: unknown }
      }
      const rawScores = payload.answers?.[QUESTION_ID]?.scores
      if (!Array.isArray(rawScores) || rawScores.length !== nonBlankItems.length) {
        throw new Error('spotlight: response scores length mismatch')
      }
      const numeric = rawScores.map(clampSpotlightScore)
      const inputTokens = typeof payload.usage?.input_tokens === 'number' && Number.isFinite(payload.usage.input_tokens)
        ? Math.max(0, Math.trunc(payload.usage.input_tokens))
        : 0
      const costUsd = response.headers.get('stencil-cost-usd') ?? undefined
      const requestId = response.headers.get('x-request-id') ?? undefined
      return {
        model: resolved.model,
        group: resolved.group,
        scores: align(numeric),
        inputTokens,
        costUsd,
        requestId,
        latencyMs: Date.now() - started,
      }
    } finally {
      cleanup()
    }
  }
}
