import { NextRequest, NextResponse } from 'next/server';
import {
  getDueSRSItems,
  recordSRSReview,
  createSRSItem,
  deriveSRSQuality,
} from '@/lib/coach/srs';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId') || 'local_user';
    const newLimit = parseInt(searchParams.get('newLimit') || '20', 10);
    const reviewLimit = parseInt(searchParams.get('reviewLimit') || '100', 10);

    const queue = getDueSRSItems({
      userId,
      newCardsLimit: Number.isFinite(newLimit) ? newLimit : 20,
      reviewCardsLimit: Number.isFinite(reviewLimit) ? reviewLimit : 100,
    });

    return NextResponse.json({
      success: true,
      dueReviews: queue.dueReviews,
      newItems: queue.newItems,
      totalDue: queue.totalDue,
    });
  } catch (err: unknown) {
    console.error('Error in GET /api/srs:', err);
    const msg = err instanceof Error ? err.message : 'Internal error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action = 'review' } = body;

    if (action === 'create') {
      const { promptText, targetText, clozeText, utteranceId, feedbackId, userId } = body;
      if (!promptText || !targetText) {
        return NextResponse.json(
          { success: false, error: 'promptText and targetText are required' },
          { status: 400 }
        );
      }

      const id = createSRSItem({
        promptText,
        targetText,
        clozeText,
        utteranceId,
        feedbackId,
        userId: userId || 'local_user',
      });

      return NextResponse.json({ success: true, id });
    }

    if (action === 'review') {
      const { srsItemId, quality, accuracyPercent, latencyMs, hintsUsed, silenceTimeout } = body;
      if (!srsItemId) {
        return NextResponse.json(
          { success: false, error: 'srsItemId is required' },
          { status: 400 }
        );
      }

      // Determine quality: either explicit user override or derived from speech metrics
      let effectiveQuality = quality;
      if (typeof effectiveQuality !== 'number') {
        if (typeof accuracyPercent === 'number') {
          effectiveQuality = deriveSRSQuality({
            accuracyPercent,
            latencyMs,
            hintsUsed,
            silenceTimeout,
          });
        } else {
          effectiveQuality = 3; // Neutral pass
        }
      }

      const result = recordSRSReview({
        srsItemId,
        quality: effectiveQuality,
        accuracyPercent,
      });

      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json(
      { success: false, error: `Unsupported action: ${action}` },
      { status: 400 }
    );
  } catch (err: unknown) {
    console.error('Error in POST /api/srs:', err);
    const msg = err instanceof Error ? err.message : 'Internal error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
