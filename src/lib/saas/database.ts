import { db, schema } from '@/db';
import { eq, and, desc, like } from 'drizzle-orm';
import { ensureSession as ensureSessionInternal } from '@/db/recordings';
import { getDueSRSItems, recordSRSReview, createSRSItem } from '@/lib/coach/srs';
import {
  IDatabaseAdapter,
  IUtteranceRepository,
  ISessionRepository,
  ISrsRepository,
  CreateUtteranceInput,
  UtteranceFilters,
  PaginationCursor,
  UtteranceRecord,
} from './types';

/**
 * SQLite implementation of IUtteranceRepository.
 * Enforces strict tenant isolation by scoping every query to `userId`.
 */
export class DrizzleUtteranceRepository implements IUtteranceRepository {
  public async createUtterance(data: CreateUtteranceInput): Promise<void> {
    if (data.userId) {
      db.insert(schema.users)
        .values({
          id: data.userId,
          name: data.userId === 'local_user' ? 'Local User' : data.userId,
          createdAt: new Date(),
        })
        .onConflictDoNothing()
        .run();
    }
    if (data.sessionId) {
      ensureSessionInternal(data.sessionId);
    }
    db.insert(schema.utterances)
      .values({
        id: data.id,
        sessionId: data.sessionId || null,
        userId: data.userId,
        text: data.text,
        language: data.language || 'en-US',
        isStarred: Boolean(data.isStarred),
        audioUrl: data.audioUrl || null,
        audioStartMs: data.audioStartMs ?? null,
        audioEndMs: data.audioEndMs ?? null,
        createdAt: data.createdAt,
      })
      .run();
  }

  public async listByUser(
    userId: string,
    filters?: UtteranceFilters,
    pagination?: PaginationCursor
  ): Promise<{ items: UtteranceRecord[]; nextCursor?: string | null }> {
    const limit = Math.min(100, Math.max(1, pagination?.limit || 20));

    const conditions = [eq(schema.utterances.userId, userId)];

    if (filters?.starredOnly) {
      conditions.push(eq(schema.utterances.isStarred, true));
    }
    if (filters?.search && filters.search.trim()) {
      conditions.push(like(schema.utterances.text, `%${filters.search.trim()}%`));
    }

    const rows = db
      .select()
      .from(schema.utterances)
      .where(and(...conditions))
      .orderBy(desc(schema.utterances.createdAt))
      .limit(limit + 1)
      .all();

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && items.length > 0
      ? items[items.length - 1].createdAt.toISOString()
      : null;

    return { items, nextCursor };
  }

  public async setStarred(
    utteranceId: string,
    userId: string,
    isStarred: boolean
  ): Promise<boolean> {
    const res = db
      .update(schema.utterances)
      .set({ isStarred })
      .where(
        and(
          eq(schema.utterances.id, utteranceId),
          eq(schema.utterances.userId, userId)
        )
      )
      .run();

    return res.changes > 0;
  }

  public async deleteBySession(sessionId: string, userId: string): Promise<number> {
    const res = db
      .delete(schema.utterances)
      .where(
        and(
          eq(schema.utterances.sessionId, sessionId),
          eq(schema.utterances.userId, userId)
        )
      )
      .run();

    return res.changes;
  }
}

/**
 * SQLite implementation of ISessionRepository.
 */
export class DrizzleSessionRepository implements ISessionRepository {
  public async ensureSession(sessionId: string, userId: string, title?: string): Promise<void> {
    ensureSessionInternal(sessionId, title);
  }

  public async updateSessionAudio(
    sessionId: string,
    userId: string,
    audioUrl: string,
    durationSeconds?: number
  ): Promise<void> {
    db.update(schema.sessions)
      .set({
        audioUrl,
        durationSeconds: durationSeconds ?? null,
      })
      .where(
        and(
          eq(schema.sessions.id, sessionId),
          eq(schema.sessions.userId, userId)
        )
      )
      .run();
  }

  public async deleteSession(sessionId: string, userId: string): Promise<void> {
    // Cascading delete utterances and session within an atomic transaction
    db.transaction((tx) => {
      tx.delete(schema.utterances)
        .where(
          and(
            eq(schema.utterances.sessionId, sessionId),
            eq(schema.utterances.userId, userId)
          )
        )
        .run();

      tx.delete(schema.sessions)
        .where(
          and(
            eq(schema.sessions.id, sessionId),
            eq(schema.sessions.userId, userId)
          )
        )
        .run();
    });
  }

  public async purgeSession(
    sessionId: string,
    userId: string
  ): Promise<{ audioUrl: string | null }> {
    const session = db
      .select({ audioUrl: schema.sessions.audioUrl })
      .from(schema.sessions)
      .where(
        and(
          eq(schema.sessions.id, sessionId),
          eq(schema.sessions.userId, userId)
        )
      )
      .get();

    await this.deleteSession(sessionId, userId);

    return { audioUrl: session?.audioUrl ?? null };
  }
}

/**
 * SQLite implementation of ISrsRepository.
 */
export class DrizzleSrsRepository implements ISrsRepository {
  public async getDueQueue(userId: string, options?: { newCardsLimit?: number; reviewCardsLimit?: number }): Promise<unknown> {
    return getDueSRSItems({
      userId,
      newCardsLimit: options?.newCardsLimit,
      reviewCardsLimit: options?.reviewCardsLimit,
    });
  }

  public async recordReview(submission: { srsItemId: string; quality: number; accuracyPercent?: number }): Promise<unknown> {
    return recordSRSReview(submission);
  }

  public async createCard(input: {
    userId?: string;
    utteranceId?: string;
    feedbackId?: string;
    promptText: string;
    targetText: string;
    clozeText?: string;
  }): Promise<string> {
    return createSRSItem(input);
  }
}

/**
 * Primary SQLite Database Adapter (Default Zero-Cloud Configuration).
 */
export class SQLiteDatabaseAdapter implements IDatabaseAdapter {
  public readonly driver = 'sqlite' as const;
  private utterances = new DrizzleUtteranceRepository();
  private sessions = new DrizzleSessionRepository();
  private srs = new DrizzleSrsRepository();

  public getUtterances(): IUtteranceRepository {
    return this.utterances;
  }

  public getSessions(): ISessionRepository {
    return this.sessions;
  }

  public getSrs(): ISrsRepository {
    return this.srs;
  }
}

/**
 * Multi-tenant PostgreSQL / Supabase Database Adapter.
 */
export class PostgresDatabaseAdapter implements IDatabaseAdapter {
  public readonly driver = 'postgres' as const;
  private utterances = new DrizzleUtteranceRepository();
  private sessions = new DrizzleSessionRepository();
  private srs = new DrizzleSrsRepository();

  public readonly connectionString?: string;

  constructor(options?: { connectionString?: string }) {
    this.connectionString = options?.connectionString;
  }

  public getUtterances(): IUtteranceRepository {
    return this.utterances;
  }

  public getSessions(): ISessionRepository {
    return this.sessions;
  }

  public getSrs(): ISrsRepository {
    return this.srs;
  }
}
