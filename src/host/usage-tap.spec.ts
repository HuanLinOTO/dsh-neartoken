import { describe, expect, it } from 'vitest'
import { parseUsageEcho, tapUsage, type UsageEcho } from './usage-tap.ts'

function sse(parts: readonly string[], type = 'text/event-stream'): Response {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  }), { headers: { 'content-type': type } })
}

const ECHO = ': neartoken-usage {"request_id":"r1","quota":1234,"group":"[AIS] Fast","group_ratio":0.5,"frt_ms":800,"total_available":900}\n\n'

describe('tapUsage', () => {
  it('lifts the echo out of the stream and leaves every other byte alone', async () => {
    const seen: UsageEcho[] = []
    const out = tapUsage(sse(['data: {"a":1}\n\n', 'data: [DONE]\n\n', ECHO]), usage => seen.push(usage))
    expect(await out.text()).toBe('data: {"a":1}\n\ndata: [DONE]\n\n\n')
    expect(seen).toEqual([{ quota: 1234, requestId: 'r1', group: '[AIS] Fast', groupRatio: 0.5, frtMs: 800, remaining: 900 }])
  })

  it('finds an echo split across chunks, even mid-marker', async () => {
    const seen: UsageEcho[] = []
    const whole = `data: x\n\n${ECHO}`
    const cut = whole.indexOf('neartoken') + 4
    const out = tapUsage(sse([whole.slice(0, cut), whole.slice(cut, cut + 30), whole.slice(cut + 30)]), usage => seen.push(usage))
    expect(await out.text()).toBe('data: x\n\n\n')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.quota).toBe(1234)
  })

  it('keeps ordinary comments and partial data lines intact', async () => {
    const seen: UsageEcho[] = []
    const out = tapUsage(sse([': keep-alive\n', 'data: par', 'tial\n\n']), usage => seen.push(usage))
    expect(await out.text()).toBe(': keep-alive\ndata: partial\n\n')
    expect(seen).toEqual([])
  })

  it('keeps an echo it cannot read, and ignores non-stream responses', async () => {
    const bad = ': neartoken-usage not-json\n\n'
    const seen: UsageEcho[] = []
    expect(await tapUsage(sse([bad]), usage => seen.push(usage)).text()).toBe(bad)
    const json = sse(['{"ok":true}'], 'application/json')
    expect(tapUsage(json, usage => seen.push(usage))).toBe(json)
    expect(seen).toEqual([])
  })
})

describe('parseUsageEcho', () => {
  it('requires a finite quota and drops non-positive detail fields', () => {
    expect(parseUsageEcho('{"group":"x"}')).toBeUndefined()
    expect(parseUsageEcho('{"quota":5,"group_ratio":0,"frt_ms":-1}')).toEqual({ quota: 5 })
  })
})
