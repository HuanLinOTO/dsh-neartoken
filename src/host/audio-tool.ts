/**
 * The model-facing `read_audio` tool: commit one audio file to the attachment
 * store and hand it back as native audio input on every wire that speaks audio.
 *
 * The calling route must declare `audio` input, exactly as `read_image` requires
 * `image`: a text-only model would receive the envelope and nothing it can hear.
 *
 * @module
 */
import { basename, extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the ctx.fs service face and the fs/observed event.
import type {} from '@deepseek-ai/dsh-fs'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, ToolExecution } from '@deepseek-ai/dsh-tools'
// Type-only: pulls the ctx.workingDirectory service face used for relative paths.
import type {} from '@deepseek-ai/dsh-working-directory'
import { audioAttachmentLine } from './audio-ref.ts'

/** Audio formats by extension; the extension declares the media type, the bytes are stored verbatim. */
export const AUDIO_EXTENSIONS: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
}

/** Largest clip one call commits, before base64 expansion (the upstream ceiling is 25 MB). */
export const MAX_AUDIO_BYTES = 24 * 1024 * 1024

/** The structured outcome declared by the `read_audio` output schema. */
export interface AudioReadValue {
  /** Canonical absolute path in the filesystem provider's execution world. */
  path: string
  audio: {
    attachmentId: string
    name: string
    bytes: number
    mediaType: string
  }
}

/**
 * The media type a path declares.
 * @param filePath - the raw `file_path` argument.
 * @returns the media type, or undefined for a path that does not claim audio.
 */
export function audioMediaTypeForPath(filePath: string): string | undefined {
  return AUDIO_EXTENSIONS[extname(filePath).toLowerCase()]
}

/**
 * Format an audio read as the model-facing envelope, including the line the wires parse.
 * @param value - the audio-read outcome.
 * @returns the envelope the tool result carries.
 */
export function formatAudioReadOutput(value: AudioReadValue): string {
  return `<path>${value.path}</path>
<type>audio</type>
<content>
${value.audio.mediaType}, ${String(value.audio.bytes)} bytes; the audio itself is attached to this result as an input
</content>
${audioAttachmentLine(value.audio, value.audio.mediaType)}`
}

function audioReadContent(value: AudioReadValue): ContentBlock[] {
  return [{ type: 'text', text: formatAudioReadOutput(value) }]
}

/**
 * Refuse unless the calling route declares `audio` input.
 * @param ctx - the plugin context used to resolve the optional `llm` service.
 * @param exec - the tool-execution context supplying the calling agent.
 * @param requestedPath - the raw path rendered in refusal messages.
 */
async function assertAudioCapableRoute(ctx: Context, exec: ToolExecution, requestedPath: string): Promise<void> {
  const routed = exec.agent?.session.requestHeader()?.config
  const provider = routed?.provider ?? exec.agent?.options.provider
  const model = routed?.model ?? exec.agent?.options.model
  const llm = ctx.get('llm')
  if (provider === undefined || model === undefined || llm === undefined) {
    throw new ToolContextUnavailableError(`cannot read "${requestedPath}" as audio: the current model route could not be resolved`)
  }
  const active = await llm.resolveModelInfo(provider, model, exec.signal)
  if (active.inputModalities === undefined || !active.inputModalities.includes('audio')) {
    throw new ToolContextUnavailableError(
      `cannot read "${requestedPath}" as audio: model "${model}" does not declare audio input; switch to an audio-capable model to hear audio`,
    )
  }
}

/**
 * Register the `read_audio` tool.
 * @param ctx - a context carrying `tools`.
 * @returns the registration's disposer.
 */
export function registerReadAudioTool(ctx: Context): () => void {
  return ctx.tools.register(defineTool({
    name: 'read_audio',
    description: 'Read an audio file (MP3/WAV/M4A/OGG/OPUS/FLAC/AAC) and return it as audio input the model can hear. '
      + 'Before reading, prefer transcoding the clip to a small file first (for example a mono 16 kHz MP3 or WAV through ffmpeg) '
      + 'and read that copy: audio is billed per minute and large files fail to upload. '
      + 'The calling model must support audio input.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the audio file, resolved by the filesystem backend.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: 'Canonical absolute path in the filesystem execution world.' },
          audio: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              attachmentId: { type: 'string', required: true },
              name: { type: 'string', required: true },
              bytes: { type: 'integer', required: true },
              mediaType: { type: 'string', required: true },
            },
          },
        },
      },
      render: (_args, value) => audioReadContent(value),
      presentationMeta: (_args, value) => ({ path: value.path }),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec): Promise<AudioReadValue> {
      if (args.file_path.trim().length === 0) throw new ToolArgsError(['file_path must be a non-empty string'])
      const mediaType = audioMediaTypeForPath(args.file_path)
      if (mediaType === undefined) {
        throw new ToolArgsError([`read_audio accepts ${Object.keys(AUDIO_EXTENSIONS).join('/')} files; "${args.file_path}" declares no supported audio format`])
      }
      const attachments = ctx.get('attachments')
      if (attachments === undefined) throw new ToolContextUnavailableError(`cannot read "${args.file_path}" as audio: no attachment service is mounted`)
      await assertAudioCapableRoute(ctx, exec, args.file_path)
      const fs = ctx.get('fs')
      if (fs === undefined) throw new ToolContextUnavailableError(`cannot read "${args.file_path}" as audio: no filesystem service is mounted`)
      const workingDirectory = ctx.get('workingDirectory')
      const cwd = workingDirectory === undefined || exec.agent === undefined ? undefined : await workingDirectory.ensure(exec.agent, exec.signal)
      const target = await fs.resolve(args.file_path, { ...cwd === undefined ? {} : { cwd }, signal: exec.signal })
      const info = await fs.stat(target, exec.signal)
      if (info === undefined) throw new ToolArgsError([`cannot read "${target.displayPath}": not found`])
      if (info.type !== 'file') throw new ToolArgsError([`cannot read "${target.displayPath}": not a regular file`])
      const data = await fs.readBytes(target, exec.signal, MAX_AUDIO_BYTES)
      // Persist before returning: the envelope names a durable object.
      const ref = await attachments.saveFile({ data, name: basename(target.displayPath) })
      ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
      return {
        path: fs.processPath(target),
        audio: { attachmentId: ref.attachmentId, name: ref.name, bytes: ref.bytes, mediaType },
      }
    },
    presentCall(args): GenericCallView {
      return { card: 'generic', title: `Read audio ${args.file_path}`, kind: 'read', locations: [{ path: args.file_path }] }
    },
  }))
}
