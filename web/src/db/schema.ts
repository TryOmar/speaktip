import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email'),
  name: text('name').default('Local User'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id).default('local_user'),
  title: text('title').notNull(),
  audioUrl: text('audio_url'),
  durationSeconds: integer('duration_seconds'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const utterances = sqliteTable('utterances', {
  id: text('id').primaryKey(), // 10-char hex
  sessionId: text('session_id').references(() => sessions.id),
  userId: text('user_id').references(() => users.id).default('local_user'),
  text: text('text').notNull(),
  language: text('language').default('en-US'),
  isStarred: integer('is_starred', { mode: 'boolean' }).default(false),
  audioUrl: text('audio_url'),
  audioStartMs: integer('audio_start_ms'),
  audioEndMs: integer('audio_end_ms'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const feedback = sqliteTable('feedback', {
  id: text('id').primaryKey(),
  utteranceId: text('utterance_id').references(() => utterances.id).notNull(),
  hasError: integer('has_error', { mode: 'boolean' }).notNull(),
  original: text('original').notNull(),
  corrected: text('corrected').notNull(),
  errorSpan: text('error_span').default(''),
  correctedSpan: text('corrected_span').default(''),
  category: text('category').default('Grammar'), // Grammar, Verb Tense, Preposition, Word Choice, Phrasing
  reason: text('reason').notNull(),
  betterNativeAlternative: text('better_native_alternative').notNull(),
  latencyMs: integer('latency_ms').default(0),
  backendUsed: text('backend_used').default('groq'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const shadowingAttempts = sqliteTable('shadowing_attempts', {
  id: text('id').primaryKey(),
  utteranceId: text('utterance_id').references(() => utterances.id).notNull(),
  targetText: text('target_text').notNull(),
  spokenText: text('spoken_text').notNull(),
  accuracyPercent: integer('accuracy_percent').notNull(),
  isPassed: integer('is_passed', { mode: 'boolean' }).notNull(),
  missingWordsCount: integer('missing_words_count').default(0),
  wrongWordsCount: integer('wrong_words_count').default(0),
  audioUrl: text('audio_url'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const srsItems = sqliteTable('srs_items', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id).default('local_user'),
  utteranceId: text('utterance_id').references(() => utterances.id),
  feedbackId: text('feedback_id').references(() => feedback.id),
  promptText: text('prompt_text').notNull(),
  targetText: text('target_text').notNull(),
  clozeText: text('cloze_text'),
  repetitionNumber: integer('repetition_number').default(0),
  easinessFactor: real('easiness_factor').default(2.5),
  intervalDays: integer('interval_days').default(0),
  dueDate: integer('due_date', { mode: 'timestamp' }).notNull(),
  lastReviewedAt: integer('last_reviewed_at', { mode: 'timestamp' }),
  lapsesCount: integer('lapses_count').default(0),
  totalReviews: integer('total_reviews').default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

export const srsReviews = sqliteTable('srs_reviews', {
  id: text('id').primaryKey(),
  srsItemId: text('srs_item_id').references(() => srsItems.id).notNull(),
  quality: integer('quality').notNull(),
  accuracyPercent: integer('accuracy_percent'),
  previousInterval: integer('previous_interval').notNull(),
  newInterval: integer('new_interval').notNull(),
  previousEf: real('previous_ef').notNull(),
  newEf: real('new_ef').notNull(),
  reviewedAt: integer('reviewed_at', { mode: 'timestamp' }).notNull(),
});

