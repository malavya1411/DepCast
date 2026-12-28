import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { createScan, fetchGitHubPackageJson, searchGitHubRepos } from '../api/depcastApi.js';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { SAMPLE_PACKAGE_JSON } from '../utils/results.js';

const MAX_UPLOAD_BYTES = 200 * 1024;

const SCAN_STEPS = [
  {
    num: '01',
    title: 'Read metadata only',
    desc: 'Extracts direct dependency names and version ranges from your file, paste, or public GitHub repo. Scripts, keys, and other fields are discarded; nothing is installed or run.',
  },
  {
    num: '02',
    title: 'Analyze release history',
    desc: 'Fetches full npm packuments and computes 8 historical release features from stable semver tags only (no prereleases, no time.modified).',
  },
  {
    num: '03',
    title: 'Rank what to check first',
    desc: 'Scores eligible packages with lgbm-no-dl-v1 (ONNX) into High, Medium, and Lower risk bands plus 3 validated warning signals—never a verdict.',
  },
];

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
  const [repoDropdownOpen, setRepoDropdownOpen] = useState(false);
  const [repoSearching, setRepoSearching] = useState(false);
  const [repoHighlight, setRepoHighlight] = useState(-1);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoNotice, setRepoNotice] = useState('');
  const repoBoxRef = useRef(null);
  const searchSeqRef = useRef(0);
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    function onDocMouseDown(e) {
      if (repoBoxRef.current && !repoBoxRef.current.contains(e.target)) {
        setRepoDropdownOpen(false);
        setRepoHighlight(-1);
      }
    }
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    const q = repoQuery.trim();
    if (q.length < 2 || looksLikeRepoSpec(q)) {
      setRepoResults([]);
      setRepoSearching(false);
      setRepoHighlight(-1);
      if (!q) setRepoDropdownOpen(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setRepoSearching(true);
    setRepoDropdownOpen(true);

    const timer = setTimeout(async () => {
      try {
        const data = await searchGitHubRepos(q);
        if (seq !== searchSeqRef.current) return;
        setRepoResults(data.repos || []);
        setRepoHighlight(-1);
      } catch {
        if (seq !== searchSeqRef.current) return;
        setRepoResults([]);
      } finally {
        if (seq === searchSeqRef.current) setRepoSearching(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [repoQuery]);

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
    setRepoDropdownOpen(false);
    setRepoHighlight(-1);
    skipNextSearchRef.current = true;
    setRepoQuery(repoRef);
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

    const seq = ++searchSeqRef.current;
    setRepoSearching(true);
    setRepoDropdownOpen(true);
    try {
      const data = await searchGitHubRepos(q);
      if (seq !== searchSeqRef.current) return;
      setRepoResults(data.repos || []);
      setRepoHighlight(-1);
      if (!data.repos?.length) {
        setClientError(`No public GitHub repositories found for "${q}".`);
      }
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setClientError(err?.message || 'GitHub search failed.');
    } finally {
      if (seq === searchSeqRef.current) setRepoSearching(false);
    }
  }

  function handleRepoKeyDown(e) {
    if (e.key === 'ArrowDown' && repoDropdownOpen && repoResults.length > 0) {
      e.preventDefault();
      setRepoHighlight(prev => (prev + 1) % repoResults.length);
      return;
    }
    if (e.key === 'ArrowUp' && repoDropdownOpen && repoResults.length > 0) {
      e.preventDefault();
      setRepoHighlight(prev => (prev <= 0 ? repoResults.length - 1 : prev - 1));
      return;
    }
    if (e.key === 'Escape') {
      setRepoDropdownOpen(false);
      setRepoHighlight(-1);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (repoDropdownOpen && repoHighlight >= 0 && repoResults[repoHighlight]) {
        loadRepoPackageJson(repoResults[repoHighlight].fullName);
      } else {
        handleRepoLookup();
      }
    }
  }

  const serverError = scanMutation.error
    ? scanMutation.error.status === 429
      ? 'Too many scan requests right now. Please wait a few minutes and try again.'
      : scanMutation.error.message
    : '';
  const errorMessage = clientError || serverError;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:items-stretch lg:gap-7">
        {/* Left column (~30%): compact headline + how a scan works */}
        <div className="flex flex-col gap-4">
          <section className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-dc-ink sm:text-[28px] sm:leading-tight">
              Which of your dependencies may go quiet?
            </h1>
            <p className="text-xs leading-relaxed text-dc-ink-secondary sm:text-sm">
              Upload, paste, or load a public GitHub{' '}
              <code className="rounded bg-dc-subtle px-1 py-0.5 font-mono text-xs text-dc-ink">
                package.json
              </code>{' '}
              to rank direct npm dependencies by 24-month release risk.
            </p>
          </section>

          <section className="flex flex-1 flex-col rounded-lg border border-dc-border bg-white/95 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
              How a scan works
            </h2>
            <ol className="space-y-3">
              {SCAN_STEPS.map(step => (
                <li key={step.num} className="flex gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-dc-border bg-dc-subtle font-mono text-[10px] font-semibold text-dc-ink"
                  >
                    {step.num}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-dc-ink sm:text-[13px]">{step.title}</div>
                    <p className="text-xs leading-relaxed text-dc-ink-secondary">
                      {step.desc}
                    </p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-auto border-t border-dc-border pt-3.5 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-dc-ink-secondary">
                Risk bands
              </div>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge status="high" />
                <StatusBadge status="medium" />
                <StatusBadge status="low" />
                <StatusBadge status="already_quiet" />
              </div>
              <p className="text-xs leading-relaxed text-dc-ink-muted">
                Lower risk does not mean safe.{' '}
                <Link
                  to="/method"
                  className="rounded-sm font-medium text-dc-ink underline underline-offset-2 hover:text-dc-action"
                >
                  Method &amp; 2024 accuracy
                </Link>
              </p>
            </div>
          </section>
        </div>

        {/* Right column (~70%): larger focused scan card */}
        <form
          onSubmit={handleSubmit}
          className="flex h-full flex-col overflow-hidden rounded-lg border border-dc-border bg-white shadow-[0_2px_12px_-3px_rgba(15,23,42,0.08),0_1px_2px_rgba(15,23,42,0.04)]"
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

          <div className="flex flex-1 flex-col space-y-4 p-4 sm:p-5">
            {/* Optional GitHub repository URL or live typeahead search */}
            <div ref={repoBoxRef} className="space-y-2 rounded-md border border-dc-border bg-dc-subtle/70 p-3">
              <label htmlFor="gh-repo-input" className="block text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
                Or load from a public GitHub repo
              </label>
              <div className="relative flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <input
                    id="gh-repo-input"
                    type="text"
                    role="combobox"
                    aria-expanded={repoDropdownOpen && (repoSearching || repoResults.length > 0)}
                    aria-autocomplete="list"
                    aria-controls="gh-repo-listbox"
                    value={repoQuery}
                    onChange={e => setRepoQuery(e.target.value)}
                    onFocus={() => {
                      if (repoResults.length > 0) setRepoDropdownOpen(true);
                    }}
                    onKeyDown={handleRepoKeyDown}
                    autoComplete="off"
                    placeholder="https://github.com/expressjs/express or search by name"
                    className="min-h-[38px] w-full rounded-md border border-dc-border-strong bg-white px-3 py-1.5 text-sm text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-focus focus-visible:ring-offset-0"
                  />

                  {repoDropdownOpen && (repoSearching || repoResults.length > 0 || (repoQuery.trim().length >= 2 && !looksLikeRepoSpec(repoQuery))) && (
                    <ul
                      id="gh-repo-listbox"
                      role="listbox"
                      aria-label="Matching GitHub repositories"
                      className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto divide-y divide-dc-border rounded-md border border-dc-border-strong bg-white shadow-lg"
                    >
                      {repoSearching && repoResults.length === 0 && (
                        <li className="px-3 py-2.5 text-xs text-dc-ink-muted">Searching GitHub…</li>
                      )}
                      {!repoSearching && repoResults.length === 0 && (
                        <li className="px-3 py-2.5 text-xs text-dc-ink-muted">
                          No matching public repositories found.
                        </li>
                      )}
                      {repoResults.map((r, idx) => (
                        <li key={r.fullName} role="option" aria-selected={idx === repoHighlight}>
                          <button
                            type="button"
                            onMouseEnter={() => setRepoHighlight(idx)}
                            onClick={() => loadRepoPackageJson(r.fullName)}
                            className={`flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-xs transition-colors ${
                              idx === repoHighlight ? 'bg-dc-subtle' : 'hover:bg-dc-subtle'
                            }`}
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
                </div>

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

              {repoNotice && (
                <Notice tone="success">{repoNotice}</Notice>
              )}
            </div>

            <div className="flex flex-1 flex-col">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="pkg-textarea" className="text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
                  package.json contents
                </label>
                <span className="font-mono text-xs text-dc-ink-muted">max 200 KB · 200 deps</span>
              </div>
              <textarea
                id="pkg-textarea"
                rows={11}
                value={text}
                onChange={e => setText(e.target.value)}
                spellCheck={false}
                placeholder={'{\n  "dependencies": {\n    "express": "^4.21.0"\n  }\n}'}
                className="min-h-[240px] w-full flex-1 rounded-md border border-dc-border-strong bg-dc-canvas p-3 font-mono text-xs leading-relaxed text-dc-ink placeholder:text-dc-ink-muted focus:border-dc-action focus:bg-white sm:text-[13px]"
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
      </div>

      {/* Full-width Privacy & limits footer card */}
      <section className="rounded-lg border border-dc-border bg-white/95 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
          Privacy &amp; limits
        </h2>
        <ul className="grid gap-x-6 gap-y-2 text-xs leading-relaxed text-dc-ink-secondary sm:grid-cols-2 lg:grid-cols-3 sm:text-[13px]">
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
