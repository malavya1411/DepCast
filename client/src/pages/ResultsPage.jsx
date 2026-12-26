import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { fetchScan, saveProject } from '../api/depcastApi.js';
import StatusBadge from '../components/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import methodReport from '../data/method-report.json';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { buildScanCsv, downloadCsv } from '../utils/exportCsv.js';
import { filterResults, hasLowerRiskManySignals, LOWER_RISK_MANY_SIGNALS_NOTE, nextScanPollInterval, packageDetailPath, summarizeResults } from '../utils/results.js';

export default function ResultsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, accessToken } = useAuth();
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [wakingUp, setWakingUp] = useState(false);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [projectName, setProjectName] = useState('');
  const pollCountRef = useRef(0);

  const saveMutation = useMutation({
    mutationFn: name => saveProject({ name, scanId: id, accessToken }),
    onSuccess: res => {
      navigate(`/projects/${encodeURIComponent(res.project.id)}`);
    },
  });

  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['scan', id],
    queryFn: async () => {
      try {
        return await fetchScan(id, { onWakingUp: setWakingUp });
      } finally {
        setWakingUp(false);
      }
    },
    retry: (failureCount, err) => {
      if ([404, 410, 429].includes(err?.status)) return false;
      return failureCount < 2;
    },
    refetchInterval: q => {
      const interval = nextScanPollInterval(q.state.data?.state, pollCountRef.current);
      if (interval !== false) pollCountRef.current += 1;
      return interval;
    },
  });
  const isSlow = useSlowLoading(isLoading) || (isLoading && wakingUp);

  const results = data?.results || [];
  const counts = useMemo(() => summarizeResults(results), [results]);
  const filtered = useMemo(
    () => filterResults(results, { status: statusFilter, type: typeFilter, query }),
    [results, statusFilter, typeFilter, query]
  );

  if (isLoading) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-base font-medium text-slate-900">Loading scan results…</p>
        <p className="mt-1 text-sm text-slate-500">
          {isSlow
            ? 'The server is waking up (free hosting sleeps after inactivity). This can take 30–60 seconds…'
            : 'Fetching saved results from DepCast API.'}
        </p>
      </div>
    );
  }

  if (error) {
    const status = error.status;
    let title = 'Could not load scan';
    let message = error.message || 'An unexpected error occurred.';
    if (status === 410) {
      title = 'This scan has expired';
      message = 'Scan results are deleted after 30 days. Run a new scan to check these dependencies again.';
    } else if (status === 404) {
      title = 'Scan not found';
      message = 'We could not find a scan with this link. It may have expired or the link may be incomplete.';
    } else if (status === 429) {
      title = 'Rate limit reached';
      message = 'Too many requests right now. Please wait a moment and try again.';
    }

    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <p className="text-sm text-slate-600">{message}</p>
        <div className="flex justify-center gap-3">
          {status !== 410 && status !== 404 && (
            <button
              type="button"
              onClick={() => refetch()}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Retry
            </button>
          )}
          <Link
            to="/"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Start a new scan
          </Link>
        </div>
      </div>
    );
  }

  const inProgress = data.state === 'running';
  const hasUnavailable = results.some(r => r.status === 'unavailable');
  const scoredCount = counts.high + counts.medium + counts.low;

  function handleExportCsv() {
    const csv = buildScanCsv(filtered);
    downloadCsv(`depcast-scan-${id.slice(0, 8)}.csv`, csv);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Scan results</h1>
          <p className="mt-1 text-sm text-slate-600">
            {inProgress ? (
              <>Scanning {data.done} / {data.total} direct dependencies…</>
            ) : (
              <>
                <strong className="font-semibold text-slate-800">{scoredCount}</strong> scored ·{' '}
                <strong className="font-semibold text-slate-800">{counts.already_quiet}</strong> already quiet ·{' '}
                <strong className="font-semibold text-slate-800">{counts.not_scored}</strong> not scored
              </>
            )}{' '}
            · Model <code className="font-mono text-xs">{data.meta?.modelVersion || 'lgbm-no-dl-v1'}</code>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!inProgress && (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  navigate(`/login?next=${encodeURIComponent(`/scan/${id}`)}`);
                  return;
                }
                setShowSaveForm(prev => !prev);
              }}
              className="rounded-lg border border-slate-400 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:border-slate-900 hover:bg-slate-50"
            >
              Save project
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <Link
            to="/"
            className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            New scan
          </Link>
        </div>
      </div>

      {showSaveForm && user && !inProgress && (
        <form
          onSubmit={e => {
            e.preventDefault();
            if (!projectName.trim() || saveMutation.isPending) return;
            saveMutation.mutate(projectName.trim());
          }}
          className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            value={projectName}
            onChange={e => setProjectName(e.target.value)}
            maxLength={80}
            placeholder="Project name (e.g. my-web-app)"
            aria-label="Project name"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none sm:max-w-xs"
            required
          />
          <button
            type="submit"
            disabled={saveMutation.isPending || !projectName.trim()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {saveMutation.isPending ? 'Saving…' : 'Confirm save'}
          </button>
          {saveMutation.error && (
            <span className="text-xs text-rose-700">{saveMutation.error.message}</span>
          )}
        </form>
      )}

      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:text-sm">
        <strong>Shareable link:</strong> Anyone with this scan URL can view these results. Results expire after 30 days.
        Risk bands are warnings to check, not guarantees of safety or abandonment. The 1,000-download training floor is not checked live.
      </div>

      {inProgress && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          Scan in progress: {data.done} of {data.total} dependencies completed. This page updates automatically.
        </div>
      )}

      {hasUnavailable && (
        <div className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-700 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>Some dependencies could not be fetched from npm (marked Unavailable).</span>
          <button
            type="button"
            onClick={() => refetch()}
            className="self-start rounded-md border border-slate-300 px-3 py-1 text-xs font-medium hover:bg-slate-50 sm:self-auto"
          >
            Refresh
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 sm:gap-3">
        <SummaryCard label="High risk" count={counts.high} accent="text-rose-700" active={statusFilter === 'high'} onClick={() => setStatusFilter(statusFilter === 'high' ? 'all' : 'high')} />
        <SummaryCard label="Medium risk" count={counts.medium} accent="text-amber-700" active={statusFilter === 'medium'} onClick={() => setStatusFilter(statusFilter === 'medium' ? 'all' : 'medium')} />
        <SummaryCard label="Lower risk" count={counts.low} accent="text-emerald-700" active={statusFilter === 'low'} onClick={() => setStatusFilter(statusFilter === 'low' ? 'all' : 'low')} />
        <SummaryCard label="Already quiet" count={counts.already_quiet} accent="text-slate-800" active={statusFilter === 'already_quiet'} onClick={() => setStatusFilter(statusFilter === 'already_quiet' ? 'all' : 'already_quiet')} />
        <SummaryCard label="Not scored" count={counts.not_scored} accent="text-slate-600" active={statusFilter === 'not_scored'} onClick={() => setStatusFilter(statusFilter === 'not_scored' ? 'all' : 'not_scored')} />
      </div>

      <p className="text-xs text-slate-600">
        <strong>Observed 2024 group rates</strong> (random npm sample, not a probability for any individual package):{' '}
        {methodReport.bandDistribution2024NoDownloads
          .map(b => `${b.band} ${Math.round(b.wentQuietRate * 100)}%`)
          .join(' · ')}
        {' '}went quiet within 24 months.{' '}
        <Link to="/method" className="underline underline-offset-2 hover:text-slate-900">
          See Method for sample size and details
        </Link>
        .
      </p>

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search packages…"
          aria-label="Search packages"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none sm:max-w-xs"
        />
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="high">High risk</option>
          <option value="medium">Medium risk</option>
          <option value="low">Lower risk</option>
          <option value="already_quiet">Already quiet</option>
          <option value="not_scored">Not scored</option>
        </select>
        <select
          value={typeFilter}
          onChange={e => setTypeFilter(e.target.value)}
          aria-label="Filter by dependency type"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
        >
          <option value="all">Runtime &amp; dev</option>
          <option value="runtime">Runtime only</option>
          <option value="development">Development only</option>
        </select>
      </div>

      {results.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          No direct dependencies were found in this <code className="font-mono">package.json</code>.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2.5 sm:px-4 sm:py-3">Package</th>
                <th className="w-32 max-w-[130px] px-3 py-2.5 sm:px-4 sm:py-3">Version</th>
                <th className="px-3 py-2.5 sm:px-4 sm:py-3">Type</th>
                <th className="px-3 py-2.5 sm:px-4 sm:py-3">Status</th>
                <th className="px-3 py-2.5 sm:px-4 sm:py-3">Last release</th>
                <th className="px-3 py-2.5 sm:px-4 sm:py-3">Top warning signal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map(item => (
                <tr key={item.name} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-medium sm:px-4 sm:py-3">
                    {item.status === 'skipped' || item.status === 'unavailable' ? (
                      <span className="break-all text-slate-700">{item.name}</span>
                    ) : (
                      <Link
                        to={packageDetailPath(item.name)}
                        className="break-all text-slate-900 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900"
                      >
                        {item.name}
                      </Link>
                    )}
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {item.deprecated && (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-medium text-rose-800">
                          Deprecated
                        </span>
                      )}
                      {item.scopedLessTested && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">
                          Less tested
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    title={item.version || undefined}
                    className="max-w-[130px] truncate px-3 py-2.5 font-mono text-xs text-slate-600 sm:px-4 sm:py-3"
                  >
                    {item.version || '—'}
                  </td>
                  <td className="px-3 py-2.5 text-xs capitalize text-slate-600 sm:px-4 sm:py-3">{item.type}</td>
                  <td className="px-3 py-2.5 sm:px-4 sm:py-3">
                    <StatusBadge status={item.status} label={item.riskLabel} />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-mono text-xs text-slate-600 sm:px-4 sm:py-3">
                    {item.lastRelease || '—'}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-600 sm:px-4 sm:py-3">
                    {item.warningSignals?.length
                      ? item.warningSignals[0]
                      : item.status === 'skipped'
                        ? 'Non-registry spec skipped'
                        : item.status === 'unavailable'
                          ? `Unavailable (${item.reason || 'fetch failed'})`
                          : ['too_new', 'no_release_before_cutoff'].includes(item.status)
                            ? 'Not enough release history'
                            : 'No warning signals were triggered'}
                    {hasLowerRiskManySignals(item) && (
                      <p className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                        {LOWER_RISK_MANY_SIGNALS_NOTE}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    No packages match your current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SummaryCard({ label, count, accent, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-w-0 rounded-xl border bg-white p-3 text-left transition sm:p-3.5 ${
        active ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="truncate text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold sm:text-2xl ${accent}`}>{count}</div>
    </button>
  );
}
