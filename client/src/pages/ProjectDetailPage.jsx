import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { deleteProject, fetchProject } from '../api/depcastApi.js';
import StatusBadge from '../components/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { packageDetailPath, sortScanResults } from '../utils/results.js';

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
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Checking session…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Sign in required</h1>
        <Link
          to={`/login?next=${encodeURIComponent(`/projects/${id}`)}`}
          className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Sign in with GitHub
        </Link>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Loading project…
      </div>
    );
  }

  if (error || !data?.project) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
        <h1 className="text-xl font-bold text-slate-900">Project not found</h1>
        <p className="text-sm text-slate-600">{error?.message || 'This project does not exist or belongs to another account.'}</p>
        <Link to="/projects" className="inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
          Back to My projects
        </Link>
      </div>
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
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link to="/projects" className="text-xs font-medium text-slate-500 hover:text-slate-800">
            ← Back to My projects
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{project.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {project.lastCheckAt ? (
              <>Last successful check: <strong className="font-mono text-slate-800">{project.lastCheckAt.slice(0, 10)}</strong></>
            ) : (
              <>Not re-checked yet — saved from scan on <strong className="font-mono text-slate-800">{project.lastScanAt ? project.lastScanAt.slice(0, 10) : '—'}</strong></>
            )}{' '}
            · {project.dependencyCount} direct dependencies
          </p>
        </div>
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleteMutation.isPending}
          className="self-start rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 sm:self-auto"
        >
          {deleteMutation.isPending ? 'Deleting…' : 'Delete project'}
        </button>
      </div>

      {project.lastCheckFailedCount > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {project.lastCheckFailedCount} {project.lastCheckFailedCount === 1 ? 'dependency' : 'dependencies'} could not be checked during the latest run; previous results were kept.
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Changed since last check</h2>
        {changes.length === 0 ? (
          <p className="text-sm text-slate-600">No changes since the last check.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {changes.map(c => (
              <li key={`${c.package}-${c.changeType}`} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="font-medium text-slate-900">
                  <Link to={packageDetailPath(c.package)} className="underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900">
                    {c.package}
                  </Link>
                  {c.isModelChange && (
                    <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">
                      Model updated ({c.oldModelVersion} → {c.newModelVersion})
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-600">
                  {c.changeType === 'status_change' && `Status: ${c.oldValue} → ${c.newValue}`}
                  {c.changeType === 'new_stable_release' && `New stable release: ${c.oldValue} → ${c.newValue}`}
                  {c.changeType === 'new_deprecation' && 'Newly marked deprecated on npm'}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Risk history</h2>
            <p className="text-xs text-slate-500">Dependency counts by status, starting from the first saved result.</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={history} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="high" name="High risk" stackId="a" fill="#be123c" />
                <Bar dataKey="medium" name="Medium risk" stackId="a" fill="#d97706" />
                <Bar dataKey="alreadyQuiet" name="Already quiet" stackId="a" fill="#475569" />
                <Bar dataKey="low" name="Lower risk" stackId="a" fill="#059669" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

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
            {orderedDeps.map(item => (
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
                <td title={item.version || undefined} className="max-w-[130px] truncate px-3 py-2.5 font-mono text-xs text-slate-600 sm:px-4 sm:py-3">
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
                      : 'No warning signals were triggered'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
