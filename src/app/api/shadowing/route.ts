import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      utteranceId,
      targetText,
      spokenText,
      accuracyPercent,
      isPassed,
      missingWordsCount = 0,
      wrongWordsCount = 0,
    } = body;

    if (!utteranceId || typeof utteranceId !== 'string') {
      return NextResponse.json({ error: 'Missing utteranceId' }, { status: 400 });
    }

    if (!targetText || typeof targetText !== 'string') {
      return NextResponse.json({ error: 'Missing targetText' }, { status: 400 });
    }

    const id = crypto.randomUUID();
    const now = new Date();

    const newAttempt = {
      id,
      utteranceId,
      targetText: targetText.trim(),
      spokenText: (spokenText || '').trim(),
      accuracyPercent: Math.max(0, Math.min(100, Math.round(Number(accuracyPercent) || 0))),
      isPassed: Boolean(isPassed),
      missingWordsCount: Math.max(0, Number(missingWordsCount) || 0),
      wrongWordsCount: Math.max(0, Number(wrongWordsCount) || 0),
      createdAt: now,
    };

    db.insert(schema.shadowingAttempts).values(newAttempt).run();

    return NextResponse.json({
      success: true,
      attempt: newAttempt,
    });
  } catch (error: unknown) {
    console.error('API /api/shadowing POST error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const utteranceId = searchParams.get('utteranceId');

    if (utteranceId) {
      const attempts = db
        .select()
        .from(schema.shadowingAttempts)
        .where(eq(schema.shadowingAttempts.utteranceId, utteranceId))
        .orderBy(desc(schema.shadowingAttempts.createdAt))
        .all();

      return NextResponse.json({
        success: true,
        count: attempts.length,
        attempts,
      });
    }

    // Default: fetch the 50 most recent shadowing attempts
    const recent = db
      .select()
      .from(schema.shadowingAttempts)
      .orderBy(desc(schema.shadowingAttempts.createdAt))
      .limit(50)
      .all();

    return NextResponse.json({
      success: true,
      count: recent.length,
      attempts: recent,
    });
  } catch (error: unknown) {
    console.error('API /api/shadowing GET error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
