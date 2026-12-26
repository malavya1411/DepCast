import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteProject, listProjects } from '../api/depcastApi.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function ProjectsPage() {
  const { user, accessToken, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();

  const { data, error, isLoading } = useQuery({
    queryKey: ['projects', user?.id],
    queryFn: () => listProjects(accessToken),
    enabled: Boolean(user && accessToken),
  });

  const deleteMutation = useMutation({
    mutationFn: id => deleteProject(id, accessToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['projects', user?.id] });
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
        <h1 className="text-xl font-bold text-slate-900">Sign in to view saved projects</h1>
        <p className="text-sm text-slate-600">
          Saved projects survive the 30-day anonymous scan expiry.
        </p>
        <Link
          to="/login?next=/projects"
          className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Sign in with GitHub
        </Link>
      </div>
    );
  }

  const projects = data?.projects || [];
  const maxProjects = data?.maxProjects ?? 20;

  function handleDelete(project) {
    if (!window.confirm(`Delete saved project "${project.name}"?`)) return;
    deleteMutation.mutate(project.id);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">My projects</h1>
          <p className="mt-1 text-sm text-slate-600">
            {projects.length} / {maxProjects} saved projects. Dependencies and scoring results are stored without raw package.json files.
          </p>
        </div>
        <Link
          to="/"
          className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          New scan
        </Link>
      </div>

      {isLoading && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Loading saved projects…
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error.message || 'Could not load projects.'}
        </div>
      )}

      {!isLoading && !error && projects.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-3">
          <p className="text-sm text-slate-600">No saved projects yet.</p>
          <p className="text-xs text-slate-500">Run a scan and click <strong>Save project</strong> on the results page.</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {projects.map(p => (
          <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <Link
                  to={`/projects/${encodeURIComponent(p.id)}`}
                  className="text-base font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900"
                >
                  {p.name}
                </Link>
                <p className="mt-0.5 text-xs text-slate-500">
                  Last scan: {p.lastScanAt ? p.lastScanAt.slice(0, 10) : '—'} · {p.dependencyCount} deps
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(p)}
                disabled={deleteMutation.isPending}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-slate-700">
              <span className="rounded bg-rose-50 px-2 py-0.5 text-rose-800">High {p.counts.high}</span>
              <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800">Medium {p.counts.medium}</span>
              <span className="rounded bg-slate-200 px-2 py-0.5 text-slate-800">Quiet {p.counts.already_quiet}</span>
              <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-800">Lower {p.counts.low}</span>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">Not scored {p.counts.not_scored}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
