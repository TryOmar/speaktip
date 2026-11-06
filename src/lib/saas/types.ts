import { Readable } from 'stream';

// ============================================================================
// STORAGE PORT CONTRACTS
// ============================================================================

export interface StorageUploadOptions {
  key: string;
  contentType?: string;
  metadata?: Record<string, string>;
  isPublic?: boolean;
}

export interface StorageUploadResult {
  key: string;
  url: string;
  size: number;
  etag?: string;
}

export interface StorageStreamResult {
  stream: NodeJS.ReadableStream | ReadableStream | Readable;
  contentLength: number;
  contentType: string;
  contentRange?: string;
  acceptRanges?: string;
}

export interface IStorageService {
  upload(data: Buffer | Uint8Array, options: StorageUploadOptions): Promise<StorageUploadResult>;
  getUrl(key: string, options?: { expiresInSeconds?: number }): Promise<string>;
  getStream(key: string, range?: { start: number; end?: number }): Promise<StorageStreamResult | null>;
  delete(key: string): Promise<boolean>;
  sweepOrphans(referencedKeys: Set<string>, maxAgeMs?: number): Promise<string[]>;
}

// ============================================================================
// DATABASE & REPOSITORY CONTRACTS
// ============================================================================

export interface PaginationCursor {
  limit?: number;
  cursor?: string | null;
}

export interface CreateUtteranceInput {
  id: string;
  sessionId?: string | null;
  userId: string;
  text: string;
  language?: string;
  isStarred?: boolean;
  audioUrl?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  createdAt: Date;
}

export interface UtteranceFilters {
  search?: string;
  starredOnly?: boolean;
  category?: string;
}

export interface UtteranceRecord {
  id: string;
  sessionId: string | null;
  userId: string | null;
  text: string;
  language: string | null;
  isStarred: boolean | null;
  audioUrl: string | null;
  audioStartMs: number | null;
  audioEndMs: number | null;
  createdAt: Date;
}

export interface IUtteranceRepository {
  createUtterance(data: CreateUtteranceInput): Promise<void>;
  listByUser(
    userId: string,
    filters?: UtteranceFilters,
    pagination?: PaginationCursor
  ): Promise<{ items: UtteranceRecord[]; nextCursor?: string | null }>;
  setStarred(utteranceId: string, userId: string, isStarred: boolean): Promise<boolean>;
  deleteBySession(sessionId: string, userId: string): Promise<number>;
}

export interface ISessionRepository {
  ensureSession(sessionId: string, userId: string, title?: string): Promise<void>;
  updateSessionAudio(sessionId: string, userId: string, audioUrl: string, durationSeconds?: number): Promise<void>;
  purgeSession(sessionId: string, userId: string): Promise<{ audioUrl: string | null }>;
  deleteSession(sessionId: string, userId: string): Promise<void>;
}

export interface ISrsRepository {
  getDueQueue(userId: string, options?: { newCardsLimit?: number; reviewCardsLimit?: number }): Promise<unknown>;
  recordReview(submission: { srsItemId: string; quality: number; accuracyPercent?: number }): Promise<unknown>;
  createCard(input: {
    userId?: string;
    utteranceId?: string;
    feedbackId?: string;
    promptText: string;
    targetText: string;
    clozeText?: string;
  }): Promise<string>;
}

export interface IDatabaseAdapter {
  readonly driver: 'sqlite' | 'postgres';
  getUtterances(): IUtteranceRepository;
  getSessions(): ISessionRepository;
  getSrs(): ISrsRepository;
}

// ============================================================================
// AUTHENTICATION CONTRACTS
// ============================================================================

export interface UserSession {
  userId: string;
  tenantId: string;
  email?: string | null;
  name?: string | null;
  role: 'user' | 'coach' | 'admin';
  isAnonymous?: boolean;
}

export interface IAuthService {
  readonly driver: 'local' | 'supabase' | 'clerk';
  getSession(req?: unknown): Promise<UserSession | null>;
  getCurrentUser?(req?: unknown): Promise<UserSession>;
  requireSession(req?: unknown): Promise<UserSession>;
}
