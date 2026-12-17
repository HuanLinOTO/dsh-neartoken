import type { Context } from '@deepseek-ai/cordis';
/** Audio formats by extension; the extension declares the media type, the bytes are stored verbatim. */
export declare const AUDIO_EXTENSIONS: Readonly<Record<string, string>>;
/** Largest clip one call commits, before base64 expansion (the upstream ceiling is 25 MB). */
export declare const MAX_AUDIO_BYTES: number;
/** The structured outcome declared by the `read_audio` output schema. */
export interface AudioReadValue {
    /** Canonical absolute path in the filesystem provider's execution world. */
    path: string;
    audio: {
        attachmentId: string;
        name: string;
        bytes: number;
        mediaType: string;
    };
}
/**
 * The media type a path declares.
 * @param filePath - the raw `file_path` argument.
 * @returns the media type, or undefined for a path that does not claim audio.
 */
export declare function audioMediaTypeForPath(filePath: string): string | undefined;
/**
 * Format an audio read as the model-facing envelope, including the line the wires parse.
 * @param value - the audio-read outcome.
 * @returns the envelope the tool result carries.
 */
export declare function formatAudioReadOutput(value: AudioReadValue): string;
/**
 * Register the `read_audio` tool.
 * @param ctx - a context carrying `tools`.
 * @returns the registration's disposer.
 */
export declare function registerReadAudioTool(ctx: Context): () => void;
