import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { db, schema } from '../src/db';
import { POST } from '../src/app/api/shadowing/route';
import { listReferencedRecordingIds } from '../src/db/recordings';
import { recordingIdFromUrl, RECORDING_ID_PATTERN } from '../src/lib/audio/format';
import { findRecordingFile, removeRecordingFile } from '../src/lib/audio/storage';

test('Shadowing Audio: RECORDING_ID_PATTERN and recordingIdFromUrl accept shadow_ IDs', () => {
  const validShadowId = 'shadow_1710000000000_aabb1122';
  assert.strictEqual(RECORDING_ID_PATTERN.test(validShadowId), true);

  const url = `/api/recordings/${validShadowId}`;
  assert.strictEqual(recordingIdFromUrl(url), validShadowId);
});

test('Shadowing API: POST /api/shadowing saves audio file to disk and persists audio_url', async () => {
  const utteranceId = `u_shad_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: utteranceId,
    userId: 'local_user',
    text: 'I love learning languages',
    createdAt: new Date(),
  }).run();

  // Create multipart FormData with dummy WebM audio blob
  const formData = new FormData();
  formData.append('utteranceId', utteranceId);
  formData.append('targetText', 'I love learning languages');
  formData.append('spokenText', 'I love learning languages');
  formData.append('accuracyPercent', '95');
  formData.append('isPassed', 'true');
  formData.append('missingWordsCount', '0');
  formData.append('wrongWordsCount', '0');

  const dummyAudioBuffer = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]); // EBML header bytes
  const audioBlob = new Blob([dummyAudioBuffer], { type: 'audio/webm' });
  formData.append('audio', audioBlob, 'shadow_take.webm');

  const req = new NextRequest(new URL('/api/shadowing', 'http://localhost:3000'), {
    method: 'POST',
    body: formData,
  });

  const res = await POST(req);
  assert.strictEqual(res.status, 200);

  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.strictEqual(json.attempt.accuracyPercent, 95);
  assert.strictEqual(json.attempt.isPassed, true);
  assert.ok(json.attempt.audioUrl, 'audioUrl must be persisted');
  assert.ok(json.attempt.audioUrl.startsWith('/api/recordings/shadow_'), 'audioUrl must have shadow_ prefix');

  // Verify file exists on disk
  const recordingId = recordingIdFromUrl(json.attempt.audioUrl);
  assert.ok(recordingId, 'Should extract recordingId');
  const file = findRecordingFile(recordingId);
  assert.ok(file, 'Recording file must exist on disk in data/recordings');
  assert.ok(fs.existsSync(file.filePath));

  // Verify referenced in listReferencedRecordingIds
  const referenced = listReferencedRecordingIds();
  assert.ok(referenced.has(recordingId), 'listReferencedRecordingIds must track shadowing recording');

  // Clean up
  removeRecordingFile(recordingId);
  db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, json.attempt.id)).run();
  db.delete(schema.utterances).where(eq(schema.utterances.id, utteranceId)).run();
});
