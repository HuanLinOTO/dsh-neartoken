/**
 * The four wires, read from the SSE frames the gateway actually sends.
 *
 * Frame samples are copied from live responses of the production gateway
 * (neartoken.cc) so the parsers are pinned to what the conversion
 * layer really emits: `"usage": null` on every chat frame, an estimated
 * `message_start` followed by real counts in `message_delta`, a thinking block
 * that opens before the text block, and `usageMetadata` repeated on every
 * Gemini frame.
 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  createAssistantMessage, createSystemMessage, createToolResultMessage, createUserMessage,
} from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import { parseSse as parseChat, serializeRequest as serializeChat } from './openai-wire.ts'
import { parseSse as parseAnthropic, serializeRequest as serializeAnthropic } from './anthropic-wire.ts'
import { parseSse as parseGenai, serializeRequest as serializeGenai } from './genai-wire.ts'
import { parseSse as parseResponses, serializeRequest as serializeResponses } from './responses-wire.ts'
import { sseData } from './sse.ts'

/**
 * Build a streaming response whose body arrives in the given pieces.
 * @param pieces - body fragments, split to exercise line reassembly.
 * @returns a 200 response carrying them.
 */
function streamed(pieces: readonly string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      for (const piece of pieces) controller.enqueue(encoder.encode(piece))
      controller.close()
    },
  })
  return new Response(body, { status: 200 })
}

/**
 * Collect every chunk one parser produces.
 * @param chunks - the parser's stream.
 * @returns the chunks in emission order.
 */
async function drain(chunks: AsyncGenerator<StreamChunk>): Promise<StreamChunk[]> {
  const all: StreamChunk[] = []
  for await (const chunk of chunks) all.push(chunk)
  return all
}

/**
 * The one `usage` chunk of a finished stream.
 * @param chunks - the parser's output.
 * @returns the usage, or undefined when none was emitted.
 */
function usageOf(chunks: readonly StreamChunk[]): unknown {
  return chunks.find(chunk => chunk.type === 'usage')
}

/**
 * The blocks a finished stream closed, in emission order.
 * @param chunks - the parser's output.
 * @returns the assembled blocks.
 */
function blocksOf(chunks: readonly StreamChunk[]): unknown[] {
  return chunks.filter(chunk => chunk.type === 'block-end').map(chunk => (chunk as { block: unknown }).block)
}

/** A minimal harness request. */
function request(): GenerateOptions {
  return {
    provider: 'NearToken',
    model: 'x',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }
}

/**
 * One conversation whose single assistant turn called every named tool at once.
 * @param names - one function name per call in the batch, in call order.
 * @returns the request, with one tool result per call.
 */
function parallelBatch(names: readonly string[]): GenerateOptions {
  const calls = names.map((name, index) => ({ id: brandString<ToolCallId>(`call_${index}`), name }))
  return {
    ...request(),
    messages: [
      createUserMessage({ content: [{ type: 'text', text: 'read them all' }], source: { kind: 'user' } }),
      createAssistantMessage({
        content: calls.map(call => ({ type: 'tool-call', id: call.id, name: call.name, arguments: '{}' })),
        source: { provider: 'NearToken', model: 'gemini-4-argon' },
      }),
      ...calls.map(call => createToolResultMessage({
        callId: call.id, content: [{ type: 'text', text: `done ${call.id}` }], isError: false,
      })),
    ],
  }
}

describe('sse plumbing', () => {
  it('yields a final payload that has no trailing newline', async () => {
    const response = streamed(['data: {"a":1}\n\ndata: {"a":2}'])
    const payloads: string[] = []
    for await (const payload of sseData(response, undefined)) payloads.push(payload)
    expect(payloads).toEqual(['{"a":1}', '{"a":2}'])
  })

  it('accepts CRLF line endings and reassembles split lines', async () => {
    const response = streamed(['data: {"a"', ':1}\r\n\r\ndata: [DONE]\r\n\r\n'])
    const payloads: string[] = []
    for await (const payload of sseData(response, undefined)) payloads.push(payload)
    expect(payloads).toEqual(['{"a":1}'])
  })
})

describe('chat completions wire', () => {
  it('survives the null usage every content frame carries', async () => {
    // The gateway sends "usage": null on each content frame; reading through it
    // used to throw and kill the stream mid-answer.
    const response = streamed([
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":null}],"usage":null}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6,"prompt_tokens_details":{"cached_tokens":0}}}\n\n',
      'data: [DONE]\n\n',
    ])
    const chunks = await drain(parseChat(response, undefined))
    expect(blocksOf(chunks)).toEqual([{ type: 'text', text: 'ok' }])
    expect(usageOf(chunks)).toEqual({
      type: 'usage',
      usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 },
    })
  })

  it('separates cached prompt tokens from fresh input', async () => {
    const response = streamed([
      'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}],"usage":null}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":80}}}\n\n',
    ])
    const chunks = await drain(parseChat(response, undefined))
    expect((usageOf(chunks) as { usage: unknown }).usage).toMatchObject({ inputTokens: 20, cacheReadTokens: 80 })
  })

  it("re-sends the turn's reasoning when the same model asks again", () => {
    const body = serializeChat({
      ...request(),
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: [{ type: 'reasoning', text: 'pondering' }, { type: 'tool-call', id: brandString<ToolCallId>('c1'), name: 'calc', arguments: '{}' }],
          source: { provider: 'NearToken', model: 'swe-2' },
        }),
        createToolResultMessage({ callId: brandString<ToolCallId>('c1'), content: [{ type: 'text', text: 'done' }], isError: false }),
      ],
    }, 'swe-2')
    const assistant = (body.messages as Record<string, unknown>[]).find(m => m.role === 'assistant')
    expect(assistant?.reasoning_content).toBe('pondering')
  })

  it("keeps another model's reasoning off the wire", () => {
    const body = serializeChat({
      ...request(),
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: [{ type: 'reasoning', text: 'pondering' }, { type: 'text', text: 'done' }],
          source: { provider: 'NearToken', model: 'gpt-6.1-sol' },
        }),
      ],
    }, 'swe-2')
    const assistant = (body.messages as Record<string, unknown>[]).find(m => m.role === 'assistant')
    expect(assistant?.reasoning_content).toBeUndefined()
  })

  it('decodes a catalog id before comparing producer and request', () => {
    const body = serializeChat({
      ...request(),
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: [{ type: 'reasoning', text: 'pondering' }],
          source: { provider: 'NearToken', model: '[低价] Devin::swe-2' },
        }),
      ],
    }, 'swe-2')
    const assistant = (body.messages as Record<string, unknown>[]).find(m => m.role === 'assistant')
    expect(assistant?.reasoning_content).toBe('pondering')
  })
})

describe('anthropic messages wire', () => {
  it('takes the real input tokens from message_delta, not the estimate', async () => {
    const response = streamed([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":4,"cache_read_input_tokens":569,"output_tokens":4}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ])
    const chunks = await drain(parseAnthropic(response, undefined))
    expect(usageOf(chunks)).toEqual({
      type: 'usage',
      usage: { inputTokens: 4, outputTokens: 4, cacheReadTokens: 569 },
    })
    expect(blocksOf(chunks)).toEqual([{ type: 'text', text: 'ok' }])
  })

  it('keeps a thinking block that opens before the text block', async () => {
    // Thinking first is the live ordering: the gateway opens it at index 0 and
    // the text at index 1.
    const response = streamed([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"17 x 23"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"CAQS"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"391"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":9,"output_tokens":3}}\n\n',
    ])
    const chunks = await drain(parseAnthropic(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'reasoning', text: '17 x 23' },
      { type: 'text', text: '391' },
    ])
  })

  it('drops a thinking block that streamed no content', async () => {
    // A thinking block can open and close with nothing in it; an empty
    // reasoning block would still cost a transcript entry.
    const response = streamed([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      'data: {"type":"content_block_stop","index":0}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"ok"}}\n\n',
    ])
    const chunks = await drain(parseAnthropic(response, undefined))
    expect(blocksOf(chunks)).toEqual([{ type: 'text', text: 'ok' }])
  })

  it('does not repeat block-start for a block the wire re-announces', async () => {
    const response = streamed([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"a"}}\n\n',
    ])
    const chunks = await drain(parseAnthropic(response, undefined))
    expect(chunks.filter(chunk => chunk.type === 'block-start')).toHaveLength(1)
  })

  it('assembles a streamed tool_use from input_json_delta', async () => {
    const response = streamed([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"read"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"pa"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"th\\":1}"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"input_tokens":1,"output_tokens":2}}\n\n',
    ])
    const chunks = await drain(parseAnthropic(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'tool-call', id: 'toolu_1', name: 'read', arguments: '{"path":1}' },
    ])
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('asks for adaptive thinking with the chosen effort and a visible summary', () => {
    // A token budget is rejected by the Claude 5 generation, while adaptive is
    // accepted by every generation behind this gateway. `display` is what makes
    // the thinking block carry text: without it the gateway streams a block with
    // an empty summary and a signature the harness cannot keep.
    const body = serializeAnthropic(
      { ...request(), reasoningEffort: 'high' as GenerateOptions['reasoningEffort'] },
      'claude-opus-5-5',
    )
    expect(body.thinking).toEqual({ type: 'adaptive', display: 'summarized' })
    expect(body.output_config).toEqual({ effort: 'high' })
  })

  it('lowers the minimal effort, which the messages API does not know', () => {
    const body = serializeAnthropic(
      { ...request(), reasoningEffort: 'minimal' as GenerateOptions['reasoningEffort'] },
      'claude-opus-5-5',
    )
    expect(body.output_config).toEqual({ effort: 'low' })
  })

  it('sends no max_tokens when the caller set none and no thinking was asked for', () => {
    expect(serializeAnthropic(request(), 'claude-opus-5-5').max_tokens).toBeUndefined()
  })

  it('marks the prefix the next call replays, at the tool set, the system prompt, and the message tail', () => {
    // Without a breakpoint Anthropic writes no cache entry at all and bills the
    // whole prompt as fresh input, which is the entire cost of a long session.
    const body = serializeAnthropic(
      {
        ...request(),
        system: 'be brief',
        tools: [{ name: 'read', description: 'read a file', parameters: { type: 'object' } }],
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'one' }] },
          { role: 'assistant', content: [{ type: 'text', text: 'two' }] },
          { role: 'user', content: [{ type: 'text', text: 'three' }] },
        ],
      } as unknown as GenerateOptions,
      'claude-opus-5-5',
    )
    const ephemeral = { type: 'ephemeral' }
    expect(body.system).toEqual([{ type: 'text', text: 'be brief', cache_control: ephemeral }])
    expect(body.tools).toEqual([
      { name: 'read', description: 'read a file', input_schema: { type: 'object' }, cache_control: ephemeral },
    ])
    const messages = body.messages as Array<{ content: Array<Record<string, unknown>> }>
    expect(messages.map(message => message.content.map(block => block.cache_control))).toEqual([
      [undefined],
      [ephemeral],
      [ephemeral],
    ])
  })

  it('lifts a leading system-role message into the system slot', () => {
    // A loop-built request delivers its prompt as the leading system-role
    // message, not as options.system. Folded into the turn list it became a user
    // turn: the prompt lost the slot the model reads as system, and its
    // breakpoint was the moving message tail instead of the end of the prompt
    // prefix the next call replays.
    const body = serializeAnthropic({
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'be terse' }] },
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      ],
    } as unknown as GenerateOptions, 'claude-opus-5-5')
    expect(body.system).toEqual([{ type: 'text', text: 'be terse', cache_control: { type: 'ephemeral' } }])
    const messages = body.messages as Array<{ role: string }>
    expect(messages.map(message => message.role)).toEqual(['user'])
  })

  it('keeps a later system prompt update inside the turn list', () => {
    // The slot holds the first prompt. An update has to follow the cached
    // history instead of rewriting the head that the whole session is cached
    // behind.
    const body = serializeAnthropic({
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'be terse' }] },
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
        { role: 'system', content: [{ type: 'text', text: 'be terse, and cite files' }] },
      ],
    } as unknown as GenerateOptions, 'claude-opus-5-5')
    expect(body.system).toEqual([{ type: 'text', text: 'be terse', cache_control: { type: 'ephemeral' } }])
    const messages = body.messages as Array<{ role: string, content: Array<Record<string, unknown>> }>
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(messages.at(-1)?.content).toEqual([
      { type: 'text', text: 'be terse, and cite files', cache_control: { type: 'ephemeral' } },
    ])
  })

  it('marks a turn that ends with a tool result, which is the usual shape of a replayed call', () => {
    const body = serializeAnthropic({
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'read it' }] },
        { role: 'assistant', content: [{ type: 'tool-call', id: 'call_1', name: 'read', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: 'contents' }] },
      ],
    } as unknown as GenerateOptions, 'claude-opus-5-5')
    const messages = body.messages as Array<{ content: Array<Record<string, unknown>> }>
    expect(messages.at(-1)?.content.at(-1)).toEqual({
      type: 'tool_result',
      tool_use_id: 'call_1',
      content: 'contents',
      cache_control: { type: 'ephemeral' },
    })
  })
})

describe('genai wire', () => {
  it('routes thought parts to reasoning and text parts to text', async () => {
    const response = streamed([
      'data: {"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":""}]},"finishReason":null}],"usageMetadata":{"promptTokenCount":259,"candidatesTokenCount":0}}\n\n',
      'data: {"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"thinking"}]},"finishReason":null}],"usageMetadata":{"promptTokenCount":259,"candidatesTokenCount":0}}\n\n',
      'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]},"finishReason":null}],"usageMetadata":{"promptTokenCount":259,"candidatesTokenCount":1}}\n\n',
      'data: {"candidates":[{"content":{"role":"model","parts":[]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":259,"candidatesTokenCount":1,"totalTokenCount":260}}\n\n',
    ])
    const chunks = await drain(parseGenai(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'reasoning', text: 'thinking' },
      { type: 'text', text: 'ok' },
    ])
    expect((usageOf(chunks) as { usage: unknown }).usage).toMatchObject({ inputTokens: 259, outputTokens: 1 })
  })

  it('keeps the last non-zero counts when a frame repeats zeroes', async () => {
    const response = streamed([
      'data: {"candidates":[{"content":{"parts":[{"text":"a"}]}}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":1}}\n\n',
      'data: {"candidates":[{"content":{"parts":[]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":0,"candidatesTokenCount":0}}\n\n',
    ])
    const chunks = await drain(parseGenai(response, undefined))
    expect((usageOf(chunks) as { usage: unknown }).usage).toMatchObject({ inputTokens: 10, outputTokens: 1 })
  })

  it('emits a whole tool-call block for one functionCall part', async () => {
    const response = streamed([
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{"path":"a"}}}]},"finishReason":"STOP"}]}\n\n',
    ])
    const chunks = await drain(parseGenai(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'tool-call', id: 'tool_read_0', name: 'read', arguments: '{"path":"a"}' },
    ])
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('refuses a tool call the upstream never named', async () => {
    // A live Gemini 4 turn answered 400 "contents[148].parts[1].***.name is
    // invalid" on every follow-up request after one nameless call got in: the
    // name is replayed from the turn, so accepting it here poisons the session.
    for (const call of [{ args: {} }, { name: '', args: {} }, { name: '  ', args: {} }, { name: 7, args: {} }]) {
      const response = streamed([
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: call }] }, finishReason: 'STOP' }] })}\n\n`,
      ])
      const seen: StreamChunk[] = []
      const collect = async (): Promise<void> => {
        for await (const chunk of parseGenai(response, undefined)) seen.push(chunk)
      }
      await expect(collect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR' })
      expect(seen.some(chunk => chunk.type === 'block-end' || chunk.type === 'finish')).toBe(false)
    }
  })

  it('refuses a tool call the upstream split into frames', async () => {
    // Gemini 4 can stream one call as a name frame plus partialArgs frames; this
    // wire assembles whole calls only, so half a call must not become a call.
    const frames = [
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","willContinue":true}}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"partialArgs":[{"jsonPath":"$.path","stringValue":"a"}]}}]}}]}\n\n',
    ]
    for (const frame of frames) {
      await expect(drain(parseGenai(streamed([frame]), undefined))).rejects.toMatchObject({ code: 'PROVIDER_ERROR' })
    }
  })

  it('drops a nameless call and the rejection it drew from the replay', () => {
    const options = {
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'calling' },
            { type: 'tool-call', id: 'call_run', name: 'run_code', arguments: '{}' },
            { type: 'tool-call', id: 'tool_1', name: '', arguments: '{"code":"1"}' },
          ],
        },
        { role: 'tool', toolCallId: 'call_run', isError: true, content: [{ type: 'text', text: 'Error: invalid arguments' }] },
        { role: 'tool', toolCallId: 'tool_1', isError: true, content: [{ type: 'text', text: 'Error: unknown tool ""' }] },
        { role: 'user', content: [{ type: 'text', text: 'continue' }] },
      ],
    } as unknown as GenerateOptions
    const saved = JSON.stringify(options.messages)
    const contents = serializeGenai(options, 'gemini-4-hydrogen').contents as Array<{ role: string, parts: Array<unknown> }>
    expect(contents).toEqual([
      { role: 'user', parts: [{ text: 'go' }] },
      {
        role: 'model',
        parts: [{ text: 'calling' }, { functionCall: { name: 'run_code', args: {}, id: 'call_run' } }],
      },
      { role: 'user', parts: [{ functionResponse: { name: 'run_code', response: { result: 'Error: invalid arguments' }, id: 'call_run' } }] },
      { role: 'user', parts: [{ text: 'continue' }] },
    ])
    expect(JSON.stringify(options.messages)).toBe(saved)
  })

  it('refuses a nameless call whose result is not a rejection', () => {
    const options = {
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        { role: 'assistant', content: [{ type: 'tool-call', id: 'tool_1', name: '', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'tool_1', isError: false, content: [{ type: 'text', text: 'done' }] },
      ],
    } as unknown as GenerateOptions
    expect(() => serializeGenai(options, 'gemini-4-hydrogen')).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }))
  })

  it('names a tool result after the function that was called', () => {
    const options = {
      provider: 'NearToken',
      model: 'x',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'read a file' }] },
        { role: 'assistant', content: [{ type: 'tool-call', id: 'call_1', name: 'read', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: 'done' }] },
      ],
    } as unknown as GenerateOptions
    const body = serializeGenai(options, 'gemini-3-flash')
    const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents.at(-1)).toEqual({
      role: 'user',
      parts: [{ functionResponse: { name: 'read', response: { result: 'done' }, id: 'call_1' } }],
    })
  })

  it('answers a whole parallel batch in one user turn', () => {
    // Spreading the batch over one turn per result is what the gateway refuses:
    // 400 "Please ensure that the number of function response parts is equal to
    // the number of function call parts of the function call turn".
    const body = serializeGenai(parallelBatch(['read', 'read', 'read', 'read', 'read', 'read']), 'gemini-4-argon')
    const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents.map(content => content.role)).toEqual(['user', 'model', 'user'])
    const answers = contents.at(-1)?.parts ?? []
    expect(answers).toHaveLength(6)
    expect(answers.map(part => (part.functionResponse as { id?: string }).id)).toEqual([
      'call_0', 'call_1', 'call_2', 'call_3', 'call_4', 'call_5',
    ])
  })

  it('leaves call ids off the generations that do not declare them', () => {
    const body = serializeGenai(parallelBatch(['read', 'read']), 'gemini-2.5-flash')
    const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents.at(-1)?.parts).toEqual([
      { functionResponse: { name: 'read', response: { result: 'done call_0' } } },
      { functionResponse: { name: 'read', response: { result: 'done call_1' } } },
    ])
  })

  it('opens a fresh turn once a message is not a tool result', () => {
    const options = parallelBatch(['read'])
    const body = serializeGenai({
      ...options,
      messages: [
        ...options.messages,
        createUserMessage({ content: [{ type: 'text', text: 'and one more' }], source: { kind: 'user' } }),
        createToolResultMessage({ callId: brandString<ToolCallId>('call_9'), content: [{ type: 'text', text: 'late' }], isError: false }),
      ],
    }, 'gemini-4-argon')
    const contents = body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>
    expect(contents.map(content => content.role)).toEqual(['user', 'model', 'user', 'user', 'user'])
  })

  it('moves the harness system prompt to the system slot', () => {
    // A loop-built request carries the system prompt as its leading system-role
    // message; left in `contents` the model reads it as user text.
    const body = serializeGenai({
      ...request(),
      messages: [
        createSystemMessage('be brief'),
        createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }),
      ],
    }, 'gemini-4-argon')
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'be brief' }] })
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }])
  })

  it('keeps a system update the harness appends mid-conversation in place', () => {
    // genai has no system role after the first turn, and lifting the update to
    // the head would reorder it ahead of the history it revises.
    const body = serializeGenai({
      ...request(),
      messages: [
        createSystemMessage('first'),
        createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }),
        createSystemMessage('replacement rule'),
        createUserMessage({ content: [{ type: 'text', text: 'again' }], source: { kind: 'user' } }),
      ],
    }, 'gemini-4-argon')
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'first' }] })
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'hi' }] },
      { role: 'user', parts: [{ text: 'replacement rule' }] },
      { role: 'user', parts: [{ text: 'again' }] },
    ])
  })

  it('keeps a prompt of system text alone as a user turn', () => {
    // genai refuses a body without contents, so the text must not leave with the
    // system slot.
    const body = serializeGenai({ ...request(), messages: [createSystemMessage('be brief')] }, 'gemini-4-argon')
    expect(body.systemInstruction).toBeUndefined()
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'be brief' }] }])
  })

  it('puts a one-shot system ahead of the leading system message', () => {
    const body = serializeGenai({
      ...request(),
      system: 'one-shot',
      messages: [
        createSystemMessage('loop'),
        createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }),
      ],
    }, 'gemini-4-argon')
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'one-shot\n\nloop' }] })
  })

  it('requests thought parts when a reasoning effort was chosen', () => {
    const body = serializeGenai(
      { ...request(), reasoningEffort: 'low' as GenerateOptions['reasoningEffort'] },
      'gemini-3-flash',
    )
    expect(body.generationConfig).toMatchObject({ thinkingConfig: { thinkingBudget: 2048, includeThoughts: true } })
  })

  it('asks Gemini 4 for a thinking level, which replaced the token budget', () => {
    // The live gateway answers 400 "Use thinking level instead" for a budget.
    const body = serializeGenai(
      { ...request(), reasoningEffort: 'high' as GenerateOptions['reasoningEffort'] },
      'gemini-4-argon',
    )
    expect(body.generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: 'high', includeThoughts: true } })
  })

  it('drops the schema members Gemini refuses from tool declarations', () => {
    // A live request carrying additionalProperties is answered 400 'Invalid
    // JSON payload received. Unknown name "additionalProperties"'; the harness
    // tool schemas carry it and are frozen, so the declaration is rebuilt.
    const parameters = Object.freeze({
      type: 'object',
      properties: Object.freeze({
        items: Object.freeze({ type: 'array', additionalProperties: false, items: { type: 'string' } }),
      }),
      additionalProperties: false,
    })
    const body = serializeGenai({
      ...request(),
      tools: [{ name: 'todo_write', description: 'plan', parameters }],
    } as unknown as GenerateOptions, 'gemini-4-carbon')
    const declaration = (body.tools as { functionDeclarations: Record<string, unknown>[] }[])[0]?.functionDeclarations[0]
    expect(declaration?.parameters).toEqual({
      type: 'object',
      properties: { items: { type: 'array', items: { type: 'string' } } },
    })
    expect(JSON.stringify(parameters)).toContain('additionalProperties')
  })
})

describe('genai thought signatures', () => {
  /** The signature a live Gemini 4 turn issued on its first call. */
  const SIGNATURE = 'EocKCoQKAWkUfRMuptIyWhlH'

  /**
   * The replay envelope one streamed turn finished with.
   * @param pieces - the response body fragments.
   * @returns the envelope from the terminal chunk, if the turn stored one.
   */
  async function replayOf(pieces: readonly string[]): Promise<unknown> {
    const finish = (await drain(parseGenai(streamed(pieces), undefined))).at(-1)
    return finish?.type === 'finish' ? finish.replayState : undefined
  }

  /**
   * One envelope of this wire's shape.
   * @param blocks - one entry per content block, in block order.
   * @returns the envelope.
   */
  function envelope(blocks: readonly Record<string, unknown>[]): unknown {
    return { response: { kind: 'neartoken-genai', version: 1 }, blocks }
  }

  /**
   * One conversation whose assistant turn called both named tools at once.
   * @param replayState - the envelope stored on that turn, when it had one.
   * @returns the request, with one tool result per call.
   */
  function signedBatch(replayState?: unknown): GenerateOptions {
    const calls = ['call_1', 'call_2']
    return {
      ...request(),
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'read both' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: calls.map(id => ({ type: 'tool-call', id: brandString<ToolCallId>(id), name: 'read', arguments: '{}' })),
          source: {
            provider: 'NearToken',
            model: 'gemini-4-argon',
            ...replayState === undefined ? {} : { replayState },
          },
        }),
        ...calls.map(id => createToolResultMessage({
          callId: brandString<ToolCallId>(id), content: [{ type: 'text', text: id }], isError: false,
        })),
      ],
    } as GenerateOptions
  }

  /**
   * The model turn a serialized request replays.
   * @param options - the harness request.
   * @returns that turn's parts.
   */
  function modelParts(options: GenerateOptions): Record<string, unknown>[] {
    const body = serializeGenai(options, 'gemini-4-argon')
    const contents = body.contents as Array<{ role: string, parts: Record<string, unknown>[] }>
    return contents.find(content => content.role === 'model')?.parts ?? []
  }

  it('stores one entry per block, with the signature on its call', async () => {
    const replay = await replayOf([
      'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"thinking"}]}}]}\n\n',
      `data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{"path":"a"},"id":"call_1"},"thoughtSignature":"${SIGNATURE}"}]}}]}\n\n`,
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{"path":"b"},"id":"call_2"}}]},"finishReason":"STOP"}]}\n\n',
    ])
    // The entries have to line up with the assembled blocks one for one: the
    // harness keeps an envelope only when the counts agree, and a single-entry
    // envelope was dropped whole — which is how a signed turn came back
    // unsigned on the next request.
    expect(replay).toEqual(envelope([
      { type: 'reasoning' },
      { type: 'tool-call', signature: SIGNATURE },
      { type: 'tool-call' },
    ]))
  })

  it('keeps a signature that arrived on the turn text', async () => {
    // A thinking turn can carry its signature on the text part instead of on a
    // call; reading parts by their shape dropped it, and the turn replayed
    // unsigned.
    const replay = await replayOf([
      `data: {"candidates":[{"content":{"parts":[{"text":"planning","thoughtSignature":"${SIGNATURE}"}]}}]}\n\n`,
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{},"id":"call_1"}}]},"finishReason":"STOP"}]}\n\n',
    ])
    expect(replay).toEqual(envelope([{ type: 'text' }, { type: 'tool-call', signature: SIGNATURE }]))
  })

  it('keeps a signature that arrived on a part of its own', async () => {
    // A live stream may park the signature on an otherwise empty part instead
    // of on the call itself; reading parts by their text used to drop it.
    const replay = await replayOf([
      `data: {"candidates":[{"content":{"parts":[{"text":"","thoughtSignature":"${SIGNATURE}"}]}}]}\n\n`,
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{},"id":"call_1"}}]},"finishReason":"STOP"}]}\n\n',
    ])
    expect(replay).toEqual(envelope([{ type: 'tool-call', signature: SIGNATURE }]))
  })

  it('keeps a signature that arrived after the last call', async () => {
    const replay = await replayOf([
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{},"id":"call_1"}}]}}]}\n\n',
      `data: {"candidates":[{"content":{"parts":[{"text":"","thoughtSignature":"${SIGNATURE}"}]},"finishReason":"STOP"}]}\n\n`,
    ])
    expect(replay).toEqual(envelope([{ type: 'tool-call', signature: SIGNATURE }]))
  })

  it('stores nothing for a turn that was never signed', async () => {
    // Gemini 2.5 and earlier, and any gemini turn with thinking off.
    const replay = await replayOf([
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"read","args":{},"id":"call_1"}}]},"finishReason":"STOP"}]}\n\n',
    ])
    expect(replay).toBeUndefined()
  })

  it('sends the turn signature back on every call of the turn', () => {
    // The upstream refuses a replayed turn whose call parts carry none: 400
    // "Function call is missing a thought_signature in functionCall parts".
    // It signs one part per turn but may name any of them in the refusal (a
    // live one named the seventh part of a batch), so no call of the turn is
    // left unsigned.
    expect(modelParts(signedBatch(envelope([
      { type: 'tool-call', signature: SIGNATURE },
      { type: 'tool-call' },
    ])))).toEqual([
      { functionCall: { name: 'read', args: {}, id: 'call_1' }, thoughtSignature: SIGNATURE },
      { functionCall: { name: 'read', args: {}, id: 'call_2' }, thoughtSignature: SIGNATURE },
    ])
  })

  it('pairs a signed turn that also reasoned, which is the shape live turns take', () => {
    const options = signedBatch()
    const signed = {
      ...options,
      messages: options.messages.map(message => message.role !== 'assistant' ? message : createAssistantMessage({
        content: [{ type: 'reasoning', text: 'thinking' }, ...message.content],
        source: {
          provider: 'NearToken',
          model: 'gemini-4-argon',
          replayState: envelope([{ type: 'reasoning' }, { type: 'tool-call', signature: SIGNATURE }, { type: 'tool-call' }]),
        },
      })),
    } as GenerateOptions
    expect(modelParts(signed)).toEqual([
      { functionCall: { name: 'read', args: {}, id: 'call_1' }, thoughtSignature: SIGNATURE },
      { functionCall: { name: 'read', args: {}, id: 'call_2' }, thoughtSignature: SIGNATURE },
    ])
  })

  it('never invents a signature for a turn that stored none', () => {
    // Forging one would make the plugin vouch for a call the upstream never
    // signed; the refusal has to stay visible instead.
    expect(JSON.stringify(modelParts(signedBatch()))).not.toContain('thoughtSignature')
  })

  it('ignores an envelope whose entries do not line up with its blocks', () => {
    const short = envelope([{ type: 'tool-call', signature: SIGNATURE }])
    expect(JSON.stringify(modelParts(signedBatch(short)))).not.toContain('thoughtSignature')
  })

  it('ignores an envelope another wire wrote', () => {
    const foreign = { response: { kind: 'neartoken-anthropic', version: 1 }, blocks: [{ type: 'reasoning', signature: SIGNATURE }, { type: 'tool-call' }] }
    expect(JSON.stringify(modelParts(signedBatch(foreign)))).not.toContain('thoughtSignature')
  })
})

describe('responses wire', () => {
  it('reads text, tool arguments, and usage from typed events', async () => {
    const response = streamed([
      'data: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"read"}}\n\n',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"a\\":"}\n\n',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"1}"}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":4125,"input_tokens_details":{"cached_tokens":3968},"output_tokens":5,"output_tokens_details":{"reasoning_tokens":0}}}}\n\n',
    ])
    const chunks = await drain(parseResponses(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'tool-call', id: 'call_1', name: 'read', arguments: '{"a":1}' },
    ])
    expect((usageOf(chunks) as { usage: unknown }).usage).toMatchObject({
      inputTokens: 157,
      outputTokens: 5,
      cacheReadTokens: 3968,
      reasoningTokens: 0,
    })
  })

  it('falls back to the finished item when no argument deltas arrived', async () => {
    const response = streamed([
      'data: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"read"}}\n\n',
      'data: {"type":"response.output_item.done","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"read","arguments":"{\\"a\\":1}"}}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
    ])
    const chunks = await drain(parseResponses(response, undefined))
    expect(blocksOf(chunks)).toEqual([
      { type: 'tool-call', id: 'call_1', name: 'read', arguments: '{"a":1}' },
    ])
  })

  it('survives a null input_tokens_details and a missing output_tokens_details', async () => {
    const response = streamed([
      'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":7,"input_tokens_details":null,"output_tokens":2}}}\n\n',
    ])
    const chunks = await drain(parseResponses(response, undefined))
    expect(usageOf(chunks)).toEqual({ type: 'usage', usage: { inputTokens: 7, outputTokens: 2 } })
  })

  it('reports truncation rather than tool calls for an incomplete response', async () => {
    const response = streamed([
      'data: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"read"}}\n\n',
      'data: {"type":"response.incomplete","response":{"status":"incomplete"}}\n\n',
    ])
    const chunks = await drain(parseResponses(response, undefined))
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'max-tokens' } })
  })

  it('expands an assistant turn into a message item plus its calls', () => {
    const options = {
      provider: 'NearToken',
      model: 'x',
      messages: [{
        role: 'assistant',
        content: [
          { type: 'text', text: 'reading' },
          { type: 'tool-call', id: 'call_1', name: 'read', arguments: '{}' },
        ],
      }],
    } as unknown as GenerateOptions
    expect(serializeResponses(options, 'gpt-5.5').input).toEqual([
      { role: 'assistant', content: 'reading' },
      { type: 'function_call', call_id: 'call_1', name: 'read', arguments: '{}' },
    ])
  })

  it('raises a provider error when the stream reports a failure', async () => {
    const response = streamed(['data: {"type":"response.failed","response":{"status":"failed","error":{"message":"boom"}}}\n\n'])
    await expect(drain(parseResponses(response, undefined))).rejects.toThrow(/boom/)
  })
})

describe('chat wire serialization', () => {
  it('keeps the bare model and streaming usage request', () => {
    const body = serializeChat(request(), 'grok-4.6')
    expect(body).toMatchObject({ model: 'grok-4.6', stream: true, stream_options: { include_usage: true } })
  })
})

describe('session affinity key', () => {
  /**
   * One request carrying a session identity.
   * @param sessionId - the session the loop stamped on the request.
   * @returns the harness request.
   */
  function inSession(sessionId: string): GenerateOptions {
    return { ...request(), sessionId: brandString<NonNullable<GenerateOptions['sessionId']>>(sessionId) }
  }

  it('presents the session to the responses wire, whose path the affinity rule matches', () => {
    expect(serializeResponses(inSession('sess-1'), 'gpt-5.5').prompt_cache_key).toBe('sess-1')
  })

  it('asks for a concise reasoning summary next to the ciphertext', () => {
    // concise, not auto: auto lets the model answer with a wall of headings,
    // while the reader wants the reasoning as text that can be followed.
    const body = serializeResponses(
      { ...request(), reasoningEffort: 'high' as GenerateOptions['reasoningEffort'] },
      'gpt-5.5',
    )
    expect(body.reasoning).toEqual({ effort: 'high', summary: 'concise' })
    expect(body.include).toEqual(['reasoning.encrypted_content'])
  })

  it('omits summary and encrypted reasoning include when reasoning effort is disabled', () => {
    const body = serializeResponses(
      { ...request(), reasoningEffort: 'disabled' as GenerateOptions['reasoningEffort'] },
      'gpt-6.3-astra',
    )
    expect(body.reasoning).toEqual({ effort: 'disabled' })
    expect(body.include).toBeUndefined()
  })

  it('presents the session to the chat wire too', () => {
    expect(serializeChat(inSession('sess-1'), 'grok-4.6').prompt_cache_key).toBe('sess-1')
  })

  it('routes a Claude request by the session, which is the field this gateway reads', () => {
    expect(serializeAnthropic(inSession('sess-1'), 'claude-opus-5-5').metadata).toEqual({ user_id: 'sess-1' })
  })

  it('sends no key at all when the request carries no session', () => {
    // An empty key would match the affinity rule and then bind to nothing,
    // which is worse than leaving the field out.
    expect(serializeResponses(request(), 'gpt-5.5').prompt_cache_key).toBeUndefined()
    expect(serializeChat(request(), 'grok-4.6').prompt_cache_key).toBeUndefined()
    expect(serializeAnthropic(request(), 'claude-opus-5-5').metadata).toBeUndefined()
    expect(serializeResponses(inSession(''), 'gpt-5.5').prompt_cache_key).toBeUndefined()
  })
})

describe('tool-call ids that run past the wire cap', () => {
  /**
   * A history whose one call kept the composite id another provider left in it:
   * the harness call id paired with the upstream item id, 91 characters.
   * @returns the harness request.
   */
  function compositeCall(): GenerateOptions {
    const id = brandString<ToolCallId>(
      'call_94f08b1bd1c140c49605225f285886ab|fc_0e16f668eb0a995a016accc24717c481918755704238d6de66',
    )
    return {
      ...request(),
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'read' }], source: { kind: 'user' } }),
        createAssistantMessage({
          content: [{ type: 'tool-call', id, name: 'read', arguments: '{"a":1}' }],
          source: { provider: 'NearToken', model: 'gpt-5.5' },
        }),
        createToolResultMessage({ callId: id, content: [{ type: 'text', text: 'done' }], isError: false }),
      ],
    }
  }

  /** The shape one shortened id has: a digest, well inside every wire's cap. */
  const SHORTENED = /^call_[0-9a-f]{24}$/

  it('shortens the responses call id, and pairs the call with its result', () => {
    const input = serializeResponses(compositeCall(), 'gpt-5.5').input as Array<Record<string, unknown>>
    const call = input.find(item => item.type === 'function_call')
    const result = input.find(item => item.type === 'function_call_output')
    expect(call?.call_id).toMatch(SHORTENED)
    expect(result?.call_id).toBe(call?.call_id)
  })

  it('shortens the chat call id, and pairs the call with its result', () => {
    const body = serializeChat(compositeCall(), 'grok-4.6')
    const messages = body.messages as Array<{
      role: string
      tool_call_id?: string
      tool_calls?: Array<{ id: string }>
    }>
    const call = messages.find(message => message.role === 'assistant')?.tool_calls?.[0]
    const result = messages.find(message => message.role === 'tool')
    expect(call?.id).toMatch(SHORTENED)
    expect(result?.tool_call_id).toBe(call?.id)
  })

  it('shortens the messages call id, and pairs the call with its result', () => {
    const body = serializeAnthropic(compositeCall(), 'claude-opus-5-5')
    const turns = body.messages as Array<{ content: Array<{ type: string; id?: string; tool_use_id?: string }> }>
    const blocks = turns.flatMap(turn => turn.content)
    const call = blocks.find(block => block.type === 'tool_use')
    const result = blocks.find(block => block.type === 'tool_result')
    expect(call?.id).toMatch(SHORTENED)
    expect(result?.tool_use_id).toBe(call?.id)
  })

  it('shortens the genai call id, and pairs the call with its result', () => {
    // Gemini 3 and later match a response to its call by id; earlier ones match
    // on the name alone and never carry one.
    const partsOf = (body: Record<string, unknown>): Array<Record<string, unknown>> =>
      (body.contents as Array<{ parts: Array<Record<string, unknown>> }>).flatMap(content => content.parts)
    const parts = partsOf(serializeGenai(compositeCall(), 'gemini-4-argon'))
    const call = parts.find(part => part.functionCall !== undefined)?.functionCall as { id?: string } | undefined
    const result = parts.find(part => part.functionResponse !== undefined)?.functionResponse as { id?: string } | undefined
    expect(call?.id).toMatch(SHORTENED)
    expect(result?.id).toBe(call?.id)
  })
})
