import { describe, expect, it, vi } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  parsePipedLines,
  registerSpotlightTool,
  SPOTLIGHT_PTC_GUIDANCE,
  SPOTLIGHT_TOOL_GUIDANCE,
  type SpotlightToolValue,
} from './spotlight-tool.ts'
import { SpotlightTraceStore } from './spotlight-shaper.ts'
import type { NearTokenSpotlightClient } from './spotlight-client.ts'

function mountSpotlightTool(opts: {
  fileText?: string
  scoreImpl?: ReturnType<typeof vi.fn>
}) {
  let registered: ToolDefinition | undefined
  const traces = new SpotlightTraceStore()
  const score = opts.scoreImpl ?? vi.fn().mockImplementation(async (req: { items: readonly string[] }) => ({
    model: 'Whiskers',
    group: '[Spotlight] Whiskers',
    scores: req.items.map((_, i) => (i === 55 ? 0.24 : 0.001)),
    inputTokens: 420,
    costUsd: '0.00012',
    latencyMs: 88,
  }))
  const fsMock = {
    resolve: vi.fn(async (p: string) => ({ displayPath: p, hostPath: p })),
    stat: vi.fn(async () => ({ type: 'file', size: Buffer.byteLength(opts.fileText ?? '', 'utf8'), version: 'v1' })),
    readText: vi.fn(async () => opts.fileText ?? ''),
  }
  const ctx = {
    tools: {
      register(def: ToolDefinition) {
        registered = def
        return () => {}
      },
    },
    get(name: string) {
      if (name === 'fs') return fsMock
      return undefined
    },
    emit: vi.fn(),
    logger: { warn: vi.fn() },
  }

  registerSpotlightTool(ctx as never, {
    settings: () => ({
      enabled: true,
      showVisualization: true,
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      budgetChars: 1_400,
      minChars: 0,
      timeoutMs: 8_000,
    }),
    client: { score } as unknown as NearTokenSpotlightClient,
    traces,
  })

  return { tool: registered!, traces, score, fsMock }
}

describe('registerSpotlightTool', () => {
  it('registers spotlight tool with system-prompt guidance', () => {
    const { tool } = mountSpotlightTool({})
    expect(tool.name).toBe('spotlight')
    expect(tool.guidance?.section).toBe('tool:spotlight')
    expect(tool.guidance?.order).toBe('TOOL_READ')
    expect(tool.guidance?.text).toBe(SPOTLIGHT_TOOL_GUIDANCE)
    expect(tool.isConcurrencySafe?.({ query: 'x', file_path: 'a.ts' })).toBe(true)
  })

  it('scans a large file with explicit query, preserves 1-based line numbers, and records a sidebar trace', async () => {
    const lines = Array.from({ length: 120 }, (_, i) => {
      if (i === 55) return 'func ApplyErrorMask(raw string) string { return compileRegexRules(raw) }'
      return `// background filler line ${String(i + 1)} ${'x'.repeat(45)}`
    })
    const { tool, traces, score } = mountSpotlightTool({ fileText: lines.join('\n') })

    const value = await tool.execute(
      {
        file_path: 'setting/operation_setting/error_mask.go',
        query: 'Where does ApplyErrorMask compile regex rules?',
      },
      {
        callId: 'spot-1',
        name: 'spotlight',
        arguments: {},
        signal: new AbortController().signal,
        agent: {
          session: {
            header: { id: 'sess-a' },
            deriveMessages: () => [
              { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Find error masking code' }] },
              {
                role: 'assistant',
                content: [
                  { type: 'reasoning', text: 'error_mask.go is huge; let me spotlight ApplyErrorMask.' },
                  { type: 'tool-call', id: 'spot-1', name: 'spotlight', arguments: '{}' },
                ],
              },
            ],
          },
        },
      } as never,
    ) as SpotlightToolValue

    expect(score).toHaveBeenCalledTimes(1)
    const callReq = score.mock.calls[0]![0] as { state: Record<string, unknown>; source: string; sessionId: string }
    expect(callReq.sessionId).toBe('sess-a')
    expect(callReq.source).toBe('read setting/operation_setting/error_mask.go')
    expect(callReq.state).toEqual({
      task: 'Find error masking code',
      said: 'error_mask.go is huge; let me spotlight ApplyErrorMask.',
      intent: 'Where does ApplyErrorMask compile regex rules?',
      commands: [],
    })

    expect(value.totalLines).toBe(120)
    expect(value.keptLines).toBeLessThan(120)
    expect(value.excerpt).toContain('56: func ApplyErrorMask')
    expect(value.excerpt).toContain('… [')

    const rendered = tool.output.render({}, value as never)
    expect(rendered[0]?.type === 'text' ? rendered[0].text : '').toContain('<spotlight source="setting/operation_setting/error_mask.go"')

    const trace = traces.get('spot-1')
    expect(trace).toBeDefined()
    expect(trace?.toolName).toBe('spotlight')
    expect(trace?.lines[55]?.kept).toBe(true)
    expect(trace?.lines[55]?.heat).toBe(1)
    expect(trace?.savedTokens).toBeGreaterThan(0)
  })

  it('supports inline text mode and falls back cleanly when Spotlight errors', async () => {
    const failingScore = vi.fn().mockRejectedValueOnce(new Error('timeout'))
    const { tool, traces } = mountSpotlightTool({ scoreImpl: failingScore })
    const rawLines = Array.from({ length: 90 }, (_, i) => (
      i === 40
        ? 'panic: RetryAfterParser failed on invalid header'
        : `routine worker heartbeat line ${String(i + 1)} ${'y'.repeat(40)}`
    ))

    const value = await tool.execute(
      { text: rawLines.join('\n'), query: 'find RetryAfterParser panic' },
      { callId: 'spot-2', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never,
    ) as SpotlightToolValue

    expect(value.excerpt).toContain('41: panic: RetryAfterParser')
    expect(value.keptLines).toBeLessThan(90)
    expect(traces.get('spot-2')?.keptLines).toBe(value.keptLines)
  })

  it('rejects invalid argument combinations', async () => {
    const { tool } = mountSpotlightTool({})
    const exec = { callId: 'spot-3', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never
    await expect(tool.execute({ query: '   ', text: 'abc' }, exec)).rejects.toThrow('query must be a non-empty string')
    await expect(tool.execute({ query: 'find x' }, exec)).rejects.toThrow('provide exactly one of `file_path` or `text`')
    await expect(tool.execute({ query: 'find x', file_path: 'a.ts', text: 'abc' }, exec)).rejects.toThrow('provide exactly one of `file_path` or `text`')
  })

  it('preserves long Markdown paragraphs verbatim while capping ultra-long minified lines and strictly enforcing budget', async () => {
    const longProse = `- Topology: direct.neartoken.cc CNAME -> huanlin.nekomoe.cc -> 34.92.217.20:443 ${'config-detail '.repeat(80)}END_MARKER`
    expect(longProse.length).toBeGreaterThan(1_000)
    expect(longProse.length).toBeLessThan(2_000)

    const minifiedLine = `const blob = "${'z'.repeat(3_200)}";`
    const lines = Array.from({ length: 240 }, (_, i) => {
      if (i % 15 === 0) return `## Section ${String(i / 15 + 1)}`
      if (i === 104) return longProse
      if (i === 106) return minifiedLine
      return `- filler bullet line ${String(i + 1)} ${'padding '.repeat(25)}`
    })

    const score = vi.fn().mockImplementation(async (req: { items: readonly string[] }) => ({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      scores: req.items.map((_, i) => (i === 104 ? 0.99 : i === 106 ? 0.95 : 0.01)),
      inputTokens: 900,
      costUsd: '0.0002',
      latencyMs: 64,
    }))
    const { tool, traces } = mountSpotlightTool({ fileText: lines.join('\n'), scoreImpl: score })

    const value = await tool.execute(
      {
        file_path: 'AGENTS.md',
        query: 'direct.neartoken.cc topology',
        budget: 15_000, // should be clamped to MAX_TOOL_ARG_BUDGET_CHARS (6000)
      },
      { callId: 'spot-4', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never,
    ) as SpotlightToolValue

    // 1. Long Markdown paragraph (~1.2k chars) is kept verbatim without truncation
    expect(value.excerpt).toContain('105: - Topology: direct.neartoken.cc')
    expect(value.excerpt).toContain('END_MARKER')
    expect(value.excerpt).not.toContain('105: - Topology: direct.neartoken.cc CNAME -> huanlin.nekomoe.cc -> 34.92.217.20:443 config-detail config-detail config-detail …[+')

    // 2. Ultra-long (> 2400 chars) minified line is still safely capped
    if (value.excerpt.includes('107: const blob')) {
      expect(value.excerpt).toContain('…[+1,216 chars]')
    }

    // 3. Model-requested budget is clamped to 6000 and actual excerpt stays strictly <= 6000
    expect(traces.get('spot-4')?.budgetChars).toBe(6_000)
    expect(value.excerpt.length).toBeLessThanOrEqual(6_000)

    // 4. Tighter budget (2500) is also strictly respected even with many headings
    const tight = await tool.execute(
      { file_path: 'AGENTS.md', query: 'direct.neartoken.cc topology', budget: 2_500 },
      { callId: 'spot-5', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never,
    ) as SpotlightToolValue
    expect(tight.excerpt).toContain('END_MARKER')
    expect(tight.excerpt.length).toBeLessThanOrEqual(2_500)
  })

  it('trusts Whiskers raw scores without lexical +30 hijacking, length punishment, or noise padding', async () => {
    const targetCacheLine = `- Cloudflare caches /static/* with respect_origin TTL ${'cache-rule '.repeat(75)}CACHE_END`
    const targetNginxLine = `- Config: /etc/nginx/sites-available/direct.conf proxy_buffering off ${'nginx-detail '.repeat(50)}NGINX_END`
    const unrelatedWebSocketLine = '- Responses WebSocket session locks to first channel (unrelated routing rule)'
    const lines = Array.from({ length: 260 }, (_, i) => {
      if (i === 70) return '## Deployment'
      if (i === 83) return targetCacheLine
      if (i === 100) return '### Long-connection endpoint'
      if (i === 109) return targetNginxLine
      if (i === 234) return unrelatedWebSocketLine
      return `- short junk ${String(i + 1)}`
    })

    const score = vi.fn().mockImplementation(async (req: { items: readonly string[] }) => ({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      scores: req.items.map((_, i) => (
        i === 83 ? 1.0
          : i === 109 ? 0.62
            : i === 234 ? 0.02
              : 0.05
      )),
      inputTokens: 900,
      costUsd: '0.0002',
      latencyMs: 55,
    }))
    const { tool } = mountSpotlightTool({ fileText: lines.join('\n'), scoreImpl: score })

    const value = await tool.execute(
      {
        file_path: 'AGENTS.md',
        query: 'direct.neartoken.cc 长连接端点 nginx WebSocket Cloudflare 缓存 /static/*',
        budget: 6_000,
      },
      { callId: 'spot-6', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never,
    ) as SpotlightToolValue

    // Both high-score long paragraphs are kept verbatim with their headings
    expect(value.excerpt).toContain('84: - Cloudflare caches /static/*')
    expect(value.excerpt).toContain('CACHE_END')
    expect(value.excerpt).toContain('110: - Config: /etc/nginx/sites-available/direct.conf')
    expect(value.excerpt).toContain('NGINX_END')
    expect(value.excerpt).toContain('71: ## Deployment')
    expect(value.excerpt).toContain('101: ### Long-connection endpoint')

    // Unrelated rare-word line (WebSocket, score 0.02) must NOT hijack the excerpt
    expect(value.excerpt).not.toContain('Responses WebSocket session')

    // Noise floor stops stuffing 0.05-score junk to fill the 6,000-char budget
    expect(value.excerpt.length).toBeLessThan(2_600)
  })

  it('registers pure-pipe spotlight (text + query only, no file_path) when PTC run_code is active and preserves pre-numbered lines', async () => {
    let registered: ToolDefinition | undefined
    const traces = new SpotlightTraceStore()
    const score = vi.fn().mockImplementation(async (req: { items: readonly string[] }) => ({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      scores: req.items.map(line => (line.includes('direct.conf') ? 1.0 : 0.02)),
      inputTokens: 300,
      costUsd: '0.0001',
      latencyMs: 42,
    }))

    const ctx = {
      tools: {
        get: (name: string) => (name === 'run_code' ? { name: 'run_code' } : undefined),
        register(def: ToolDefinition) {
          registered = def
          return () => {}
        },
      },
      get: () => undefined,
      emit: vi.fn(),
      logger: { warn: vi.fn() },
    }

    registerSpotlightTool(ctx as never, {
      settings: () => ({
        enabled: true,
        showVisualization: true,
        model: 'Whiskers',
        group: '[Spotlight] Whiskers',
        thinking: 'med',
        budgetChars: 3_000,
        minChars: 0,
        timeoutMs: 8_000,
      }),
      client: { score } as unknown as NearTokenSpotlightClient,
      traces,
    })

    const ptcProps = (registered?.parameters as { properties?: Record<string, unknown>; required?: string[] } | undefined)?.properties
    const ptcReq = (registered?.parameters as { required?: string[] } | undefined)?.required
    expect(registered).toBeDefined()
    expect(registered?.guidance?.text).toBe(SPOTLIGHT_PTC_GUIDANCE)
    expect(ptcProps).toHaveProperty('text')
    expect(ptcProps).toHaveProperty('query')
    expect(ptcProps).not.toHaveProperty('file_path')
    expect(ptcProps).not.toHaveProperty('offset')
    expect(ptcProps).not.toHaveProperty('limit')
    expect(ptcReq).toEqual(expect.arrayContaining(['text', 'query']))

    // Pipe pre-numbered lines as produced by `tools.read` (`101: ...` .. `160: ...`)
    const piped = Array.from({ length: 60 }, (_, idx) => {
      const no = 101 + idx
      if (no === 110) return `${String(no)}: - Config: /etc/nginx/sites-available/direct.conf ${'proxy_buffering off; '.repeat(35)}TAIL`
      return `${String(no)}: - unrelated line ${String(no)} ${'filler '.repeat(12)}`
    }).join('\n')

    const parsed = parsePipedLines(piped.split('\n'))
    expect(parsed.hadLineNumbers).toBe(true)
    expect(parsed.firstLine).toBe(101)
    expect(parsed.lines[9]).toMatch(/^- Config: \/etc\/nginx/)

    const value = await registered!.execute(
      { text: piped, query: 'nginx direct.conf config', source: 'AGENTS.md' },
      { callId: 'spot-ptc-1', name: 'spotlight', arguments: {}, signal: new AbortController().signal } as never,
    ) as SpotlightToolValue

    // Original file line number 110 is preserved without double-numbering (`1: 110:`)
    expect(value.firstLine).toBe(101)
    expect(value.excerpt).toContain('110: - Config: /etc/nginx/sites-available/direct.conf')
    expect(value.excerpt).toContain('TAIL')
    expect(value.excerpt).not.toContain('10: 110:')
    expect(traces.get('spot-ptc-1')?.lines[9]?.no).toBe(110)
    expect(traces.get('spot-ptc-1')?.summary).toBe('AGENTS.md — nginx direct.conf config')
  })

  it('shadows global Native spotlight with PTC pipe variant per-agent on agent/created and cleans up on dispose', () => {
    let globalDef: ToolDefinition | undefined
    let agentDef: ToolDefinition | undefined
    const agentDispose = vi.fn()
    const globalDispose = vi.fn()
    const listeners = new Map<string, (...args: unknown[]) => void>()

    const ptcAgent = {
      ctx: {
        tools: {
          register(def: ToolDefinition) {
            agentDef = def
            return agentDispose
          },
        },
      },
    }

    const ctx = {
      tools: {
        get: (name: string, scope?: unknown) => (name === 'run_code' && scope === ptcAgent ? { name: 'run_code' } : undefined),
        register(def: ToolDefinition) {
          globalDef = def
          return globalDispose
        },
      },
      get: () => undefined,
      on(event: string, fn: (...args: unknown[]) => void) {
        listeners.set(event, fn)
        return () => { listeners.delete(event) }
      },
      emit: vi.fn(),
      logger: { warn: vi.fn() },
    }

    const dispose = registerSpotlightTool(ctx as never, {
      settings: () => ({
        enabled: true,
        showVisualization: true,
        model: 'Whiskers',
        group: '[Spotlight] Whiskers',
        thinking: 'med',
        budgetChars: 3_000,
        minChars: 0,
        timeoutMs: 8_000,
      }),
      client: { score: vi.fn() } as unknown as NearTokenSpotlightClient,
      traces: new SpotlightTraceStore(),
    })

    // Global stays Native (has file_path)
    const globalProps = (globalDef?.parameters as { properties?: Record<string, unknown> } | undefined)?.properties
    expect(globalProps).toHaveProperty('file_path')
    expect(globalDef?.guidance?.text).toBe(SPOTLIGHT_TOOL_GUIDANCE)

    // When a PTC agent is created, it gets shadowed with the pure-pipe PTC variant
    listeners.get('agent/created')?.({ agent: ptcAgent })
    const agentProps = (agentDef?.parameters as { properties?: Record<string, unknown> } | undefined)?.properties
    expect(agentProps).toHaveProperty('text')
    expect(agentProps).toHaveProperty('query')
    expect(agentProps).not.toHaveProperty('file_path')
    expect(agentDef?.guidance?.text).toBe(SPOTLIGHT_PTC_GUIDANCE)

    // Disposing cleans up both global and per-agent registrations
    dispose()
    expect(agentDispose).toHaveBeenCalledTimes(1)
    expect(globalDispose).toHaveBeenCalledTimes(1)
  })
})
