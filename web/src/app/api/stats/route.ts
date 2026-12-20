import { NextResponse } from 'next/server';
import { db, schema } from '@/db';
import { sql } from 'drizzle-orm';

export async function GET() {
  try {
    const totalUtterancesRes = db
      .select({ count: sql<number>`count(*)` })
      .from(schema.utterances)
      .get();
    const totalUtterances = totalUtterancesRes?.count || 0;

    const feedbackStatsRes = db
      .select({
        totalEvaluated: sql<number>`count(*)`,
        totalErrors: sql<number>`sum(case when ${schema.feedback.hasError} = 1 then 1 else 0 end)`,
        avgLatency: sql<number>`avg(${schema.feedback.latencyMs})`,
      })
      .from(schema.feedback)
      .get();

    const totalEvaluated = feedbackStatsRes?.totalEvaluated || 0;
    const totalErrors = feedbackStatsRes?.totalErrors || 0;
    const avgLatency = Math.round(feedbackStatsRes?.avgLatency || 0);

    const accuracyPercent =
      totalEvaluated > 0
        ? Math.round(((totalEvaluated - totalErrors) / totalEvaluated) * 100)
        : 100;

    // Category breakdown
    const categoryRows = db
      .select({
        category: schema.feedback.category,
        count: sql<number>`count(*)`,
      })
      .from(schema.feedback)
      .where(sql`${schema.feedback.hasError} = 1`)
      .groupBy(schema.feedback.category)
      .all();

    // Shadowing metrics
    const shadowingStatsRes = db
      .select({
        totalAttempts: sql<number>`count(*)`,
        totalPassed: sql<number>`sum(case when ${schema.shadowingAttempts.isPassed} = 1 then 1 else 0 end)`,
        avgAccuracy: sql<number>`avg(${schema.shadowingAttempts.accuracyPercent})`,
      })
      .from(schema.shadowingAttempts)
      .get();

    const totalShadowingAttempts = shadowingStatsRes?.totalAttempts || 0;
    const totalShadowingPassed = shadowingStatsRes?.totalPassed || 0;
    const avgShadowingAccuracy = Math.round(shadowingStatsRes?.avgAccuracy || 0);
    const shadowingPassRate =
      totalShadowingAttempts > 0
        ? Math.round((totalShadowingPassed / totalShadowingAttempts) * 100)
        : 0;

    return NextResponse.json({
      success: true,
      stats: {
        totalUtterances,
        totalEvaluated,
        totalErrors,
        accuracyPercent,
        avgLatencyMs: avgLatency,
        categories: categoryRows,
        shadowing: {
          totalAttempts: totalShadowingAttempts,
          totalPassed: totalShadowingPassed,
          avgAccuracy: avgShadowingAccuracy,
          passRate: shadowingPassRate,
        },
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error('API /api/stats error:', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
