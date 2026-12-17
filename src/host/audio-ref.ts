/**
 * The audio reference a `read_audio` result names, and the envelope that carries it.
 *
 * The harness has no audio content block, and it projects every `file` block to
 * text before an adapter sees the request, so a tool cannot hand a clip onward
 * as a block. Instead `read_audio` stores the clip verbatim in the attachment
 * service and writes one machine-readable line into its text envelope; the wires
 * find that line, read the bytes back, and carry them as native audio input.
 *
 * @module
 */
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'

/** One stored audio clip, exactly what `readFile` needs to read it back. */
export interface AudioReference {
  readonly attachmentId: string
  readonly name: string
  readonly bytes: number
  /** Media type derived from the file extension (`audio/mpeg` for .mp3). */
  readonly mediaType: string
}

/** The element the envelope carries; JSON inside, so a name never breaks the attribute quoting. */
const ATTACHMENT = /<attachment>\{[^<]*\}<\/attachment>/

/**
 * The envelope line naming one stored clip.
 * @param ref - the stored file.
 * @param mediaType - the media type the clip was stored as.
 * @returns the line a wire parses back.
 */
export function audioAttachmentLine(
  ref: { readonly attachmentId: string | FileAttachmentRef['attachmentId']; readonly name: string; readonly bytes: number },
  mediaType: string,
): string {
  return `<attachment>${JSON.stringify({ attachmentId: ref.attachmentId, name: ref.name, bytes: ref.bytes, mediaType })}</attachment>`
}

/**
 * Find the clip one content block names.
 * @param block - one content block of any type.
 * @returns the clip, or undefined when the block names none.
 */
export function audioReferenceOf(block: unknown): AudioReference | undefined {
  if (typeof block !== 'object' || block === null) return undefined
  const candidate = block as { type?: unknown; text?: unknown }
  if (candidate.type !== 'text' || typeof candidate.text !== 'string') return undefined
  const match = ATTACHMENT.exec(candidate.text)
  if (match === null) return undefined
  try {
    const parsed = JSON.parse(match[0].slice('<attachment>'.length, -'</attachment>'.length)) as Partial<AudioReference>
    if (typeof parsed.attachmentId !== 'string' || typeof parsed.name !== 'string'
      || typeof parsed.bytes !== 'number' || typeof parsed.mediaType !== 'string') return undefined
    return { attachmentId: parsed.attachmentId, name: parsed.name, bytes: parsed.bytes, mediaType: parsed.mediaType }
  } catch {
    return undefined
  }
}
