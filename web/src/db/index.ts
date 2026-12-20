import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import path from 'path';
import fs from 'fs';

// Ensure data directory and recordings directory exist
const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const recordingsDir = path.resolve(dataDir, 'recordings');
if (!fs.existsSync(recordingsDir)) {
  fs.mkdirSync(recordingsDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'voice_coach.db');
const sqlite = new Database(dbPath);

// Enable WAL mode for high performance concurrent reads/writes
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('busy_timeout = 5000');

// Ensure tables exist
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT,
    name TEXT DEFAULT 'Local User',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT DEFAULT 'local_user' REFERENCES users(id),
    title TEXT NOT NULL,
    audio_url TEXT,
    duration_seconds INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS utterances (
    id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES sessions(id),
    user_id TEXT DEFAULT 'local_user' REFERENCES users(id),
    text TEXT NOT NULL,
    language TEXT DEFAULT 'en-US',
    is_starred INTEGER DEFAULT 0,
    audio_url TEXT,
    audio_start_ms INTEGER,
    audio_end_ms INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    utterance_id TEXT NOT NULL REFERENCES utterances(id),
    has_error INTEGER NOT NULL,
    original TEXT NOT NULL,
    corrected TEXT NOT NULL,
    error_span TEXT DEFAULT '',
    corrected_span TEXT DEFAULT '',
    category TEXT DEFAULT 'Grammar',
    reason TEXT NOT NULL,
    better_native_alternative TEXT NOT NULL,
    latency_ms INTEGER DEFAULT 0,
    backend_used TEXT DEFAULT 'groq',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shadowing_attempts (
    id TEXT PRIMARY KEY,
    utterance_id TEXT NOT NULL REFERENCES utterances(id),
    target_text TEXT NOT NULL,
    spoken_text TEXT NOT NULL,
    accuracy_percent INTEGER NOT NULL,
    is_passed INTEGER NOT NULL,
    missing_words_count INTEGER DEFAULT 0,
    wrong_words_count INTEGER DEFAULT 0,
    audio_url TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS srs_items (
    id TEXT PRIMARY KEY,
    user_id TEXT DEFAULT 'local_user' REFERENCES users(id),
    utterance_id TEXT REFERENCES utterances(id),
    feedback_id TEXT REFERENCES feedback(id),
    prompt_text TEXT NOT NULL,
    target_text TEXT NOT NULL,
    cloze_text TEXT,
    repetition_number INTEGER DEFAULT 0,
    easiness_factor REAL DEFAULT 2.5,
    interval_days INTEGER DEFAULT 0,
    due_date INTEGER NOT NULL,
    last_reviewed_at INTEGER,
    lapses_count INTEGER DEFAULT 0,
    total_reviews INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS srs_reviews (
    id TEXT PRIMARY KEY,
    srs_item_id TEXT NOT NULL REFERENCES srs_items(id) ON DELETE CASCADE,
    quality INTEGER NOT NULL,
    accuracy_percent INTEGER,
    previous_interval INTEGER NOT NULL,
    new_interval INTEGER NOT NULL,
    previous_ef REAL NOT NULL,
    new_ef REAL NOT NULL,
    reviewed_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_srs_items_queue ON srs_items(user_id, due_date);

  INSERT OR IGNORE INTO users (id, name, created_at)
  VALUES ('local_user', 'Local User', ${Date.now()});
`);

// Safe migrations for existing SQLite databases
interface SqliteColumnInfo {
  name: string;
}

try {
  const utterancesCols = (sqlite.pragma('table_info(utterances)') as SqliteColumnInfo[]).map((c) => c.name);
  if (!utterancesCols.includes('audio_url')) {
    sqlite.exec('ALTER TABLE utterances ADD COLUMN audio_url TEXT;');
  }
  if (!utterancesCols.includes('audio_start_ms')) {
    sqlite.exec('ALTER TABLE utterances ADD COLUMN audio_start_ms INTEGER;');
  }
  if (!utterancesCols.includes('audio_end_ms')) {
    sqlite.exec('ALTER TABLE utterances ADD COLUMN audio_end_ms INTEGER;');
  }

  const sessionsCols = (sqlite.pragma('table_info(sessions)') as SqliteColumnInfo[]).map((c) => c.name);
  if (!sessionsCols.includes('audio_url')) {
    sqlite.exec('ALTER TABLE sessions ADD COLUMN audio_url TEXT;');
  }
  if (!sessionsCols.includes('duration_seconds')) {
    sqlite.exec('ALTER TABLE sessions ADD COLUMN duration_seconds INTEGER;');
  }

  const shadowingCols = (sqlite.pragma('table_info(shadowing_attempts)') as SqliteColumnInfo[]).map((c) => c.name);
  if (!shadowingCols.includes('audio_url')) {
    sqlite.exec('ALTER TABLE shadowing_attempts ADD COLUMN audio_url TEXT;');
  }
} catch (migErr) {
  console.warn('Migration note:', migErr);
}

export const db = drizzle(sqlite, { schema });
export { schema };
