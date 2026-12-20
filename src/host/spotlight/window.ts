/**
 * OMP's budget-window selection, seen-run collapsing, passage peak protection,
 * heading/table/commit preservation, uniform-output compression, and diff/grid
 * detectors. Ported 1:1 from OMP `spotlight/shape/window.ts`.
 *
 * @module
 */
import { reasonShows, type SpotlightReason } from '../../protocol.ts'
import { MARKER, norm, pairKey, WITNESS_CHARS } from './lines.ts'
import type { Seen } from './state.ts'

/** A source-ranked center and the inclusive rows of its enclosing signature. */
export interface SourcePeak {
  readonly line: number
  readonly head: number
  readonly headEnd: number
  readonly score: number
}

/** A closed 0-based interval of rows. */
export interface LineRun {
  readonly from: number
  readonly to: number
}

/** Approximate character cost of one gap marker. */
const FRAME_MARKER = 40

/** A line of brackets/separators alone (`{`, `};`, `)`), after any line-number prefix. */
const BARE = /^\s*(?:\d+(?:#\w+)?[|:])?\s*[{}()[\];,]+\s*$/

/** Rendered width at which a missed peak justifies checking the larger preview allowance. */
const MIN_PEAK_WIDTH = 4 * FRAME_MARKER

/** Delimiters may supply context but do not qualify as independent peak evidence. */
const SEPARATOR = /^(?:```[\w-]*|[{}()[\];,.*|:=+\-•…`\s]*)$/

/** An island containing nothing but gap decoration folds into its surrounding omission. */
const DECORATION = /^(?:\.{3}|…|- •|---)?$/

/** Markdown-style heading (`# dir/`, `## file.ts`, `### Section`). */
const HEADING = /^(#{1,6}) \S/

/** Pipe table separator row (`| --- | ---: |`). */
const TABLE_RULE = /^\|(?:\s*:?---+:?\s*\|)+$/

/** `git log` commit header, metadata lines, and `--stat` total. */
export const COMMIT = /^commit [0-9a-f]{7,40}\b/
const COMMIT_HEADER = /^(?:Merge|Author|AuthorDate|Commit|CommitDate|Date):/
const STAT_TOTAL = /^ \d+ files? changed\b/

/** No-score fallback order: lines nearer head or tail rank higher in `(0, 1]`. */
export function headTail(n: number): number[] {
  return Array.from({ length: n }, (_, i) => 1 - Math.min(i, n - 1 - i) / Math.max(1, n))
}

/**
 * Runs of >= `run` lines already seen in any of `seen`, in the exact order
 * witnessed by consecutive normalized pairs.
 */
export function witnessedRuns(
  lines: readonly string[],
  seen: readonly Seen[],
  run: number,
  keep?: readonly boolean[],
): boolean[] {
  const mask = Array.from<boolean>({ length: lines.length }).fill(false)
  if (!seen.some(s => s.lines.size > 0)) return mask
  const keys = lines.map(norm)
  const seenLine = (key: string): boolean => seen.some(s => s.lines.has(key))
  const seenPair = (pair: string): boolean => seen.some(s => s.pairs.has(pair))
  const open = (i: number): boolean => keep?.[i] !== true && !MARKER.test(lines[i] ?? '')
  for (let i = 0; i < lines.length;) {
    if (!open(i) || !seenLine(keys[i]!)) {
      i++
      continue
    }
    let last = i
    let count = 1
    for (let j = i + 1; j < lines.length && open(j); j++) {
      if (!seenPair(pairKey(keys[j - 1]!, keys[j]!))) break
      if (!seenLine(keys[j]!)) continue
      count++
      last = j
    }
    if (count >= run) {
      const gap = keys[i - 1] ?? ''
      if (
        i >= 2
        && mask[i - 2]
        && open(i - 1)
        && (BARE.test(gap) || (gap.length < WITNESS_CHARS && (gap === '' || gap.endsWith('{'))))
      ) {
        mask[i - 1] = true
      }
      mask.fill(true, i, last + 1)
    }
    i = last + 1
  }
  return mask
}

/** Ascending source-score order shared by peak selection and window density. */
export function scoreOrder(scores: readonly (number | null)[]): number[] {
  return [...scores.keys()].sort((a, b) => (scores[a] ?? 0) - (scores[b] ?? 0))
}

/** Length-penalized percentile density (`rank / (len + 1)^0.25`) plus ascending score order. */
export function rankLines(
  lines: readonly string[],
  scores: readonly (number | null)[],
): { readonly density: number[]; readonly order: number[] } {
  const order = scoreOrder(scores)
  const density = Array.from<number>({ length: lines.length })
  const denominator = Math.max(1, lines.length - 1)
  for (const [place, i] of order.entries()) {
    const text = lines[i] ?? ''
    density[i] = text.trim() !== '' ? (place / denominator) / (text.length + 1) ** 0.25 : -1
  }
  return { density, order }
}

/** Context around line `i`, stepping past bare braces to the enclosing signature. */
function neighborhood(lines: readonly string[], i: number, reach = 1): [number, number] {
  if (reach === 0) return [i, i]
  let lo = Math.max(0, i - reach)
  let hi = Math.min(lines.length - 1, i + reach)
  while (lo > 0 && BARE.test(lines[lo] ?? '')) lo--
  while (hi + 1 < lines.length && BARE.test(lines[hi] ?? '')) hi++
  return [lo, hi]
}

function footprint(width: readonly number[], why: readonly SpotlightReason[]): number {
  let chars = 0
  for (let i = 0; i < why.length; i++) {
    if (reasonShows(why[i]!)) chars += (width[i] ?? 0) + 1
    else if (i === 0 || reasonShows(why[i - 1]!)) chars += FRAME_MARKER
  }
  return chars
}

function marginal(
  width: readonly number[],
  why: readonly SpotlightReason[],
  unit: readonly number[],
  source?: readonly SpotlightReason[],
): number {
  const n = why.length
  let cost = 0
  let previous = -2
  for (const j of unit) {
    if (why[j] !== 'b' || (source !== undefined && !reasonShows(source[j]!))) continue
    const left = j === 0 || previous === j - 1 || reasonShows(why[j - 1]!)
    const right = j === n - 1 || reasonShows(why[j + 1]!)
    cost += (width[j] ?? 0) + 1 + (left === right ? (left ? -FRAME_MARKER : FRAME_MARKER) : 0)
    previous = j
  }
  return cost
}

/** Map each line to the column-names row of its Markdown pipe table, or `-1`. */
export function tableOf(lines: readonly string[]): number[] {
  const table = Array.from<number>({ length: lines.length }).fill(-1)
  let names = -1
  for (let i = 0; i < lines.length; i++) {
    const row = (lines[i] ?? '').trim()
    if (!row.startsWith('|')) {
      names = -1
    } else if (i > 0 && TABLE_RULE.test(row) && (lines[i - 1] ?? '').trimStart().startsWith('|')) {
      names = i - 1
    } else if (names >= 0) {
      if (table[names + 1] !== names) {
        let title = names - 1
        while (title >= 0 && (lines[title] ?? '').trim() === '') title--
        table.fill(names, title >= 0 && HEADING.test(lines[title] ?? '') ? title : names, names + 2)
      }
      table[i] = names
    }
  }
  return table
}

export function tableStructure(table: readonly number[], i: number): boolean {
  const names = table[i] ?? -1
  return names >= 0 && i <= names + 1
}

function passage(table: readonly number[], lo: number, hi: number): number[] {
  const unit: number[] = []
  for (let j = lo; j <= hi; j++) {
    const names = table[j] ?? -1
    if (names < 0 || j <= names + 1) continue
    let top = names
    while (top > 0 && table[top - 1] === names) top--
    for (let s = top; s < lo && s <= names + 1; s++) unit.push(s)
    break
  }
  for (let j = lo; j <= hi; j++) unit.push(j)
  return unit
}

export interface WindowKnobs {
  readonly budget: number
  readonly ctx: number
  readonly head: number
  readonly tail: number
  readonly table: readonly number[]
  readonly pick?: readonly boolean[]
  readonly source?: readonly SourcePeak[]
  readonly passages?: {
    readonly peaks: readonly number[]
    named(line: number): boolean
    readonly previewChars?: number
  }
}

export interface Window {
  readonly why: SpotlightReason[]
  budget: number
  used: number
  last?: { readonly item: number; readonly chars: number }
}

/**
 * Budget-framed line selection: head & tail first, then best-first by `scores`
 * with `±ctx` neighborhood, followed by peak-passage protection.
 */
export function frameLines(
  width: readonly number[],
  lines: readonly string[],
  skip: readonly boolean[],
  scores: readonly number[],
  k: WindowKnobs,
): Window {
  const n = lines.length
  const why = Array.from({ length: n }, (_, i): SpotlightReason => (skip[i] ? 'r' : 'b'))
  const open = [...lines.keys()].filter(i => !skip[i])
  let used = 0
  let last: Window['last']
  const take = (i: number, reason: SpotlightReason): void => {
    if (why[i] !== 'b') return
    why[i] = reason
    used += (width[i] ?? 0) + 1
  }
  const hidden = (unit: readonly number[]): number => {
    let chars = 0
    for (const j of unit) if (why[j] === 'b') chars += (width[j] ?? 0) + 1
    return chars
  }
  for (const i of [...open.slice(0, k.head), ...open.slice(-k.tail)]) {
    for (const j of passage(k.table, i, i)) take(j, 's')
  }
  const order = open
    .filter(i => why[i] === 'b' && (lines[i] ?? '').trim() !== '' && k.pick?.[i] !== false && !tableStructure(k.table, i))
    .sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a - b)
  for (const i of order) {
    if (why[i] !== 'b') continue
    let unit = passage(k.table, ...neighborhood(lines, i, k.ctx))
    let cost = FRAME_MARKER + hidden(unit)
    if (used + cost > k.budget) {
      unit = passage(k.table, i, i)
      cost = FRAME_MARKER + hidden(unit)
      if (used + cost > k.budget) continue
    }
    for (const j of unit) take(j, j === i ? 'a' : tableStructure(k.table, j) ? 's' : 'c')
    used += FRAME_MARKER
    last = { item: i, chars: cost }
    if (used >= k.budget) break
  }
  fillSmallGaps(width, why)
  const compact: Window = { why, used, last, budget: k.budget }
  let chosen = compact
  if (k.passages !== undefined && k.passages.peaks.length > 0) {
    const { named, previewChars } = k.passages
    const peaks = k.passages.peaks.filter(i => !tableStructure(k.table, i))
    if (previewChars !== undefined && coverHotPassages(compact, lines, width, k.table, peaks, previewChars)) {
      return compact
    }
    chosen = exchangePassages(compact, lines, width, k.table, scores, peaks, named)
  }
  if (k.source !== undefined && k.source.length > 0) {
    chosen = sourcePassages(chosen, lines, width, scores, k.source, k.passages?.peaks)
  }
  if (chosen !== compact) {
    for (let i = 0; i < n; i++) {
      if (skip[i] && chosen.why[i] === 'b') chosen.why[i] = 'r'
    }
  }
  return chosen
}

function sourcePassages(
  compact: Window,
  lines: readonly string[],
  width: readonly number[],
  priority: readonly number[],
  peaks: readonly SourcePeak[],
  viewPeaks?: readonly number[],
): Window {
  const prior = compact.why
  const n = prior.length
  const bounds = (i: number): [number, number] => [Math.max(0, i - 1), Math.min(n - 1, i + 1)]
  const complete = (p: SourcePeak): boolean => {
    const [lo, hi] = bounds(p.line)
    for (let i = lo; i <= hi; i++) if (prior[i] === 'b') return false
    for (let i = p.head; i <= p.headEnd; i++) if (!reasonShows(prior[i]!)) return false
    return true
  }
  if (peaks.every(complete)) return compact

  const owner = new Map(peaks.map(p => [p.line, p]))
  const why = prior.map((r): SpotlightReason => (r === 'r' ? 'r' : 'b'))
  let last: Window['last']
  let used = FRAME_MARKER
  let limit = compact.budget
  const pending = new Map<number, SpotlightReason>()
  const offer = (lo: number, hi: number, center: number, source?: readonly SpotlightReason[]): boolean => {
    pending.clear()
    if (owner.has(center)) {
      const [before, after] = bounds(center)
      for (let j = before; j <= after; j++) if (why[j] === 'b') pending.set(j, 'c')
    }
    for (let i = lo; i <= hi; i++) {
      if (why[i] === 'r' || (source !== undefined && !reasonShows(source[i]!))) continue
      if (why[i] === 'b') pending.set(i, source?.[i] ?? (i === center ? 'a' : 'c'))
    }
    for (const i of pending.keys()) {
      const p = owner.get(i)
      if (p !== undefined) {
        for (let j = p.head; j <= p.headEnd; j++) {
          if (!reasonShows(why[j]!) && !pending.has(j)) pending.set(j, 's')
        }
      }
    }
    let cost = 0
    for (const i of pending.keys()) {
      const left = i === 0 || reasonShows(why[i - 1]!) || pending.has(i - 1)
      const right = i + 1 === n || reasonShows(why[i + 1]!)
      cost += (width[i] ?? 0) + 1 + (left === right ? (left ? -FRAME_MARKER : FRAME_MARKER) : 0)
    }
    if (used + cost > limit) return false
    for (const [i, reason] of pending) why[i] = reason
    if (pending.get(center) === 'a') last = { item: center, chars: Math.max((width[center] ?? 0) + 1, cost) }
    used += cost
    return true
  }

  let visibleChars = 0
  let gaps = 0
  const retained: number[] = []
  for (let i = 0; i < n; i++) {
    if (!reasonShows(prior[i]!)) {
      if (i === 0 || reasonShows(prior[i - 1]!)) gaps++
      continue
    }
    visibleChars += (width[i] ?? 0) + 1
    retained.push(i)
    if (prior[i] === 's' || (priority[i] ?? 0) >= 20) offer(i, i, i, prior)
  }
  limit = Math.max(used, Math.min(limit, visibleChars + gaps * (FRAME_MARKER / 2)))
  for (const p of peaks) if (complete(p)) offer(...bounds(p.line), p.line, prior)
  const bids: { line: number; price: number }[] = []
  const bid = (line: number, head: number, headEnd: number): void => {
    const [lo, hi] = bounds(line)
    let price = 0
    for (let j = head; j <= headEnd; j++) if (!reasonShows(why[j]!)) price += (width[j] ?? 0) + 1
    for (let j = lo; j <= hi; j++) if ((j < head || j > headEnd) && why[j] === 'b') price += (width[j] ?? 0) + 1
    if (price > 0) bids.push({ line, price: bids.length > 0 ? price : 0 })
  }
  for (const p of peaks) bid(p.line, p.head, p.headEnd)
  for (const i of viewPeaks ?? []) if (!owner.has(i)) bid(i, i, i)
  for (const { line } of bids.sort((a, b) => a.price - b.price)) offer(...bounds(line), line)
  retained.sort((a, b) => Number(prior[b] === 'a') - Number(prior[a] === 'a') || (priority[b] ?? 0) - (priority[a] ?? 0))
  for (const i of retained) {
    if (why[i] !== 'b') continue
    if (
      (MARKER.test(lines[i] ?? '') || prior[i] === 'c')
      && !(i > 0 && reasonShows(why[i - 1]!))
      && !(i + 1 < n && reasonShows(why[i + 1]!))
    ) {
      continue
    }
    if (!offer(...neighborhood(lines, i, prior[i] === 'a' ? 1 : 0), i, prior)) offer(i, i, i, prior)
  }
  return { why, last, used, budget: compact.budget }
}

function exchangePassages(
  initial: Window,
  lines: readonly string[],
  width: readonly number[],
  table: readonly number[],
  scores: readonly number[],
  peaks: readonly number[],
  named: (line: number) => boolean,
): Window {
  const prior = initial.why
  const n = lines.length
  const why = prior.map((reason): SpotlightReason => (reason === 'r' ? 'r' : 'b'))
  const restore = (unit: readonly number[]): void => {
    for (const j of unit) if (reasonShows(prior[j]!)) why[j] = prior[j]!
  }
  const retained: number[] = []
  for (let i = 0; i < n; i++) {
    if (!reasonShows(prior[i]!) || tableStructure(table, i)) continue
    retained.push(i)
    if (named(i)) restore(passage(table, ...neighborhood(lines, i, prior[i] === 'a' ? 1 : 0)))
    else if (prior[i] === 's') restore(passage(table, i, i))
  }
  const bids: { line: number; unit: number[]; priority: number }[] = []
  for (const line of peaks) {
    const unit = passage(table, ...neighborhood(lines, line))
    if (reasonShows(prior[line]!)) restore(unit)
    let missing = 0
    for (const j of unit) if (prior[j] === 'b') missing += (width[j] ?? 0) + 1
    if (missing > 0) bids.push({ line, unit, priority: bids.length > 0 ? missing : 0 })
  }
  if (bids.length === 0) return initial
  const limit = Math.min(footprint(width, prior), initial.budget)
  let used = footprint(width, why)
  if (used >= limit) return initial

  let newChars = 0
  let last = initial.last
  for (const { line, unit } of bids.sort((a, b) => a.priority - b.priority)) {
    let fresh = 0
    for (const j of unit) if (why[j] === 'b' && prior[j] === 'b') fresh += (width[j] ?? 0) + 1
    if (fresh === 0 || newChars + fresh > limit / 2) continue
    const cost = marginal(width, why, unit)
    if (used + cost > limit) continue
    newChars += fresh
    used += cost
    if (why[line] === 'b') last = { item: line, chars: Math.max((width[line] ?? 0) + 1, cost) }
    for (const j of unit) {
      if (why[j] !== 'b') continue
      why[j] = reasonShows(prior[j]!) ? prior[j]! : j === line ? 'a' : tableStructure(table, j) ? 's' : 'c'
    }
  }
  if (newChars === 0) return initial
  retained.sort((a, b) => Number(prior[b] === 'a') - Number(prior[a] === 'a') || (scores[b] ?? 0) - (scores[a] ?? 0))
  for (const i of retained) {
    if (reasonShows(why[i]!)) continue
    if (prior[i] === 'c' && !(i > 0 && reasonShows(why[i - 1]!)) && !(i + 1 < n && reasonShows(why[i + 1]!))) continue
    let unit = passage(table, ...neighborhood(lines, i, prior[i] === 'a' ? 1 : 0))
    let cost = marginal(width, why, unit, prior)
    if (used + cost > limit) {
      unit = passage(table, i, i)
      cost = marginal(width, why, unit, prior)
      if (used + cost > limit) continue
    }
    restore(unit)
    used += cost
  }
  return { why, used, budget: initial.budget, last: last !== undefined && why[last.item] === 'a' ? last : undefined }
}

/** Scorable, unseen content in the highest heat bucket (`Math.round(9 * rank) === 9`). */
export function peakLines(
  lines: readonly string[],
  skip: readonly boolean[] | undefined,
  spot: readonly (number | null)[],
  order: readonly number[],
): number[] {
  const scored = order.filter(i => spot[i] !== null && spot[i] !== undefined)
  const peaks: number[] = []
  for (let end = scored.length; end > 0;) {
    let a = end - 1
    while (a > 0 && spot[scored[a - 1]!] === spot[scored[end - 1]!]) a--
    const rank = scored.length === 1 ? 1 : (a + end - 1) / (2 * (scored.length - 1))
    if (Math.round(9 * rank) !== 9) break
    for (let j = a; j < end; j++) {
      const i = scored[j]!
      if (skip?.[i] || MARKER.test(lines[i] ?? '') || SEPARATOR.test(norm(lines[i] ?? ''))) continue
      peaks.push(i)
    }
    end = a
  }
  return peaks
}

function coverHotPassages(
  window: Window,
  lines: readonly string[],
  width: readonly number[],
  table: readonly number[],
  peaks: readonly number[],
  previewChars: number,
): boolean {
  if (!peaks.some(i => window.why[i] === 'b' && (width[i] ?? 0) >= MIN_PEAK_WIDTH)) return false
  const ceiling = Math.min(2 * window.budget, Math.floor(previewChars / 6))
  let used = footprint(width, window.why)
  if (ceiling <= used) return false
  const added: number[] = []
  let last = window.last
  for (const i of peaks) {
    const unit = passage(table, ...neighborhood(lines, i))
    if (!unit.some(j => window.why[j] === 'b')) continue
    const cost = marginal(width, window.why, unit)
    if (used + cost > ceiling) {
      for (const j of added) window.why[j] = 'b'
      return false
    }
    if (window.why[i] === 'b') last = { item: i, chars: Math.max((width[i] ?? 0) + 1, cost) }
    for (const j of unit) {
      if (window.why[j] !== 'b') continue
      added.push(j)
      window.why[j] = j === i ? 'a' : tableStructure(table, j) ? 's' : 'c'
    }
    used += cost
  }
  window.used = used
  window.last = last
  window.budget = Math.max(window.budget, used)
  return true
}

/** Fold shown islands consisting solely of divider decorations back into surrounding gaps. */
export function foldDividers(window: Window, lines: readonly string[]): void {
  for (let i = 0; i < lines.length;) {
    if (!reasonShows(window.why[i]!)) {
      i++
      continue
    }
    let j = i
    let empty = true
    while (j < lines.length && reasonShows(window.why[j]!)) {
      if (empty && (window.why[j] === 's' || !DECORATION.test((lines[j] ?? '').trim()))) empty = false
      j++
    }
    if (empty) {
      window.why.fill('b', i, j)
      if (window.last !== undefined && window.last.item >= i && window.last.item < j) delete window.last
    }
    i = j
  }
}

/** Fill 1-line gaps or tiny 2-line gaps between shown lines (cheaper than emitting a gap marker). */
export function fillSmallGaps(width: readonly number[], why: (SpotlightReason | undefined)[]): void {
  const shows = (i: number): boolean => {
    const reason = why[i]
    return reason === undefined || reasonShows(reason)
  }
  const n = why.length
  for (let i = 1; i < n - 1; i++) {
    if (shows(i) || !shows(i - 1)) continue
    const seen = why[i] === 'r'
    let j = i
    while (j < n && j - i < 2 && !shows(j) && (why[j] === 'r') === seen) j++
    if (j >= n || !shows(j)) continue
    let chars = 0
    for (let g = i; g < j; g++) chars += (width[g] ?? 0) + 1
    if (j - i > 1 && chars > FRAME_MARKER * 2) continue
    for (let g = i; g < j; g++) why[g] = 'c'
  }
}

/** Keep enclosing Markdown / grep headings (`# dir/`, `## file.ts`) for every shown line. */
export function keepHeadings(lines: readonly string[], why: (SpotlightReason | undefined)[]): void {
  const shows = (i: number): boolean => {
    const reason = why[i]
    return reason === undefined || reasonShows(reason)
  }
  const open: { line: number; level: number }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const heading = HEADING.exec(line)
    if (heading !== null) {
      const level = heading[1]!.length
      while (open.length > 0 && open[open.length - 1]!.level >= level) open.pop()
    }
    if (shows(i) && line.trim() !== '') {
      for (const h of open) if (why[h.line] === 'b') why[h.line] = 's'
    }
    if (heading !== null) open.push({ line: i, level: heading[1]!.length })
  }
}

/** Keep `git log` commit headers + subject + `--stat` total for every shown commit line. */
export function keepCommitHeaders(lines: readonly string[], why: (SpotlightReason | undefined)[]): void {
  const shows = (i: number): boolean => {
    const reason = why[i]
    return reason === undefined || reasonShows(reason)
  }
  const open = (i: number): void => {
    if (why[i] === 'b' || why[i] === 'r') why[i] = 's'
  }
  let header = -1
  let pulled = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (COMMIT.test(line)) {
      header = i
      continue
    }
    if (header < 0 || header === pulled || line.trim() === '' || !shows(i)) continue
    let h = header
    for (; h === header || COMMIT_HEADER.test(lines[h] ?? ''); h++) open(h)
    while (h < lines.length && (lines[h] ?? '').trim() === '') h++
    if (h < lines.length && !COMMIT.test(lines[h] ?? '')) open(h)
    for (let end = h + 1; end < lines.length && !COMMIT.test(lines[end] ?? ''); end++) {
      if (!STAT_TOTAL.test(lines[end] ?? '')) continue
      open(end)
      break
    }
    pulled = header
  }
}

/** Normalize numbers to `N` to detect repetitive uniform log shapes. */
export function lineShape(line: string): string {
  return line.replaceAll(/\d+/g, 'N')
}

const UNIFORM_LINES = 50
const UNIFORM_SHARE = 0.95
const UNIFORM_SHAPES = 3
const UNIFORM_SHAPE_SHARE = 0.05

/** Detect output dominated (>= 95%) by 1-3 repeating line shapes (e.g. progress/batch logs). */
export function uniformShape(
  lines: readonly string[],
  skip: readonly boolean[],
): { readonly shapes: string[]; readonly differs: boolean[]; readonly edges: boolean[] } | undefined {
  const counted = (i: number): boolean => !skip[i] && (lines[i] ?? '').trim() !== '' && !MARKER.test(lines[i] ?? '')
  const count = new Map<string, number>()
  let open = 0
  for (let i = 0; i < lines.length; i++) {
    if (!counted(i)) continue
    open++
    const shape = lineShape(lines[i] ?? '')
    count.set(shape, (count.get(shape) ?? 0) + 1)
  }
  if (open < UNIFORM_LINES) return undefined
  const shapes: string[] = []
  let covered = 0
  for (const [shape, n] of [...count].sort((a, b) => b[1] - a[1])) {
    if (covered >= open * UNIFORM_SHARE || shapes.length === UNIFORM_SHAPES || n < open * UNIFORM_SHAPE_SHARE) break
    shapes.push(shape)
    covered += n
  }
  if (covered < open * UNIFORM_SHARE) return undefined
  const kept = new Set(shapes)
  const shaped = lines.map((l, i) => counted(i) && kept.has(lineShape(l)))
  const from = shaped.indexOf(true)
  const to = shaped.lastIndexOf(true)
  return {
    shapes,
    differs: lines.map((_, i) => counted(i) && !shaped[i] && i > from && i < to),
    edges: lines.map((_, i) => counted(i) && (i < from || i > to)),
  }
}

/** Unified diff detection (`git diff`, `.patch`). */
export function isDiff(lines: readonly string[]): boolean {
  return lines.some(l => /^@@ -\d/.test(l)) && lines.some(l => /^(?:diff --git |\+\+\+ |--- a\/)/.test(l))
}

/** ASCII picture / matrix detection (lines must stay whole or they become meaningless). */
export function isGrid(lines: readonly string[]): boolean {
  const rows = lines.filter(l => l.trim() !== '')
  if (rows.length < 10) return false
  const count = new Map<number, number>()
  for (const l of rows) count.set(l.length, (count.get(l.length) ?? 0) + 1)
  let mode = 0
  let best = 0
  for (const [len, n] of count) {
    const near = n + (count.get(len - 1) ?? 0) + (count.get(len + 1) ?? 0)
    if (near > best) {
      best = near
      mode = len
    }
  }
  if (best < rows.length * 0.6 || mode < 8) return false
  const chars = new Set<string>()
  for (const l of rows) {
    if (Math.abs(l.length - mode) <= 1) {
      for (const ch of l) if (ch !== ' ') chars.add(ch)
    }
  }
  return chars.size <= 16
}
