import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { fetchPackageDetail } from '../api/depcastApi.js';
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
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        <p>Loading package metadata for <code className="font-mono">{decodedName}</code>…</p>
        {isSlow && (
          <p className="mt-2 text-xs text-sky-800">
            The server is waking up (free hosting sleeps after inactivity). This can take 30–60 seconds…
          </p>
        )}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Package unavailable</h1>
        <p className="text-sm text-slate-600">
          {error?.message || 'Could not load metadata for this package from the public npm registry.'}
        </p>
        <Link to="/" className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
          Back to Scan
        </Link>
      </div>
    );
  }

  const repoHref = formatRepoUrl(data.repositoryUrl);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h1 className="break-all text-2xl font-bold tracking-tight text-slate-900">{data.name}</h1>
            {data.description && <p className="text-sm text-slate-600">{data.description}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={data.status} label={data.riskLabel} />
            {data.deprecated && (
              <span className="rounded-full border border-rose-200 bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-800">
                Deprecated
              </span>
            )}
            {data.scopedLessTested && (
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                Less tested
              </span>
            )}
          </div>
        </div>

        {data.scopedLessTested && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
            Scoped-package scores are less tested. The training dataset used unscoped packages only; scoped packages were evaluated separately on a small sample (n=60).
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
          <span>Scored: <strong className="font-mono text-slate-800">{data.scoredAt}</strong></span>
          <span>Model: <strong className="font-mono text-slate-800">{data.modelVersion}</strong></span>
          <span>Last stable release: <strong className="font-mono text-slate-800">{data.lastRelease || '—'}</strong></span>
          {typeof data.publishers24m === 'number' && (
            <span>Publishers (last 24 months): <strong className="text-slate-800">{data.publishers24m}</strong></span>
          )}
        </div>

        <div className="flex flex-wrap gap-3 text-sm">
          <a
            href={data.npmUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
          >
            View on npm
          </a>
          {repoHref && (
            <a
              href={repoHref}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
            >
              Repository
            </a>
          )}
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Warning signals</h2>
        <p className="text-xs text-slate-500">
          Fixed rule-based checks on release history — not reasons behind the ML model&apos;s internal decision.
        </p>
        {data.warningSignals?.length > 0 ? (
          <ul className="space-y-2">
            {data.warningSignals.map(sig => (
              <li
                key={sig}
                className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-sm text-amber-900"
              >
                {sig}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700">
            No warning signals were triggered. This does not mean the package is guaranteed to remain maintained.
          </p>
        )}
        {hasLowerRiskManySignals(data) && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-950">
            {LOWER_RISK_MANY_SIGNALS_NOTE}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Stable releases per quarter</h2>
          <p className="text-xs text-slate-500">Last 12 quarters, using semver versions without prerelease tags.</p>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.releasesPerQuarter || []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="quarter" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
              <Tooltip />
              <Bar dataKey="count" name="Stable releases" fill="#0f172a" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <p className="text-center text-sm font-medium text-slate-600">
        {data.note || 'This is a warning to check, not a verdict.'}
      </p>
    </div>
  );
}
