import { test } from 'node:test';
import assert from 'node:assert';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { db, schema } from '../src/db';
import { GET, DELETE } from '../src/app/api/journal/route';

function makeRequest(url: string, method = 'GET'): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost:3000'), { method });
}

test('Journal API: returns sessionId and supports cursor pagination with nextCursor and hasMore', async () => {
  const sessionId = `test_sess_cursor_${Date.now()}`;
  const now = Date.now();

  // Insert 3 test utterances in reverse chronological order
  const u1 = `u_cursor_1_${now}`;
  const u2 = `u_cursor_2_${now}`;
  const u3 = `u_cursor_3_${now}`;

  db.insert(schema.sessions).values({
    id: sessionId,
    title: 'Cursor Test Session',
    createdAt: new Date(now),
  }).run();

  db.insert(schema.utterances).values([
    { id: u1, sessionId, text: 'First recent sentence', createdAt: new Date(now + 3000) },
    { id: u2, sessionId, text: 'Second middle sentence', createdAt: new Date(now + 2000) },
    { id: u3, sessionId, text: 'Third older sentence', createdAt: new Date(now + 1000) },
  ]).run();

  try {
    // 1. Fetch limit=2 to verify cursor and hasMore
    const req1 = makeRequest('/api/journal?limit=2');
    const res1 = await GET(req1);
    assert.strictEqual(res1.status, 200);
    const json1 = await res1.json();

    assert.strictEqual(json1.success, true);
    assert.strictEqual(json1.hasMore, true);
    assert.strictEqual(typeof json1.nextCursor, 'string');
    assert.strictEqual(json1.data.length, 2);

    // Verify sessionId is selected
    assert.strictEqual(json1.data[0].sessionId !== undefined, true);

    // 2. Fetch using nextCursor
    const req2 = makeRequest(`/api/journal?cursor=${encodeURIComponent(json1.nextCursor)}&limit=2`);
    const res2 = await GET(req2);
    assert.strictEqual(res2.status, 200);
    const json2 = await res2.json();

    assert.strictEqual(json2.success, true);
    assert.ok(Array.isArray(json2.data));
    // Verify older items appear
    assert.ok(json2.data.some((row: { id?: string; utteranceId?: string }) => row.utteranceId === u3 || row.id === u3));
  } finally {
    // Clean up session and utterances
    db.delete(schema.utterances).where(eq(schema.utterances.sessionId, sessionId)).run();
    db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId)).run();
  }
});

test('Journal API: DELETE /api/journal deletes session and cascades to utterances', async () => {
  const sessionId = `test_sess_delete_${Date.now()}`;
  const uId = `u_del_${Date.now()}`;

  db.insert(schema.sessions).values({
    id: sessionId,
    title: 'Delete Target Session',
    createdAt: new Date(),
  }).run();

  db.insert(schema.utterances).values({
    id: uId,
    sessionId,
    text: 'Sentence to be purged',
    createdAt: new Date(),
  }).run();

  // Execute DELETE
  const delReq = makeRequest(`/api/journal?sessionId=${sessionId}`, 'DELETE');
  const delRes = await DELETE(delReq);
  assert.strictEqual(delRes.status, 200);
  const delJson = await delRes.json();
  assert.strictEqual(delJson.success, true);
  assert.strictEqual(delJson.sessionId, sessionId);

  // Verify DB cleanup
  const remainingSession = db.select().from(schema.sessions).where(eq(schema.sessions.id, sessionId)).get();
  assert.strictEqual(remainingSession, undefined, 'Session row must be deleted');

  const remainingUtterance = db.select().from(schema.utterances).where(eq(schema.utterances.id, uId)).get();
  assert.strictEqual(remainingUtterance, undefined, 'Cascaded utterances must be deleted');
});
