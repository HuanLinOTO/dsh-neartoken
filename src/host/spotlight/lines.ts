/**
 * Line primitives, percentile heat ranking, and scorable-line alignment
 * ported from OMP's `spotlight/shape/lines.ts`, `shape/run.ts`, and
 * `tools/details/spotlight.ts`.
 *
 * @module
 */

/** A line emitted by earlier shaping (fold, gap, seen, cut note): never hidden or re-collapsed. */
export const MARKER = /^\s*(?:↺ :\d+-\d+\b|… \[|…\[|\[(?:display only|exit code|outline|cut|uniform)|\(\d+ rows\))/

/** Minimum normalized length for a line to count as an already-seen witness. */
export const WITNESS_CHARS = 12

/** Minimum normalized length for a hidden line to trigger re-ask detection. */
export const AGAIN_CHARS = 24

/** Strip `N:` / `cat -n` / `path:N:` prefixes and trim whitespace for line identity comparison. */
export function norm(line: string): string {
  return line.replace(/^(?:[\w./-]+:)?\s*\d+[\t:|-]\s?/, '').trim()
}

/** Key of normalized line `next` immediately following `prev` in one text. */
export function pairKey(prev: string, next: string): string {
  return `${prev}\n${next}`
}

/** Generic intent stop-words that do not identify specific output lines. */
const STOP = new Set(
  'find check read inspect whether where what which with from that this into have does show lines line file files code output the and for are see used uses use need needs most least recent latest first last many much each every about some other only when been will would could should there their them they than then also just like more less decide decides contain contains name names cover covers mention mentions touch touches happen happens cause causes make makes work works mean means added adding exact exactly introduced introduce count counts number'.split(' '),
)

/**
 * Lowercase words (`[a-z_][a-z0-9_]{3,}` excluding stop-words) plus compound
 * tokens (`gen:rpc`, `index.ts`, `shard-3`) of length >= 4.
 */
export function words(text: string): Set<string> {
  const out = new Set<string>()
  const lower = text.toLowerCase()
  for (const w of lower.match(/[a-z_][a-z0-9_]{3,}/g) ?? []) {
    if (!STOP.has(w)) out.add(w)
  }
  for (const w of lower.match(/[a-z0-9_]+(?:[:./-][a-z0-9_]+)+/g) ?? []) {
    if (w.length >= 4) out.add(w)
  }
  return out
}

/** Code identifiers (`[A-Za-z_$][\w$]*`) used for conversation-named body matching. */
export function identifiers(text: string): string[] {
  return text.match(/[A-Za-z_$][\w$]*/g) ?? []
}

/** Leading whitespace of the first non-blank line in `lines[from..to)`. */
export function indentOfFirst(lines: readonly string[], from = 0, to = lines.length): string {
  for (let i = from; i < to; i++) {
    const line = lines[i]
    if (line !== undefined && line.trim() !== '') {
      return /^\s*/.exec(line)?.[0] ?? ''
    }
  }
  return ''
}

/**
 * Filter blank lines before sending items to `/v1/spotlight`, then align the
 * returned score array back onto the original lines (`null` for blank lines).
 */
export function scorableLines(lines: readonly string[]): {
  readonly items: string[]
  align(scores: readonly number[]): (number | null)[]
} {
  const items = lines.filter(line => /\S/.test(line))
  return {
    items,
    align(scores: readonly number[]): (number | null)[] {
      if (items.length === lines.length) return [...scores]
      let i = 0
      return lines.map(line => (/\S/.test(line) ? (scores[i++] ?? 0) : null))
    },
  }
}

/**
 * Percentile rank of each scored line in `[0, 1]` (0 coldest, 1 hottest; ties
 * share their mean rank; lone scored line ranks 1; unscored lines are `null`).
 *
 * Spotlight outputs heavy-tailed attention mass (a couple of lines take most
 * weight), so raw scores crush almost every line near 0; percentile ranks
 * restore readable contrast for both selection and UI heatmaps.
 */
export function heatRanks(scores: readonly (number | null)[]): (number | null)[] {
  const order: { score: number; line: number }[] = []
  for (let line = 0; line < scores.length; line++) {
    const score = scores[line]
    if (score !== null && score !== undefined && Number.isFinite(score)) {
      order.push({ score, line })
    }
  }
  order.sort((a, b) => a.score - b.score)
  const ranks = Array.from<number | null>({ length: scores.length }).fill(null)
  for (let i = 0; i < order.length;) {
    let j = i
    while (j + 1 < order.length && order[j + 1]!.score === order[i]!.score) j++
    const rank = order.length > 1 ? (i + j) / 2 / (order.length - 1) : 1
    for (let k = i; k <= j; k++) ranks[order[k]!.line] = rank
    i = j + 1
  }
  return ranks
}

/**
 * Each span's hottest line score as a share of the best span (`[0, 1]`);
 * all `0` when no line was scored.
 */
export function spanShares(
  scores: readonly (number | null)[],
  spans: readonly { readonly from: number; readonly to: number }[],
): number[] {
  const best = spans.map((span) => {
    let top = 0
    for (let i = span.from; i <= span.to; i++) {
      const value = scores[i] ?? 0
      if (value > top) top = value
    }
    return top
  })
  const max = best.reduce((a, b) => Math.max(a, b), 0)
  return best.map(m => (max > 0 ? m / max : 0))
}

/** Lightweight token count estimator (handles both ASCII code and CJK text). */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  let nonAscii = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) nonAscii++
  }
  const ascii = text.length - nonAscii
  return Math.ceil(ascii / 3.8 + nonAscii / 1.5)
}

/** Count newline characters without allocating a split array. */
export function countNewlines(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++
  }
  return count
}
