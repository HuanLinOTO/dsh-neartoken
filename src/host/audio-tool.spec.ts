import { describe, expect, it } from 'vitest'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { audioReferenceOf, audioAttachmentLine } from './audio-ref.ts'
import { AUDIO_EXTENSIONS, audioMediaTypeForPath, formatAudioReadOutput } from './audio-tool.ts'
import { wireFor } from './protocol-router.ts'
import { inlineImages } from './wire-images.ts'
import type { ImageSource } from './wire-images.ts'

describe('audioMediaTypeForPath', () => {
  it('maps every supported extension and refuses the rest', () => {
    expect(audioMediaTypeForPath('a/b/clip.MP3')).toBe('audio/mpeg')
    expect(audioMediaTypeForPath('x.wav')).toBe('audio/wav')
    expect(audioMediaTypeForPath('x.png')).toBeUndefined()
    expect(audioMediaTypeForPath('x')).toBeUndefined()
    expect(Object.keys(AUDIO_EXTENSIONS)).toContain('.ogg')
  })
})

describe('the audio envelope', () => {
  const value = {
    path: '/w/voice "1".mp3',
    audio: { attachmentId: 'sha256:abc', name: 'voice "1".mp3', bytes: 3, mediaType: 'audio/mpeg' },
  }

  it('round-trips through a text block, quotes in the name included', () => {
    const text = formatAudioReadOutput(value)
    expect(text).toContain('<type>audio</type>')
    expect(audioReferenceOf({ type: 'text', text })).toEqual(value.audio)
  })

  it('is ignored by blocks that are not its carrier', () => {
    expect(audioReferenceOf({ type: 'text', text: 'plain' })).toBeUndefined()
    expect(audioReferenceOf({ type: 'image' })).toBeUndefined()
    expect(audioReferenceOf({ type: 'text', text: '<attachment>{broken}</attachment>' })).toBeUndefined()
    expect(audioAttachmentLine({ attachmentId: 'sha256:abc' as never, name: 'a', bytes: 1 }, 'audio/wav'))
      .toBe('<attachment>{"attachmentId":"sha256:abc","name":"a","bytes":1,"mediaType":"audio/wav"}</attachment>')
  })
})

describe('audio a read_audio tool returned', () => {
  const reads: string[] = []
  const attachments: ImageSource = {
    readImage: async () => { throw new Error('no pictures here') },
    readFileStream: async function* (ref) { reads.push(ref.attachmentId); yield new Uint8Array([1, 2]); yield new Uint8Array([3]) },
  }
  const result = formatAudioReadOutput({
    path: '/w/clip.mp3', audio: { attachmentId: 'sha256:abc', name: 'clip.mp3', bytes: 3, mediaType: 'audio/mpeg' },
  })
  const TOOL_TURN = [
    { role: 'assistant', content: [{ type: 'tool-call', id: 'call_1', name: 'read_audio', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: result }] },
  ]
  const toolRequest = (model: string): GenerateOptions =>
    ({ provider: 'NearToken', model, messages: TOOL_TURN }) as unknown as GenerateOptions

  it('reads the clip back once, in order, as base64 under its audio media type', async () => {
    const images = await inlineImages(attachments, TOOL_TURN as never)
    expect(reads).toEqual(['sha256:abc'])
    expect(images.get('sha256:abc')).toEqual({ mediaType: 'audio/mpeg', data: 'AQID' })
  })

  it('fails when the store cannot read files', async () => {
    await expect(inlineImages({ readImage: async () => ({ data: new Uint8Array() }) }, TOOL_TURN as never))
      .rejects.toThrow(/read files back/)
  })

  it('carries it as input_audio on chat completions', async () => {
    const images = await inlineImages(attachments, TOOL_TURN as never)
    const body = wireFor('grok-4.6').serialize(toolRequest('grok-4.6'), 'grok-4.6', images)
    const last = (body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>).at(-1)
    expect(last?.role).toBe('user')
    expect(last?.content.at(-1)).toEqual({
      type: 'input_audio', input_audio: { data: 'AQID', format: 'mp3' }, audio_url: 'data:audio/mpeg;base64,AQID',
    })
  })

  it('carries it as input_audio on the Responses API', async () => {
    const images = await inlineImages(attachments, TOOL_TURN as never)
    const body = wireFor('gpt-5.2').serialize(toolRequest('gpt-5.2'), 'gpt-5.2', images)
    const last = (body.input as Array<{ role?: string; content: Array<Record<string, unknown>> }>).at(-1)
    expect(last?.role).toBe('user')
    expect(last?.content.at(-1)).toEqual({ type: 'input_audio', audio_url: 'data:audio/mpeg;base64,AQID' })
  })

  it('carries it as inlineData on generateContent', async () => {
    const images = await inlineImages(attachments, TOOL_TURN as never)
    const body = wireFor('gemini-3.8-flash').serialize(toolRequest('gemini-3.8-flash'), 'gemini-3.8-flash', images)
    const contents = body.contents as Array<{ parts: Array<Record<string, unknown>> }>
    expect(contents.at(-1)?.parts.at(-1)).toEqual({ inlineData: { mimeType: 'audio/mpeg', data: 'AQID' } })
  })

  it('leaves only the envelope text on the Anthropic wire', async () => {
    const images = await inlineImages(attachments, TOOL_TURN as never)
    const body = wireFor('claude-opus-5-5').serialize(toolRequest('claude-opus-5-5'), 'claude-opus-5-5', images)
    const messages = body.messages as Array<{ content: unknown }>
    expect(JSON.stringify(messages)).not.toContain('AQID')
  })
})
