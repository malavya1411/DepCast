import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { createScan, fetchGitHubPackageJson, searchGitHubRepos } from '../api/depcastApi.js';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { SAMPLE_PACKAGE_JSON } from '../utils/results.js';

const MAX_UPLOAD_BYTES = 200 * 1024;

function looksLikeRepoSpec(value) {
  const v = value.trim();
  if (!v) return false;
  if (/^(https?:\/\/)?(www\.)?github\.com\//i.test(v)) return true;
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?$/.test(v);
}

export default function HomePage() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [clientError, setClientError] = useState('');
  const [wakingUp, setWakingUp] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [repoQuery, setRepoQuery] = useState('');
  const [repoResults, setRepoResults] = useState([]);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoNotice, setRepoNotice] = useState('');

  const scanMutation = useMutation({
    mutationFn: pkg => createScan(pkg, { onWakingUp: setWakingUp }),
    onSuccess: data => {
      setWakingUp(false);
      navigate(`/scan/${data.scanId}`);
    },
    onError: () => {
      setWakingUp(false);
    },
  });
  const isSlow = useSlowLoading(scanMutation.isPending) || (scanMutation.isPending && wakingUp);

  function submitParsed(obj) {
    setClientError('');
    scanMutation.mutate(obj);
  }

  function handleSubmit(e) {
    e.preventDefault();
    setClientError('');
    if (!text.trim()) {
      setClientError('Paste a package.json or upload a file first.');
      return;
    }
    if (new Blob([text]).size > MAX_UPLOAD_BYTES) {
      setClientError('Upload exceeds the 200 KB limit.');
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      setClientError('That does not look like valid JSON. Check for missing commas or quotes.');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setClientError('package.json must be a JSON object.');
      return;
    }
    submitParsed(parsed);
  }

  async function readSelectedFile(file) {
    setClientError('');
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setClientError('File exceeds the 200 KB limit.');
      return;
    }
    const contents = await file.text();
    setText(contents);
    setFileName(file.name);
  }

  async function handleFileChange(e) {
    await readSelectedFile(e.target.files?.[0]);
  }

  async function handleDrop(e) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await readSelectedFile(file);
    }
  }

  function handleSample() {
    setClientError('');
    setRepoNotice('');
    setRepoResults([]);
    setFileName('sample-package.json');
    setText(JSON.stringify(SAMPLE_PACKAGE_JSON, null, 2));
  }

  async function loadRepoPackageJson(repoRef) {
    setClientError('');
    setRepoNotice('');
    setRepoBusy(true);
    try {
      const data = await fetchGitHubPackageJson(repoRef);
      setText(data.rawText);
      setFileName(`${data.fullName}/${data.path}`);
      setRepoResults([]);
      setRepoNotice(`Loaded ${data.path} from ${data.fullName}. Click Scan dependencies to analyze.`);
    } catch (err) {
      setClientError(err?.message || 'Could not load package.json from GitHub.');
    } finally {
      setRepoBusy(false);
    }
  }

  async function handleRepoLookup() {
    const q = repoQuery.trim();
    if (!q) {
      setClientError('Paste a GitHub repo URL, owner/repo, or enter a search term.');
      return;
    }
    setClientError('');
    setRepoNotice('');

    if (looksLikeRepoSpec(q)) {
      await loadRepoPackageJson(q);
      return;
    }

    setRepoBusy(true);
    try {
      const data = await searchGitHubRepos(q);
      setRepoResults(data.repos || []);
      if (!data.repos?.length) {
        setClientError(`No public GitHub repositories found for "${q}".`);
      }
    } catch (err) {
      setClientError(err?.message || 'GitHub search failed.');
    } finally {
      setRepoBusy(false);
    }
  }

  const serverError = scanMutation.error
    ? scanMutation.error.status === 429
      ? 'Too many scan requests right now. Please wait a few minutes and try again.'
      : scanMutation.error.message
    : '';
  const errorMessage = clientError || serverError;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="space-y-2 pt-1 sm:pt-3">
        <h1 className="text-2xl font-semibold tracking-tight text-dc-ink sm:text-3xl">
          Which of your dependencies may go quiet?
        </h1>
        <p className="text-sm leading-relaxed text-dc-ink-secondary sm:text-[15px]">
          Upload or paste <code className="rounded bg-dc-subtle px-1.5 py-0.5 font-mono text-[13px] text-dc-ink">package.json</code>{' '}
          to rank direct npm dependencies by the risk of publishing no stable release in the next 24 months.
        </p>
      </section>

      <form
        onSubmit={handleSubmit}
        className="overflow-hidden rounded-lg border border-dc-border bg-white shadow-[0_2px_10px_-3px_rgba(15,23,42,0.08),0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <div
          onDragOver={e => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col gap-3 border-b border-dc-border px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between sm:px-5 ${
            isDragging ? 'bg-sky-50' : 'bg-dc-subtle'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="pkg-file"
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-md border border-dc-border-strong bg-white px-3.5 py-1.5 text-sm font-medium text-dc-ink hover:border-dc-action hover:bg-dc-canvas focus-within:ring-2 focus-within:ring-dc-focus focus-within:ring-offset-2"
            >
              <span>Upload package.json</span>
              <input
                id="pkg-file"
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
            <span className="font-mono text-xs text-dc-ink-muted">
              {fileName ? fileName : 'or drop a .json file'}
            </span>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={handleSample}
            disabled={scanMutation.isPending}
          >
            Try a sample project
          </Button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          {/* Optional GitHub repository URL or search */}
          <div className="space-y-2 rounded-md border border-dc-border bg-dc-subtle/70 p-3">
            <label htmlFor="gh-repo-input" className="block text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
              Or load from a public GitHub repo
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="gh-repo-input"
                type="text"
                value={repoQuery}
                onChange={e => setRepoQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleRepoLookup();
                  }
                }}
                placeholder="https://github.com/expressjs/express or search by name"
                className="min-h-[38px] flex-1 rounded-md border border-dc-border-strong bg-white px-3 py-1.5 text-sm text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-action"
              />
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleRepoLookup}
                disabled={repoBusy || scanMutation.isPending}
                className="shrink-0"
              >
                {repoBusy ? 'Loading…' : looksLikeRepoSpec(repoQuery) ? 'Load package.json' : 'Search GitHub'}
              </Button>
            </div>

            {repoResults.length > 0 && (
              <ul
                className="divide-y divide-dc-border rounded-md border border-dc-border bg-white"
                aria-label="Matching GitHub repositories"
              >
                {repoResults.map(r => (
                  <li key={r.fullName}>
                    <button
                      type="button"
                      onClick={() => loadRepoPackageJson(r.fullName)}
                      className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-xs transition-colors hover:bg-dc-subtle focus-visible:bg-dc-subtle"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-mono font-semibold text-dc-ink">{r.fullName}</div>
                        {r.description && (
                          <div className="mt-0.5 truncate text-dc-ink-muted">{r.description}</div>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-dc-ink-muted tabular-nums">
                        {r.stars.toLocaleString()} ★
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {repoNotice && (
              <Notice tone="success">{repoNotice}</Notice>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="pkg-textarea" className="text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
                package.json contents
              </label>
              <span className="font-mono text-xs text-dc-ink-muted">max 200 KB · 200 deps</span>
            </div>
            <textarea
              id="pkg-textarea"
              rows={10}
              value={text}
              onChange={e => setText(e.target.value)}
              spellCheck={false}
              placeholder={'{\n  "dependencies": {\n    "express": "^4.21.0"\n  }\n}'}
              className="w-full rounded-md border border-dc-border-strong bg-dc-canvas p-3 font-mono text-xs leading-relaxed text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-action focus:bg-white sm:text-[13px]"
            />
          </div>

          {errorMessage && (
            <Notice tone="error">{errorMessage}</Notice>
          )}

          {isSlow && (
            <Notice tone="info">
              The server is waking up (free hosting sleeps after inactivity). Your scan should finish in 30–60 seconds…
            </Notice>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={scanMutation.isPending}
              className="w-full sm:w-auto"
            >
              {scanMutation.isPending ? 'Scanning registry metadata…' : 'Scan dependencies'}
            </Button>
            <Link
              to="/method"
              className="rounded-sm text-center text-sm font-medium text-dc-ink-secondary underline underline-offset-2 hover:text-dc-ink sm:text-right"
            >
              How it works &amp; accuracy
            </Link>
          </div>
        </div>
      </form>

      <section className="rounded-lg border border-dc-border bg-white/95 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
          Privacy &amp; limits
        </h2>
        <ul className="grid gap-x-6 gap-y-2 text-xs leading-relaxed text-dc-ink-secondary sm:grid-cols-2 sm:text-[13px]">
          <li>Reads only dependency names and version ranges. Scripts, keys, and all other fields are discarded.</li>
          <li>Never installs or runs code from scanned packages. Local, git, and URL specs are skipped.</li>
          <li>Maximum 200 KB file and 200 direct dependencies per scan (no silent truncation).</li>
          <li>The 1,000-download training floor is <strong className="font-semibold text-dc-ink">not</strong> checked during live scans.</li>
          <li>Anyone with a scan link can view its results. Scan results expire and are deleted after 30 days.</li>
          <li>Optional GitHub sign-in requests no repository access and stores only your email and basic GitHub profile.</li>
          <li>Public GitHub repo lookups read only the repo&apos;s <code className="font-mono text-xs">package.json</code> using a server-side token (no private repos).</li>
        </ul>
      </section>
    </div>
  );
}
