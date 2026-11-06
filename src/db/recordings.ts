/**
 * Transactional helpers that keep `sessions`, `utterances` and on-disk
 * recordings consistent. All functions are synchronous because the
 * better-sqlite3 driver is synchronous.
 */
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { db, schema } from './index';
import { recordingIdFromUrl } from '@/lib/audio/format';
import { removeRecordingFile } from '@/lib/audio/storage';

export interface UtteranceAudioUpdate {
  utteranceId: string;
  audioStartMs?: number;
  audioEndMs?: number;
}

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function defaultSessionTitle(now: Date): string {
  return `Practice session ${now.toISOString()}`;
}

function insertSessionIfMissing(tx: DbTransaction, sessionId: string, title?: string): void {
  const now = new Date();
  tx.insert(schema.sessions)
    .values({
      id: sessionId,
      userId: 'local_user',
      title: title ?? defaultSessionTitle(now),
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();
}

/**
 * Guarantees a parent `sessions` row exists. Safe to call on every utterance
 * write; a no-op when the row is already there.
 */
export function ensureSession(sessionId: string | null | undefined, title?: string): void {
  if (!sessionId) return;
  insertSessionIfMissing(db as unknown as DbTransaction, sessionId, title);
}

/**
 * Writes the audio URL onto the session and every supplied utterance in one
 * transaction, creating the session row first when needed.
 */
export function attachSessionAudio(params: {
  sessionId?: string | null;
  audioUrl: string;
  durationSeconds?: number;
  utteranceUpdates?: UtteranceAudioUpdate[];
}): void {
  const { sessionId, audioUrl, durationSeconds, utteranceUpdates } = params;

  db.transaction((tx) => {
    if (sessionId) {
      insertSessionIfMissing(tx, sessionId);
      tx.update(schema.sessions)
        .set({
          audioUrl,
          durationSeconds: typeof durationSeconds === 'number' ? durationSeconds : 0,
        })
        .where(eq(schema.sessions.id, sessionId))
        .run();
    }

    for (const update of utteranceUpdates ?? []) {
      if (!update?.utteranceId) continue;
      // Scope by session too, so a client cannot repoint another session's
      // utterance at this recording.
      const where = sessionId
        ? and(
            eq(schema.utterances.id, update.utteranceId),
            eq(schema.utterances.sessionId, sessionId)
          )
        : eq(schema.utterances.id, update.utteranceId);

      tx.update(schema.utterances)
        .set({
          audioUrl,
          ...(typeof update.audioStartMs === 'number'
            ? { audioStartMs: update.audioStartMs }
            : {}),
          ...(typeof update.audioEndMs === 'number' ? { audioEndMs: update.audioEndMs } : {}),
        })
        .where(where)
        .run();
    }
  });
}

/** Clears every DB reference to a recording URL without deleting rows. */
export function detachRecordingByUrl(audioUrl: string): void {
  db.transaction((tx) => {
    tx.update(schema.sessions)
      .set({ audioUrl: null, durationSeconds: null })
      .where(eq(schema.sessions.audioUrl, audioUrl))
      .run();

    tx.update(schema.utterances)
      .set({ audioUrl: null, audioStartMs: null, audioEndMs: null })
      .where(eq(schema.utterances.audioUrl, audioUrl))
      .run();
  });
}

/** Deletes a session, its utterances, feedback rows and shadowing attempts. */
export function purgeSession(sessionId: string): void {
  db.transaction((tx) => {
    const utteranceIds = tx
      .select({ id: schema.utterances.id })
      .from(schema.utterances)
      .where(eq(schema.utterances.sessionId, sessionId))
      .all()
      .map((row) => row.id);

    if (utteranceIds.length > 0) {
      // Find and unlink recording files for any attached shadowing attempts
      const shadowingAudioRows = tx
        .select({ audioUrl: schema.shadowingAttempts.audioUrl })
        .from(schema.shadowingAttempts)
        .where(inArray(schema.shadowingAttempts.utteranceId, utteranceIds))
        .all();

      for (const attempt of shadowingAudioRows) {
        if (!attempt.audioUrl) continue;
        try {
          const shadowRecordingId = recordingIdFromUrl(attempt.audioUrl);
          if (shadowRecordingId) {
            removeRecordingFile(shadowRecordingId);
          }
        } catch (err) {
          console.warn('Failed to remove shadowing audio file during purgeSession:', err);
        }
      }

      tx.delete(schema.shadowingAttempts)
        .where(inArray(schema.shadowingAttempts.utteranceId, utteranceIds))
        .run();

      tx.delete(schema.feedback)
        .where(inArray(schema.feedback.utteranceId, utteranceIds))
        .run();

      tx.delete(schema.utterances)
        .where(eq(schema.utterances.sessionId, sessionId))
        .run();
    }

    tx.delete(schema.sessions).where(eq(schema.sessions.id, sessionId)).run();
  });
}

/** Every session id currently pointing at the given audio URL. */
export function findSessionIdsByAudioUrl(audioUrl: string): string[] {
  const ids = new Set<string>();

  const sessionRows = db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(eq(schema.sessions.audioUrl, audioUrl))
    .all();

  for (const row of sessionRows) ids.add(row.id);

  // Fallback for legacy rows where the session was never created.
  const utteranceRows = db
    .select({ id: schema.utterances.sessionId })
    .from(schema.utterances)
    .where(eq(schema.utterances.audioUrl, audioUrl))
    .all();

  for (const row of utteranceRows) {
    if (row.id) ids.add(row.id);
  }

  return [...ids];
}

/** Every recording id still referenced by a session or utterance. */
export function listReferencedRecordingIds(): Set<string> {
  const ids = new Set<string>();

  const sessionUrls = db
    .select({ url: schema.sessions.audioUrl })
    .from(schema.sessions)
    .where(isNotNull(schema.sessions.audioUrl))
    .all();

  const utteranceUrls = db
    .select({ url: schema.utterances.audioUrl })
    .from(schema.utterances)
    .where(isNotNull(schema.utterances.audioUrl))
    .all();

  const shadowingUrls = db
    .select({ url: schema.shadowingAttempts.audioUrl })
    .from(schema.shadowingAttempts)
    .where(isNotNull(schema.shadowingAttempts.audioUrl))
    .all();

  for (const row of [...sessionUrls, ...utteranceUrls, ...shadowingUrls]) {
    const id = recordingIdFromUrl(row.url);
    if (id) ids.add(id);
  }

  return ids;
}
