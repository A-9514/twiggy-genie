import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  HelpCircle,
  History,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  EvalCheckStatus,
  EvalHistorySummary,
  EvalIntentResult,
  EvalReport,
} from '../types.ts';
import { api } from '../lib/api.ts';

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function checkStatusOf(chk: { passed: boolean; status?: EvalCheckStatus }): EvalCheckStatus {
  if (chk.status) return chk.status;
  return chk.passed ? 'pass' : 'fail';
}

interface ProgressState {
  mode: 'full' | 'rerun';
  completed: number;
  total: number;
  passed_so_far: number;
  unverified_so_far: number;
  failed_so_far: number;
}

export function EvalsView() {
  const [latestReport, setLatestReport] = useState<EvalReport | null>(null);
  const [activeReport, setActiveReport] = useState<EvalReport | null>(null);
  const [history, setHistory] = useState<EvalHistorySummary[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<'all' | 'pass' | 'unverified' | 'fail'>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const isViewingHistory =
    Boolean(activeReport?.run_id) &&
    Boolean(latestReport?.run_id) &&
    activeReport?.run_id !== latestReport?.run_id;

  async function refreshHistory() {
    try {
      const res = await api.evalHistory();
      setHistory(res.runs || []);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      api.latestEvals().catch(() => null),
      api.evalHistory().catch(() => ({ runs: [] })),
    ])
      .then(([latest, hist]) => {
        if (!active) return;
        if (latest) {
          setLatestReport(latest);
          setActiveReport(latest);
        }
        setHistory(hist.runs || []);
      })
      .finally(() => {
        if (active) setLoadingInitial(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function executeRun(intentIds?: number[]) {
    setRunning(true);
    setError(null);
    setExpandedId(null);
    const total = intentIds?.length || 40;
    setProgress({
      mode: intentIds?.length ? 'rerun' : 'full',
      completed: 0,
      total,
      passed_so_far: 0,
      unverified_so_far: 0,
      failed_so_far: 0,
    });

    try {
      const report = await api.runEvalsStream({
        intentIds,
        onProgress: (ev) => {
          setProgress({
            mode: intentIds?.length ? 'rerun' : 'full',
            completed: ev.completed,
            total: ev.total,
            passed_so_far: ev.passed_so_far,
            unverified_so_far: ev.unverified_so_far ?? 0,
            failed_so_far: ev.failed_so_far,
          });
        },
      });
      setLatestReport(report);
      setActiveReport(report);
      await refreshHistory();
    } catch (err) {
      try {
        const fallback = await api.runEvals(intentIds);
        setLatestReport(fallback);
        setActiveReport(fallback);
        await refreshHistory();
      } catch (fallbackErr) {
        setError(
          fallbackErr instanceof Error
            ? fallbackErr.message
            : err instanceof Error
              ? err.message
              : 'Evaluation run failed.'
        );
      }
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  async function handleSelectHistoryRun(runId: string) {
    setLoadingRunId(runId);
    setError(null);
    try {
      const report = await api.evalRunById(runId);
      setActiveReport(report);
      setExpandedId(null);
      setShowHistory(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load run.');
    } finally {
      setLoadingRunId(null);
    }
  }

  const unverifiedRows = useMemo(
    () => (activeReport?.results ?? []).filter((r) => r.unverified),
    [activeReport]
  );

  const failedRows = useMemo(
    () => (activeReport?.results ?? []).filter((r) => !r.passed && !r.unverified),
    [activeReport]
  );

  const unverifiedCount = activeReport?.unverified_count ?? unverifiedRows.length;
  const failedCount = activeReport?.failed_count ?? failedRows.length;
  const totalIntents = activeReport?.total_intents ?? 0;

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (activeReport?.results ?? []).filter((r) => {
      if (filter === 'pass' && !r.passed) return false;
      if (filter === 'unverified' && !r.unverified) return false;
      if (filter === 'fail' && (r.passed || r.unverified)) return false;
      if (q) {
        const hay = [
          String(r.id),
          r.text,
          r.city,
          r.diet,
          r.allergens.join(' '),
          r.actual_summary ?? r.summary,
          r.matched_restaurant?.name ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeReport, filter, query]);

  const progressPct = progress
    ? Math.round((progress.completed / Math.max(1, progress.total)) * 100)
    : 0;

  return (
    <div className="space-y-4">
      {/* Simple header card */}
      <div className="rounded-2xl border border-[#F0D4E0] bg-white/92 p-5 shadow-[0_10px_30px_-18px_rgba(200,62,107,0.16)] backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-xl font-semibold text-[#24141B]">
                Evals · {totalIntents || 40} Intents
              </h2>
              {isViewingHistory && (
                <span className="text-xs font-medium text-[#9A4E00]">· Past run snapshot</span>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#664B57]">
              <span>Honest constraint checks — never inflated</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#8C6F7C]">
                <Terminal className="h-3 w-3" />
                npm run eval
              </span>
              {activeReport && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="h-3 w-3 text-[#8C6F7C]" />
                    {formatDateTime(activeReport.run_at)}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {history.length > 1 && (
              <button
                type="button"
                onClick={() => setShowHistory((s) => !s)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  showHistory
                    ? 'border-[#C83E6B] bg-[#FDEBF1] text-[#AE2F59]'
                    : 'border-[#E8CBD8] bg-white text-[#664B57] hover:bg-[#FFF5F9]'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                History ({history.length})
              </button>
            )}

            {activeReport && failedCount > 0 && !isViewingHistory && (
              <button
                type="button"
                onClick={() => void executeRun(failedRows.map((r) => r.id))}
                disabled={running}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#F0C2BC] bg-[#FEF5F4] px-3 py-2 text-xs font-semibold text-[#B42318] transition hover:bg-[#FEE8E5] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Re-run failed ({failedCount})
              </button>
            )}

            <button
              type="button"
              onClick={() => void executeRun()}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#C83E6B] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#AE2F59] disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? 'Running…' : 'Run evaluation'}
            </button>
          </div>
        </div>

        {/* Live progress bar */}
        {running && progress && (
          <div className="mt-4 space-y-1.5 border-t border-[#F4DCE6] pt-3">
            <div className="flex items-center justify-between text-xs text-[#664B57] tabular-nums">
              <span>
                Running {progress.completed}/{progress.total} intents ({progressPct}%)
              </span>
              <span className="font-mono text-[11px]">
                <span className="text-[#1A7550]">{progress.passed_so_far} pass</span>
                {' · '}
                <span className="text-[#9A4E00]">{progress.unverified_so_far} unverified</span>
                {' · '}
                <span className="text-[#B42318]">{progress.failed_so_far} fail</span>
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#F4DCE6]">
              <div
                className="h-full rounded-full bg-[#C83E6B] transition-all duration-150"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>
          </div>
        )}

        {isViewingHistory && latestReport && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFF9F0] px-3.5 py-2 text-xs text-[#9A4E00]">
            <span>
              Viewing saved run <span className="font-mono">{activeReport?.run_id}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveReport(latestReport);
                setExpandedId(null);
              }}
              className="font-semibold underline"
            >
              Back to latest
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-[#F5C6C2] bg-[#FEF0EE] px-4 py-2.5 text-xs text-[#B42318]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Collapsible compact history picker */}
      {showHistory && history.length > 0 && (
        <div className="grid gap-2 rounded-2xl border border-[#F0D4E0] bg-white/92 p-4 backdrop-blur-md sm:grid-cols-2 lg:grid-cols-3">
          {history.map((run) => {
            const isSelected = activeReport?.run_id === run.run_id;
            return (
              <button
                key={run.run_id}
                type="button"
                disabled={loadingRunId === run.run_id}
                onClick={() => void handleSelectHistoryRun(run.run_id)}
                className={`rounded-xl border p-3 text-left text-xs transition ${
                  isSelected
                    ? 'border-[#C83E6B] bg-[#FFF5F9]'
                    : 'border-[#F4DCE6] bg-white hover:border-[#E2B9CB]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#664B57]">{formatDateTime(run.run_at)}</span>
                  <span className="font-mono font-semibold text-[#C83E6B] tabular-nums">
                    {run.success_rate_pct}%
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-[#24141B] tabular-nums">
                  {run.passed_count} pass · {run.unverified_count ?? 0} unverified ·{' '}
                  {run.failed_count} fail
                </p>
              </button>
            );
          })}
        </div>
      )}

      {loadingInitial ? (
        <div className="rounded-2xl border border-[#F0D4E0] bg-white/92 py-16 text-center text-xs text-[#664B57] backdrop-blur-md">
          Loading evaluation results…
        </div>
      ) : !activeReport ? (
        <div className="rounded-2xl border border-[#F0D4E0] bg-white/92 py-16 text-center backdrop-blur-md">
          <ShieldCheck className="mx-auto h-8 w-8 text-[#C83E6B]/60" />
          <p className="mt-3 text-sm font-semibold text-[#24141B]">No evaluation run yet</p>
          <p className="mt-1 text-xs text-[#664B57]">
            Click <strong className="font-medium text-[#24141B]">Run evaluation</strong> or run{' '}
            <code className="rounded bg-[#FCEBF2] px-1.5 py-0.5 font-mono text-[11px] text-[#AE2F59]">
              npm run eval
            </code>
            .
          </p>
        </div>
      ) : (
        <>
          {/* 4 clean headline metrics */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-[#F0D4E0] bg-white/92 p-4 backdrop-blur-md">
              <p className="text-xs text-[#664B57]">Verified pass</p>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <p className="font-mono text-2xl font-semibold text-[#1A7550] tabular-nums">
                  {activeReport.passed_count}
                  <span className="text-base font-normal text-[#8C6F7C]">
                    /{activeReport.total_intents}
                  </span>
                </p>
                <span className="font-mono text-sm font-semibold text-[#24141B] tabular-nums">
                  {activeReport.success_rate_pct}%
                </span>
              </div>
              <div className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-[#F4DCE6]">
                <div
                  className="bg-[#1A7550]"
                  style={{
                    width: `${
                      (activeReport.passed_count / Math.max(1, activeReport.total_intents)) * 100
                    }%`,
                  }}
                />
                <div
                  className="bg-[#D97706]"
                  style={{
                    width: `${(unverifiedCount / Math.max(1, activeReport.total_intents)) * 100}%`,
                  }}
                />
                <div
                  className="bg-[#B42318]"
                  style={{
                    width: `${(failedCount / Math.max(1, activeReport.total_intents)) * 100}%`,
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setFilter(filter === 'unverified' ? 'all' : 'unverified')}
              className={`rounded-2xl border bg-white/92 p-4 text-left backdrop-blur-md transition ${
                filter === 'unverified'
                  ? 'border-[#D97706] ring-1 ring-[#D97706]/30'
                  : 'border-[#F0D4E0] hover:border-[#E2B6C9]'
              }`}
            >
              <p className="text-xs text-[#664B57]">Unverified</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#9A4E00] tabular-nums">
                {unverifiedCount}
              </p>
              <p className="mt-1 text-[11px] text-[#8C6F7C]">Unverified ingredient data</p>
            </button>

            <button
              type="button"
              onClick={() => setFilter(filter === 'fail' ? 'all' : 'fail')}
              className={`rounded-2xl border bg-white/92 p-4 text-left backdrop-blur-md transition ${
                filter === 'fail'
                  ? 'border-[#B42318] ring-1 ring-[#B42318]/30'
                  : 'border-[#F0D4E0] hover:border-[#E2B6C9]'
              }`}
            >
              <p className="text-xs text-[#664B57]">Failed</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#B42318] tabular-nums">
                {failedCount}
              </p>
              <p className="mt-1 text-[11px] text-[#8C6F7C]">
                {activeReport.total_constraint_violations} constraint violations
              </p>
            </button>

            <div className="rounded-2xl border border-[#F0D4E0] bg-white/92 p-4 backdrop-blur-md">
              <p className="text-xs text-[#664B57]">Avg per intent</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#24141B] tabular-nums">
                {activeReport.avg_latency_ms}
                <span className="ml-0.5 text-sm font-normal text-[#8C6F7C]">ms</span>
              </p>
              <p className="mt-1 text-[11px] text-[#8C6F7C] tabular-nums">
                {activeReport.avg_tool_calls} tool calls · $
                {activeReport.estimated_total_cost_usd.toFixed(4)} cost
              </p>
            </div>
          </div>

          {/* Clean filter + 5-column results table */}
          <div className="overflow-hidden rounded-2xl border border-[#F0D4E0] bg-white/92 shadow-[0_10px_30px_-18px_rgba(200,62,107,0.14)] backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F4DCE6] px-4 py-3">
              <div className="flex flex-wrap gap-1 rounded-lg bg-[#FFF4F8] p-1">
                {(
                  [
                    { key: 'all', label: `All (${activeReport.total_intents})` },
                    { key: 'pass', label: `Pass (${activeReport.passed_count})` },
                    { key: 'unverified', label: `Unverified (${unverifiedCount})` },
                    { key: 'fail', label: `Fail (${failedCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setFilter(item.key)}
                    className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      filter === item.key
                        ? 'bg-white text-[#24141B] shadow-xs'
                        : 'text-[#664B57] hover:text-[#24141B]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8C6F7C]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search intent or city…"
                  className="w-52 rounded-lg border border-[#E8CBD8] bg-white py-1.5 pr-3 pl-8 text-xs text-[#24141B] placeholder:text-[#A48895] focus:border-[#C83E6B] focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#F4DCE6] bg-[#FFF8FB] text-[11px] font-medium text-[#664B57]">
                  <tr>
                    <th className="w-8 py-2.5 pl-3" aria-label="Expand" />
                    <th className="w-12 px-2 py-2.5">#</th>
                    <th className="px-3 py-2.5">Intent</th>
                    <th className="px-3 py-2.5">Result</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Calls · Time</th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4DCE6]">
                  {visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-xs text-[#664B57]">
                        No intents match this filter.
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row) => (
                      <EvalRow
                        key={row.id}
                        row={row}
                        expanded={expandedId === row.id}
                        onToggle={() => setExpandedId((prev) => (prev === row.id ? null : row.id))}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F4DCE6] bg-[#FFF8FB] px-4 py-2 text-[11px] text-[#8C6F7C]">
              <span>Click any row to inspect individual checks and tool calls.</span>
              {activeReport.run_id && (
                <span className="font-mono">{activeReport.run_id}</span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function EvalRow({
  row,
  expanded,
  onToggle,
}: {
  row: EvalIntentResult;
  expanded: boolean;
  onToggle: () => void;
}) {
  const [showTools, setShowTools] = useState(false);

  return (
    <>
      <tr
        onClick={onToggle}
        className={`cursor-pointer transition ${
          expanded ? 'bg-[#FFF5F9]' : 'hover:bg-[#FFF9FB]'
        }`}
      >
        <td className="py-3 pl-3 text-[#8C6F7C]">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#C83E6B]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </td>

        <td className="px-2 py-3 font-mono text-[11px] text-[#8C6F7C] tabular-nums">
          {String(row.id).padStart(2, '0')}
        </td>

        <td className="min-w-[230px] max-w-[340px] px-3 py-3">
          <p className="font-medium leading-snug text-[#24141B]">{row.text}</p>
          <p className="mt-0.5 text-[11px] text-[#8C6F7C]">
            {row.city} · <span className="capitalize">{row.diet}</span>
            {row.allergens.length > 0 ? ` · no ${row.allergens.join(', ')}` : ''}
            {row.budget ? ` · ₹${row.budget}` : ''}
          </p>
        </td>

        <td className="min-w-[220px] max-w-[360px] px-3 py-3 leading-snug">
          <p
            className={
              row.passed
                ? 'text-[#4E3540]'
                : row.unverified
                  ? 'text-[#9A4E00]'
                  : 'text-[#B42318]'
            }
          >
            {row.actual_summary || row.summary}
          </p>
        </td>

        <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-[11px] text-[#664B57] tabular-nums">
          {row.tool_calls} · {row.latency_ms}ms
        </td>

        <td className="whitespace-nowrap px-4 py-3 text-right">
          {row.passed ? (
            <span className="inline-flex items-center gap-1 font-semibold text-[#1A7550]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Pass
            </span>
          ) : row.unverified ? (
            <span className="inline-flex items-center gap-1 font-semibold text-[#9A4E00]">
              <HelpCircle className="h-3.5 w-3.5" />
              Unverified
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-semibold text-[#B42318]">
              <XCircle className="h-3.5 w-3.5" />
              Fail
            </span>
          )}
        </td>
      </tr>

      {expanded && (
        <tr className="bg-[#FFF9FB]">
          <td colSpan={6} className="px-5 py-4">
            <div className="space-y-3">
              <div className="grid gap-3 md:grid-cols-2">
                {/* Individual Checks */}
                <div className="space-y-1.5 rounded-xl border border-[#F0D4E0] bg-white p-3.5">
                  <p className="text-xs font-semibold text-[#24141B]">
                    Checks ({row.checks?.length ?? 0})
                  </p>
                  {row.checks && row.checks.length > 0 ? (
                    <div className="divide-y divide-[#F6E4EC]">
                      {row.checks.map((chk, idx) => {
                        const status = checkStatusOf(chk);
                        return (
                          <div key={`${chk.name}-${idx}`} className="flex items-start gap-2 py-2 text-xs">
                            {status === 'pass' ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1A7550]" />
                            ) : status === 'unverified' ? (
                              <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A4E00]" />
                            ) : (
                              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B42318]" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-[#24141B]">{chk.label}</p>
                              <p className="text-[11px] text-[#664B57]">
                                Expected: {chk.expected} · Actual:{' '}
                                <span
                                  className={
                                    status === 'fail'
                                      ? 'font-medium text-[#B42318]'
                                      : status === 'unverified'
                                        ? 'font-medium text-[#9A4E00]'
                                        : 'text-[#24141B]'
                                  }
                                >
                                  {chk.actual}
                                </span>
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-[#8C6F7C]">No individual checks recorded.</p>
                  )}
                </div>

                {/* Expected vs Matched Cart */}
                <div className="space-y-3 rounded-xl border border-[#F0D4E0] bg-white p-3.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#24141B]">Expected outcome</p>
                    <p className="mt-1 text-[#664B57]">
                      {row.expected_summary ||
                        Object.entries(row.expect)
                          .map(([k, v]) => `${k}: ${String(v)}`)
                          .join(' · ')}
                    </p>
                  </div>

                  {row.matched_restaurant && (
                    <div className="border-t border-[#F4DCE6] pt-2.5">
                      <p className="font-semibold text-[#24141B]">
                        {row.matched_restaurant.name}
                        <span className="ml-1.5 font-normal text-[#8C6F7C]">
                          · {row.matched_restaurant.cuisine} ·{' '}
                          {row.matched_restaurant.is_open ? 'Open' : 'Closed'}
                        </span>
                      </p>
                    </div>
                  )}

                  {row.cart_snapshot && row.cart_snapshot.items.length > 0 && (
                    <div className="space-y-1 border-t border-[#F4DCE6] pt-2.5 tabular-nums">
                      {row.cart_snapshot.items.map((item) => (
                        <div key={item.dish_id} className="flex justify-between gap-2 text-[#4E3540]">
                          <span>
                            {item.quantity}× {item.dish_name}
                          </span>
                          <span className="font-mono">₹{item.unit_price * item.quantity}</span>
                        </div>
                      ))}
                      <div className="flex justify-between border-t border-[#F4DCE6] pt-1 font-semibold text-[#24141B]">
                        <span>Total · ETA {row.cart_snapshot.eta_minutes}m</span>
                        <span className="font-mono">₹{row.cart_snapshot.total}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional collapsed tool trace */}
              {row.tool_trace && row.tool_trace.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowTools((s) => !s);
                    }}
                    className="text-[11px] font-medium text-[#664B57] underline hover:text-[#C83E6B]"
                  >
                    {showTools
                      ? 'Hide tool trace'
                      : `Show tool trace (${row.tool_trace.length} calls)`}
                  </button>

                  {showTools && (
                    <div className="mt-2 divide-y divide-[#F4DCE6] rounded-xl border border-[#F0D4E0] bg-white px-3 py-1">
                      {row.tool_trace.map((t, i) => (
                        <div
                          key={`${t.tool}-${i}`}
                          className="flex items-start justify-between gap-3 py-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span
                              className={`font-mono font-semibold ${
                                t.blocked_code
                                  ? 'text-[#B42318]'
                                  : t.ok
                                    ? 'text-[#1A7550]'
                                    : 'text-[#9A4E00]'
                              }`}
                            >
                              {t.tool}
                            </span>
                            <span className="ml-2 text-[#664B57]">{t.summary}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[#8C6F7C] tabular-nums">
                            {t.duration_ms}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
