'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

interface StatsData {
  totalUtterances: number;
  totalEvaluated: number;
  totalErrors: number;
  accuracyPercent: number;
  avgLatencyMs: number;
  categories: { category: string; count: number }[];
  shadowing?: {
    totalAttempts: number;
    totalPassed: number;
    avgAccuracy: number;
    passRate: number;
  };
}

export default function AnalyticsPage() {
  const [stats, setStats] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        const res = await fetch('/api/stats');
        const data = await res.json();
        if (data.success) {
          setStats(data.stats);
        }
      } catch (err) {
        console.error('Failed to load stats:', err);
      } finally {
        setLoading(false);
      }
    }
    loadStats();
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col px-4 pb-8 pt-5 sm:px-6 sm:pt-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Analytics
        </h1>
        <p className="mt-1 text-sm text-muted">
          Accuracy, recurring corrections, and coach response time across your
          sessions.
        </p>
      </div>

      {loading ? (
        <div className="mt-5 flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-6 py-20 text-xs text-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Calculating metrics
        </div>
      ) : !stats || stats.totalEvaluated === 0 ? (
        <div className="mt-5 rounded-xl border border-line bg-surface px-6 py-16 text-center">
          <p className="text-sm font-medium text-ink">No data yet</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted">
            Speak on the practice page to build your accuracy and correction
            profile.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-muted">Accuracy rate</p>
              <p className="tnum mt-2 text-2xl font-semibold tracking-tight text-positive sm:text-3xl">
                {stats.accuracyPercent}%
              </p>
              <p className="mt-1 text-xs text-muted">Error-free delivery</p>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-muted">Sentences evaluated</p>
              <p className="tnum mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                {stats.totalEvaluated}
              </p>
              <p className="mt-1 text-xs text-muted">Spoken clauses</p>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-muted">Corrections</p>
              <p className="tnum mt-2 text-2xl font-semibold tracking-tight text-negative sm:text-3xl">
                {stats.totalErrors}
              </p>
              <p className="mt-1 text-xs text-muted">Targeted tips</p>
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-muted">Average latency</p>
              <p className="tnum mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                {stats.avgLatencyMs}
                <span className="ml-1 text-sm font-normal text-muted">ms</span>
              </p>
              <p className="mt-1 text-xs text-muted">Coach response</p>
            </div>
          </div>

          <section
            className="mt-3 rounded-xl border border-line bg-surface"
            aria-labelledby="focus-areas"
          >
            <header className="border-b border-rule px-4 py-3">
              <h2
                id="focus-areas"
                className="text-sm font-medium text-ink"
              >
                Focus areas
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Corrections grouped by grammar category.
              </p>
            </header>

            {stats.categories.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-muted">
                No corrections logged. Keep speaking to confirm the pattern.
              </p>
            ) : (
              <div className="divide-y divide-rule px-4">
                {stats.categories.map((category) => {
                  const percent = Math.round(
                    (category.count / (stats.totalErrors || 1)) * 100
                  );
                  return (
                    <div key={category.category} className="py-3">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-medium text-ink">
                          {category.category}
                        </span>
                        <span className="tnum text-xs text-muted">
                          {category.count}{' '}
                          {category.count === 1 ? 'instance' : 'instances'} ·{' '}
                          {percent}%
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-active">
                        <div
                          className="h-full rounded-full bg-negative transition-[width] duration-500"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Shadowing Mastery Section */}
          <section
            className="mt-4 rounded-xl border border-line bg-surface"
            aria-labelledby="shadowing-heading"
          >
            <header className="border-b border-rule px-4 py-3">
              <h2
                id="shadowing-heading"
                className="text-sm font-medium text-ink"
              >
                Shadowing & Pronunciation Mastery
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Word-for-word spoken accuracy during shadowing drills.
              </p>
            </header>

            {!stats.shadowing || stats.shadowing.totalAttempts === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted">
                No shadowing drills recorded yet. Click the mic icon next to any correction on the practice page to practice speaking it.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                <div className="rounded-lg border border-line bg-surface2/60 p-3">
                  <p className="text-xs text-muted">Drills completed</p>
                  <p className="tnum mt-1.5 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                    {stats.shadowing.totalAttempts}
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">Recorded attempts</p>
                </div>

                <div className="rounded-lg border border-line bg-surface2/60 p-3">
                  <p className="text-xs text-muted">Drills passed</p>
                  <p className="tnum mt-1.5 text-xl font-semibold tracking-tight text-positive sm:text-2xl">
                    {stats.shadowing.totalPassed}
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">&ge;85% accuracy</p>
                </div>

                <div className="rounded-lg border border-line bg-surface2/60 p-3">
                  <p className="text-xs text-muted">Pass rate</p>
                  <p className="tnum mt-1.5 text-xl font-semibold tracking-tight text-positive sm:text-2xl">
                    {stats.shadowing.passRate}%
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">Overall pass ratio</p>
                </div>

                <div className="rounded-lg border border-line bg-surface2/60 p-3">
                  <p className="text-xs text-muted">Avg word match</p>
                  <p className="tnum mt-1.5 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                    {stats.shadowing.avgAccuracy}%
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">Word alignment score</p>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
