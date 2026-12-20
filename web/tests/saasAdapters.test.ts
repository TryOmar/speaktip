import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  LocalStorageService,
  S3StorageService,
  SQLiteDatabaseAdapter,
  LocalAuthService,
  SupabaseAuthService,
  ClerkAuthService,
  createServiceContainer,
} from '../src/lib/saas';

// ============================================================================
// STORAGE ADAPTER TESTS
// ============================================================================

test('LocalStorageService: uploads, streams, and deletes audio file on disk', async () => {
  const tmpDir = path.resolve(process.cwd(), 'data', 'test_recordings');
  const storage = new LocalStorageService(tmpDir);

  const testKey = `test_rec_${Date.now()}`;
  const testData = Buffer.from('RIFF mock webm binary payload 1234567890');

  // 1. Upload
  const result = await storage.upload(testData, { key: testKey, contentType: 'audio/webm' });
  assert.strictEqual(result.key, testKey);
  assert.strictEqual(result.url, `/api/recordings/${testKey}`);
  assert.strictEqual(result.size, testData.length);

  // 2. Stream Range (HTTP 206 Partial Content)
  const streamResult = await storage.getStream(testKey, { start: 0, end: 10 });
  assert.ok(streamResult !== null);
  assert.strictEqual(streamResult.contentLength, 11);
  assert.strictEqual(streamResult.contentRange, `bytes 0-10/${testData.length}`);

  // Drain the stream so file handle is closed
  const chunks: Buffer[] = [];
  for await (const chunk of streamResult.stream as AsyncIterable<Buffer | Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  assert.strictEqual(Buffer.concat(chunks).length, 11);

  // 3. Delete
  const deleted = await storage.delete(testKey);
  assert.strictEqual(deleted, true);

  // 4. Verify stream returns null after deletion
  const afterDelete = await storage.getStream(testKey);
  assert.strictEqual(afterDelete, null);

  // Clean up directory
  if (fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LocalStorageService Security: rejects directory traversal path attack keys', async () => {
  const storage = new LocalStorageService();
  const dangerousKeys = [
    '../../etc/passwd',
    '..\\..\\windows\\system32',
    'nested/folder/traversal',
    'test;rm -rf /',
    'bad key with spaces',
  ];

  for (const badKey of dangerousKeys) {
    await assert.rejects(
      async () => {
        await storage.upload(Buffer.from('bad'), { key: badKey });
      },
      /Invalid storage key/i,
      `Should reject malicious key: ${badKey}`
    );
  }
});

test('S3StorageService: uploads and streams object via S3 adapter', async () => {
  const s3 = new S3StorageService({ bucket: 'my-voice-bucket', region: 'eu-west-1' });
  const key = `cloud_rec_${Date.now()}`;
  const payload = Buffer.from('Mock S3 binary payload');

  const uploadResult = await s3.upload(payload, { key, contentType: 'audio/webm' });
  assert.strictEqual(uploadResult.key, key);
  assert.ok(uploadResult.url.includes('my-voice-bucket'));

  const streamResult = await s3.getStream(key, { start: 0, end: 5 });
  assert.ok(streamResult !== null);
  assert.strictEqual(streamResult.contentLength, 6);

  const deleted = await s3.delete(key);
  assert.strictEqual(deleted, true);
});

// ============================================================================
// DATABASE & REPOSITORY TENANT ISOLATION TESTS
// ============================================================================

test('Database Repository: strictly scopes utterances by tenant userId', async () => {
  const dbAdapter = new SQLiteDatabaseAdapter();
  const utterances = dbAdapter.getUtterances();

  const userA = `user_a_${Date.now()}`;
  const userB = `user_b_${Date.now()}`;

  const uttA = `utt_a_${Date.now()}`;
  const uttB = `utt_b_${Date.now()}`;

  // Insert utterance for user A
  await utterances.createUtterance({
    id: uttA,
    userId: userA,
    text: 'User A private transcript clause.',
    createdAt: new Date(),
  });

  // Insert utterance for user B
  await utterances.createUtterance({
    id: uttB,
    userId: userB,
    text: 'User B private transcript clause.',
    createdAt: new Date(),
  });

  // User A should only see user A's records
  const listA = await utterances.listByUser(userA);
  assert.strictEqual(listA.items.length, 1);
  assert.strictEqual(listA.items[0].id, uttA);

  // User B should only see user B's records
  const listB = await utterances.listByUser(userB);
  assert.strictEqual(listB.items.length, 1);
  assert.strictEqual(listB.items[0].id, uttB);

  // User A cannot star User B's utterance
  const starOther = await utterances.setStarred(uttB, userA, true);
  assert.strictEqual(starOther, false, 'User A must not be able to modify User B records');

  // User B can star own utterance
  const starOwn = await utterances.setStarred(uttB, userB, true);
  assert.strictEqual(starOwn, true);
});

test('Database Repository: DrizzleSessionRepository purges session and cascading utterances within transaction', async () => {
  const dbAdapter = new SQLiteDatabaseAdapter();
  const sessions = dbAdapter.getSessions();
  const utterances = dbAdapter.getUtterances();

  const userId = `tenant_purge_${Date.now()}`;
  const sessionId = `sess_purge_${Date.now()}`;
  const uttId = `utt_purge_${Date.now()}`;

  await sessions.ensureSession(sessionId, userId, 'Purge Test Session');
  await utterances.createUtterance({
    id: uttId,
    userId,
    sessionId,
    text: 'Test utterance to be cascaded',
    createdAt: new Date(),
  });

  // Verify created
  const beforeList = await utterances.listByUser(userId);
  assert.strictEqual(beforeList.items.length, 1);

  // Purge session transactionally
  const purgeResult = await sessions.purgeSession(sessionId, userId);
  assert.strictEqual(purgeResult.audioUrl, null);

  // Verify cascaded deletion
  const afterList = await utterances.listByUser(userId);
  assert.strictEqual(afterList.items.length, 0);

  // Verify deleteSession method executes safely within transaction
  await sessions.deleteSession(sessionId, userId);
});

// ============================================================================
// AUTH SERVICE ADAPTER TESTS
// ============================================================================

test('LocalAuthService: returns local desktop session with zero configuration', async () => {
  const auth = new LocalAuthService();
  const session = await auth.getSession();

  assert.ok(session !== null);
  assert.strictEqual(session.userId, 'local_user');
  assert.strictEqual(session.tenantId, 'local_tenant');
  assert.strictEqual(session.role, 'user');
});

test('SupabaseAuthService: decodes bearer JWT and extracts tenant claims', async () => {
  const auth = new SupabaseAuthService();

  // Create mock JWT payload: { sub: 'user_123', org_id: 'org_corp_456', email: 'test@corp.com', role: 'coach' }
  const payload = {
    sub: 'user_123',
    org_id: 'org_corp_456',
    email: 'test@corp.com',
    role: 'coach',
  };
  const token = `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

  const mockReq = {
    headers: {
      get: (h: string) => (h === 'authorization' ? `Bearer ${token}` : null),
    },
  };

  const session = await auth.getSession(mockReq);
  assert.ok(session !== null);
  assert.strictEqual(session.userId, 'user_123');
  assert.strictEqual(session.tenantId, 'org_corp_456');
  assert.strictEqual(session.role, 'coach');

  // Rejection when header missing
  await assert.rejects(
    async () => {
      await auth.requireSession({});
    },
    /401 Unauthorized/i
  );
});

test('SupabaseAuthService: rejects expired JWT tokens with 401 and accepts valid future exp', async () => {
  const auth = new SupabaseAuthService();

  const nowSec = Math.floor(Date.now() / 1000);
  const expiredPayload = {
    sub: 'user_expired',
    exp: nowSec - 3600, // 1 hour ago
  };
  const expiredToken = `header.${Buffer.from(JSON.stringify(expiredPayload)).toString('base64url')}.sig`;
  const expiredReq = {
    headers: {
      get: (h: string) => (h === 'authorization' ? `Bearer ${expiredToken}` : null),
    },
  };

  const expiredSession = await auth.getSession(expiredReq);
  assert.strictEqual(expiredSession, null);
  await assert.rejects(
    async () => {
      await auth.requireSession(expiredReq);
    },
    /401 Unauthorized/i
  );

  // Valid token with future exp
  const validPayload = {
    sub: 'user_valid',
    exp: nowSec + 3600, // 1 hour in future
  };
  const validToken = `header.${Buffer.from(JSON.stringify(validPayload)).toString('base64url')}.sig`;
  const validReq = {
    headers: {
      get: (h: string) => (h === 'authorization' ? `Bearer ${validToken}` : null),
    },
  };

  const validSession = await auth.getSession(validReq);
  assert.ok(validSession !== null);
  assert.strictEqual(validSession.userId, 'user_valid');
});

test('ClerkAuthService: decodes Clerk token and extracts tenant org claims', async () => {
  const auth = new ClerkAuthService();

  const payload = {
    sub: 'clerk_user_789',
    org_id: 'org_enterprise_999',
    email: 'ceo@enterprise.com',
    org_role: 'org:admin',
  };
  const token = `hdr.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

  const mockReq = {
    headers: {
      authorization: `Bearer ${token}`,
    },
  };

  const session = await auth.getSession(mockReq);
  assert.ok(session !== null);
  assert.strictEqual(session.userId, 'clerk_user_789');
  assert.strictEqual(session.tenantId, 'org_enterprise_999');
  assert.strictEqual(session.role, 'admin');
});

test('ClerkAuthService: rejects expired tokens and accepts valid future exp', async () => {
  const auth = new ClerkAuthService();

  const nowSec = Math.floor(Date.now() / 1000);
  const expiredPayload = {
    sub: 'clerk_expired',
    exp: nowSec - 300,
  };
  const expiredToken = `hdr.${Buffer.from(JSON.stringify(expiredPayload)).toString('base64url')}.sig`;
  const expiredReq = {
    headers: {
      authorization: `Bearer ${expiredToken}`,
    },
  };

  const expiredSession = await auth.getSession(expiredReq);
  assert.strictEqual(expiredSession, null);
  await assert.rejects(
    async () => {
      await auth.requireSession(expiredReq);
    },
    /401 Unauthorized/i
  );

  // Valid token with future exp
  const validPayload = {
    sub: 'clerk_valid',
    exp: nowSec + 3600,
  };
  const validToken = `hdr.${Buffer.from(JSON.stringify(validPayload)).toString('base64url')}.sig`;
  const validReq = {
    headers: {
      authorization: `Bearer ${validToken}`,
    },
  };

  const validSession = await auth.getSession(validReq);
  assert.ok(validSession !== null);
  assert.strictEqual(validSession.userId, 'clerk_valid');
});

// ============================================================================
// DI CONTAINER TESTS
// ============================================================================

test('ServiceContainer: creates default zero-cloud container and supports custom drivers', () => {
  const defaultContainer = createServiceContainer();
  assert.ok(defaultContainer.storage instanceof LocalStorageService);
  assert.ok(defaultContainer.database instanceof SQLiteDatabaseAdapter);
  assert.ok(defaultContainer.auth instanceof LocalAuthService);

  const cloudContainer = createServiceContainer({
    storageDriver: 's3',
    authDriver: 'supabase',
  });
  assert.ok(cloudContainer.storage instanceof S3StorageService);
  assert.ok(cloudContainer.auth instanceof SupabaseAuthService);
});
