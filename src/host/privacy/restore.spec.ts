import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { PrivacyOptions } from '../../privacy/rules.ts'
import { restoreStream } from './restore.ts'
import { PrivacyVault } from './vault.ts'

/** A fixed derivation secret, so a placeholder is reproducible in the test. */
const KEY = 'k'.repeat(32)

/** Every bucket on. */
const ALL: PrivacyOptions = { secrets: true, personal: true, paths: true, words: [], allow: [] }

/**
 * A vault that has masked one address, and the placeholder it stands behind.
 * @returns the vault and the placeholder the upstream would answer with.
 */
function maskedAddress(): { vault: PrivacyVault; placeholder: string } {
  const vault = new PrivacyVault(() => KEY)
  const text = vault.mask('write to alice@example.com', ALL).text
  const placeholder = /\{\{EMAIL_[a-z0-9]{8}\}\}/u.exec(text)?.[0]
  if (placeholder === undefined) throw new Error('the vault produced no placeholder')
  return { vault, placeholder }
}

/**
 * Replay a fixed list of chunks as the wire would.
 * @param chunks - the chunks to yield.
 * @returns the same chunks, as a stream.
 */
async function* replay(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  for (const chunk of chunks) yield chunk
}

/**
 * Drain a restoring stream.
 * @param source - the stream to drain.
 * @returns every chunk it produced.
 */
async function collect(source: AsyncGenerator<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of source) out.push(chunk)
  return out
}

describe('restoreStream', () => {
  it('puts a value back in a text delta', async () => {
    const { vault, placeholder } = maskedAddress()
    const chunks = await collect(restoreStream(replay([
      { type: 'text-delta', index: 0, text: `write to ${placeholder}` },
    ]), vault))
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toEqual({ type: 'text-delta', index: 0, text: 'write to alice@example.com' })
  })

  it('joins a placeholder the stream split between two deltas', async () => {
    const { vault, placeholder } = maskedAddress()
    const cut = 4
    const chunks = await collect(restoreStream(replay([
      { type: 'text-delta', index: 0, text: `write to ${placeholder.slice(0, cut)}` },
      { type: 'text-delta', index: 0, text: `${placeholder.slice(cut)} please` },
    ]), vault))
    const text = chunks.map(chunk => chunk.type === 'text-delta' ? chunk.text : '').join('')
    expect(text).toBe('write to alice@example.com please')
  })

  it('trusts the final block even when no delta could be restored', async () => {
    const { vault, placeholder } = maskedAddress()
    const chunks = await collect(restoreStream(replay([
      { type: 'text-delta', index: 0, text: `write to ${placeholder.slice(0, 4)}` },
      { type: 'block-end', index: 0, block: { type: 'text', text: `write to ${placeholder}` } },
    ]), vault))
    const closed = chunks.find(chunk => chunk.type === 'block-end')
    expect(closed).toEqual({
      type: 'block-end',
      index: 0,
      block: { type: 'text', text: 'write to alice@example.com' },
    })
  })

  it('puts a value back in a tool call\'s closed arguments', async () => {
    const { vault, placeholder } = maskedAddress()
    const id = brandString<ToolCallId>('call-1')
    const chunks = await collect(restoreStream(replay([
      { type: 'block-end', index: 2, block: { type: 'tool-call', id, name: 'send_mail', arguments: `{"to":"${placeholder}"}` } },
    ]), vault))
    expect(chunks[0]).toEqual({
      type: 'block-end',
      index: 2,
      block: { type: 'tool-call', id, name: 'send_mail', arguments: '{"to":"alice@example.com"}' },
    })
  })

  it('leaves a tool call\'s open deltas as they came, so the document stays valid', async () => {
    const { vault, placeholder } = maskedAddress()
    const id = brandString<ToolCallId>('call-1')
    const chunks = await collect(restoreStream(replay([
      { type: 'tool-call-delta', index: 2, id, name: 'send_mail', argumentsDelta: `{"to":"${placeholder.slice(0, 5)}` },
      { type: 'tool-call-delta', index: 2, id, name: 'send_mail', argumentsDelta: `${placeholder.slice(5)}"}` },
    ]), vault))
    const arguments_ = chunks
      .map(chunk => chunk.type === 'tool-call-delta' ? chunk.argumentsDelta : '')
      .join('')
    expect(arguments_).toBe(`{"to":"${placeholder}"}`)
  })

  it('leaves a placeholder it does not know as it came', async () => {
    const { vault } = maskedAddress()
    const chunks = await collect(restoreStream(replay([
      { type: 'text-delta', index: 0, text: 'mail {{EMAIL_zzzzzzzz}}' },
    ]), vault))
    expect(chunks[0]).toEqual({ type: 'text-delta', index: 0, text: 'mail {{EMAIL_zzzzzzzz}}' })
  })
})
