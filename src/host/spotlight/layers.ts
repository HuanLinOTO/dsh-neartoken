/**
 * Specialized OMP base layers:
 * - `outlineCode`: indentation-based code outlining for large whole-file source reads
 * - `foldMarkdownDoc`: Markdown section folding for long documents
 * - `shapeTestOutput`: test/lint failure + summary extraction
 *
 * Ported from OMP `spotlight/shape/{outline,docs,test-runs}.ts`.
 *
 * @module
 */
import type { SpotlightReason } from '../../protocol.ts'
import { indentOfFirst, spanShares, words } from './lines.ts'
import type { ShapeState } from './state.ts'
import { peakLines, scoreOrder, type LineRun, type SourcePeak } from './window.ts'

/** File line span `[first, last]` (1-based inclusive) or `null` for synthetic markers. */
export type Span = [number, number] | null

/** A transformed view over base lines, preserving file line mappings when available. */
export interface ShapedView {
  readonly lines: string[]
  readonly spans: Span[] | null
  readonly why: SpotlightReason[]
  readonly peaks?: SourcePeak[]
  readonly scores?: (number | null)[]
  readonly foldedRanges?: [number, number][]
}

/* ── Code outlining (OMP shape/outline.ts) ────────────────────────────────── */

const OUTLINE_MIN_LINES = 200
const OUTLINE_TARGET_SHARE = 0.2
const OUTLINE_KEEP_SHARE = 0.15
const OUTLINE_MIN_FOLD = 6
const OUTLINE_KEEP_CUT = 0.5
const OUTLINE_HOT_REACH = 10
const OUTLINE_OPEN_ALWAYS = 200
const OUTLINE_MIN_HIDDEN = 0.2
const OUTLINE_MIN_NAME = 4
const SIGNATURE_LINES = 20

interface FoldBlock extends LineRun {
  readonly head: number
  readonly children: FoldBlock[]
  readonly name: string
}

interface Signature extends LineRun {
  readonly end: number
  readonly parent?: Signature
}

const BLOCK_NAME =
  /(?:def|class|function\*?|interface|enum|type|const|let|var|async\s+def)\s+([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(|([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:\(|function)/

function indentOf(line: string): number {
  let n = 0
  for (const ch of line) {
    if (ch === ' ') n++
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

function signatureStart(lines: readonly string[], ind: readonly number[], head: number): number {
  const headLine = lines[head] ?? ''
  if (!/^\s*(?:[)\]]|\{\s*$)/.test(headLine) || BLOCK_NAME.test(headLine)) return head
  for (let k = head - 1; k >= Math.max(0, head - SIGNATURE_LINES); k--) {
    const text = lines[k] ?? ''
    if (text.trim() === '' || (ind[k] ?? 0) > (ind[head] ?? 0)) continue
    if ((ind[k] ?? 0) < (ind[head] ?? 0)) break
    if (BLOCK_NAME.test(text)) return k
    if (!/^\s*[)\]]/.test(text)) break
  }
  return head
}

function enclosingSignature(signatures: readonly Signature[], line: number): Signature | undefined {
  let lo = 0
  let hi = signatures.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (signatures[mid]!.to <= line) lo = mid + 1
    else hi = mid
  }
  const next = signatures[lo]
  if (next !== undefined && next.from <= line) return next
  let found = signatures[lo - 1]
  while (found !== undefined && line > found.end) {
    if (found.parent === undefined) return undefined
    found = found.parent
  }
  return found
}

function foldBlocks(lines: readonly string[], signatures: Signature[]): FoldBlock[] {
  const blank = lines.map(l => l.trim() === '')
  const ind = lines.map(indentOf)
  const build = (from: number, to: number, parentIndent: number, parent?: Signature): FoldBlock[] => {
    const out: FoldBlock[] = []
    for (let i = from; i <= to; i++) {
      if (blank[i] || (ind[i] ?? 0) <= parentIndent - 1) continue
      let j = i + 1
      while (j <= to && blank[j]) j++
      if (j > to || (ind[j] ?? 0) <= (ind[i] ?? 0)) continue
      let end = j
      for (let k = j; k <= to; k++) {
        if (blank[k]) continue
        if ((ind[k] ?? 0) > (ind[i] ?? 0)) end = k
        else break
      }
      let bodyFrom = i + 1
      const first = (lines[j] ?? '').trim()
      if (/^[rRuUbB]{0,2}("""|''')/.test(first)) {
        const at = first.search(/("""|''')/)
        const quote = first.slice(at, at + 3)
        let close = j
        if (first.indexOf(quote) === first.lastIndexOf(quote)) {
          close = j + 1
          while (close < end && !(lines[close] ?? '').includes(quote)) close++
        }
        bodyFrom = close - j + 1 <= 3 ? close + 1 : j + 1
      }
      const start = signatureStart(lines, ind, i)
      const name = BLOCK_NAME.exec(lines[start] ?? '')?.slice(1).find(Boolean) ?? ''
      let owner = parent
      const header = (lines[start] ?? '').trimStart()
      const declaration =
        /\b(?:def|fn|func|function|class|struct|interface|trait|enum)\b|=>/.test(header)
        || (header.includes('(')
          && !/^(?:\}\s*)?(?:if|for|while|switch|catch|with|match|else|elif|except|return|throw|raise|yield|case|let|const|var)\b/.test(header))
      if (name !== '' && declaration) {
        owner = { from: start, to: i, end, parent }
        signatures.push(owner)
      }
      const children = build(bodyFrom, end, (ind[i] ?? 0) + 1, owner)
      if (end - bodyFrom + 1 >= OUTLINE_MIN_FOLD) {
        out.push({ head: i, from: bodyFrom, to: end, children, name })
      } else {
        out.push(...children)
      }
      i = end
    }
    return out
  }
  return build(0, lines.length - 1, 0)
}

function hotRun(content: readonly string[], scores: readonly (number | null)[], b: FoldBlock): LineRun | undefined {
  let hot = -1
  let top = Number.NEGATIVE_INFINITY
  for (let i = b.from; i <= b.to; i++) {
    const s = scores[i] ?? null
    if (s !== null && s > top) {
      top = s
      hot = i
    }
  }
  if (hot < 0) return undefined
  let from = hot
  while (from > Math.max(b.from, hot - OUTLINE_HOT_REACH) && (content[from - 1] ?? '').trim() !== '') from--
  let to = hot
  while (to < Math.min(b.to, hot + OUTLINE_HOT_REACH) && (content[to + 1] ?? '').trim() !== '') to++
  return { from, to }
}

function renderFolds(
  content: readonly string[],
  shown: readonly string[],
  firstLine: number,
  folds: readonly LineRun[],
  indent: boolean,
): { readonly lines: string[]; readonly spans: Span[] } {
  const lines: string[] = []
  const spans: Span[] = []
  let i = 0
  for (const f of folds) {
    while (i < f.from) {
      lines.push(shown[i]!)
      spans.push([firstLine + i, firstLine + i])
      i++
    }
    const pad = indent ? indentOfFirst(content, f.from, f.to + 1) : ''
    lines.push(`${pad}… [lines ${String(firstLine + f.from)}-${String(firstLine + f.to)}]`)
    spans.push([firstLine + f.from, firstLine + f.to])
    i = f.to + 1
  }
  while (i < shown.length) {
    lines.push(shown[i]!)
    spans.push([firstLine + i, firstLine + i])
    i++
  }
  return { lines, spans }
}

/**
 * Outline a whole-file source read: keep declaration skeletons + conversation-named
 * bodies + Spotlight-ranked peak excerpts and top bodies.
 */
export async function outlineCode(
  content: readonly string[],
  shown: readonly string[],
  firstLine: number,
  state: ShapeState,
  scoreFn: (lines: readonly string[]) => Promise<(number | null)[] | null>,
): Promise<ShapedView | undefined> {
  const n = content.length
  if (n < OUTLINE_MIN_LINES) return undefined
  const signatures: Signature[] = []
  const roots = foldBlocks(content, signatures)
  if (roots.length === 0) return undefined

  const size = (r: LineRun): number => r.to - r.from + 1
  const folded = new Set<FoldBlock>(roots)
  let visible = n - roots.reduce((s, b) => s + size(b) - 1, 0)
  const target = OUTLINE_TARGET_SHARE * n
  for (;;) {
    const candidates = [...folded].filter(b => b.children.length > 0).sort((a, b) => size(b) - size(a))
    let opened = false
    for (const b of candidates) {
      const after = visible + (size(b) - 1) - b.children.reduce((s, c) => s + size(c) - 1, 0)
      if (after > (visible < target ? 2 * target : target) && size(b) <= OUTLINE_OPEN_ALWAYS) continue
      folded.delete(b)
      for (const c of b.children) folded.add(c)
      visible = after
      opened = true
      break
    }
    if (!opened) break
  }

  const leaves = [...folded]
  const score = new Map<FoldBlock, number>()
  for (const b of leaves) {
    if (b.name.length >= OUTLINE_MIN_NAME && state.names.has(b.name)) score.set(b, 2)
  }
  const named = new Set(score.keys())
  let scores: (number | null)[] | null = null
  if (leaves.some(b => !score.has(b))) {
    scores = await scoreFn(content)
    if (scores !== null) {
      const shares = spanShares(scores, leaves.map(b => ({ from: b.head, to: b.to })))
      for (let k = 0; k < leaves.length; k++) {
        const b = leaves[k]!
        if (!score.has(b)) score.set(b, shares[k] ?? 0)
      }
    } else {
      for (const b of leaves) if (!score.has(b)) score.set(b, 0)
    }
  }

  const budget = Math.floor(OUTLINE_KEEP_SHARE * n)
  const why = Array.from<SpotlightReason>({ length: n }).fill('s')
  for (const b of leaves) why.fill('f', b.from, b.to + 1)
  let kept = 0
  const reveal = (from: number, to: number, reason: SpotlightReason): void => {
    for (let i = from; i <= to; i++) {
      if (why[i] !== 'f') continue
      why[i] = reason
      kept++
    }
  }

  const ranked = leaves.sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a.from - b.from)
  for (const b of ranked) {
    if (!named.has(b)) break
    if (kept + size(b) <= budget) reveal(b.from, b.to, 'n')
  }

  const peaks: SourcePeak[] = []
  let rescuedBody = false
  if (scores !== null) {
    for (const line of peakLines(content, undefined, scores, scoreOrder(scores))) {
      const sig = enclosingSignature(signatures, line)
      const head = sig?.from ?? line
      const headEnd = sig?.to ?? line
      const lo = Math.max(0, line - 1)
      const hi = Math.min(n - 1, line + 1)
      let cost = 0
      for (let i = head; i <= headEnd; i++) if (why[i] === 'f') cost++
      for (let i = lo; i <= hi; i++) if ((i < head || i > headEnd) && why[i] === 'f') cost++
      if (kept + cost > budget) continue
      if (why[line] === 'f') rescuedBody = true
      if (sig !== undefined) reveal(head, headEnd, 's')
      reveal(lo, hi, 'c')
      if (why[line] === 'c') why[line] = 'a'
      peaks.push({ line, head, headEnd, score: scores[line] ?? 0 })
    }
  }

  const centers = new Set(peaks.map(p => p.line))
  for (const b of ranked) {
    if ((score.get(b) ?? 0) < OUTLINE_KEEP_CUT) break
    if (named.has(b)) continue
    if (rescuedBody && !centers.has(b.head)) continue
    let cost = 0
    for (let i = b.from; i <= b.to; i++) if (why[i] === 'f') cost++
    if (kept + cost > budget) continue
    reveal(b.from, b.to, 'a')
    why.fill('a', b.from, b.to + 1)
  }

  const best = ranked.find(b => !named.has(b))
  const hot = best !== undefined && size(best) > budget && scores !== null && (score.get(best) ?? 0) >= OUTLINE_KEEP_CUT
    ? hotRun(content, scores, best)
    : undefined
  if (hot !== undefined && kept + size(hot) <= budget) {
    reveal(hot.from, hot.to, 'a')
    for (let i = hot.from; i <= hot.to; i++) if (why[i] === 'c') why[i] = 'a'
  }

  const foldRuns: LineRun[] = []
  let hidden = 0
  for (let i = 0; i < n;) {
    if (why[i] !== 'f') {
      i++
      continue
    }
    let j = i + 1
    while (j < n && why[j] === 'f') j++
    if (j - i < 2) {
      reveal(i, j - 1, 'c')
    } else {
      foldRuns.push({ from: i, to: j - 1 })
      hidden += j - i
    }
    i = j
  }
  if (hidden < OUTLINE_MIN_HIDDEN * n) return undefined

  const rendered = renderFolds(content, shown, firstLine, foldRuns, true)
  let viewScores: (number | null)[] | undefined
  let viewPeaks: SourcePeak[] | undefined
  if (scores !== null) {
    const row = new Int32Array(n).fill(-1)
    viewScores = rendered.spans.map((span, idx) => {
      if (span === null || span[0] !== span[1]) return null
      row[span[0] - firstLine] = idx
      return scores![span[0] - firstLine] ?? null
    })
    viewPeaks = peaks
      .map(p => ({ line: row[p.line] ?? -1, head: row[p.head] ?? -1, headEnd: row[p.headEnd] ?? -1, score: p.score }))
      .filter(p => p.line >= 0 && p.head >= 0 && p.headEnd >= p.head)
  }

  return {
    lines: rendered.lines,
    spans: rendered.spans,
    why,
    scores: viewScores,
    peaks: viewPeaks,
    foldedRanges: foldRuns.map(r => [firstLine + r.from, firstLine + r.to]),
  }
}

/* ── Long Markdown document folding (OMP shape/docs.ts) ───────────────────── */

const DOC_MIN_LINES = 80
const DOC_MIN_BODY = 4
const DOC_KEEP_CUT = 0.5

/** Fold low-scoring sections of a long Markdown file while keeping every heading visible. */
export async function foldMarkdownDoc(
  content: readonly string[],
  shown: readonly string[],
  firstLine: number,
  state: ShapeState,
  scoreFn: (lines: readonly string[]) => Promise<(number | null)[] | null>,
): Promise<ShapedView | undefined> {
  if (content.length < DOC_MIN_LINES) return undefined
  const heads: number[] = []
  let fence = false
  for (let i = 0; i < content.length; i++) {
    const line = content[i] ?? ''
    if (/^\s*```/.test(line)) fence = !fence
    if (!fence && /^#{1,6}\s/.test(line)) heads.push(i)
  }
  const sections = heads
    .map((head, k) => ({ head, from: head + 1, to: (heads[k + 1] ?? content.length) - 1 }))
    .filter(s => s.to - s.from + 1 >= DOC_MIN_BODY)
  if (sections.length < 2) return undefined

  const scores = await scoreFn(content)
  const shares = scores !== null
    ? spanShares(scores, sections.map(s => ({ from: s.head, to: s.to })))
    : undefined
  const keep = sections.map((s, k) => (
    shares !== undefined
      ? (shares[k] ?? 0) >= DOC_KEEP_CUT
      : [...words(content[s.head] ?? '')].some(w => state.words.has(w))
  ))
  const hide = sections.filter((_, k) => !keep[k])
  if (hide.length === 0) return undefined

  const why = Array.from<SpotlightReason>({ length: content.length }).fill('s')
  sections.forEach((s, k) => {
    why.fill(!keep[k] ? 'f' : shares !== undefined ? 'a' : 'n', s.from, s.to + 1)
  })
  const rendered = renderFolds(content, shown, firstLine, hide, false)
  return {
    lines: rendered.lines,
    spans: rendered.spans,
    why,
  }
}

/* ── Test / lint output shaping (OMP shape/test-runs.ts) ─────────────────── */

const TEST_MIN_LINES = 40
const TEST_MIN_HIDDEN = 0.3
const TEST_BEFORE = 2
const TEST_AFTER = 6
const TEST_TAIL = 8

const FAIL_LINE =
  /\b(FAIL(?:ED|URE|S)?|ERRORS?|Error|Errno|Exception|Traceback|assert(?:ion)?|Expected|Received|expected|received|panicked|Timeout|timed out)\b|[×✗✕●]|^E\s|^>\s|^\s+at\s|\.(?:py|ts|tsx|js|go|rs):\d+/
const SUMMARY_LINE =
  /\b\d+\s+(?:passed|failed|skipped|errors?|xfailed|warnings?|tests?)\b|Test Files|^\s*Tests\s+\d|Duration|^=+.*=+$|exit code|^ok\s+\S+|^FAIL\s+\S+/i
const KEEP_LINE = /^(?:diff --git|@@|\+\+\+|---)|:\d+:\d+:|^\[exit code/

/** Cut long test/lint logs down to failures, context, summary, and tail. */
export function shapeTestOutput(lines: readonly string[]): {
  readonly lines: string[]
  readonly rowToBase: (number | null)[]
  readonly why: SpotlightReason[]
  readonly hiddenLines: number
} | undefined {
  if (lines.length < TEST_MIN_LINES) return undefined
  const keep = new Uint8Array(lines.length)
  let inFail = false
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] ?? ''
    if (/^=+ (FAILURES|ERRORS) =+$|⎯+ Failed Tests|^FAIL\s|^\s*FAIL\s|^--- FAIL:/.test(l)) inFail = true
    if (/^=+ (short test summary|warnings summary|\d+ (passed|failed))|^\s*Test Files\s|^\s*Tests\s+\d|^PASS\s*$/.test(l)) {
      inFail = false
    }
    if (/short test summary/.test(l)) {
      for (let k = i; k < lines.length && !/^=+ \d+/.test(lines[k - 1] ?? ''); k++) keep[k] = 1
    }
    if (inFail || KEEP_LINE.test(l) || SUMMARY_LINE.test(l)) keep[i] = 1
    if (FAIL_LINE.test(l) && !/^\s*[✓√✔]/.test(l) && !/\bPASS(ED)?\b/.test(l) && !/Warning\b/.test(l)) {
      for (let k = Math.max(0, i - TEST_BEFORE); k <= Math.min(lines.length - 1, i + TEST_AFTER); k++) {
        keep[k] = 1
      }
    }
  }
  for (let i = Math.max(0, lines.length - TEST_TAIL); i < lines.length; i++) keep[i] = 1

  let hidden = 0
  for (let i = 0; i < lines.length;) {
    if (keep[i] === 1) {
      i++
      continue
    }
    let j = i
    while (j < lines.length && keep[j] === 0) j++
    if (j - i > 2) hidden += j - i
    i = j
  }
  if (hidden < TEST_MIN_HIDDEN * lines.length) return undefined

  const out: string[] = []
  const rowToBase: (number | null)[] = []
  const why = Array.from<SpotlightReason>({ length: lines.length }).fill('s')
  for (let i = 0; i < lines.length;) {
    if (keep[i] === 1) {
      out.push(lines[i]!)
      rowToBase.push(i)
      i++
      continue
    }
    let j = i
    while (j < lines.length && keep[j] === 0) j++
    if (j - i <= 2) {
      why.fill('c', i, j)
      while (i < j) {
        out.push(lines[i]!)
        rowToBase.push(i)
        i++
      }
      continue
    }
    why.fill('f', i, j)
    out.push(`… [${String(i + 1)}-${String(j)}]`)
    rowToBase.push(null)
    i = j
  }
  return { lines: out, rowToBase, why, hiddenLines: hidden }
}
