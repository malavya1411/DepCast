import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteProject, listProjects } from '../api/depcastApi.js';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatePanel from '../components/StatePanel.jsx';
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
      <StatePanel
        eyebrow="Loading"
        title="Checking session…"
        message="Verifying your sign-in status."
        role="status"
      />
    );
  }

  if (!user) {
    return (
      <StatePanel
        eyebrow="Sign in required"
        title="Sign in to view saved projects"
        message="Saved projects survive the 30-day anonymous scan expiry."
        actions={
          <Link
            to="/login?next=/projects"
            className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-5 py-2.5 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            Sign in with GitHub
          </Link>
        }
      />
    );
  }

  const projects = data?.projects || [];
  const maxProjects = data?.maxProjects ?? 20;

  function handleDelete(project) {
    if (!window.confirm(`Delete saved project "${project.name}"?`)) return;
    deleteMutation.mutate(project.id);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title="My projects"
        meta={
          <span className="tabular-nums">
            <strong className="font-semibold text-dc-ink">{projects.length}</strong> / {maxProjects} saved projects ·
            Dependencies and scoring results are stored without raw package.json files.
          </span>
        }
        actions={
          <Link
            to="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            New scan
          </Link>
        }
      />

      {isLoading && (
        <StatePanel
          eyebrow="Loading"
          title="Loading saved projects…"
          role="status"
        />
      )}

      {error && (
        <Notice tone="error">{error.message || 'Could not load projects.'}</Notice>
      )}

      {!isLoading && !error && projects.length === 0 && (
        <StatePanel
          eyebrow="Empty"
          title="No saved projects yet"
          message="Run a scan and click Save project on the results page to keep it past 30 days."
          actions={
            <Link
              to="/"
              className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
            >
              Start a scan
            </Link>
          }
        />
      )}

      {!isLoading && !error && projects.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Saved projects">
          {projects.map(p => (
            <li
              key={p.id}
              className="flex flex-col justify-between gap-3 rounded-lg border border-dc-border bg-white p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    to={`/projects/${encodeURIComponent(p.id)}`}
                    className="break-words rounded-sm text-base font-semibold text-dc-ink underline decoration-dc-border-strong underline-offset-2 hover:decoration-dc-action"
                  >
                    {p.name}
                  </Link>
                  <p className="mt-1 font-mono text-xs text-dc-ink-muted tabular-nums">
                    Last scan: {p.lastScanAt ? p.lastScanAt.slice(0, 10) : '—'} · {p.dependencyCount} deps
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDelete(p)}
                  disabled={deleteMutation.isPending}
                  className="shrink-0 text-rose-900 hover:border-rose-300 hover:bg-rose-50"
                >
                  Delete
                </Button>
              </div>

              {/* Neutral slate/white for Lower risk (no green). */}
              <div className="flex flex-wrap gap-1.5 text-xs tabular-nums">
                <span className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 font-medium text-rose-900">
                  High {p.counts.high}
                </span>
                <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900">
                  Medium {p.counts.medium}
                </span>
                <span className="rounded border border-slate-400 bg-slate-200 px-2 py-0.5 font-medium text-slate-900">
                  Quiet {p.counts.already_quiet}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-800">
                  Lower {p.counts.low}
                </span>
                <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  Not scored {p.counts.not_scored}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
