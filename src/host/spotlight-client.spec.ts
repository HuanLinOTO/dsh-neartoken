import { describe, expect, it, vi } from 'vitest'
import {
  clampSpotlightScore,
  NearTokenSpotlightClient,
  resolveSpotlightRoute,
  spotlightCatalogModels,
} from './spotlight-client.ts'
import type { NearTokenRoute } from './pricing.ts'

const ROUTES: NearTokenRoute[] = [
  {
    id: '[Chat] Main::gpt-5',
    name: 'gpt-5 @ [Chat] Main',
    description: '1x',
    group: '[Chat] Main',
    groupRef: '#1',
    model: 'gpt-5',
    endpoints: ['openai'],
  },
  {
    id: '[Spotlight] Whiskers::Whiskers',
    name: 'Whiskers @ [Spotlight] Whiskers',
    description: '1x',
    group: '[Spotlight] Whiskers',
    groupRef: '#99',
    model: 'Whiskers',
    endpoints: ['spotlight'],
    reasoning: ['low', 'medium', 'max'],
  },
]

describe('spotlightCatalogModels', () => {
  it('extracts spotlight models from unfiltered routes and normalizes medium -> med', () => {
    const models = spotlightCatalogModels(ROUTES)
    expect(models).toEqual([
      {
        model: 'Whiskers',
        groups: ['[Spotlight] Whiskers'],
        thinkingLevels: ['low', 'med', 'max'],
      },
    ])
  })
})

describe('resolveSpotlightRoute', () => {
  it('resolves default Whiskers route and groupRef', () => {
    expect(resolveSpotlightRoute(ROUTES)).toEqual({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      groupRef: '#99',
    })
  })

  it('returns undefined when requested group does not match', () => {
    expect(resolveSpotlightRoute(ROUTES, 'Whiskers', '[Missing]')).toBeUndefined()
  })
})

describe('clampSpotlightScore', () => {
  it('clamps invalid and out-of-range scores into [0, 1]', () => {
    expect(clampSpotlightScore(-0.5)).toBe(0)
    expect(clampSpotlightScore(1.4)).toBe(1)
    expect(clampSpotlightScore(Number.NaN)).toBe(0)
    expect(clampSpotlightScore(0.03)).toBe(0.03)
  })
})

describe('NearTokenSpotlightClient', () => {
  it('sends probe headers and caches 403 denials', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'forbidden', message: 'not enabled' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const client = new NearTokenSpotlightClient({
      baseURL: () => 'https://neartoken.cc',
      apiKey: async () => 'sk-test',
      routes: async () => ROUTES,
      timeoutMs: () => 5000,
      fetch: fetchMock,
    })

    const first = await client.probe('Whiskers', '[Spotlight] Whiskers')
    expect(first).toEqual({ ok: false, status: 403, error: 'forbidden', message: 'not enabled' })
    const second = await client.probe('Whiskers', '[Spotlight] Whiskers')
    expect(second.cached).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('uses OMP completion probe, filters blank lines, sends X-Session-ID, and aligns null scores', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          answers: { line: { scores: [0.002, 0.14, 0.015] } },
          usage: { input_tokens: 120 },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'stencil-cost-usd': '0.00018',
            'x-request-id': 'req-123',
          },
        },
      ),
    )
    const client = new NearTokenSpotlightClient({
      baseURL: () => 'https://direct.neartoken.cc',
      apiKey: async () => 'sk-test',
      routes: async () => ROUTES,
      timeoutMs: () => 5000,
      fetch: fetchMock,
    })

    const res = await client.score({
      model: 'Whiskers',
      group: '[Spotlight] Whiskers',
      thinking: 'med',
      sessionId: 'sess-42',
      state: { task: 'find error masking', said: 'searching code', intent: 'locate mask function', commands: ['rg mask'] },
      source: 'grep {"pattern":"mask"}',
      items: ['a', '   ', 'b', '', 'c'],
    })

    expect(res.scores).toEqual([0.002, null, 0.14, null, 0.015])
    expect(res.inputTokens).toBe(120)
    expect(res.costUsd).toBe('0.00018')
    expect(res.requestId).toBe('req-123')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://direct.neartoken.cc/v1/spotlight')
    const headers = init?.headers as Record<string, string>
    expect(headers['x-neartoken-group']).toBe('#99')
    expect(headers['X-Session-ID']).toBe('sess-42')
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    expect(sent.items).toEqual(['a', 'b', 'c'])
    expect(sent.questions).toEqual({
      line: { probe: 'To get {intent}, the key line is: ' },
    })
    expect(sent.state).toEqual({
      task: 'find error masking',
      commands: ['rg mask'],
      said: 'searching code',
      intent: 'locate mask function',
    })
  })

  it('uses default OMP probe when intent is empty', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ answers: { line: { scores: [0.05] } }, usage: { input_tokens: 10 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const client = new NearTokenSpotlightClient({
      baseURL: () => 'https://neartoken.cc',
      apiKey: async () => 'sk-test',
      routes: async () => ROUTES,
      timeoutMs: () => 5000,
      fetch: fetchMock,
    })

    await client.score({
      thinking: 'low',
      state: { task: 'check logs' },
      source: 'bash',
      items: ['hello world'],
    })
    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as { questions: Record<string, { probe: string }> }
    expect(sent.questions.line?.probe).toBe('The most important line in this output is: ')
  })
})
