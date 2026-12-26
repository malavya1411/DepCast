import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { fetchPackageDetail } from '../api/depcastApi.js';
import Notice from '../components/Notice.jsx';
import StatePanel from '../components/StatePanel.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { hasLowerRiskManySignals, LOWER_RISK_MANY_SIGNALS_NOTE } from '../utils/results.js';

function formatRepoUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/^git\+/, '').replace(/\.git$/, '');
  if (cleaned.startsWith('https://') || cleaned.startsWith('http://')) return cleaned;
  return null;
}

export default function PackageDetailPage() {
  const { name } = useParams();
  const decodedName = name || '';
  const [wakingUp, setWakingUp] = useState(false);

  const { data, error, isLoading } = useQuery({
    queryKey: ['package', decodedName],
    queryFn: async () => {
      try {
        return await fetchPackageDetail(decodedName, { onWakingUp: setWakingUp });
      } finally {
        setWakingUp(false);
      }
    },
    retry: (count, err) => (err?.status === 404 ? false : count < 2),
  });
  const isSlow = useSlowLoading(isLoading) || (isLoading && wakingUp);

  if (isLoading) {
    return (
      <StatePanel
        eyebrow={isSlow ? 'Waking server' : 'Loading'}
        title={isSlow ? 'Server is waking up…' : 'Loading package metadata…'}
        message={
          isSlow
            ? 'Free hosting sleeps after inactivity. This can take 30–60 seconds…'
            : `Fetching registry metadata for ${decodedName}.`
        }
        tone={isSlow ? 'info' : 'neutral'}
        role="status"
      />
    );
  }

  if (error || !data) {
    return (
      <StatePanel
        eyebrow={error?.status === 404 ? 'HTTP 404 · Not found' : 'Error'}
        title="Package unavailable"
        message={error?.message || 'Could not load metadata for this package from the public npm registry.'}
        tone="error"
        role="alert"
        actions={
          <Link
            to="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            Back to Scan
          </Link>
        }
      />
    );
  }

  const repoHref = formatRepoUrl(data.repositoryUrl);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="overflow-hidden rounded-lg border border-dc-border bg-white">
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <h1 className="break-all font-mono text-xl font-semibold tracking-tight text-dc-ink sm:text-2xl">
                {data.name}
              </h1>
              {data.description && (
                <p className="text-sm leading-relaxed text-dc-ink-secondary">{data.description}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <StatusBadge status={data.status} label={data.riskLabel} />
              {data.deprecated && (
                <span className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-900">
                  Deprecated
                </span>
              )}
              {data.scopedLessTested && (
                <span className="rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-900">
                  Less tested
                </span>
              )}
            </div>
          </div>

          {data.scopedLessTested && (
            <Notice tone="info">
              Scoped-package scores are less tested. The training dataset used unscoped packages only; scoped packages were evaluated separately on a small sample (n=60).
            </Notice>
          )}

          <dl className="grid grid-cols-2 gap-3 border-t border-dc-border pt-4 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-dc-ink-muted">Scored</dt>
              <dd className="mt-0.5 font-mono font-medium text-dc-ink tabular-nums">{data.scoredAt}</dd>
            </div>
            <div>
              <dt className="text-dc-ink-muted">Model</dt>
              <dd className="mt-0.5 font-mono font-medium text-dc-ink">{data.modelVersion}</dd>
            </div>
            <div>
              <dt className="text-dc-ink-muted">Last stable release</dt>
              <dd className="mt-0.5 font-mono font-medium text-dc-ink tabular-nums">{data.lastRelease || '—'}</dd>
            </div>
            {typeof data.publishers24m === 'number' && (
              <div>
                <dt className="text-dc-ink-muted">Publishers (24m)</dt>
                <dd className="mt-0.5 font-mono font-medium text-dc-ink tabular-nums">{data.publishers24m}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-dc-border bg-dc-subtle px-4 py-2.5 text-sm sm:px-5">
          <a
            href={data.npmUrl}
            target="_blank"
            rel="noreferrer"
            className="rounded-sm font-medium text-dc-ink underline underline-offset-2 hover:text-dc-action"
          >
            View on npm
          </a>
          {repoHref && (
            <a
              href={repoHref}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm font-medium text-dc-ink underline underline-offset-2 hover:text-dc-action"
            >
              Repository
            </a>
          )}
        </div>
      </div>

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-dc-ink">Warning signals</h2>
          <p className="mt-0.5 text-xs text-dc-ink-muted">
            Fixed rule-based checks on release history — not reasons behind the ML model&apos;s internal decision.
          </p>
        </div>
        {data.warningSignals?.length > 0 ? (
          <ul className="space-y-2">
            {data.warningSignals.map(sig => (
              <li
                key={sig}
                className="rounded-md border border-amber-300 border-l-4 border-l-amber-800 bg-amber-50 px-3.5 py-2 text-sm text-amber-950"
              >
                {sig}
              </li>
            ))}
          </ul>
        ) : (
          <Notice tone="neutral">
            No warning signals were triggered. This does not mean the package is guaranteed to remain maintained.
          </Notice>
        )}
        {hasLowerRiskManySignals(data) && (
          <Notice tone="warning" className="font-medium">
            {LOWER_RISK_MANY_SIGNALS_NOTE}
          </Notice>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-dc-ink">Stable releases per quarter</h2>
          <p className="mt-0.5 text-xs text-dc-ink-muted">
            Last 12 quarters, using semver versions without prerelease tags.
          </p>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.releasesPerQuarter || []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#D1D5DB" />
              <XAxis dataKey="quarter" tick={{ fontSize: 11, fill: '#374151' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#374151' }} />
              <Tooltip />
              <Bar dataKey="count" name="Stable releases" fill="#0F172A" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <p className="text-center text-sm font-medium text-dc-ink-secondary">
        {data.note || 'This is a warning to check, not a verdict.'}
      </p>
    </div>
  );
}
