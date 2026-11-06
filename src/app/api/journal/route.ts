import { NextRequest, NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { purgeSession } from '@/db/recordings';
import { recordingIdFromUrl } from '@/lib/audio/format';
import { removeRecordingFile } from '@/lib/audio/storage';
import { desc, eq, and, like, isNotNull, sql, lt } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const search = searchParams.get('q') || '';
    const starredOnly = searchParams.get('starred') === 'true';
    const limit = parseInt(searchParams.get('limit') || '100', 10);
    const cursor = searchParams.get('cursor');
    const cursorDate = cursor
      ? (!isNaN(Number(cursor)) ? new Date(Number(cursor)) : new Date(cursor))
      : null;

    if (limit <= 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        hasMore: false,
        nextCursor: null,
        data: [],
      });
    }

    const queryLimit = limit + 1;

    const rows = db
      .select({
        sessionId: schema.utterances.sessionId,
        utteranceId: schema.utterances.id,
        text: schema.utterances.text,
        isStarred: schema.utterances.isStarred,
        language: schema.utterances.language,
        audioUrl: schema.utterances.audioUrl,
        audioStartMs: schema.utterances.audioStartMs,
        audioEndMs: schema.utterances.audioEndMs,
        createdAt: schema.utterances.createdAt,
        feedbackId: schema.feedback.id,
        hasError: schema.feedback.hasError,
        original: schema.feedback.original,
        corrected: schema.feedback.corrected,
        errorSpan: schema.feedback.errorSpan,
        correctedSpan: schema.feedback.correctedSpan,
        category: schema.feedback.category,
        reason: schema.feedback.reason,
        betterNativeAlternative: schema.feedback.betterNativeAlternative,
        latencyMs: schema.feedback.latencyMs,
        backendUsed: schema.feedback.backendUsed,
      })
      .from(schema.utterances)
      .leftJoin(schema.feedback, eq(schema.utterances.id, schema.feedback.utteranceId))
      .where(
        and(
          starredOnly ? eq(schema.utterances.isStarred, true) : undefined,
          search ? like(schema.utterances.text, `%${search}%`) : undefined,
          cursorDate && !isNaN(cursorDate.getTime()) ? lt(schema.utterances.createdAt, cursorDate) : undefined
        )
      )
      .orderBy(desc(schema.utterances.createdAt))
      .limit(queryLimit)
      .all();

    const hasMore = rows.length > limit;
    const pagedRows = hasMore ? rows.slice(0, limit) : rows;
    const lastRow = pagedRows[pagedRows.length - 1];
    const nextCursor = hasMore && lastRow ? new Date(lastRow.createdAt).toISOString() : null;

    // Attach best shadowing attempt per utterance in O(1) time
    const shadowingBestRes = db
      .select({
        utteranceId: schema.shadowingAttempts.utteranceId,
        bestAccuracy: sql<number>`max(${schema.shadowingAttempts.accuracyPercent})`,
        anyPassed: sql<number>`max(case when ${schema.shadowingAttempts.isPassed} = 1 then 1 else 0 end)`,
        attemptsCount: sql<number>`count(*)`,
        audioUrl: sql<string | null>`max(case when ${schema.shadowingAttempts.audioUrl} is not null then ${schema.shadowingAttempts.audioUrl} else null end)`,
      })
      .from(schema.shadowingAttempts)
      .groupBy(schema.shadowingAttempts.utteranceId)
      .all();

    const shadowingMap = new Map<
      string,
      { bestAccuracy: number; isPassed: boolean; attemptsCount: number; audioUrl: string | null }
    >();
    for (const s of shadowingBestRes) {
      shadowingMap.set(s.utteranceId, {
        bestAccuracy: s.bestAccuracy,
        isPassed: s.anyPassed === 1,
        attemptsCount: s.attemptsCount,
        audioUrl: s.audioUrl ?? null,
      });
    }

    const data = pagedRows.map((r) => ({
      ...r,
      shadowing: shadowingMap.get(r.utteranceId) ?? null,
    }));

    return NextResponse.json({
      success: true,
      count: data.length,
      hasMore,
      nextCursor,
      data,
    });
  } catch (error: unknown) {
    console.error('API /api/journal error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { utteranceId, isStarred } = body;

    if (!utteranceId) {
      return NextResponse.json({ error: 'Missing utteranceId' }, { status: 400 });
    }

    db.update(schema.utterances)
      .set({ isStarred: !!isStarred })
      .where(eq(schema.utterances.id, utteranceId))
      .run();

    return NextResponse.json({ success: true, utteranceId, isStarred: !!isStarred });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const sessionId = (searchParams.get('sessionId') || '').trim();

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
    }

    const session = db
      .select({ audioUrl: schema.sessions.audioUrl })
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId))
      .get();

    let audioUrl = session?.audioUrl || null;

    // Legacy sessions never got a parent row; fall back to an utterance.
    if (!audioUrl) {
      const utterance = db
        .select({ audioUrl: schema.utterances.audioUrl })
        .from(schema.utterances)
        .where(
          and(
            eq(schema.utterances.sessionId, sessionId),
            isNotNull(schema.utterances.audioUrl)
          )
        )
        .get();
      audioUrl = utterance?.audioUrl || null;
    }

    let audioDeleted = false;
    const recordingId = recordingIdFromUrl(audioUrl);
    if (recordingId) {
      audioDeleted = removeRecordingFile(recordingId);
    }

    purgeSession(sessionId);

    return NextResponse.json({ success: true, sessionId, audioDeleted, purged: true });
  } catch (error) {
    console.error('API /api/journal DELETE error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
