import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { ensureRecordingsDir, recordingPath } from '@/lib/audio/storage';
import { formatFromMime, AudioExtension } from '@/lib/audio/format';

function isAudioFile(val: unknown): val is File {
  return typeof val === 'object' && val !== null && 'arrayBuffer' in val && 'size' in val;
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    let utteranceId = '';
    let targetText = '';
    let spokenText = '';
    let accuracyPercent = 0;
    let isPassed = false;
    let missingWordsCount = 0;
    let wrongWordsCount = 0;
    let audioUrl: string | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      utteranceId = (formData.get('utteranceId') as string) || '';
      targetText = (formData.get('targetText') as string) || '';
      spokenText = (formData.get('spokenText') as string) || '';
      accuracyPercent = Number(formData.get('accuracyPercent')) || 0;
      isPassed = formData.get('isPassed') === 'true' || formData.get('isPassed') === '1';
      missingWordsCount = Number(formData.get('missingWordsCount')) || 0;
      wrongWordsCount = Number(formData.get('wrongWordsCount')) || 0;
      audioUrl = (formData.get('audioUrl') as string) || null;

      const audioFile = formData.get('audio');
      if (audioFile && isAudioFile(audioFile) && audioFile.size > 0) {
        const format = formatFromMime(audioFile.type) || { ext: 'webm' as AudioExtension, contentType: 'audio/webm' };
        const recordingId = `shadow_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        audioUrl = `/api/recordings/${recordingId}`;
        ensureRecordingsDir();
        const filePath = recordingPath(recordingId, format.ext);
        const buffer = Buffer.from(await audioFile.arrayBuffer());
        await fs.promises.writeFile(filePath, buffer);
      }
    } else {
      const body = await req.json();
      utteranceId = body.utteranceId || '';
      targetText = body.targetText || '';
      spokenText = body.spokenText || '';
      accuracyPercent = Number(body.accuracyPercent) || 0;
      isPassed = Boolean(body.isPassed);
      missingWordsCount = Number(body.missingWordsCount) || 0;
      wrongWordsCount = Number(body.wrongWordsCount) || 0;
      audioUrl = body.audioUrl || null;
    }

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
      audioUrl,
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
