/**
 * Shared audio-format contract for upload, storage and streaming.
 * Keep this as the single source of truth for MIME <-> extension mapping.
 */

export const MAX_RECORDING_BYTES = 25 * 1024 * 1024; // 25 MB

/** `(rec|shadow)_<epoch-ms>_<8 hex chars>` — accepted recording id shape. */
export const RECORDING_ID_PATTERN = /^(?:rec|shadow)_\d{10,}_[a-f0-9]{8}$/;

export type AudioExtension = 'webm' | 'ogg' | 'mp4';

export interface AudioFormat {
  ext: AudioExtension;
  contentType: string;
}

export const AUDIO_EXTENSIONS: readonly AudioExtension[] = ['webm', 'ogg', 'mp4'];

const MIME_TO_FORMAT: Record<string, AudioFormat> = {
  'audio/webm': { ext: 'webm', contentType: 'audio/webm' },
  'audio/ogg': { ext: 'ogg', contentType: 'audio/ogg' },
  'audio/mp4': { ext: 'mp4', contentType: 'audio/mp4' },
  // Safari/Edge sometimes report the raw MPEG-4 audio container name.
  'audio/x-m4a': { ext: 'mp4', contentType: 'audio/mp4' },
  'audio/m4a': { ext: 'mp4', contentType: 'audio/mp4' },
};

const EXT_TO_FORMAT: Record<AudioExtension, AudioFormat> = {
  webm: { ext: 'webm', contentType: 'audio/webm' },
  ogg: { ext: 'ogg', contentType: 'audio/ogg' },
  mp4: { ext: 'mp4', contentType: 'audio/mp4' },
};

/** Strips `;codecs=opus` style parameters and lowercases. */
export function normalizeMimeType(mime: string | null | undefined): string {
  return (mime ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Maps a (possibly parameterised) MIME type to an accepted storage format.
 * Returns null when the type is not on the allow-list.
 */
export function formatFromMime(mime: string | null | undefined): AudioFormat | null {
  const base = normalizeMimeType(mime);
  return MIME_TO_FORMAT[base] ?? null;
}

export function formatFromExtension(ext: string | null | undefined): AudioFormat | null {
  const clean = (ext ?? '').trim().toLowerCase().replace(/^\./, '');
  if (clean === 'm4a') return EXT_TO_FORMAT.mp4;
  return (AUDIO_EXTENSIONS as readonly string[]).includes(clean)
    ? EXT_TO_FORMAT[clean as AudioExtension]
    : null;
}

/** Best-effort extension for a client blob; falls back to webm (current recorder default). */
export function extensionFromMime(mime: string | null | undefined): AudioExtension {
  return formatFromMime(mime)?.ext ?? 'webm';
}

/** Validates the id and returns it, or null when it is not a legal recording id. */
export function sanitizeRecordingId(id: string | null | undefined): string | null {
  const candidate = (id ?? '').trim();
  return RECORDING_ID_PATTERN.test(candidate) ? candidate : null;
}

/** `/api/recordings/(rec|shadow)_...` -> `(rec|shadow)_...` */
export function recordingIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /\/api\/recordings\/((?:rec|shadow)_[A-Za-z0-9_]+)/.exec(url);
  return match ? sanitizeRecordingId(match[1]) : null;
}
