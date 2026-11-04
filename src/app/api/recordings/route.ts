import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import { MAX_RECORDING_BYTES, formatFromMime } from '@/lib/audio/format';
import {
  ensureRecordingsDir,
  recordingPath,
  removeRecordingFile,
  sweepOrphanRecordings,
} from '@/lib/audio/storage';
import {
  attachSessionAudio,
  listReferencedRecordingIds,
  type UtteranceAudioUpdate,
} from '@/db/recordings';

const ALLOWED_AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'];

function isAudioFile(value: FormDataEntryValue | null): value is File {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Blob).arrayBuffer === 'function' &&
    typeof (value as Blob).size === 'number'
  );
}

function coerceNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** Defensive parse: a malformed client payload must never fail the upload. */
function parseUtteranceUpdates(raw: FormDataEntryValue | null): UtteranceAudioUpdate[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const updates: UtteranceAudioUpdate[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;

    const utteranceId =
      typeof record.utteranceId === 'string' ? record.utteranceId.trim() : '';
    if (!utteranceId) continue;

    const update: UtteranceAudioUpdate = { utteranceId };
    const audioStartMs = coerceNumber(record.audioStartMs);
    const audioEndMs = coerceNumber(record.audioEndMs);
    if (audioStartMs !== undefined) update.audioStartMs = audioStartMs;
    if (audioEndMs !== undefined) update.audioEndMs = audioEndMs;

    updates.push(update);
  }

  return updates;
}

function parseDurationSeconds(raw: FormDataEntryValue | null): number | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const audioFile = formData.get('audio');
    const sessionIdValue = formData.get('sessionId');
    const sessionId = typeof sessionIdValue === 'string' ? sessionIdValue.trim() : '';

    if (!isAudioFile(audioFile) || audioFile.size === 0) {
      return NextResponse.json({ error: 'No audio file provided' }, { status: 400 });
    }

    const format = formatFromMime(audioFile.type);
    if (!format) {
      return NextResponse.json(
        { error: 'Unsupported audio type', allowed: ALLOWED_AUDIO_TYPES },
        { status: 415 }
      );
    }

    if (audioFile.size > MAX_RECORDING_BYTES) {
      return NextResponse.json(
        { error: 'Recording too large', maxBytes: MAX_RECORDING_BYTES },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await audioFile.arrayBuffer());
    if (buffer.length > MAX_RECORDING_BYTES) {
      return NextResponse.json(
        { error: 'Recording too large', maxBytes: MAX_RECORDING_BYTES },
        { status: 413 }
      );
    }

    const recordingId = `rec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const audioUrl = `/api/recordings/${recordingId}`;
    const durationSeconds = parseDurationSeconds(formData.get('durationSeconds'));
    const utteranceUpdates = parseUtteranceUpdates(formData.get('utteranceUpdates'));

    ensureRecordingsDir();
    const filePath = recordingPath(recordingId, format.ext);
    await fs.promises.writeFile(filePath, buffer);

    try {
      attachSessionAudio({
        sessionId: sessionId || null,
        audioUrl,
        durationSeconds,
        utteranceUpdates,
      });
    } catch (error) {
      console.error('Could not attach recording to session:', error);
      removeRecordingFile(recordingId);
      return NextResponse.json({ error: 'Failed to save recording' }, { status: 500 });
    }

    // Best-effort cleanup: an orphan sweep must never fail the upload.
    try {
      sweepOrphanRecordings(listReferencedRecordingIds());
    } catch (error) {
      console.warn('Could not sweep orphan recordings:', error);
    }

    return NextResponse.json({
      success: true,
      recordingId,
      audioUrl,
      sizeBytes: buffer.length,
    });
  } catch (error) {
    console.error('API /api/recordings error:', error);
    const message = error instanceof Error ? error.message : 'Failed to save recording';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
