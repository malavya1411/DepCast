import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { deleteProject, fetchProject } from '../api/depcastApi.js';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatePanel from '../components/StatePanel.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatProjectChange, packageDetailPath, sortScanResults } from '../utils/results.js';

function topSignalText(item) {
  if (item.warningSignals?.length) return item.warningSignals[0];
  if (item.status === 'skipped') return 'Non-registry spec skipped';
  return 'No warning signals were triggered';
}

export default function ProjectDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, accessToken, loading: authLoading } = useAuth();

  const { data, error, isLoading } = useQuery({
    queryKey: ['project', id, user?.id],
    queryFn: () => fetchProject(id, accessToken),
    enabled: Boolean(user && accessToken && id),
    retry: (count, err) => (err?.status === 404 ? false : count < 2),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteProject(id, accessToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
      navigate('/projects', { replace: true });
    },
  });

  if (authLoading) {
    return (
      <StatePanel
        eyebrow="Loading"
        title="Checking session…"
        role="status"
      />
    );
  }

  if (!user) {
    return (
      <StatePanel
        eyebrow="Sign in required"
        title="Sign in to view this project"
        actions={
          <Link
            to={`/login?next=${encodeURIComponent(`/projects/${id}`)}`}
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-5 py-2.5 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            Sign in with GitHub
          </Link>
        }
      />
    );
  }

  if (isLoading) {
    return (
      <StatePanel
        eyebrow="Loading"
        title="Loading project…"
        role="status"
      />
    );
  }

  if (error || !data?.project) {
    return (
      <StatePanel
        eyebrow="HTTP 404 · Not found"
        title="Project not found"
        message={error?.message || 'This project does not exist or belongs to another account.'}
        tone="error"
        role="alert"
        actions={
          <Link
            to="/projects"
            className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            Back to My projects
          </Link>
        }
      />
    );
  }

  const project = data.project;
  const orderedDeps = sortScanResults(project.dependencies || []);
  const changes = project.changes || [];
  const history = project.history || [];

  function handleDelete() {
    if (!window.confirm(`Delete saved project "${project.name}"?`)) return;
    deleteMutation.mutate();
  }

  return (
    <div className="space-y-5">
      <div>
        <Link
          to="/projects"
          className="mb-2 inline-block rounded-sm text-xs font-medium text-dc-ink-muted hover:text-dc-ink"
        >
          ← Back to My projects
        </Link>
        <PageHeader
          title={project.name}
          meta={
            <span className="tabular-nums">
              {project.lastCheckAt ? (
                <>
                  Last successful check:{' '}
                  <strong className="font-mono font-semibold text-dc-ink">{project.lastCheckAt.slice(0, 10)}</strong>
                </>
              ) : (
                <>
                  Not re-checked yet — saved from scan on{' '}
                  <strong className="font-mono font-semibold text-dc-ink">
                    {project.lastScanAt ? project.lastScanAt.slice(0, 10) : '—'}
                  </strong>
                </>
              )}{' '}
              · {project.dependencyCount} direct dependencies
            </span>
          }
          actions={
            <Button
              type="button"
              variant="secondary"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
              className="text-rose-900 hover:border-rose-300 hover:bg-rose-50"
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete project'}
            </Button>
          }
        />
      </div>

      {project.lastCheckFailedCount > 0 && (
        <Notice tone="warning">
          {project.lastCheckFailedCount} {project.lastCheckFailedCount === 1 ? 'dependency' : 'dependencies'} could not be checked during the latest run; previous results were kept.
        </Notice>
      )}

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 sm:p-5">
        <h2 className="text-base font-semibold text-dc-ink">Changed since last check</h2>
        {changes.length === 0 ? (
          <p className="text-sm text-dc-ink-secondary">No changes since the last check.</p>
        ) : (
          <ul className="divide-y divide-dc-border/70 text-sm">
            {changes.map(c => (
              <li
                key={`${c.package}-${c.changeType}`}
                className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-wrap items-center gap-2 font-medium text-dc-ink">
                  <Link
                    to={packageDetailPath(c.package)}
                    className="rounded-sm font-mono text-[13px] underline decoration-dc-border-strong underline-offset-2 hover:decoration-dc-action"
                  >
                    {c.package}
                  </Link>
                  {c.isModelChange && (
                    <span className="rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-900">
                      Model updated ({c.oldModelVersion} → {c.newModelVersion})
                    </span>
                  )}
                </div>
                <div className="text-xs text-dc-ink-secondary">
                  {formatProjectChange(c)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 sm:p-5">
          <div>
            <h2 className="text-base font-semibold text-dc-ink">Risk history</h2>
            <p className="mt-0.5 text-xs text-dc-ink-muted">
              Dependency counts by status, starting from the first saved result.
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={history} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D1D5DB" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#374151' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#374151' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '12px', color: '#374151' }} />
                {/* No green for Lower risk; clearly distinguished from Already quiet. */}
                <Bar dataKey="high" name="High risk" stackId="a" fill="#9F1239" />
                <Bar dataKey="medium" name="Medium risk" stackId="a" fill="#B45309" />
                <Bar dataKey="alreadyQuiet" name="Already quiet" stackId="a" fill="#334155" />
                <Bar dataKey="low" name="Lower risk" stackId="a" fill="#CBD5E1" stroke="#64748B" strokeWidth={0.75} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <div className="overflow-hidden rounded-lg border border-dc-border bg-white">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="min-w-full divide-y divide-dc-border text-left text-sm">
            <thead className="bg-dc-subtle text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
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
              {orderedDeps.map(item => (
                <tr key={item.name} className="hover:bg-dc-subtle/50">
                  <td className="px-4 py-3 font-medium">
                    <DepLink item={item} />
                    <DepFlags item={item} />
                  </td>
                  <td
                    title={item.version || undefined}
                    className="max-w-[130px] truncate px-4 py-3 font-mono text-xs text-dc-ink-secondary"
                  >
                    {item.version || '—'}
                  </td>
                  <td className="px-4 py-3 text-xs capitalize text-dc-ink-secondary">{item.type}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={item.status} label={item.riskLabel} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-dc-ink-secondary tabular-nums">
                    {item.lastRelease || '—'}
                  </td>
                  <td className="px-4 py-3 text-xs leading-relaxed text-dc-ink-secondary">
                    {topSignalText(item)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile stacked cards (390px) */}
        <ul className="divide-y divide-dc-border md:hidden" aria-label="Project dependencies">
          {orderedDeps.map(item => (
            <li key={item.name} className="space-y-2 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <DepLink item={item} />
                  <DepFlags item={item} />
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
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function DepLink({ item }) {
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

function DepFlags({ item }) {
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
