import React, { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { fetchScan, saveProject } from '../api/depcastApi.js';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatePanel from '../components/StatePanel.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import methodReport from '../data/method-report.json';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { buildScanCsv, downloadCsv } from '../utils/exportCsv.js';
import {
  filterResults,
  hasLowerRiskManySignals,
  LOWER_RISK_MANY_SIGNALS_NOTE,
  nextScanPollInterval,
  packageDetailPath,
  summarizeResults,
} from '../utils/results.js';

function topSignalText(item) {
  if (item.warningSignals?.length) return item.warningSignals[0];
  if (item.status === 'skipped') return 'Non-registry spec skipped';
  if (item.status === 'unavailable') return `Unavailable (${item.reason || 'fetch failed'})`;
  if (['too_new', 'no_release_before_cutoff'].includes(item.status)) return 'Not enough release history';
  return 'No warning signals were triggered';
}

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
      <StatePanel
        eyebrow={isSlow ? 'Waking server' : 'Loading'}
        title={isSlow ? 'Server is waking up…' : 'Loading scan results…'}
        message={
          isSlow
            ? 'Free hosting sleeps after inactivity. This can take 30–60 seconds—stay on this page and it will load automatically.'
            : 'Fetching saved results from the DepCast API.'
        }
        tone={isSlow ? 'info' : 'neutral'}
        role="status"
      />
    );
  }

  if (error) {
    const status = error.status;
    let eyebrow = 'Error';
    let title = 'Could not load scan';
    let message = error.message || 'An unexpected error occurred.';
    if (status === 410) {
      eyebrow = 'HTTP 410 · Expired';
      title = 'This scan has expired';
      message = 'Scan results are deleted after 30 days. Run a new scan to check these dependencies again.';
    } else if (status === 404) {
      eyebrow = 'HTTP 404 · Not found';
      title = 'Scan not found';
      message = 'We could not find a scan with this link. It may have expired or the link may be incomplete.';
    } else if (status === 429) {
      eyebrow = 'HTTP 429 · Rate limit';
      title = 'Rate limit reached';
      message = 'Too many requests right now. Please wait a moment and try again.';
    }

    return (
      <StatePanel
        eyebrow={eyebrow}
        title={title}
        message={message}
        tone="error"
        role="alert"
        actions={
          <>
            {status !== 410 && status !== 404 && (
              <Button type="button" variant="secondary" onClick={() => refetch()}>
                Retry
              </Button>
            )}
            <Link
              to="/"
              className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
            >
              Start a new scan
            </Link>
          </>
        }
      />
    );
  }

  const inProgress = data.state === 'running';
  const hasUnavailable = results.some(r => r.status === 'unavailable');
  const scoredCount = counts.high + counts.medium + counts.low;
  const hasActiveFilters = statusFilter !== 'all' || typeFilter !== 'all' || query.trim() !== '';

  function handleExportCsv() {
    const csv = buildScanCsv(filtered);
    downloadCsv(`depcast-scan-${id.slice(0, 8)}.csv`, csv);
  }

  function clearFilters() {
    setStatusFilter('all');
    setTypeFilter('all');
    setQuery('');
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Scan results"
        meta={
          <span className="tabular-nums">
            {inProgress ? (
              <>Scanning {data.done} / {data.total} direct dependencies…</>
            ) : (
              <>
                <strong className="font-semibold text-dc-ink">{scoredCount}</strong> scored ·{' '}
                <strong className="font-semibold text-dc-ink">{counts.already_quiet}</strong> already quiet ·{' '}
                <strong className="font-semibold text-dc-ink">{counts.not_scored}</strong> not scored
              </>
            )}{' '}
            · Model{' '}
            <code className="rounded bg-dc-subtle px-1.5 py-0.5 font-mono text-xs text-dc-ink">
              {data.meta?.modelVersion || 'lgbm-no-dl-v1'}
            </code>
          </span>
        }
        actions={
          <>
            {!inProgress && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  if (!user) {
                    navigate(`/login?next=${encodeURIComponent(`/scan/${id}`)}`);
                    return;
                  }
                  setShowSaveForm(prev => !prev);
                }}
              >
                Save project
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
            >
              Export CSV
            </Button>
            <Link
              to="/"
              className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
            >
              New scan
            </Link>
          </>
        }
      />

      {showSaveForm && user && !inProgress && (
        <form
          onSubmit={e => {
            e.preventDefault();
            if (!projectName.trim() || saveMutation.isPending) return;
            saveMutation.mutate(projectName.trim());
          }}
          className="flex flex-col gap-2.5 rounded-lg border border-dc-border bg-white p-4 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            value={projectName}
            onChange={e => setProjectName(e.target.value)}
            maxLength={80}
            placeholder="Project name (e.g. my-web-app)"
            aria-label="Project name"
            className="min-h-[40px] w-full rounded-md border border-dc-border-strong bg-white px-3 py-2 text-sm text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-action sm:max-w-xs"
            required
          />
          <Button
            type="submit"
            variant="primary"
            disabled={saveMutation.isPending || !projectName.trim()}
          >
            {saveMutation.isPending ? 'Saving…' : 'Confirm save'}
          </Button>
          {saveMutation.error && (
            <span role="alert" className="text-xs font-medium text-rose-900">
              {saveMutation.error.message}
            </span>
          )}
        </form>
      )}

      <Notice tone="warning" title="Shareable link:">
        Anyone with this scan URL can view these results. Results expire after 30 days.
        Risk bands are warnings to check, not a verdict or guarantee of safety or abandonment.
        The 1,000-download training floor is not checked live.
      </Notice>

      {inProgress && (
        <Notice tone="info">
          Scan in progress: {data.done} of {data.total} dependencies completed. This page updates automatically.
        </Notice>
      )}

      {hasUnavailable && (
        <Notice tone="neutral" className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>Some dependencies could not be fetched from npm (marked Unavailable).</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()} className="self-start sm:self-auto">
            Refresh
          </Button>
        </Notice>
      )}

      {/* Check-first summary strip: real buttons exposing aria-pressed to screen readers. */}
      <div
        role="group"
        aria-label="Filter results by risk status"
        className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-2.5"
      >
        <SummaryCard
          label="High risk"
          count={counts.high}
          accent="text-rose-900"
          marker="!"
          active={statusFilter === 'high'}
          onClick={() => setStatusFilter(statusFilter === 'high' ? 'all' : 'high')}
        />
        <SummaryCard
          label="Medium risk"
          count={counts.medium}
          accent="text-amber-900"
          marker="~"
          active={statusFilter === 'medium'}
          onClick={() => setStatusFilter(statusFilter === 'medium' ? 'all' : 'medium')}
        />
        <SummaryCard
          label="Lower risk"
          count={counts.low}
          accent="text-slate-900"
          marker="○"
          active={statusFilter === 'low'}
          onClick={() => setStatusFilter(statusFilter === 'low' ? 'all' : 'low')}
        />
        <SummaryCard
          label="Already quiet"
          count={counts.already_quiet}
          accent="text-slate-900"
          marker="×"
          active={statusFilter === 'already_quiet'}
          onClick={() => setStatusFilter(statusFilter === 'already_quiet' ? 'all' : 'already_quiet')}
        />
        <SummaryCard
          label="Not scored"
          count={counts.not_scored}
          accent="text-slate-700"
          marker="—"
          active={statusFilter === 'not_scored'}
          onClick={() => setStatusFilter(statusFilter === 'not_scored' ? 'all' : 'not_scored')}
        />
      </div>

      <p className="text-xs leading-relaxed text-dc-ink-muted tabular-nums">
        <strong className="font-semibold text-dc-ink">Observed 2024 group rates</strong>{' '}
        (random npm sample, not a probability for any individual package):{' '}
        {methodReport.bandDistribution2024NoDownloads
          .map(b => `${b.band} ${Math.round(b.wentQuietRate * 100)}%`)
          .join(' · ')}
        {' '}went quiet within 24 months.{' '}
        <Link to="/method" className="rounded-sm underline underline-offset-2 hover:text-dc-ink">
          See Method for sample size and details
        </Link>
        .
      </p>

      {results.length === 0 ? (
        <StatePanel
          eyebrow="Empty"
          title="No direct dependencies found"
          message="This package.json did not contain any dependencies or devDependencies to scan."
          actions={
            <Link
              to="/"
              className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
            >
              Scan another package.json
            </Link>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-dc-border bg-white">
          {/* Filter toolbar */}
          <div className="flex flex-col gap-2.5 border-b border-dc-border bg-dc-subtle p-3 sm:flex-row sm:items-center sm:justify-between sm:p-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search packages…"
                aria-label="Search packages"
                className="min-h-[38px] w-full rounded-md border border-dc-border-strong bg-white px-3 py-1.5 text-sm text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-action sm:w-56"
              />
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="min-h-[38px] rounded-md border border-dc-border-strong bg-white px-3 py-1.5 text-sm text-dc-ink focus:border-dc-action"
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
                className="min-h-[38px] rounded-md border border-dc-border-strong bg-white px-3 py-1.5 text-sm text-dc-ink focus:border-dc-action"
              >
                <option value="all">Runtime &amp; dev</option>
                <option value="runtime">Runtime only</option>
                <option value="development">Development only</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-dc-ink-muted tabular-nums sm:justify-end">
              <span>
                Showing {filtered.length} of {results.length}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-sm font-medium text-dc-ink underline underline-offset-2 hover:text-dc-action"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {/* Desktop dense table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full divide-y divide-dc-border text-left text-sm">
              <thead className="bg-dc-subtle/60 text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Package</th>
                  <th scope="col" className="w-32 max-w-[130px] px-4 py-2.5">Version</th>
                  <th scope="col" className="px-4 py-2.5">Type</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5">Last release</th>
                  <th scope="col" className="px-4 py-2.5">Top warning signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dc-border/70">
                {filtered.map(item => (
                  <tr key={item.name} className="hover:bg-dc-subtle/50">
                    <td className="px-4 py-3 font-medium">
                      <PackageNameLink item={item} />
                      <PackageFlags item={item} />
                    </td>
                    <td
                      title={item.version || undefined}
                      className="max-w-[130px] truncate px-4 py-3 font-mono text-xs text-dc-ink-secondary"
                    >
                      {item.version || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs capitalize text-dc-ink-secondary">
                      {item.type}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status} label={item.riskLabel} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-dc-ink-secondary tabular-nums">
                      {item.lastRelease || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs leading-relaxed text-dc-ink-secondary">
                      {topSignalText(item)}
                      {hasLowerRiskManySignals(item) && (
                        <p className="mt-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] leading-snug text-amber-950">
                          {LOWER_RISK_MANY_SIGNALS_NOTE}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-dc-ink-muted">
                      No packages match your current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile stacked cards (fits 390px cleanly with zero horizontal scroll) */}
          <ul className="divide-y divide-dc-border md:hidden" aria-label="Dependency results">
            {filtered.map(item => (
              <li key={item.name} className="space-y-2 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <PackageNameLink item={item} />
                    <PackageFlags item={item} />
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={item.status} label={item.riskLabel} />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dc-ink-secondary tabular-nums">
                  <span className="max-w-[160px] truncate font-mono" title={item.version || undefined}>
                    {item.version || '—'}
                  </span>
                  <span className="capitalize">{item.type}</span>
                  <span className="font-mono">{item.lastRelease || 'No date'}</span>
                </div>

                <p className="text-xs leading-relaxed text-dc-ink-secondary">
                  {topSignalText(item)}
                </p>

                {hasLowerRiskManySignals(item) && (
                  <p className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs leading-snug text-amber-950">
                    {LOWER_RISK_MANY_SIGNALS_NOTE}
                  </p>
                )}
              </li>
            ))}
            {filtered.length === 0 && (
              <li className="p-6 text-center text-sm text-dc-ink-muted">
                No packages match your current filters.
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function PackageNameLink({ item }) {
  if (item.status === 'skipped' || item.status === 'unavailable') {
    return <span className="break-all font-mono text-[13px] text-dc-ink-secondary">{item.name}</span>;
  }
  return (
    <Link
      to={packageDetailPath(item.name)}
      className="break-all rounded-sm font-mono text-[13px] font-semibold text-dc-ink underline decoration-dc-border-strong underline-offset-2 hover:decoration-dc-action"
    >
      {item.name}
    </Link>
  );
}

function PackageFlags({ item }) {
  if (!item.deprecated && !item.scopedLessTested) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {item.deprecated && (
        <span className="rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-900">
          Deprecated
        </span>
      )}
      {item.scopedLessTested && (
        <span className="rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-900">
          Less tested
        </span>
      )}
    </div>
  );
}

function SummaryCard({ label, count, accent, marker, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-w-0 rounded-lg border p-3 text-left transition-colors sm:p-3.5 ${
        active
          ? 'border-dc-action bg-dc-subtle ring-1 ring-dc-action'
          : 'border-dc-border bg-white hover:border-dc-border-strong hover:bg-dc-subtle/50'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-xs font-medium text-dc-ink-secondary">{label}</span>
        {marker && (
          <span aria-hidden="true" className="font-mono text-[11px] font-semibold text-dc-ink-muted">
            {marker}
          </span>
        )}
      </div>
      <div className={`mt-1 text-xl font-semibold tabular-nums sm:text-2xl ${accent}`}>
        {count}
      </div>
    </button>
  );
}
