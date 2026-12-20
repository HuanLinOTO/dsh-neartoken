/**
 * Shell command and file-type classifiers ported from OMP `spotlight/shape/command.ts`,
 * extended with Windows PowerShell / dotnet / DSH tool conventions.
 *
 * @module
 */

/** Source-code extensions eligible for indentation outlining and source-read budgets. */
export const SOURCE_PATH =
  /\.(?:pyi?|js|jsx|ts|tsx|mts|cts|mjs|cjs|rs|go|java|kt|c|cc|cpp|h|hpp|cu|cuh|m|mm|cs|rb|php|scala|swift|lua|luau|vue|svelte|qml|css|scss|sh|bash|zsh|fish|ps1|cmake)$/i

/** Documentation extensions eligible for Markdown section folding. */
export const DOC_FILE = /(?:^|[/\\])[\w.-]+\.(?:md|mdx|rst|txt)$/i

/** Markdown extensions. */
export const MARKDOWN_FILE = /\.(?:md|mdx)$/i

/** Project/skill instruction Markdown files kept whole on first read, seen-collapsed on repeat. */
export const INSTRUCTION_DOC = /(?:^|[/\\])(?:AGENTS|CLAUDE|GEMINI|SKILL|CONTRIBUTING)\.md$/i

/** File-printing shell segments (`cat`, `sed -n`, `head`, `tail`, `Get-Content`, …). */
const READ_SEGMENT = /^(?:cat|sed\s+-n|head|tail|nl|less|more|bat|Get-Content|gc|type)\b(?!\s*(?:>|<<))/i

/** Interpreter / heredoc commands whose output the agent scripted itself. */
const PROGRAM = /<<-?\s*['"]?\w+|(?:^|[;&|\n]\s*)(?:python3?|node|bun\s+-e|perl|Rscript|ruby|julia)\b/i

/** Non-interactive coding-agent commands whose report should stay whole up to EXEMPT_MAX. */
const AGENT_SEGMENT =
  /^(?:\w+=\S*\s+)*(?:(?:omp|claude)\b[^|]*\s(?:-p|--print)\b|codex\s+exec\b)/i

/** Test / lint / typecheck runner segments. */
const TEST_SEGMENT =
  /^(?:\w+=\S*\s+)*(?:(?:npx|bunx|pnpm(?:\s+exec)?|yarn|uv\s+run(?:\s+--?[\w-]+(?:[=\s][\w.@/-]+)?)*|poetry\s+run|python3?\s+-m|(?:\S*[/\\])?\.bin[/\\]|\S*[/\\]bin[/\\])\s*)*(?:pytest|py\.test|vitest|jest|mocha|tox|nox|eslint|ruff|mypy|tsc|biome|playwright\s+test|python3?\s+\S*runtests\.py|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|typecheck|typescript|test[:-][\w:-]+)|cargo\s+(?:test|clippy)|go\s+test|dotnet\s+test|make\s+(?:test|lint|check))\b/i

/** Segments printing source/docs/diffs (should not be misclassified as test logs). */
const PRINT_SEGMENT = /^(?:cat|nl|sed\s+-n|head|tail|grep|rg|git\s+(?:diff|show)|python3?\s+-\s*<<|python3?\s+-c|Get-Content|Select-String)\b/i

/** Search / listing shell segments. */
const SEARCH_SEGMENT = /^(?:\w+=\S*\s+)*(?:rg|e?grep|fgrep|ag|git\s+grep|fd|find|Select-String|Get-ChildItem|gci|dir)\b/i

/** Split shell command on `;`, `&&`, `||`, and newlines outside quotes. */
export function segments(command: string): string[] {
  const out: string[] = []
  let quote = ''
  let start = 0
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!
    if (quote !== '') {
      if (ch === quote) quote = ''
      else if (ch === '\\' && quote === '"') i++
      continue
    }
    if (ch === "'" || ch === '"') quote = ch
    else if (ch === '\\') i++
    else if (ch === ';' || ch === '\n' || ((ch === '&' || ch === '|') && command[i + 1] === ch)) {
      out.push(command.slice(start, i).trim())
      if (ch === '&' || ch === '|') i++
      start = i + 1
    }
  }
  out.push(command.slice(start).trim())
  return out
}

export function printsFiles(command: string): boolean {
  return segments(command).some(seg => READ_SEGMENT.test(seg))
}

export function namesSource(command: string): boolean {
  return command.split(/[\s;|&<>()'"`=]+/).some(token => SOURCE_PATH.test(token))
}

export function isTestRun(command: string): boolean {
  const segs = segments(command)
    .map(seg => seg.replace(/^(?:cd|Set-Location)\s+\S+\s*$/i, ''))
    .filter(Boolean)
  if (!segs.some(seg => TEST_SEGMENT.test(seg))) return false
  return !segs.some(
    seg => PRINT_SEGMENT.test(seg)
      && !/\.(?:log|txt|out)\b/i.test(seg)
      && !/^(?:head|tail)\s+-n?\s*\d+\s*$/i.test(seg),
  )
}

export function runsProgram(command: string): boolean {
  return PROGRAM.test(command)
}

export function runsAgent(command: string): boolean {
  return segments(command).some(seg => AGENT_SEGMENT.test(seg))
}

export function isSearch(command: string): boolean {
  const segs = segments(command)
    .map(seg => seg.replace(/^(?:cd|Set-Location)\s+\S+\s*$/i, ''))
    .filter(Boolean)
  return segs.length > 0 && segs.every(seg => SEARCH_SEGMENT.test(seg))
}
