/**
 * Putting the real values back in what the upstream answers.
 *
 * A wire promises one final `block-end` per block, and the harness's assembler
 * takes that block as the block — deltas are only what a reader sees while it
 * streams. So the restoring pass is authoritative on `block-end` and merely
 * cosmetic on the deltas, which is what makes a placeholder split across two
 * deltas harmless: the tail is held until it can be read, and the final block
 * corrects anything the streaming pass had to guess.
 *
 * @module
 */
import type { ContentBlock, StreamChunk } from '@deepseek-ai/dsh-llm'
import { restoreArguments } from './arguments.ts'
import type { PrivacyVault } from './vault.ts'

/** The first two characters of every placeholder. */
const OPEN = '{{'

/**
 * Split one streamed text into what can be restored now and a tail that may be
 * the beginning of a placeholder.
 * @param text - the text accumulated for this stream position.
 * @returns the part to restore and the tail to hold.
 */
function splitHeld(text: string): { readonly emit: string; readonly hold: string } {
  const at = text.lastIndexOf(OPEN)
  if (at < 0) return { emit: text, hold: '' }
  if (text.indexOf('}}', at) >= 0) return { emit: text, hold: '' }
  // A brace that never closes within a placeholder's width is prose, not a split.
  if (text.length - at > 64) return { emit: text, hold: '' }
  return { emit: text.slice(0, at), hold: text.slice(at) }
}

/**
 * Put one final block's text back to its values.
 * @param block - the block the wire closed.
 * @param vault - the value table.
 * @returns the block a reader and the conversation history should hold.
 */
function restoreBlock(block: ContentBlock, vault: PrivacyVault): ContentBlock {
  switch (block.type) {
    case 'text': return { ...block, text: vault.restore(block.text) }
    case 'reasoning': return { ...block, text: vault.restore(block.text) }
    // Arguments are a JSON document: the values go in through the parser, so a
    // quote or a line break cannot break the call.
    case 'tool-call': return { ...block, arguments: restoreArguments(block.arguments, vault) }
    default: return block
  }
}

/**
 * Wrap one wire's chunk stream so the values masked on the way out come back.
 * @param source - the wire's own stream.
 * @param vault - the value table the request registered its values in.
 * @returns the same stream with every known placeholder restored.
 */
export async function* restoreStream(
  source: AsyncGenerator<StreamChunk>,
  vault: PrivacyVault,
): AsyncGenerator<StreamChunk> {
  /** The tail held for one streaming position, by `type:index`. */
  const held = new Map<string, string>()
  const resume = (key: string, text: string): { readonly emit: string; readonly rest: string } => {
    const { emit, hold } = splitHeld((held.get(key) ?? '') + text)
    if (hold === '') held.delete(key)
    else held.set(key, hold)
    return { emit: vault.restore(emit), rest: hold }
  }
  for await (const chunk of source) {
    switch (chunk.type) {
      case 'text-delta':
      case 'reasoning-delta': {
        const { emit } = resume(`${chunk.type}:${chunk.index}`, chunk.text)
        if (emit !== '') yield { ...chunk, text: emit }
        break
      }
      // A tool call's arguments are restored at `block-end` alone: the deltas form
      // a JSON document that is still open, and a value spliced into it would
      // arrive as illegal text before anything could parse or escape it.
      case 'block-end': {
        // The block carries the whole text, so a tail held for this position is
        // superseded rather than continued.
        for (const key of [...held.keys()]) {
          if (key.endsWith(`:${chunk.index}`)) held.delete(key)
        }
        yield { ...chunk, block: restoreBlock(chunk.block, vault) }
        break
      }
      default:
        yield chunk
    }
  }
}
