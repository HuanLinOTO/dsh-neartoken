/**
 * The model-facing `spotlight` tool: scores a large file or long text against an
 * explicit `query` via Stencil Spotlight (`/v1/spotlight`, Whiskers) and returns
 * a budget-framed, line-numbered excerpt keeping the highest-signal lines,
 * surrounding context, headings/tables/commit headers, and gap line ranges.
 *
 * Unlike passive post-execute filtering, the model writes the exact `query`
 * directly into OMP's `To get {intent}, the key line is: ` probe and chooses
 * when to distill large files, spilled tool outputs, or long logs in both
 * Native mode and PTC (`run_code`).
 *
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls ctx.fs and ctx.workingDirectory service faces.
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, RUN_CODE_NAME, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  normalizeSpotlightThinking,
  reasonShows,
  SPOTLIGHT_THINKING_LEVELS,
  type NearTokenSpotlightSettings,
  type SpotlightReason,
  type SpotlightThinking,
  type SpotlightTraceLine,
} from '../protocol.ts'
import type { NearTokenSpotlightClient } from './spotlight-client.ts'
import type { SpotlightTraceStore } from './spotlight-shaper.ts'
import {
  buildCallContext,
  readSessionId,
  readSessionMessages,
} from './spotlight/context.ts'
import { DEFAULT_BUDGET_CHARS } from './spotlight/engine.ts'
import {
  estimateTokens,
  heatRanks,
  indentOfFirst,
  MARKER,
  words,
} from './spotlight/lines.ts'
import {
  fillSmallGaps,
  foldDividers,
  frameLines,
  headTail,
  keepCommitHeaders,
  keepHeadings,
  rankLines,
  tableOf,
  tableStructure,
} from './spotlight/window.ts'

/** Maximum file or text size accepted by one `spotlight` call (matches OMP 4 MiB cap). */
const MAX_INPUT_BYTES = 4 * 1024 * 1024

/** Maximum lines scanned in one call so huge generated files never OOM. */
const MAX_SCAN_LINES = 25_000

/** Single-line width caps inside returned excerpts. Files preserve full prose/config lines; inline logs stay tighter. */
const FILE_MAX_LINE_CHARS = 2_400
const FILE_KEEP_LINE_CHARS = 2_000
const TEXT_MAX_LINE_CHARS = 1_200
const TEXT_KEEP_LINE_CHARS = 1_000

/** Upper cap on model-requested `budget` (operator settings above this still work as default). */
const MAX_TOOL_ARG_BUDGET_CHARS = 6_000

/** Drop lines scoring below this fraction of the top Whiskers score so noise never pads the budget. */
const SIGNAL_FLOOR_RATIO = 0.15

/** Only pull adjacent ±1 neighbor or 1-line gap context when the line is short (code/headers, not prose). */
const SHORT_CONTEXT_LINE_CHARS = 160

/** Rare-word intent boost threshold (fallback only, when Whiskers is unavailable). */
const INTENT_LINES = 6

/** Slack added to the tool deadline above the Spotlight HTTP timeout. */
const DEADLINE_MARGIN_MS = 10_000

/** Concise system-prompt guidance for Native mode (supports file_path or inline text). */
export const SPOTLIGHT_TOOL_GUIDANCE = [
  'Use `spotlight` to extract relevant lines from large files (> ~250 lines or > 6k chars), spilled outputs (`Full formatted result stored at:`), or bulky logs before paging with `read`:',
  '- Combine multiple questions about the same file into ONE `spotlight` call with a single concrete `query` naming the exact symbols, keys, or behavior.',
  '- Kept file lines stay verbatim up to 2,000 chars: if the excerpt already answers the question, do not call `read` again. Use ranged `read(offset, limit)` only before editing or to expand a `… [A-B]` gap / `…[+N chars]` truncation.',
  '- Keep default `budget` (usually 3000; max 6000). Skip `spotlight` for small files or when you already know the line range.',
].join('\n')

/** Concise system-prompt guidance for PTC (`run_code`) mode: pure semantic filter pipe over `text`. */
export const SPOTLIGHT_PTC_GUIDANCE = [
  'Use `tools.spotlight({ text, query })` inside `run_code` as a semantic filter pipe before calling `inspect(...)` on large outputs (long files from `tools.read`, bulky `bash`/`grep` output, or logs > ~4k chars):',
  '- Pipe raw text into `tools.spotlight` and `inspect(hit.excerpt)` instead of dumping thousands of raw chars into context.',
  '- If a file exceeds `tools.read`\'s 50 KB window, loop `tools.read` inside the same `run_code`, join lines as `${l.number}: ${l.text}`, and pass that string to `tools.spotlight({ text, query, source })`.',
  '- Combine multiple questions about the same text into ONE `query`; keep default `budget` (usually 3000; max 6000).',
].join('\n')

/** Structured value returned by the `spotlight` tool. */
export interface SpotlightToolValue {
  readonly source: string
  readonly query: string
  readonly totalLines: number
  readonly keptLines: number
  readonly firstLine: number
  readonly model: string
  readonly thinking: SpotlightThinking
  readonly latencyMs: number
  readonly savedTokens: number
  readonly excerpt: string
}

/** External dependencies read dynamically at call time. */
export interface SpotlightToolDeps {
  readonly settings: () => NearTokenSpotlightSettings
  readonly client: NearTokenSpotlightClient
  readonly traces: SpotlightTraceStore
}

/** Compute rare-word intent line boost (matches OMP `intentLines`). */
function computeIntentLines(intent: string, lines: readonly string[], table: readonly number[]): boolean[] {
  const named = Array.from<boolean>({ length: lines.length }).fill(false)
  const asked = words(intent)
  if (asked.size === 0) return named
  const hits = new Map<string, number[]>()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (MARKER.test(line) || tableStructure(table, i)) continue
    for (const w of words(line)) {
      if (!asked.has(w)) continue
      const at = hits.get(w)
      if (at !== undefined) at.push(i)
      else hits.set(w, [i])
    }
  }
  for (const at of hits.values()) {
    if (at.length > INTENT_LINES) {
      named[at[0]!] = true
      named[at[at.length - 1]!] = true
      continue
    }
    for (const i of at) named[i] = true
  }
  return named
}

/**
 * Format the `spotlight` tool's model-facing envelope cleanly with real line
 * numbers, query header, and follow-up hint.
 */
export function formatSpotlightToolOutput(value: SpotlightToolValue): string {
  const header = `<spotlight source="${value.source.replaceAll('"', '&quot;')}" lines="${String(value.keptLines)}/${String(value.totalLines)}">`
  const footer = value.keptLines < value.totalLines
    ? `\n(Showing ${String(value.keptLines)}/${String(value.totalLines)} lines; use read(offset, limit) only if a … [A-B] gap is needed.)`
    : `\n(All ${String(value.totalLines)} lines shown.)`
  return `${header}\n${value.excerpt}${footer}\n</spotlight>`
}

/** Format one kept line with its 1-based line number and width cap. */
function formatKeptLine(line: string, lineNo: number, maxChars: number, keepChars: number): { text: string; capped: boolean } {
  if (line.length > maxChars) {
    return {
      text: `${String(lineNo)}: ${line.slice(0, keepChars)} …[+${(line.length - keepChars).toLocaleString('en-US')} chars]`,
      capped: true,
    }
  }
  return { text: `${String(lineNo)}: ${line}`, capped: false }
}

const PRE_NUMBERED_LINE = /^(\d+): ?(.*)$/

/**
 * Detect whether piped `text` already carries monotonic `N: ...` line prefixes
 * (e.g. from `tools.read` lines joined as `${l.number}: ${l.text}` or `grep -n`).
 * When >= 80% of non-blank lines match, strip the prefix before Whiskers scoring
 * and preserve each line's original line number in the returned excerpt & trace.
 */
export function parsePipedLines(rawLines: readonly string[], defaultFirstLine = 1): {
  readonly lines: string[]
  readonly lineNumbers: number[]
  readonly firstLine: number
  readonly hadLineNumbers: boolean
} {
  let nonBlank = 0
  let matched = 0
  let prevNo = 0
  const parsedNos: (number | null)[] = []
  const parsedTexts: string[] = []

  for (const line of rawLines) {
    if (line.trim() === '') {
      parsedNos.push(null)
      parsedTexts.push(line)
      continue
    }
    nonBlank++
    const m = PRE_NUMBERED_LINE.exec(line)
    const no = m !== null ? Number.parseInt(m[1]!, 10) : Number.NaN
    if (m !== null && Number.isFinite(no) && no >= 1 && no > prevNo) {
      matched++
      prevNo = no
      parsedNos.push(no)
      parsedTexts.push(m[2]!)
    } else {
      parsedNos.push(null)
      parsedTexts.push(line)
    }
  }

  if (nonBlank >= 2 && matched / nonBlank >= 0.8) {
    const lineNumbers: number[] = []
    let cursor = parsedNos.find(n => n !== null) ?? defaultFirstLine
    for (let i = 0; i < rawLines.length; i++) {
      const explicit = parsedNos[i]
      if (explicit !== null) {
        lineNumbers.push(explicit)
        cursor = explicit + 1
      } else {
        lineNumbers.push(cursor)
        cursor++
      }
    }
    return {
      lines: parsedTexts,
      lineNumbers,
      firstLine: lineNumbers[0] ?? defaultFirstLine,
      hadLineNumbers: true,
    }
  }

  return {
    lines: [...rawLines],
    lineNumbers: rawLines.map((_, i) => defaultFirstLine + i),
    firstLine: defaultFirstLine,
    hadLineNumbers: false,
  }
}

/**
 * Render `finalWhy` into numbered excerpt lines and gap markers, returning both
 * the formatted text and exact character length.
 */
function renderExcerpt(
  rawLines: readonly string[],
  finalWhy: readonly SpotlightReason[],
  lineNumbers: readonly number[],
  isFile: boolean,
  maxLineChars: number,
  keepLineChars: number,
): { excerpt: string; keptLines: number; cappedLines: number } {
  const n = rawLines.length
  const out: string[] = []
  let keptLines = 0
  let cappedLines = 0

  for (let i = 0; i < n;) {
    if (reasonShows(finalWhy[i]!)) {
      const formatted = formatKeptLine(rawLines[i]!, lineNumbers[i] ?? (i + 1), maxLineChars, keepLineChars)
      out.push(formatted.text)
      if (formatted.capped) cappedLines++
      keptLines++
      i++
      continue
    }
    let j = i + 1
    while (j < n && !reasonShows(finalWhy[j]!)) j++
    const fromNo = lineNumbers[i] ?? (i + 1)
    const toNo = lineNumbers[j - 1] ?? j
    const pad = isFile ? indentOfFirst(rawLines, i, j) : ''
    out.push(`${pad}… [${String(fromNo)}-${String(toNo)}]`)
    i = j
  }

  return { excerpt: out.join('\n'), keptLines, cappedLines }
}

/**
 * Enforce `effectiveBudget` strictly after structural passes (`keepHeadings`,
 * `fillSmallGaps`, `keepCommitHeaders`) by shedding lowest-priority shown lines
 * first (context -> structural -> scored), while always keeping the single
 * highest-priority hit line.
 */
function trimToBudget(
  rawLines: readonly string[],
  finalWhy: SpotlightReason[],
  priority: readonly number[],
  effectiveBudget: number,
  lineNumbers: readonly number[],
  isFile: boolean,
  maxLineChars: number,
  keepLineChars: number,
): { excerpt: string; keptLines: number; cappedLines: number } {
  let rendered = renderExcerpt(rawLines, finalWhy, lineNumbers, isFile, maxLineChars, keepLineChars)
  if (rendered.excerpt.length <= effectiveBudget || rendered.keptLines <= 1) {
    return rendered
  }

  // Protect the single highest-priority shown line so a long matching paragraph never collapses to empty.
  let bestIdx = -1
  let bestPri = -Infinity
  const shown: number[] = []
  for (let i = 0; i < finalWhy.length; i++) {
    if (!reasonShows(finalWhy[i]!)) continue
    shown.push(i)
    const p = priority[i] ?? -Infinity
    if (p > bestPri) {
      bestPri = p
      bestIdx = i
    }
  }

  const tierOf = (r: SpotlightReason): number => (r === 'c' ? 0 : r === 's' ? 1 : 2)
  const dropOrder = shown
    .filter(i => i !== bestIdx)
    .sort((a, b) => tierOf(finalWhy[a]!) - tierOf(finalWhy[b]!) || (priority[a] ?? 0) - (priority[b] ?? 0) || b - a)

  for (const idx of dropOrder) {
    finalWhy[idx] = 'b'
    rendered = renderExcerpt(rawLines, finalWhy, lineNumbers, isFile, maxLineChars, keepLineChars)
    if (rendered.excerpt.length <= effectiveBudget || rendered.keptLines <= 1) break
  }

  return rendered
}

/**
 * Select high-signal lines from `rawLines` for `query` within `budgetChars`
 * using Whiskers raw scores (with signal floor & short-line context) when
 * available, strictly bounded to `budgetChars`.
 */
export function selectSpotlightLines(
  rawLines: readonly string[],
  scores: readonly (number | null)[] | null,
  query: string,
  budgetChars: number,
  firstLine: number,
  isFile: boolean,
  explicitLineNumbers?: readonly number[],
): {
  readonly excerpt: string
  readonly why: readonly SpotlightReason[]
  readonly keptLines: number
  readonly usedChars: number
  readonly steps: readonly string[]
} {
  const n = rawLines.length
  const lineNumbers = explicitLineNumbers !== undefined && explicitLineNumbers.length === n
    ? explicitLineNumbers
    : rawLines.map((_, i) => firstLine + i)
  const maxLineChars = isFile ? FILE_MAX_LINE_CHARS : TEXT_MAX_LINE_CHARS
  const keepLineChars = isFile ? FILE_KEEP_LINE_CHARS : TEXT_KEEP_LINE_CHARS
  const effectiveBudget = Math.max(400, Math.trunc(budgetChars))

  const fullFormatted = rawLines.map((line, i) => formatKeptLine(line, lineNumbers[i] ?? (firstLine + i), maxLineChars, keepLineChars))
  const fullExcerpt = fullFormatted.map(f => f.text).join('\n')

  // If the entire input already fits inside the requested budget, keep all lines verbatim.
  if (fullExcerpt.length <= effectiveBudget || n <= 8) {
    const why = Array.from<SpotlightReason>({ length: n }).fill('s')
    const steps: string[] = ['full']
    if (fullFormatted.some(f => f.capped)) steps.push('lines')
    return { excerpt: fullExcerpt, why, keptLines: n, usedChars: fullExcerpt.length, steps }
  }

  const table = tableOf(rawLines)
  // Account for exact rendered width (`N: ` + capped line text) so budgeting matches output length.
  const width = fullFormatted.map(f => f.text.length)

  if (scores !== null) {
    // Trust Whiskers raw scores directly: avoid percentile flattening / length punishment
    // (which demotes long Markdown paragraphs scoring 1.0 below short junk lines scoring 0.04)
    // and avoid English-only lexical +30 overrides (which hijack cross-lingual queries).
    const rawPriority = rawLines.map((line, i) => (line.trim() !== '' ? (scores[i] ?? 0) : -1))
    let maxScore = 0
    for (const p of rawPriority) if (p > maxScore) maxScore = p
    const signalFloor = maxScore * SIGNAL_FLOOR_RATIO

    const finalWhy: SpotlightReason[] = Array.from<SpotlightReason>({ length: n }).fill('b')
    const order = rawPriority
      .map((p, i) => ({ i, p }))
      .filter(entry => entry.p >= 0)
      .sort((a, b) => b.p - a.p || a.i - b.i)

    let used = 0
    let pickedAny = false
    for (const { i, p } of order) {
      if (pickedAny && p < signalFloor) break
      const lineCost = (width[i] ?? 0) + 1
      if (pickedAny && used + lineCost > effectiveBudget) continue
      finalWhy[i] = 'a'
      used += lineCost
      pickedAny = true

      // Include immediate ±1 neighbors only when short (typical source code / headers) and within budget.
      for (const adj of [i - 1, i + 1]) {
        if (adj < 0 || adj >= n || finalWhy[adj] !== 'b') continue
        const adjLine = rawLines[adj] ?? ''
        if (adjLine.trim() === '' || adjLine.length > SHORT_CONTEXT_LINE_CHARS) continue
        const adjCost = (width[adj] ?? 0) + 1
        if (used + adjCost > effectiveBudget) continue
        finalWhy[adj] = tableStructure(table, adj) ? 's' : 'c'
        used += adjCost
      }
    }

    // Close 1-line gaps only when the gap line is blank or short (never pull a long unrelated prose bullet).
    for (let i = 1; i < n - 1; i++) {
      if (reasonShows(finalWhy[i]!)) continue
      if (!reasonShows(finalWhy[i - 1]!) || !reasonShows(finalWhy[i + 1]!)) continue
      if ((rawLines[i] ?? '').length <= SHORT_CONTEXT_LINE_CHARS) {
        finalWhy[i] = 'c'
      }
    }

    const whyOpt: (SpotlightReason | undefined)[] = [...finalWhy]
    keepHeadings(rawLines, whyOpt)
    if (!isFile) keepCommitHeaders(rawLines, whyOpt)
    const finalized: SpotlightReason[] = whyOpt.map(r => r ?? 'b')
    foldDividers({ why: finalized, used, budget: effectiveBudget }, rawLines)

    const rendered = trimToBudget(
      rawLines,
      finalized,
      rawPriority,
      effectiveBudget,
      lineNumbers,
      isFile,
      maxLineChars,
      keepLineChars,
    )
    const steps: string[] = ['window']
    if (rendered.cappedLines > 0) steps.push('lines')
    return {
      excerpt: rendered.excerpt,
      why: finalized,
      keptLines: rendered.keptLines,
      usedChars: rendered.excerpt.length,
      steps,
    }
  }

  // Fallback path when Whiskers scoring is unavailable: lexical intent + head/tail windowing.
  const skip = Array.from<boolean>({ length: n }).fill(false)
  const { density } = rankLines(rawLines, headTail(n))
  const asked = computeIntentLines(query, rawLines, table)
  const priority = density.map((d, i) => (asked[i] ? 30 + d : d))

  const chosen = frameLines(width, rawLines, skip, priority, {
    budget: effectiveBudget,
    ctx: 1,
    head: 3,
    tail: 4,
    table,
  })

  if (!chosen.why.some(reasonShows)) {
    let bestIdx = 0
    let bestPri = -Infinity
    for (let i = 0; i < n; i++) {
      if ((rawLines[i] ?? '').trim() === '') continue
      const p = priority[i] ?? -Infinity
      if (p > bestPri) {
        bestPri = p
        bestIdx = i
      }
    }
    chosen.why[bestIdx] = 'a'
  }

  const why: (SpotlightReason | undefined)[] = [...chosen.why]
  keepHeadings(rawLines, why)
  if (!isFile) keepCommitHeaders(rawLines, why)
  fillSmallGaps(width, why)
  if (!isFile) keepCommitHeaders(rawLines, why)

  const finalWhy: SpotlightReason[] = why.map(r => r ?? 'b')
  const rendered = trimToBudget(
    rawLines,
    finalWhy,
    priority,
    effectiveBudget,
    lineNumbers,
    isFile,
    maxLineChars,
    keepLineChars,
  )

  const steps: string[] = ['window']
  if (rendered.cappedLines > 0) steps.push('lines')
  return {
    excerpt: rendered.excerpt,
    why: finalWhy,
    keptLines: rendered.keptLines,
    usedChars: rendered.excerpt.length,
    steps,
  }
}

const SPOTLIGHT_OUTPUT_SPEC = {
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      source: { type: 'string' as const, required: true as const },
      query: { type: 'string' as const, required: true as const },
      totalLines: { type: 'integer' as const, required: true as const },
      keptLines: { type: 'integer' as const, required: true as const },
      firstLine: { type: 'integer' as const, required: true as const },
      model: { type: 'string' as const, required: true as const },
      thinking: { type: 'string' as const, required: true as const },
      latencyMs: { type: 'integer' as const, required: true as const },
      savedTokens: { type: 'integer' as const, required: true as const },
      excerpt: { type: 'string' as const, required: true as const },
    },
  },
  render: (_args: unknown, value: unknown): ContentBlock[] => [{ type: 'text', text: formatSpotlightToolOutput(value as SpotlightToolValue) }],
  presentationMeta: (_args: unknown, value: unknown) => {
    const v = value as SpotlightToolValue
    return { source: v.source, query: v.query, keptLines: v.keptLines, totalLines: v.totalLines, latencyMs: v.latencyMs }
  },
}

interface SpotlightExecArgs {
  readonly query: string
  readonly file_path?: string
  readonly offset?: number
  readonly limit?: number
  readonly text?: string
  readonly source?: string
  readonly budget?: number
  readonly thinking?: string
}

async function executeSpotlight(
  ctx: Context,
  deps: SpotlightToolDeps,
  args: SpotlightExecArgs,
  exec: ToolRunContext,
  mode: 'native' | 'ptc',
): Promise<SpotlightToolValue> {
  const query = args.query.trim()
  if (query === '') throw new ToolArgsError(['query must be a non-empty string'])

  const hasFile = mode === 'native' && typeof args.file_path === 'string' && args.file_path.trim() !== ''
  const hasText = typeof args.text === 'string' && args.text.length > 0
  if (mode === 'ptc') {
    if (!hasText) throw new ToolArgsError(['`text` must be a non-empty string'])
  } else if (hasFile === hasText) {
    throw new ToolArgsError(['provide exactly one of `file_path` or `text`'])
  }

  const settings = deps.settings()
  const configuredBudget = settings.budgetChars > 0 ? settings.budgetChars : DEFAULT_BUDGET_CHARS
  const maxArgBudget = Math.max(MAX_TOOL_ARG_BUDGET_CHARS, configuredBudget)
  const budgetChars = args.budget !== undefined && Number.isFinite(args.budget)
    ? Math.max(400, Math.min(maxArgBudget, Math.trunc(args.budget)))
    : configuredBudget
  const thinking = normalizeSpotlightThinking(args.thinking) ?? settings.thinking

  let sourceLabel: string
  let rawText: string
  let firstLine = 1
  let isFile = false

  if (hasFile) {
    const filePath = args.file_path!.trim()
    const fs = ctx.get('fs')
    if (fs === undefined) {
      throw new ToolContextUnavailableError(`cannot spotlight "${filePath}": no filesystem service is mounted`)
    }
    const workingDirectory = ctx.get('workingDirectory')
    const cwd = workingDirectory === undefined || exec.agent === undefined
      ? undefined
      : await workingDirectory.ensure(exec.agent, exec.signal)
    const target = await fs.resolve(filePath, { ...cwd === undefined ? {} : { cwd }, signal: exec.signal })
    const info = await fs.stat(target, exec.signal)
    if (info === undefined) throw new ToolArgsError([`cannot spotlight "${target.displayPath}": file not found`])
    if (info.type !== 'file') throw new ToolArgsError([`cannot spotlight "${target.displayPath}": not a regular file`])
    if (info.size !== undefined && info.size > MAX_INPUT_BYTES) {
      throw new ToolArgsError([
        `cannot spotlight "${target.displayPath}": file is ${(info.size / (1024 * 1024)).toFixed(1)} MiB (limit 4 MiB); pass offset/limit or use grep`,
      ])
    }
    rawText = await fs.readText(target, exec.signal)
    ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
    sourceLabel = target.displayPath
    isFile = true
  } else {
    rawText = args.text!
    if (Buffer.byteLength(rawText, 'utf8') > MAX_INPUT_BYTES) {
      throw new ToolArgsError(['`text` exceeds the 4 MiB Spotlight input limit'])
    }
    const explicitSource = typeof args.source === 'string' ? args.source.trim() : ''
    sourceLabel = explicitSource !== '' ? explicitSource : 'inline text'
  }

  const normalizedText = rawText.replaceAll('\r\n', '\n')
  let allLines = normalizedText.split('\n')
  if (allLines.length > 1 && allLines[allLines.length - 1] === '') {
    allLines.pop()
  }

  let lineNumbers: number[]
  if (isFile) {
    const offset = args.offset !== undefined && Number.isFinite(args.offset)
      ? Math.max(1, Math.trunc(args.offset))
      : 1
    if (offset > Math.max(1, allLines.length)) {
      throw new ToolArgsError([`offset ${String(offset)} is past end of "${sourceLabel}" (${String(allLines.length)} lines)`])
    }
    const limit = args.limit !== undefined && Number.isFinite(args.limit)
      ? Math.max(1, Math.min(MAX_SCAN_LINES, Math.trunc(args.limit)))
      : MAX_SCAN_LINES
    firstLine = offset
    allLines = allLines.slice(offset - 1, offset - 1 + limit)
    lineNumbers = allLines.map((_, i) => firstLine + i)
  } else {
    if (allLines.length > MAX_SCAN_LINES) {
      allLines = allLines.slice(0, MAX_SCAN_LINES)
    }
    const parsed = parsePipedLines(allLines, 1)
    allLines = parsed.lines
    lineNumbers = parsed.lineNumbers
    firstLine = parsed.firstLine
    // If piped text carries file-style line numbers or a file-like source label, use the generous prose line cap.
    if (parsed.hadLineNumbers || /\.[a-zA-Z0-9]{1,8}$/.test(sourceLabel)) {
      isFile = true
    }
  }

  const sessionId = readSessionId(exec)
  const messages = readSessionMessages(exec)
  const callCtx = buildCallContext(exec, messages)
  const inText = allLines.join('\n')
  const inChars = inText.length
  const inTokens = estimateTokens(inText)

  deps.traces.recordSeen('spotlight')

  let scores: (number | null)[] | null = null
  let latencyMs = 0
  let costUsd: string | undefined
  let resolvedModel = settings.model
  let resolvedGroup = settings.group

  try {
    const scored = await deps.client.score({
      model: settings.model,
      group: settings.group,
      thinking,
      sessionId,
      state: {
        task: callCtx.task,
        commands: callCtx.commands,
        said: callCtx.said,
        intent: query,
      },
      source: isFile ? `read ${sourceLabel}` : `spotlight ${sourceLabel}`,
      items: allLines,
      signal: exec.signal,
    })
    scores = [...scored.scores]
    latencyMs = scored.latencyMs
    costUsd = scored.costUsd
    resolvedModel = scored.model
    resolvedGroup = scored.group
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    deps.traces.recordError('spotlight', message)
    ctx.logger?.warn?.(`spotlight tool: ${message}; falling back to lexical + head/tail selection`)
  }

  const selected = selectSpotlightLines(allLines, scores, query, budgetChars, firstLine, isFile, lineNumbers)
  const outTokens = estimateTokens(selected.excerpt)
  const savedTokens = Math.max(0, inTokens - outTokens)

  const ranks = scores !== null ? heatRanks(scores) : Array.from<number | null>({ length: allLines.length }).fill(null)
  const traceLines: SpotlightTraceLine[] = allLines.map((lineText, idx) => {
    const reason = selected.why[idx] ?? 'b'
    return {
      no: lineNumbers[idx] ?? (firstLine + idx),
      score: scores?.[idx] ?? null,
      heat: ranks[idx] ?? null,
      kept: reasonShows(reason),
      why: reason,
      text: lineText,
    }
  })

  deps.traces.set({
    callId: exec.callId,
    ...sessionId === undefined ? {} : { sessionId },
    createdAt: Date.now(),
    toolName: 'spotlight',
    summary: sourceLabel !== 'inline text' ? `${sourceLabel} — ${query}` : query,
    model: resolvedModel,
    group: resolvedGroup,
    thinking,
    steps: selected.steps,
    inChars,
    outChars: selected.excerpt.length,
    inTokens,
    outTokens,
    savedTokens,
    budgetChars,
    usedChars: selected.usedChars,
    latencyMs,
    ...costUsd === undefined ? {} : { costUsd },
    totalLines: traceLines.length,
    keptLines: selected.keptLines,
    lines: traceLines,
  })

  return {
    source: sourceLabel,
    query,
    totalLines: traceLines.length,
    keptLines: selected.keptLines,
    firstLine,
    model: resolvedModel,
    thinking,
    latencyMs,
    savedTokens,
    excerpt: selected.excerpt,
  }
}

function buildNativeSpotlightTool(ctx: Context, deps: SpotlightToolDeps): ToolDefinition {
  return defineTool({
    name: 'spotlight',
    guidance: {
      section: 'tool:spotlight',
      order: 'TOOL_READ',
      text: SPOTLIGHT_TOOL_GUIDANCE,
      retirement: 'The spotlight tool is no longer available. Use read or grep directly.',
    },
    description:
      'Extract the most relevant lines from a large file, spilled output, or long text for a `query` via Spotlight (Whiskers). '
      + 'Returns line-numbered (`N: ...`) excerpts with `… [A-B]` gaps. Pass `file_path` OR `text` plus `query`.',
    parameters: {
      query: {
        type: 'string',
        required: true,
        description: 'Concrete extraction question naming the symbols, errors, keys, or behavior needed.',
      },
      file_path: {
        type: 'string',
        description: 'File or spilled-output path to scan. Mutually exclusive with `text`.',
      },
      offset: {
        type: 'integer',
        description: '1-based starting line for `file_path` (default 1).',
      },
      limit: {
        type: 'integer',
        description: 'Max lines to scan from `file_path` (default up to 25,000).',
      },
      text: {
        type: 'string',
        description: 'Inline text (e.g. command output) to filter. Mutually exclusive with `file_path`.',
      },
      budget: {
        type: 'integer',
        description: 'Hard char budget for excerpt (400–6000; omit for configured default, usually 3000).',
      },
      thinking: {
        type: 'string',
        enum: [...SPOTLIGHT_THINKING_LEVELS],
        description: 'Optional effort override (low / med / high / max).',
      },
    },
    output: SPOTLIGHT_OUTPUT_SPEC,
    timeoutMs: Math.max(5_000, deps.settings().timeoutMs) + DEADLINE_MARGIN_MS,
    isConcurrencySafe: () => true,
    execute: (args, exec) => executeSpotlight(ctx, deps, args, exec, 'native'),
    presentCall(args): GenericCallView {
      const target = typeof args.file_path === 'string' && args.file_path.trim() !== ''
        ? args.file_path.trim()
        : 'text'
      const query = args.query.trim()
      return {
        card: 'generic',
        title: query === '' ? `Spotlight ${target}` : `Spotlight ${target} · ${query.slice(0, 80)}`,
        kind: 'read',
        ...(typeof args.file_path === 'string' && args.file_path.trim() !== ''
          ? { locations: [{ path: args.file_path.trim() }] }
          : {}),
      }
    },
  })
}

function buildPtcSpotlightTool(ctx: Context, deps: SpotlightToolDeps): ToolDefinition {
  return defineTool({
    name: 'spotlight',
    guidance: {
      section: 'tool:spotlight',
      order: 'TOOL_READ',
      text: SPOTLIGHT_PTC_GUIDANCE,
      retirement: 'The spotlight tool is no longer available. Filter output directly in run_code.',
    },
    description:
      'Semantic filter pipe for `run_code`: score lines of `text` against `query` via Spotlight (Whiskers) and return a compact '
      + 'line-numbered excerpt (`N: ...` with `… [A-B]` gaps). Preserves existing `N: ...` line numbers when piped from `tools.read`.',
    parameters: {
      text: {
        type: 'string',
        required: true,
        description: 'Raw text to filter (e.g. command stdout, search output, or joined lines from `tools.read`).',
      },
      query: {
        type: 'string',
        required: true,
        description: 'Concrete extraction question naming the symbols, errors, keys, or behavior needed.',
      },
      source: {
        type: 'string',
        description: 'Optional short label (e.g. file path or command name) for display in the Spotlight sidebar.',
      },
      budget: {
        type: 'integer',
        description: 'Hard char budget for excerpt (400–6000; omit for configured default, usually 3000).',
      },
      thinking: {
        type: 'string',
        enum: [...SPOTLIGHT_THINKING_LEVELS],
        description: 'Optional effort override (low / med / high / max).',
      },
    },
    output: SPOTLIGHT_OUTPUT_SPEC,
    timeoutMs: Math.max(5_000, deps.settings().timeoutMs) + DEADLINE_MARGIN_MS,
    isConcurrencySafe: () => true,
    execute: (args, exec) => executeSpotlight(ctx, deps, args, exec, 'ptc'),
    presentCall(args): GenericCallView {
      const target = typeof args.source === 'string' && args.source.trim() !== ''
        ? args.source.trim()
        : 'text'
      const query = args.query.trim()
      return {
        card: 'generic',
        title: query === '' ? `Spotlight ${target}` : `Spotlight ${target} · ${query.slice(0, 80)}`,
        kind: 'read',
      }
    },
  })
}

interface ScopedAgentLike {
  readonly ctx?: {
    readonly tools?: {
      register(tool: ToolDefinition): () => void
    }
  }
}

interface AgentsServiceLike {
  list?(): readonly ScopedAgentLike[]
}

/** Check whether a scope (or unscoped root) runs under a PTC (`run_code`) tool registry. */
export function isPtcScope(ctx: Context, scope?: unknown): boolean {
  try {
    const tools = ctx.tools as { get?: (name: string, scope?: unknown) => unknown } | undefined
    return tools?.get?.(RUN_CODE_NAME, scope) !== undefined
  } catch {
    return false
  }
}

/**
 * Register the model-facing `spotlight` tool with automatic Native vs PTC adaptation:
 * - Native scopes get `spotlight(file_path | text, query, ...)`
 * - PTC (`run_code`) scopes automatically shadow it with pure-pipe `spotlight(text, query, ...)`
 *
 * @param ctx - plugin context carrying `tools`.
 * @param deps - live Spotlight settings, HTTP client, and trace store.
 * @returns disposer that unmounts global + per-agent registrations and listeners.
 */
export function registerSpotlightTool(ctx: Context, deps: SpotlightToolDeps): () => void {
  const nativeTool = buildNativeSpotlightTool(ctx, deps)
  const ptcTool = buildPtcSpotlightTool(ctx, deps)

  let globalMode: 'native' | 'ptc' = isPtcScope(ctx) ? 'ptc' : 'native'
  let disposeGlobal: (() => void) | undefined = ctx.tools.register(globalMode === 'ptc' ? ptcTool : nativeTool)

  const agentOverrides = new Map<ScopedAgentLike, { mode: 'native' | 'ptc'; dispose: () => void }>()
  let syncing = false
  let disposed = false

  const dropAgent = (agent: ScopedAgentLike): void => {
    const existing = agentOverrides.get(agent)
    if (existing === undefined) return
    agentOverrides.delete(agent)
    try {
      existing.dispose()
    } catch {
      // Agent scope may already be tearing down.
    }
  }

  const syncAgent = (agent: ScopedAgentLike): void => {
    if (disposed) return
    const agentMode: 'native' | 'ptc' = isPtcScope(ctx, agent) ? 'ptc' : 'native'
    const existing = agentOverrides.get(agent)
    if (agentMode === globalMode) {
      if (existing !== undefined) dropAgent(agent)
      return
    }
    if (existing?.mode === agentMode) return
    if (existing !== undefined) dropAgent(agent)
    const registerOnAgent = agent.ctx?.tools?.register
    if (typeof registerOnAgent !== 'function') return
    const dispose = registerOnAgent.call(agent.ctx!.tools, agentMode === 'ptc' ? ptcTool : nativeTool)
    agentOverrides.set(agent, { mode: agentMode, dispose })
  }

  const syncAll = (): void => {
    if (disposed || syncing) return
    syncing = true
    try {
      const nextGlobal: 'native' | 'ptc' = isPtcScope(ctx) ? 'ptc' : 'native'
      if (nextGlobal !== globalMode) {
        globalMode = nextGlobal
        disposeGlobal?.()
        disposeGlobal = ctx.tools.register(globalMode === 'ptc' ? ptcTool : nativeTool)
      }
      const agents = (ctx as { get?: (name: string) => unknown }).get?.('agents') as AgentsServiceLike | undefined
      const live = agents?.list?.() ?? []
      const liveSet = new Set(live)
      for (const tracked of [...agentOverrides.keys()]) {
        if (!liveSet.has(tracked)) dropAgent(tracked)
      }
      for (const agent of live) syncAgent(agent)
    } finally {
      syncing = false
    }
  }

  const ctxEvents = ctx as {
    on?: (event: string, listener: (...args: unknown[]) => void, options?: { global?: boolean }) => () => void
  }
  const offCreated = ctxEvents.on?.('agent/created', (payload) => {
    const agent = (payload as { agent?: ScopedAgentLike } | undefined)?.agent
    if (agent === undefined || syncing) return
    syncing = true
    try {
      syncAgent(agent)
    } finally {
      syncing = false
    }
  }, { global: true })
  const offDisposed = ctxEvents.on?.('agent/disposed', (payload) => {
    const agent = (payload as { agent?: ScopedAgentLike } | undefined)?.agent
    if (agent !== undefined) dropAgent(agent)
  }, { global: true })
  const offToolsChange = ctxEvents.on?.('tools/change', () => {
    syncAll()
  })

  // Sync any agents already live when Spotlight is toggled on.
  syncAll()

  return () => {
    disposed = true
    offCreated?.()
    offDisposed?.()
    offToolsChange?.()
    for (const agent of [...agentOverrides.keys()]) dropAgent(agent)
    disposeGlobal?.()
    disposeGlobal = undefined
  }
}
