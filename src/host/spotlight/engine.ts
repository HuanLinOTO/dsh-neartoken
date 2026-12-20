/**
 * End-to-end OMP-faithful tool-output shaping engine for DSH.
 *
 * Orchestrates:
 * 1. Exemptions (diff, ASCII grid, bounded small reads, instruction docs, re-asks)
 * 2. Base layers (code outline, Markdown doc folding, test-run failure extraction)
 * 3. Session-level already-seen run collapse (`↺ :A-B`)
 * 4. Budget-framed Spotlight windowing (`rankLines` + `frameLines` + peaks + headings/tables/commits + uniform)
 * 5. Long single-line capping (>400 chars -> 280)
 * 6. Minimum token savings gate + spill-backed `[cut: <locator>]` readback footer
 *
 * @module
 */
import { reasonShows, type SpotlightReason, type SpotlightTraceLine } from '../../protocol.ts'
import {
  DOC_FILE,
  INSTRUCTION_DOC,
  isSearch,
  isTestRun,
  MARKDOWN_FILE,
  namesSource,
  printsFiles,
  runsAgent,
  runsProgram,
  SOURCE_PATH,
} from './command.ts'
import type { CallContext } from './context.ts'
import { foldMarkdownDoc, outlineCode, shapeTestOutput, type Span } from './layers.ts'
import {
  AGAIN_CHARS,
  countNewlines,
  estimateTokens,
  heatRanks,
  indentOfFirst,
  MARKER,
  norm,
  WITNESS_CHARS,
  words,
} from './lines.ts'
import { noteCall, noteShown, type ShapeState } from './state.ts'
import {
  COMMIT,
  fillSmallGaps,
  foldDividers,
  frameLines,
  headTail,
  isDiff,
  isGrid,
  keepCommitHeaders,
  keepHeadings,
  lineShape,
  peakLines,
  rankLines,
  type SourcePeak,
  tableOf,
  tableStructure,
  uniformShape,
  witnessedRuns,
} from './window.ts'

/** OMP constants (matched to `oh-my-pi/packages/coding-agent/src/spotlight/shape/shape.ts`). */
export const DEFAULT_BUDGET_CHARS = 3_000
const SEARCH_WINDOW_BUDGET = 2_000
const SEARCH_VALVE_OVER = 2_600
const VALVE_OVER = 3_900
const PROGRAM_SCALE = 2
const EXEMPT_MAX = 12_000
const READ_WHOLE = 3_000
const OUTLINE_WHOLE = 9_000
const DOC_WHOLE = 6_000
const SHORT_CHARS = 3_900
const SHORT_LINES = 40
const SEEN_RUN = 4
const SHORT_SEEN_RUN = 3
const SEEN_MARGIN = 80
const REASK_LINES = 3
const INTENT_LINES = 6
const MIN_SAVED_TOKENS = 100
const READ_MIN_SAVED_TOKENS = 250
const MAX_LINE = 400
const LINE_KEEP = 280

const SEARCH_TOOLS = new Set(['grep', 'find', 'glob', 'search'])
const REPORT_TOOLS = new Set(['task', 'wait', 'edit', 'write', 'apply_patch', 'ast_edit'])
const NP_SCALAR = /np\.(?:float|int|uint)\d*\(([-+\d.e]+|nan|inf)\)/g

/** Structured `read` metadata extracted from DSH's `result.value` when available. */
export interface ReadSubjectMeta {
  readonly path: string
  /** Unprefixed file lines. */
  readonly lines: readonly string[]
  /** Rendered `N: text` lines as present in `text`. */
  readonly shown: readonly string[]
  /** 1-based file line of `lines[0]`. */
  readonly firstLine: number
  /** True when the agent passed an explicit `offset` or `limit` range. */
  readonly selected: boolean
}

/** Input to one shaping run. */
export interface ShapeEngineInput {
  readonly tool: string
  readonly text: string
  readonly command?: string
  readonly path?: string
  readonly read?: ReadSubjectMeta
  readonly budgetChars: number
  /** Custom trigger override (`0` = use OMP automatic thresholds). */
  readonly minCharsOverride: number
  readonly ctx: CallContext
  readonly state: ShapeState
  /** Callback that scores non-blank lines via `/v1/spotlight` (returns `null` on failure for fallback). */
  readonly scoreLines: (lines: readonly string[]) => Promise<{
    readonly scores: (number | null)[] | null
    readonly latencyMs: number
    readonly costUsd?: string
    readonly model?: string
    readonly group?: string
  }>
  /** Optional persistence hook for cut non-read outputs, returning a readable locator. */
  readonly saveSpill?: (fullText: string) => Promise<string | undefined>
}

/** Result of one shaping run (for both model replacement and sidebar visualization). */
export interface ShapeEngineResult {
  readonly text: string
  readonly changed: boolean
  readonly scored: boolean
  readonly steps: readonly string[]
  readonly inChars: number
  readonly outChars: number
  readonly inTokens: number
  readonly outTokens: number
  readonly savedTokens: number
  readonly budgetChars?: number
  readonly usedChars?: number
  readonly latencyMs: number
  readonly costUsd?: string
  readonly model?: string
  readonly group?: string
  readonly totalLines: number
  readonly keptLines: number
  readonly lines: readonly SpotlightTraceLine[]
}

function overlaps(candidate: ReadonlySet<string>, previous: ReadonlySet<string>, share: number): boolean {
  const required = Math.max(REASK_LINES, Math.ceil(candidate.size * share))
  if (Math.min(candidate.size, previous.size) < required) return false
  let matches = 0
  for (const line of candidate) {
    if (previous.has(line) && ++matches >= required) return true
  }
  return false
}

function runSpan(spans: readonly Span[], i: number, j: number): [number, number] | null {
  let from = 0
  let to = 0
  for (let k = i; k < j; k++) {
    const s = spans[k]
    if (s === null || s === undefined) continue
    if (from === 0) from = s[0]
    to = s[1]
  }
  return from > 0 ? [from, to] : null
}

function runLines(spans: readonly Span[] | null, i: number, j: number): [number, number] {
  return (spans !== null ? runSpan(spans, i, j) : null) ?? [i + 1, j]
}

function commitNote(lines: readonly string[], from: number, to: number): string {
  const commits: { hash: string; subject?: string }[] = []
  for (let i = from; i < to; i++) {
    const line = lines[i] ?? ''
    if (!COMMIT.test(line)) continue
    let k = i + 1
    while (k < to && ((lines[k] ?? '').trim() === '' || /^[A-Z][A-Za-z]*:/.test(lines[k] ?? ''))) k++
    const subject = k < to && !COMMIT.test(lines[k] ?? '') ? (lines[k] ?? '').trim() : undefined
    commits.push({ hash: line.slice(7, 14), subject })
  }
  if (commits.length === 0) return ''
  const named = commits.length <= 4
    ? commits.map(c => (c.subject !== undefined
      ? `${c.hash} "${c.subject.length > 50 ? `${c.subject.slice(0, 50)}…` : c.subject}"`
      : c.hash))
    : commits.map(c => c.hash)
  const listed = named.length > 12 ? `${named.slice(0, 12).join(', ')}, …` : named.join(', ')
  return ` (${commits.length === 1 ? '1 commit' : `${String(commits.length)} commits`}: ${listed})`
}

function rangeMarker(
  read: ReadSubjectMeta | undefined,
  lines: readonly string[],
  spans: readonly Span[] | null,
  i: number,
  j: number,
  kind: 'seen' | 'gap',
): string {
  const [a, z] = runLines(spans, i, j)
  const indent = read === undefined
    ? ''
    : spans !== null
      ? indentOfFirst(read.lines, a - read.firstLine, z - read.firstLine + 1)
      : indentOfFirst(lines, i, j)
  const marker = kind === 'seen' ? `↺ :${String(a)}-${String(z)}` : `… [${String(a)}-${String(z)}]`
  return indent + marker + commitNote(lines, i, j)
}

function intentLines(intent: string, lines: readonly string[], table: readonly number[]): boolean[] {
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

function seenKeeps(isRead: boolean, lines: readonly string[]): boolean[] {
  const keep = Array.from<boolean>({ length: lines.length }).fill(false)
  if (isRead) return keep
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i] ?? ''
    if (l.trim() === '' || MARKER.test(l)) continue
    keep[i] = true
    break
  }
  return keep
}

function fileSpans(count: number, firstLine: number): Span[] {
  return Array.from({ length: count }, (_, i): Span => [firstLine + i, firstLine + i])
}

/** Check if a `read` overlaps any previously folded span for that file (re-read recovery). */
function overlapsFolded(state: ShapeState, read: ReadSubjectMeta): boolean {
  const ranges = state.folded.get(read.path)
  if (ranges === undefined || ranges.length === 0) return false
  const first = read.firstLine
  const last = first + read.lines.length - 1
  return ranges.some(([a, b]) => Math.max(first, a) <= Math.min(last, b))
}

/** Run the full OMP-style shaping pipeline on one tool result. */
export async function shapeToolOutput(input: ShapeEngineInput): Promise<ShapeEngineResult> {
  const { tool, text, ctx, state, read } = input
  const command = input.command ?? ''
  const inChars = text.length
  const inTokens = estimateTokens(text)

  // Locate the subject lines (either the file block inside `<content>...</content>` for `read`, or full text).
  let before = ''
  let after = ''
  let baseLines: readonly string[]
  let viewLines: string[]
  let viewSpans: Span[] | null = null
  let firstLine = 1

  if (read !== undefined && read.shown.length > 0) {
    const block = read.shown.join('\n')
    const at = text.indexOf(block)
    if (at >= 0) {
      before = text.slice(0, at)
      after = text.slice(at + block.length)
      baseLines = read.lines
      viewLines = [...read.shown]
      viewSpans = fileSpans(read.shown.length, read.firstLine)
      firstLine = read.firstLine
    } else {
      baseLines = text.split('\n')
      viewLines = [...baseLines]
    }
  } else {
    baseLines = text.split('\n')
    viewLines = [...baseLines]
  }

  const cuts = noteCall(state, ctx, tool, command)

  // Track cumulative Spotlight calls/scores/latencies across base layers + valve.
  const baseScores = Array.from<number | null>({ length: baseLines.length }).fill(null)
  const baseWhy = Array.from<SpotlightReason>({ length: baseLines.length }).fill('s')
  let totalLatencyMs = 0
  let lastCostUsd: string | undefined
  let lastModel: string | undefined
  let lastGroup: string | undefined
  let scoredAny = false

  const invokeScore = async (lines: readonly string[], mapToBase?: (i: number) => number | null): Promise<(number | null)[] | null> => {
    const res = await input.scoreLines(lines)
    totalLatencyMs += res.latencyMs
    if (res.costUsd !== undefined) lastCostUsd = res.costUsd
    if (res.model !== undefined) lastModel = res.model
    if (res.group !== undefined) lastGroup = res.group
    if (res.scores === null) return null
    scoredAny = true
    for (let i = 0; i < res.scores.length; i++) {
      const score = res.scores[i]
      if (score === null || score === undefined) continue
      const at = mapToBase !== undefined ? mapToBase(i) : i
      if (at !== null && at >= 0 && at < baseScores.length) baseScores[at] = score
    }
    return res.scores
  }

  const unchangedResult = (steps: readonly string[] = ['none']): ShapeEngineResult => {
    noteShown(state, text)
    const ranks = heatRanks(baseScores)
    const traceLines: SpotlightTraceLine[] = baseLines.map((lineText, idx) => ({
      no: firstLine + idx,
      score: baseScores[idx] ?? null,
      heat: ranks[idx] ?? null,
      kept: true,
      why: baseWhy[idx] ?? 's',
      text: lineText,
    }))
    return {
      text,
      changed: false,
      scored: scoredAny,
      steps,
      inChars,
      outChars: inChars,
      inTokens,
      outTokens: inTokens,
      savedTokens: 0,
      latencyMs: totalLatencyMs,
      costUsd: lastCostUsd,
      model: lastModel,
      group: lastGroup,
      totalLines: traceLines.length,
      keptLines: traceLines.length,
      lines: traceLines,
    }
  }

  // Fast exemptions: instruction docs are seen-only; small bounded reads & short Markdown stay whole.
  const targetPath = (read?.path ?? input.path ?? '').trim()
  const isInstructionDoc = tool === 'read' && INSTRUCTION_DOC.test(targetPath)
  const isWholeSmallRead =
    tool === 'read'
    && !isInstructionDoc
    && (
      (MARKDOWN_FILE.test(targetPath) && inChars <= DOC_WHOLE)
      || (read?.selected === true && inChars <= READ_WHOLE)
    )
  if (isWholeSmallRead && input.minCharsOverride === 0) {
    return unchangedResult(['none'])
  }

  // Re-ask detection: model re-requested lines previously hidden or folded (within EXEMPT_MAX).
  const isFoldRecovery = read !== undefined && read.selected && overlapsFolded(state, read)
  if (
    isFoldRecovery
    || (
      state.hidden.size > 0
      && inChars <= EXEMPT_MAX
      && overlaps(new Set(baseLines.map(norm).filter(l => l.length >= AGAIN_CHARS)), state.hidden, 0.2)
    )
  ) {
    return unchangedResult(['none'])
  }

  // Determine short-mode vs full-mode thresholds.
  const customTrigger = input.minCharsOverride > 0 ? input.minCharsOverride : undefined
  const isShellTool = tool === 'bash' || tool === 'pwsh'
  const isProgram = tool === 'run_code' || tool === 'eval' || (isShellTool && runsProgram(command))
  const isTest = isShellTool && isTestRun(command)
  const isSourceRead = read !== undefined
    ? SOURCE_PATH.test(read.path)
    : isShellTool && printsFiles(command) && namesSource(command) && !isProgram
  const isReport = REPORT_TOOLS.has(tool) || (isShellTool && runsAgent(command))
  const diffOutput = isDiff(baseLines)
  const searchOutput =
    read === undefined
    && !isProgram
    && !isReport
    && !diffOutput
    && (SEARCH_TOOLS.has(tool) || (isShellTool && isSearch(command)))

  const shortChars = customTrigger ?? (searchOutput ? SEARCH_VALVE_OVER : SHORT_CHARS)
  const short =
    isInstructionDoc
    || (
      tool !== 'read'
      && !isShellTool
      && tool !== 'run_code'
      && inChars <= shortChars
      && (customTrigger === undefined ? countNewlines(text) < SHORT_LINES : true)
    )

  // Step 1: Base layers (code outline, long Markdown doc folding, test logs).
  const steps: string[] = []
  let viewPeaks: SourcePeak[] | undefined
  let viewScores: (number | null)[] | undefined
  let foldedRanges: [number, number][] | undefined
  let baseRowMap: (number | null)[] | undefined

  if (!short) {
    if (read !== undefined && !read.selected && viewSpans !== null) {
      if (SOURCE_PATH.test(read.path) && inChars > (customTrigger ?? READ_WHOLE)) {
        const outlined = await outlineCode(read.lines, read.shown, read.firstLine, state, lines => invokeScore(lines))
        if (outlined !== undefined) {
          viewLines = outlined.lines
          viewSpans = outlined.spans
          viewPeaks = outlined.peaks
          viewScores = outlined.scores
          foldedRanges = outlined.foldedRanges
          for (let i = 0; i < outlined.why.length && i < baseWhy.length; i++) baseWhy[i] = outlined.why[i]!
          steps.push('outline')
        }
      } else if (DOC_FILE.test(read.path) && inChars > (customTrigger ?? DOC_WHOLE)) {
        const doc = await foldMarkdownDoc(read.lines, read.shown, read.firstLine, state, lines => invokeScore(lines))
        if (doc !== undefined) {
          viewLines = doc.lines
          viewSpans = doc.spans
          for (let i = 0; i < doc.why.length && i < baseWhy.length; i++) baseWhy[i] = doc.why[i]!
          steps.push('docs')
        }
      }
    } else if (isTest) {
      const tested = shapeTestOutput(viewLines)
      if (tested !== undefined) {
        viewLines = tested.lines
        viewSpans = null
        baseRowMap = tested.rowToBase
        for (let i = 0; i < tested.why.length && i < baseWhy.length; i++) baseWhy[i] = tested.why[i]!
        steps.push('tests')
      }
    }
  }
  const viewMatchesBase = steps.length === 0

  // Unwrap numpy scalar reprs on command outputs just like OMP.
  const lines = short || tool === 'read'
    ? [...viewLines]
    : viewLines.map(l => l.replace(NP_SCALAR, '$1'))

  // Step 2: Session already-seen collapse (`witnessedRuns`).
  const keepSeen = seenKeeps(read !== undefined, lines)
  const witnessed = witnessedRuns(lines, [state.context, state.provisional, cuts.wrote], short ? SHORT_SEEN_RUN : SEEN_RUN, keepSeen)
  for (let i = 0; i < lines.length;) {
    if (!witnessed[i]) {
      i++
      continue
    }
    let j = i
    let chars = 0
    while (j < lines.length && witnessed[j]) chars += (lines[j++]?.length ?? 0) + 1
    const marker = rangeMarker(read, lines, viewSpans, i, j, 'seen')
    if (chars < marker.length + 1 + SEEN_MARGIN) witnessed.fill(false, i, j)
    i = j
  }
  if (short && !witnessed.includes(true)) {
    return unchangedResult(['none'])
  }

  const capLines = !short
  const width = lines.map(l => (capLines && l.length > MAX_LINE ? LINE_KEEP + 36 : l.length))
  let shownChars = 0
  for (let i = 0; i < lines.length; i++) {
    if (!witnessed[i]) shownChars += (width[i] ?? 0) + 1
  }

  // Step 3: Valve decision & budget computation.
  const folded = steps.some(s => s === 'outline' || s === 'docs' || s === 'tests')
  const scale = isTest ? 2 : 1
  const exemptMax =
    read !== undefined && folded
      ? OUTLINE_WHOLE
      : (read?.selected === true || (isSourceRead && read === undefined))
        ? READ_WHOLE
        : EXEMPT_MAX
  const exempt =
    isGrid(lines)
    || (
      customTrigger === undefined
      && (folded || isSourceRead || isReport || diffOutput)
      && shownChars <= exemptMax
    )

  const configuredBudget = Math.max(400, Math.trunc(input.budgetChars || DEFAULT_BUDGET_CHARS))
  const baseValve = customTrigger ?? (searchOutput ? SEARCH_VALVE_OVER : VALVE_OVER * scale * (isProgram ? PROGRAM_SCALE : 1))
  const windowBudget = searchOutput
    ? Math.min(configuredBudget, SEARCH_WINDOW_BUDGET)
    : configuredBudget * scale
  const shouldCut = !short && !exempt && shownChars > baseValve

  // Map view row index -> base line index (0-based) for score & reason attribution.
  const viewToBase = (i: number): number | null => {
    if (viewSpans !== null) {
      const s = viewSpans[i]
      return s !== null && s !== undefined && s[0] === s[1] ? s[0] - firstLine : null
    }
    if (baseRowMap !== undefined) return baseRowMap[i] ?? null
    return viewMatchesBase && i < baseLines.length ? i : null
  }

  let why: (SpotlightReason | undefined)[] = witnessed.map(w => (w ? 'r' : undefined))
  let usedBudgetChars: number | undefined
  let effectiveBudgetChars: number | undefined
  let uniform: { readonly shapes: string[]; readonly differs: boolean[]; readonly edges: boolean[] } | undefined

  if (shouldCut) {
    const sourcePeaks = viewPeaks?.filter(p => !witnessed[p.line])
    const spot = viewScores ?? await invokeScore(lines, viewToBase)
    const { density, order } = rankLines(lines, spot ?? headTail(lines.length))
    uniform = read !== undefined || (sourcePeaks !== undefined && sourcePeaks.length > 0)
      ? undefined
      : uniformShape(lines, witnessed)
    const table = tableOf(lines)
    const asked = intentLines(ctx.intent, lines, table).map((named, i) => named || keepSeen[i] === true)
    const forced = lines.map(
      (l, i) =>
        (MARKER.test(l) && l.length < 200)
        || asked[i] === true
        || uniform?.differs[i] === true
        || uniform?.edges[i] === true,
    )
    const namedBody = (i: number): boolean => {
      const at = viewToBase(i)
      return at !== null && baseWhy[at] === 'n'
    }
    const priority = density.map((s, i) => (
      asked[i] || uniform?.differs[i]
        ? 30 + s
        : namedBody(i)
          ? 20 + s
          : forced[i]
            ? 10 + s
            : s
    ))
    let bodiesChars = 0
    for (let i = 0; i < lines.length; i++) {
      if (namedBody(i)) bodiesChars += (width[i] ?? 0) + 1
    }
    const budget = Math.min(Math.max(EXEMPT_MAX, windowBudget), windowBudget + bodiesChars)
    const peaks =
      spot !== null && uniform === undefined && (viewScores === undefined || !(sourcePeaks !== undefined && sourcePeaks.length > 0))
        ? peakLines(lines, witnessed, spot, order)
        : undefined
    const chosen = frameLines(width, lines, witnessed, priority, {
      budget,
      ctx: uniform !== undefined ? 0 : 1,
      head: 3,
      tail: 4,
      table,
      source: uniform === undefined ? sourcePeaks : undefined,
      passages: peaks !== undefined && peaks.length > 0
        ? {
          peaks,
          named: i => asked[i] === true || namedBody(i),
          previewChars: folded ? undefined : inChars,
        }
        : undefined,
      ...(uniform !== undefined ? { pick: forced } : {}),
    })
    why = chosen.why
    usedBudgetChars = chosen.used
    effectiveBudgetChars = chosen.budget
    if (tool !== 'read' && tool !== 'bash' && tool !== 'pwsh') keepHeadings(lines, why)
    if (read === undefined) keepCommitHeaders(lines, why)
    fillSmallGaps(width, why)
    if (read === undefined) keepCommitHeaders(lines, why)
    if (spot !== null && uniform === undefined && !folded) foldDividers(chosen, lines)
  }

  const show = (i: number): boolean => {
    const reason = why[i]
    return reason === undefined || reasonShows(reason)
  }

  // Keep unaddressed synthetic markers on file-addressed views.
  if (viewSpans !== null) {
    for (let i = 0; i < viewSpans.length; i++) {
      if (viewSpans[i] === null && !witnessed[i]) why[i] = 's'
    }
  }

  const hasLongLine = capLines && lines.some((l, i) => show(i) && l.length > MAX_LINE)
  if (!shouldCut && !hasLongLine && !witnessed.includes(true) && steps.length === 0) {
    return unchangedResult(['none'])
  }

  // Build formatted output lines & track hidden/seen/capped counters.
  const out: string[] = []
  let hiddenCount = 0
  let seenCount = 0
  let cappedCount = 0
  const hidNorm = new Set<string>()
  const collapsedNorm = new Set<string>()

  for (let i = 0; i < lines.length;) {
    if (show(i)) {
      const l = lines[i]!
      if (capLines && l.length > MAX_LINE) {
        const at = viewSpans?.[i]?.[0] ?? (i + 1)
        out.push(`${l.slice(0, LINE_KEEP)} …[+${(l.length - LINE_KEEP).toLocaleString('en-US')} chars: line ${String(at)}]`)
        cappedCount++
      } else {
        out.push(l)
      }
      i++
      continue
    }
    let j = i + 1
    while (j < lines.length && !show(j)) j++
    let fresh = false
    for (let k = i; k < j; k++) {
      const key = norm(lines[k] ?? '')
      if (key.length >= WITNESS_CHARS && !MARKER.test(lines[k] ?? '')) collapsedNorm.add(key)
      if (!witnessed[k]) {
        fresh = true
        if (key.length >= AGAIN_CHARS) hidNorm.add(key)
      }
    }
    if (fresh) {
      out.push(rangeMarker(read, lines, viewSpans, i, j, 'gap'))
      hiddenCount += j - i
    } else {
      out.push(rangeMarker(read, lines, viewSpans, i, j, 'seen'))
      seenCount += j - i
    }
    i = j
  }

  // Uniform log summary note (exact OMP format).
  if (uniform !== undefined) {
    const hiddenOf = new Map(uniform.shapes.map(s => [s, 0]))
    const differAt: number[] = []
    let differHidden = 0
    for (let i = 0; i < lines.length; i++) {
      if (uniform.differs[i]) differAt.push(i)
      if (show(i) || witnessed[i] || (lines[i] ?? '').trim() === '' || MARKER.test(lines[i] ?? '')) continue
      const shape = lineShape(lines[i] ?? '')
      const n = hiddenOf.get(shape)
      if (n !== undefined) hiddenOf.set(shape, n + 1)
      else if (uniform.differs[i]) differHidden++
    }
    const listed = [...hiddenOf]
      .filter(([, n]) => n > 0)
      .map(([s, n]) => `${n.toLocaleString('en-US')} match "${s.length > 200 ? `${s.slice(0, 200)}…` : s}"`)
    if (listed.length > 0) {
      const differ = differAt.length
      const differs = differ === 0
        ? 'none differ'
        : `${differ.toLocaleString('en-US')} ${differ === 1 ? 'line differs' : 'lines differ'}, ${differHidden > 0 ? `${differHidden.toLocaleString('en-US')} hidden` : 'all shown'}`
      out.push(`[uniform: hidden lines: ${listed.join(', ')} (N: any number); ${differs}]`)
    }
  }

  // Check consecutive-collapse re-ask guard (if user repeated a call that collapsed the exact same lines).
  if (inChars <= EXEMPT_MAX && cuts.previous !== undefined && overlaps(collapsedNorm, cuts.previous, 0.5)) {
    return unchangedResult(['none'])
  }

  if (shouldCut) steps.push('window')
  if (seenCount > 0) steps.push('seen')
  if (cappedCount > 0) steps.push('lines')

  // Save spill copy for non-read cuts so the agent can read back omitted lines.
  let spillFooter = ''
  if ((hiddenCount > 0 || seenCount > 0 || cappedCount > 0 || steps.includes('tests')) && viewSpans === null && input.saveSpill !== undefined) {
    const locator = await input.saveSpill(text).catch(() => undefined)
    if (locator !== undefined && locator !== '') {
      spillFooter = `\n[cut: ${locator}]`
    }
  }

  const candidateText = before + out.join('\n') + spillFooter + after
  const candidateTokens = estimateTokens(candidateText)

  // Minimum token savings gate (OMP MIN_SAVED_TOKENS = 100 / READ_MIN_SAVED_TOKENS = 250).
  const baseMinSaved = tool === 'read' && (steps.includes('window') || steps.includes('outline'))
    ? READ_MIN_SAVED_TOKENS
    : MIN_SAVED_TOKENS
  const minSaved = customTrigger !== undefined && customTrigger < 2_000
    ? Math.min(baseMinSaved, Math.max(15, Math.floor(customTrigger / 40)))
    : baseMinSaved

  if (inTokens - candidateTokens < minSaved) {
    return unchangedResult(['none'])
  }

  // Commit per-line `why` back onto base lines for accurate sidebar trace rendering.
  for (let i = 0; i < why.length; i++) {
    const reason = why[i]
    if (reason === undefined) continue
    const at = viewToBase(i)
    if (at !== null && at >= 0 && at < baseWhy.length) {
      baseWhy[at] = reason
    }
  }

  // Commit session state (hidden lines, folded spans, shown text).
  for (const key of hidNorm) state.hidden.add(key)
  if (cuts.current !== undefined) {
    for (const key of collapsedNorm) cuts.current.add(key)
  }
  if (foldedRanges !== undefined && read !== undefined) {
    state.folded.set(read.path, [...(state.folded.get(read.path) ?? []), ...foldedRanges])
  }
  noteShown(state, candidateText)

  const ranks = heatRanks(baseScores)
  const traceLines: SpotlightTraceLine[] = baseLines.map((lineText, idx) => {
    const reason = baseWhy[idx] ?? 's'
    return {
      no: firstLine + idx,
      score: baseScores[idx] ?? null,
      heat: ranks[idx] ?? null,
      kept: reasonShows(reason),
      why: reason,
      text: lineText,
    }
  })
  const keptLines = traceLines.reduce((acc, line) => acc + (line.kept ? 1 : 0), 0)

  return {
    text: candidateText,
    changed: true,
    scored: scoredAny,
    steps: steps.length > 0 ? steps : ['none'],
    inChars,
    outChars: candidateText.length,
    inTokens,
    outTokens: candidateTokens,
    savedTokens: Math.max(0, inTokens - candidateTokens),
    budgetChars: effectiveBudgetChars,
    usedChars: usedBudgetChars,
    latencyMs: totalLatencyMs,
    costUsd: lastCostUsd,
    model: lastModel,
    group: lastGroup,
    totalLines: traceLines.length,
    keptLines,
    lines: traceLines,
  }
}
