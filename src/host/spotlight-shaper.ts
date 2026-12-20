/**
 * `tools/post-execute` shaper that runs OMP's Spotlight shaping pipeline on
 * model-facing tool results (skipping PTC sub-calls) and records detailed
 * per-line heat/reason traces for the Right-Sidebar panel.
 *
 * Registered without `prepend` and with `{ global: true }` so it observes
 * isolated preset sessions AND runs BEFORE `spill-policy`. Failures are
 * strictly fail-open (falls back to unranked rules or original text).
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type {
  NearTokenSpotlightSettings,
  SpotlightDiagnostics,
  SpotlightSummaryRow,
  SpotlightTrace,
  SpotlightTraceLine,
  SpotlightTraceSummary,
} from '../protocol.ts'
import type { NearTokenSpotlightClient } from './spotlight-client.ts'
import {
  buildCallContext,
  callCommand,
  readSessionId,
  readSessionMessages,
} from './spotlight/context.ts'
import {
  DEFAULT_BUDGET_CHARS,
  shapeToolOutput,
  type ReadSubjectMeta,
} from './spotlight/engine.ts'
import { ShapeStateRegistry, syncSeen } from './spotlight/state.ts'

/** Tools whose outputs should stay exact and untouched by Spotlight shaping. */
const SKIP_TOOLS: ReadonlySet<string> = new Set([
  'read_image',
  'read_audio',
  'generate_image',
  'write',
  'edit',
  'apply_patch',
  'ask_user_question',
  'todo_write',
])

/** Maximum number of Spotlight traces retained in memory. */
const MAX_TRACES = 200

/** Display-only character cap per kept line in Level-1 summary rows (prevents giant DOM lines). */
const SUMMARY_LINE_MAX_CHARS = 360

function capPreviewText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const omitted = text.length - maxChars
  return `${text.slice(0, maxChars)} … [+${String(omitted)}]`
}

/** Collapse every contiguous run of inactive (`!kept`) lines into one slim divider and cap kept line previews. */
export function buildTraceSummary(trace: SpotlightTrace, seq: number): SpotlightTraceSummary {
  const rows: SpotlightSummaryRow[] = []
  const lines = trace.lines
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.kept) {
      rows.push({
        kind: 'line',
        line: line.text.length > SUMMARY_LINE_MAX_CHARS
          ? { ...line, text: capPreviewText(line.text, SUMMARY_LINE_MAX_CHARS) }
          : line,
      })
      i++
      continue
    }
    let j = i
    while (j < lines.length && !lines[j]!.kept) j++
    rows.push({
      kind: 'fold',
      count: j - i,
      fromNo: lines[i]!.no,
      toNo: lines[j - 1]!.no,
    })
    i = j
  }
  const { lines: _omitted, ...meta } = trace
  return { ...meta, seq, rows }
}

/** Minimal `ctx.spillStore` contract used for saving cut outputs for model readback. */
interface SpillStoreLike {
  saveText(request: {
    readonly owner: { readonly sessionId: string }
    readonly source: { readonly kind: 'tool'; readonly toolName: string; readonly callId: string; readonly label: string }
    readonly suggestedName: string
    readonly content: string
  }): Promise<{ readonly locator: string }>
}

interface StoredTraceEntry {
  readonly trace: SpotlightTrace
  readonly summary: SpotlightTraceSummary
}

/** In-memory ring buffer storing recent per-line Spotlight traces by `callId`. */
export class SpotlightTraceStore {
  private readonly map = new Map<string, StoredTraceEntry>()
  private readonly sessionVersions = new Map<string, number>()
  private _version = 0
  private _errorVersion = 0
  private _seq = 0
  private _seenCalls = 0
  private _lastTool: string | undefined
  private _lastSkipReason: string | undefined
  private _lastError: string | undefined

  get version(): number {
    return this._version
  }

  /** Version cursor scoped to one session (or global when `sessionId` is omitted). */
  versionFor(sessionId?: string): number {
    if (sessionId === undefined || sessionId === '') return this._version
    const sessionVer = this.sessionVersions.get(sessionId) ?? 0
    if (sessionVer === 0 && this.map.size === 0) return this._version
    return Math.max(sessionVer, this._errorVersion)
  }

  get diagnostics(): SpotlightDiagnostics {
    return {
      seenCalls: this._seenCalls,
      ...this._lastTool === undefined ? {} : { lastTool: this._lastTool },
      ...this._lastSkipReason === undefined ? {} : { lastSkipReason: this._lastSkipReason },
      ...this._lastError === undefined ? {} : { lastError: this._lastError },
    }
  }

  recordSeen(toolName: string, skipReason?: string): void {
    this._seenCalls++
    this._lastTool = toolName
    this._lastSkipReason = skipReason
    if (skipReason === undefined) this._lastError = undefined
    // Only bump version for empty-state diagnostic visibility; once traces exist,
    // starting a call should not force every open sidebar to re-poll prematurely.
    if (this.map.size === 0) this._version++
  }

  recordError(toolName: string, message: string): void {
    this._lastTool = toolName
    this._lastSkipReason = undefined
    this._lastError = message
    this._version++
    this._errorVersion = this._version
  }

  set(trace: SpotlightTrace): void {
    if (this.map.has(trace.callId)) this.map.delete(trace.callId)
    this._seq++
    const summary = buildTraceSummary(trace, this._seq)
    this.map.set(trace.callId, { trace, summary })
    while (this.map.size > MAX_TRACES) {
      const oldest = this.map.keys().next().value
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
    this._lastTool = trace.toolName
    this._lastSkipReason = undefined
    this._lastError = undefined
    this._version++
    if (trace.sessionId !== undefined && trace.sessionId !== '') {
      this.sessionVersions.set(trace.sessionId, this._version)
    }
  }

  get(callId: string): SpotlightTrace | undefined {
    return this.map.get(callId)?.trace
  }

  /** Return full traces in chronological order (oldest first, newest at the bottom). */
  recent(limit = 50, sessionId?: string): SpotlightTrace[] {
    const out: SpotlightTrace[] = []
    for (const entry of this.map.values()) {
      if (sessionId !== undefined && sessionId !== '' && entry.trace.sessionId !== sessionId) continue
      out.push(entry.trace)
    }
    return out.slice(-Math.max(1, limit))
  }

  /**
   * Return lightweight pre-folded Level-1 trace summaries in chronological order.
   * When `afterSeq` is valid (`0 < afterSeq <= currentSeq`), returns only newer
   * entries with `incremental: true` so existing cards keep referential identity.
   */
  recentSummaries(limit = 100, sessionId?: string, afterSeq?: number): {
    readonly version: number
    readonly incremental: boolean
    readonly traces: readonly SpotlightTraceSummary[]
    readonly diag: SpotlightDiagnostics
  } {
    const ver = this.versionFor(sessionId)
    const canIncremental = afterSeq !== undefined && Number.isFinite(afterSeq) && afterSeq > 0 && afterSeq <= this._seq
    const out: SpotlightTraceSummary[] = []
    for (const entry of this.map.values()) {
      if (sessionId !== undefined && sessionId !== '' && entry.summary.sessionId !== sessionId) continue
      if (canIncremental && entry.summary.seq <= afterSeq) continue
      out.push(entry.summary)
    }
    return {
      version: ver,
      incremental: canIncremental,
      traces: out.slice(-Math.max(1, limit)),
      diag: this.diagnostics,
    }
  }
}

/** Dependencies read dynamically at tool-result time. */
export interface SpotlightShaperDeps {
  readonly settings: () => NearTokenSpotlightSettings
  readonly client: NearTokenSpotlightClient
  readonly traces: SpotlightTraceStore
}

/** Build a short single-line summary for one tool execution. */
function summarizeCall(exec: ToolExecution): string {
  const args = exec.arguments
  if (typeof args === 'object' && args !== null) {
    const rec = args as Record<string, unknown>
    for (const key of ['description', 'file_path', 'command', 'path', 'pattern', 'query', 'url']) {
      const value = rec[key]
      if (typeof value === 'string' && value.trim() !== '') {
        return value.trim().replaceAll(/\s+/g, ' ').slice(0, 120)
      }
    }
  }
  return exec.name
}

/** Extract DSH `read` structured metadata from `result.value` when available. */
function extractReadMeta(exec: ToolExecution, result: Readonly<ToolExecutionResult>): ReadSubjectMeta | undefined {
  if (exec.name !== 'read' || result.isError) return undefined
  const val = result.value
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return undefined
  const rec = val as Record<string, unknown>
  if (typeof rec.path !== 'string' || !Array.isArray(rec.lines)) return undefined
  const lines: string[] = []
  const shown: string[] = []
  let firstLine: number | undefined
  for (const item of rec.lines) {
    if (typeof item !== 'object' || item === null) return undefined
    const entry = item as Record<string, unknown>
    if (typeof entry.number !== 'number' || typeof entry.text !== 'string') return undefined
    firstLine ??= entry.number
    lines.push(entry.text)
    shown.push(`${String(entry.number)}: ${entry.text}`)
  }
  if (lines.length === 0 || firstLine === undefined) return undefined
  const args = typeof exec.arguments === 'object' && exec.arguments !== null
    ? exec.arguments as Record<string, unknown>
    : undefined
  const selected = args?.offset !== undefined || args?.limit !== undefined
  return { path: rec.path, lines, shown, firstLine, selected }
}

/** Extract a path hint from tool arguments when present. */
function extractPathArg(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const rec = args as Record<string, unknown>
  if (typeof rec.file_path === 'string' && rec.file_path.trim() !== '') return rec.file_path.trim()
  if (typeof rec.path === 'string' && rec.path.trim() !== '') return rec.path.trim()
  return undefined
}

/** Pure text extraction when every content block is plain text. */
function plainTextContent(content: readonly ContentBlock[]): string | undefined {
  if (content.length === 0) return undefined
  const parts: string[] = []
  for (const block of content) {
    if (block.type !== 'text') return undefined
    parts.push(block.text)
  }
  return parts.join('')
}

/** Kept for tests/compat: build text from kept trace lines. */
export function formatShapedLines(lines: readonly SpotlightTraceLine[]): string {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.kept) {
      out.push(line.text)
      i++
      continue
    }
    let j = i + 1
    while (j < lines.length && !lines[j]!.kept) j++
    out.push(`… [${String(lines[i]!.no)}-${String(lines[j - 1]!.no)}]`)
    i = j
  }
  return out.join('\n')
}

/**
 * Mount the OMP-aligned Spotlight `tools/post-execute` shaper onto `ctx.tools`.
 */
export function registerSpotlightShaper(ctx: Context, deps: SpotlightShaperDeps): void {
  const stateRegistry = new ShapeStateRegistry()

  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const decision = await next()
    const settings = deps.settings()
    if (!settings.enabled) {
      deps.traces.recordSeen(exec.name, 'disabled')
      return decision
    }
    // PTC sub-calls never reach the model directly; only the outermost
    // run_code result does, so skip sub-calls to avoid duplicate requests.
    if (exec.parent !== undefined) return decision
    if (result.isError || decision.kind !== 'accept' || Object.hasOwn(decision, 'value')) {
      deps.traces.recordSeen(exec.name, result.isError ? 'tool-error' : 'non-text-decision')
      return decision
    }
    if (SKIP_TOOLS.has(exec.name)) {
      deps.traces.recordSeen(exec.name, `skipped-tool:${exec.name}`)
      return decision
    }

    const content = decision.content ?? result.content
    const fullText = plainTextContent(content)
    if (fullText === undefined) {
      deps.traces.recordSeen(exec.name, 'non-text')
      return decision
    }
    if (fullText.split('\n').length < 4) {
      deps.traces.recordSeen(exec.name, 'few-lines')
      return decision
    }

    const sessionId = readSessionId(exec)
    const messages = readSessionMessages(exec)
    const callCtx = buildCallContext(exec, messages)
    const state = stateRegistry.get(sessionId ?? 'default')
    syncSeen(state, messages)

    const summary = summarizeCall(exec)
    const readMeta = extractReadMeta(exec, result)
    const command = callCommand(exec.name, exec.arguments)
    const pathArg = extractPathArg(exec.arguments)

    let lastScoreError: string | undefined

    const saveSpill = sessionId === undefined
      ? undefined
      : async (textToSave: string): Promise<string | undefined> => {
        const spillStore = ctx.get('spillStore') as SpillStoreLike | undefined
        if (spillStore === undefined) return undefined
        const ref = await spillStore.saveText({
          owner: { sessionId },
          source: { kind: 'tool', toolName: exec.name, callId: exec.callId, label: 'spotlight' },
          suggestedName: `${exec.name}.txt`,
          content: textToSave,
        })
        return ref.locator
      }

    try {
      const outcome = await shapeToolOutput({
        tool: exec.name,
        text: fullText,
        command,
        path: pathArg,
        read: readMeta,
        budgetChars: settings.budgetChars > 0 ? settings.budgetChars : DEFAULT_BUDGET_CHARS,
        minCharsOverride: settings.minChars > 0 ? settings.minChars : 0,
        ctx: callCtx,
        state,
        saveSpill,
        scoreLines: async (lines) => {
          try {
            const scored = await deps.client.score({
              model: settings.model,
              group: settings.group,
              thinking: settings.thinking,
              sessionId,
              state: {
                task: callCtx.task,
                commands: callCtx.commands,
                said: callCtx.said,
                intent: callCtx.intent,
              },
              source: callCtx.source,
              items: lines,
              signal: exec.signal,
            })
            return {
              scores: [...scored.scores],
              latencyMs: scored.latencyMs,
              costUsd: scored.costUsd,
              model: scored.model,
              group: scored.group,
            }
          } catch (error) {
            lastScoreError = error instanceof Error ? error.message : String(error)
            ctx.logger?.warn?.(`spotlight: ${lastScoreError}; falling back to unranked rules`)
            return { scores: null, latencyMs: 0 }
          }
        },
      })

      if (outcome.changed || outcome.scored) {
        deps.traces.set({
          callId: exec.callId,
          ...sessionId === undefined ? {} : { sessionId },
          createdAt: Date.now(),
          toolName: exec.name,
          summary,
          model: outcome.model ?? settings.model,
          group: outcome.group ?? settings.group,
          thinking: settings.thinking,
          steps: outcome.steps,
          inChars: outcome.inChars,
          outChars: outcome.outChars,
          inTokens: outcome.inTokens,
          outTokens: outcome.outTokens,
          savedTokens: outcome.savedTokens,
          ...outcome.budgetChars === undefined ? {} : { budgetChars: outcome.budgetChars },
          ...outcome.usedChars === undefined ? {} : { usedChars: outcome.usedChars },
          latencyMs: outcome.latencyMs,
          ...outcome.costUsd === undefined ? {} : { costUsd: outcome.costUsd },
          totalLines: outcome.totalLines,
          keptLines: outcome.keptLines,
          lines: outcome.lines,
        })
      } else if (lastScoreError !== undefined) {
        deps.traces.recordError(exec.name, lastScoreError)
      } else {
        deps.traces.recordSeen(exec.name, `pass:${String(fullText.length)}c`)
      }

      if (!outcome.changed) return decision

      return {
        kind: 'accept',
        content: [{ type: 'text', text: outcome.text }],
        ...decision.additionalContexts === undefined ? {} : { additionalContexts: decision.additionalContexts },
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      deps.traces.recordError(exec.name, message)
      ctx.logger?.warn?.(`spotlight: ${message}; keeping original tool output`)
      return decision
    }
  }, { global: true })
}
