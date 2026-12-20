import { describe, expect, it, vi } from 'vitest'
import { formatShapedLines, registerSpotlightShaper, SpotlightTraceStore } from './spotlight-shaper.ts'
import type { NearTokenSpotlightClient } from './spotlight-client.ts'
import { heatRanks } from './spotlight/lines.ts'
import { shapeToolOutput } from './spotlight/engine.ts'
import { newShapeState } from './spotlight/state.ts'

describe('formatShapedLines', () => {
  it('collapses dropped spans into OMP range markers', () => {
    const out = formatShapedLines([
      { no: 1, score: 0.001, heat: 0, kept: false, why: 'b', text: 'noise 1' },
      { no: 2, score: 0.12, heat: 1, kept: true, why: 'a', text: 'important line' },
      { no: 3, score: 0.002, heat: 0.25, kept: false, why: 'b', text: 'noise 2' },
      { no: 4, score: 0.003, heat: 0.5, kept: false, why: 'b', text: 'noise 3' },
      { no: 5, score: 0.08, heat: 0.75, kept: true, why: 'a', text: 'another keep' },
    ])
    expect(out).toBe([
      '… [1-1]',
      'important line',
      '… [3-4]',
      'another keep',
    ].join('\n'))
  })
})

describe('heatRanks', () => {
  it('spreads heavy-tailed raw attention scores evenly across [0, 1] and preserves null for blanks', () => {
    const ranks = heatRanks([0.001, null, 0.002, 0.003, 0.28])
    expect(ranks).toEqual([0, null, 1 / 3, 2 / 3, 1])
  })
})

describe('shapeToolOutput (OMP pipeline)', () => {
  it('cuts heavy-tailed long output to budget while keeping head, tail, and highest-ranked peaks', async () => {
    // 140 lines (~9.8k chars), heavy-tailed scores all well below 0.55 (the old broken cutoff!)
    const rawLines = Array.from({ length: 140 }, (_, i) => {
      if (i === 70) return 'ERROR: error_mask.go:42 ApplyErrorMask failed to compile regex pattern'
      return `log-entry-${String(i + 1).padStart(3, '0')}: ordinary background trace payload line with padding chars ${'x'.repeat(30)}`
    })
    const text = rawLines.join('\n')
    const scores = rawLines.map((_, i) => (i === 70 ? 0.11 : 0.001 + (i % 5) * 0.0001))

    const outcome = await shapeToolOutput({
      tool: 'bash',
      text,
      command: 'cat server.log',
      budgetChars: 1_800,
      minCharsOverride: 0,
      ctx: {
        task: 'Investigate error_mask failure',
        said: 'Let me inspect server.log',
        intent: 'find ApplyErrorMask failure',
        commands: [],
        source: 'cat server.log',
      },
      state: newShapeState(),
      saveSpill: async () => '/tmp/spill/bash.txt',
      scoreLines: async () => ({ scores, latencyMs: 120, model: 'Whiskers', group: '[Spotlight] Whiskers' }),
    })

    expect(outcome.changed).toBe(true)
    expect(outcome.steps).toContain('window')
    expect(outcome.savedTokens).toBeGreaterThan(100)
    expect(outcome.text).toContain('ApplyErrorMask')
    expect(outcome.text).toContain('[cut: /tmp/spill/bash.txt]')
    expect(outcome.lines[70]?.kept).toBe(true)
    expect(outcome.lines[70]?.heat).toBe(1)
    expect(outcome.keptLines).toBeLessThan(outcome.totalLines)
  })

  it('extracts test failures without needing Spotlight scores', async () => {
    const rawLines: string[] = []
    for (let i = 0; i < 60; i++) rawLines.push(` ✓ tests/unit/case_${String(i)}.spec.ts (12ms)`)
    rawLines.push('FAIL tests/unit/error_mask.spec.ts')
    rawLines.push('AssertionError: expected "masked" to equal "clean"')
    rawLines.push('    at src/error_mask.ts:42:10')
    rawLines.push('Test Files  1 failed | 60 passed (61)')
    const scoreLines = vi.fn(async () => ({ scores: null, latencyMs: 0 }))

    const outcome = await shapeToolOutput({
      tool: 'bash',
      text: rawLines.join('\n'),
      command: 'bun run test',
      budgetChars: 3_000,
      minCharsOverride: 0,
      ctx: { task: 'run tests', said: '', intent: '', commands: [], source: 'bun run test' },
      state: newShapeState(),
      scoreLines,
    })

    expect(outcome.changed).toBe(true)
    expect(outcome.steps).toContain('tests')
    expect(outcome.text).toContain('AssertionError')
    expect(outcome.text).toContain('Test Files  1 failed')
    expect(scoreLines).not.toHaveBeenCalled()
  })
})

describe('SpotlightTraceStore', () => {
  it('stores chronologically (newest last), filters by sessionId, and bumps version', () => {
    const store = new SpotlightTraceStore()
    expect(store.version).toBe(0)
    store.set({
      callId: 'call-1',
      sessionId: 's1',
      createdAt: 100,
      toolName: 'bash',
      summary: 'rg foo',
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      steps: ['window'],
      inChars: 5000,
      outChars: 1800,
      inTokens: 1200,
      outTokens: 450,
      savedTokens: 750,
      latencyMs: 320,
      totalLines: 2,
      keptLines: 1,
      lines: [
        { no: 1, score: 0.001, heat: 0, kept: false, why: 'b', text: 'a' },
        { no: 2, score: 0.14, heat: 1, kept: true, why: 'a', text: 'b' },
      ],
    })
    store.set({
      callId: 'call-2',
      sessionId: 's2',
      createdAt: 200,
      toolName: 'read',
      summary: 'AGENTS.md',
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      steps: ['seen'],
      inChars: 4000,
      outChars: 2000,
      inTokens: 900,
      outTokens: 450,
      savedTokens: 450,
      latencyMs: 280,
      totalLines: 1,
      keptLines: 1,
      lines: [{ no: 1, score: 0.09, heat: 1, kept: true, why: 's', text: 'x' }],
    })
    expect(store.version).toBe(2)
    expect(store.get('call-1')?.keptLines).toBe(1)
    expect(store.recent(5).map(t => t.callId)).toEqual(['call-1', 'call-2'])
    expect(store.recent(5, 's1').map(t => t.callId)).toEqual(['call-1'])
  })

  it('pre-folds Level-1 summaries, caps long preview lines, isolates session versions, and supports incremental afterSeq', () => {
    const store = new SpotlightTraceStore()
    const longLine = 'x'.repeat(800)
    store.set({
      callId: 'c1',
      sessionId: 's1',
      createdAt: 100,
      toolName: 'spotlight',
      summary: 'big.md',
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      steps: ['lines'],
      inChars: 2000,
      outChars: 800,
      inTokens: 500,
      outTokens: 200,
      savedTokens: 300,
      latencyMs: 120,
      totalLines: 4,
      keptLines: 1,
      lines: [
        { no: 1, score: 0.01, heat: 0.1, kept: false, why: 'b', text: 'drop-1' },
        { no: 2, score: 0.02, heat: 0.2, kept: false, why: 'b', text: 'drop-2' },
        { no: 3, score: 0.9, heat: 1.0, kept: true, why: 'a', text: longLine },
        { no: 4, score: 0.01, heat: 0.0, kept: false, why: 'b', text: 'drop-3' },
      ],
    })
    const s1Ver = store.versionFor('s1')
    expect(s1Ver).toBe(1)

    // Calling recordSeen once traces exist must not bump version.
    store.recordSeen('spotlight')
    expect(store.versionFor('s1')).toBe(s1Ver)

    // Adding a trace in another session must not bump s1's version.
    store.set({
      callId: 'c2',
      sessionId: 's2',
      createdAt: 200,
      toolName: 'spotlight',
      summary: 'other.md',
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      steps: ['lines'],
      inChars: 100,
      outChars: 50,
      inTokens: 25,
      outTokens: 12,
      savedTokens: 13,
      latencyMs: 80,
      totalLines: 1,
      keptLines: 1,
      lines: [{ no: 1, score: 0.5, heat: 1, kept: true, why: 'a', text: 'hello' }],
    })
    expect(store.versionFor('s1')).toBe(s1Ver)
    expect(store.versionFor('s2')).toBeGreaterThan(s1Ver)

    // Pre-folded summary omits dropped text and caps long preview lines, while get() keeps full text.
    const fullSnap = store.recentSummaries(10, 's1')
    expect(fullSnap.incremental).toBe(false)
    expect(fullSnap.traces).toHaveLength(1)
    const sum = fullSnap.traces[0]!
    expect(sum.rows).toEqual([
      { kind: 'fold', count: 2, fromNo: 1, toNo: 2 },
      {
        kind: 'line',
        line: expect.objectContaining({
          no: 3,
          kept: true,
          text: `${'x'.repeat(360)} … [+440]`,
        }),
      },
      { kind: 'fold', count: 1, fromNo: 4, toNo: 4 },
    ])
    expect(store.get('c1')?.lines[2]?.text).toBe(longLine)

    // Incremental fetch with afterSeq returns only newer entries; stale/future afterSeq falls back to full snapshot.
    const incNone = store.recentSummaries(10, undefined, sum.seq)
    expect(incNone.incremental).toBe(true)
    expect(incNone.traces.map(t => t.callId)).toEqual(['c2'])

    const resetSnap = store.recentSummaries(10, undefined, 999)
    expect(resetSnap.incremental).toBe(false)
    expect(resetSnap.traces.map(t => t.callId)).toEqual(['c1', 'c2'])
  })
})

describe('registerSpotlightShaper', () => {
  it('registers with { global: true }, skips PTC sub-calls, and passes full CallContext on root calls', async () => {
    const score = vi.fn().mockImplementation(async (req: { items: readonly string[] }) => ({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      scores: req.items.map((_, i) => (i === 50 ? 0.25 : 0.001)),
      inputTokens: 500,
      latencyMs: 95,
    }))
    let handler: ((exec: unknown, result: unknown, next: () => Promise<unknown>) => Promise<unknown>) | undefined
    let registeredOpts: unknown
    const ctx = {
      on(_event: string, cb: typeof handler, opts?: unknown) {
        handler = cb
        registeredOpts = opts
        return () => {}
      },
      get: () => undefined,
      logger: { warn: vi.fn() },
    }
    const traces = new SpotlightTraceStore()
    registerSpotlightShaper(ctx as never, {
      settings: () => ({
        enabled: true,
        showVisualization: true,
        model: 'Whiskers',
        group: '',
        thinking: 'med',
        budgetChars: 1_500,
        minChars: 0,
        timeoutMs: 5000,
      }),
      client: { score } as unknown as NearTokenSpotlightClient,
      traces,
    })

    expect(registeredOpts).toEqual({ global: true })
    const subDecision = { kind: 'accept', content: [{ type: 'text', text: 'a\nb\nc\nd\ne\nf' }] }
    const subOut = await handler?.(
      { callId: 'sub-1', name: 'bash', arguments: { command: 'ls' }, parent: { token: Symbol('p') } },
      { isError: false, content: subDecision.content },
      async () => subDecision,
    )
    expect(subOut).toBe(subDecision)
    expect(score).not.toHaveBeenCalled()

    // Root call with rich session messages -> extracts task, said, intent, commands.
    const bigLines = Array.from({ length: 120 }, (_, i) => `row-${String(i)}: sample output payload ${'z'.repeat(40)}`)
    const rootDecision = { kind: 'accept', content: [{ type: 'text', text: bigLines.join('\n') }] }
    const rootOut = await handler?.(
      {
        callId: 'root-2',
        name: 'bash',
        arguments: { command: 'git log -n 50', description: 'inspect recent commits' },
        agent: {
          session: {
            header: { id: 'sess-1' },
            deriveMessages: () => [
              { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix spotlight implementation' }] },
              {
                role: 'assistant',
                content: [
                  { type: 'text', text: 'Checking git history now.' },
                  { type: 'tool-call', id: 'prev-1', name: 'bash', arguments: JSON.stringify({ command: 'git status' }) },
                  { type: 'tool-call', id: 'root-2', name: 'bash', arguments: JSON.stringify({ command: 'git log -n 50' }) },
                ],
              },
            ],
          },
        },
      },
      { isError: false, content: rootDecision.content },
      async () => rootDecision,
    ) as { kind: string; content?: { type: string; text: string }[] }

    expect(score).toHaveBeenCalledTimes(1)
    const callArg = score.mock.calls[0]![0] as { state: Record<string, unknown>; source: string; sessionId: string }
    expect(callArg.sessionId).toBe('sess-1')
    expect(callArg.source).toBe('git log -n 50')
    expect(callArg.state).toEqual({
      task: 'Fix spotlight implementation',
      said: 'Checking git history now.',
      intent: 'inspect recent commits',
      commands: ['git status'],
    })
    expect(rootOut.content?.[0]?.text.length).toBeLessThan(bigLines.join('\n').length)
    expect(traces.get('root-2')?.steps).toContain('window')
  })
})
