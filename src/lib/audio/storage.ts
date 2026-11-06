/**
 * Filesystem contract for recordings stored under `data/recordings`.
 */
import fs from 'fs';
import path from 'path';
import {
  AUDIO_EXTENSIONS,
  formatFromExtension,
  sanitizeRecordingId,
  type AudioExtension,
} from './format';

export interface RecordingFile {
  id: string;
  filePath: string;
  ext: AudioExtension;
  contentType: string;
  size: number;
  mtimeMs: number;
}

export function recordingsDir(): string {
  return path.resolve(process.cwd(), 'data', 'recordings');
}

export function ensureRecordingsDir(): string {
  const dir = recordingsDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function recordingPath(id: string, ext: AudioExtension): string {
  return path.join(recordingsDir(), `${id}.${ext}`);
}

/** Finds an existing recording across every supported extension. */
export function findRecordingFile(id: string | null | undefined): RecordingFile | null {
  const safeId = sanitizeRecordingId(id);
  if (!safeId) return null;

  for (const ext of AUDIO_EXTENSIONS) {
    const filePath = recordingPath(safeId, ext);
    if (!fs.existsSync(filePath)) continue;

    const stat = fs.statSync(filePath);
    const format = formatFromExtension(ext);
    return {
      id: safeId,
      filePath,
      ext,
      contentType: format?.contentType ?? 'application/octet-stream',
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  }

  return null;
}

/** Deletes every extension variant of an id. Returns true if anything was removed. */
export function removeRecordingFile(id: string | null | undefined): boolean {
  const safeId = sanitizeRecordingId(id);
  if (!safeId) return false;

  let removed = false;
  for (const ext of AUDIO_EXTENSIONS) {
    const filePath = recordingPath(safeId, ext);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        removed = true;
      }
    } catch (err) {
      console.warn(`Could not remove recording file ${filePath}:`, err);
    }
  }
  return removed;
}

export function listRecordingFiles(): RecordingFile[] {
  const dir = recordingsDir();
  if (!fs.existsSync(dir)) return [];

  const files: RecordingFile[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const match = /^((?:rec|shadow)_[A-Za-z0-9_]+)\.([A-Za-z0-9]+)$/.exec(entry.name);
    if (!match) continue;

    const id = sanitizeRecordingId(match[1]);
    const format = formatFromExtension(match[2]);
    if (!id || !format) continue;

    const filePath = path.join(dir, entry.name);
    const stat = fs.statSync(filePath);
    files.push({
      id,
      filePath,
      ext: format.ext,
      contentType: format.contentType,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }
  return files;
}

/**
 * Deletes unreferenced recordings older than `maxAgeMs`.
 * The age guard protects an upload that is still being committed.
 */
export function sweepOrphanRecordings(
  referencedIds: Set<string>,
  maxAgeMs = 60 * 60 * 1000
): string[] {
  const cutoff = Date.now() - maxAgeMs;
  const removed: string[] = [];

  for (const file of listRecordingFiles()) {
    if (file.mtimeMs > cutoff) continue;
    if (referencedIds.has(file.id)) continue;

    try {
      fs.unlinkSync(file.filePath);
      removed.push(file.id);
    } catch (err) {
      console.warn(`Could not sweep orphan recording ${file.filePath}:`, err);
    }
  }

  return removed;
}
