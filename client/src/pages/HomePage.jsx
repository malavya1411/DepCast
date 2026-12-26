import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { createScan } from '../api/depcastApi.js';
import { useSlowLoading } from '../hooks/useSlowLoading.js';
import { SAMPLE_PACKAGE_JSON } from '../utils/results.js';

const MAX_UPLOAD_BYTES = 200 * 1024;

export default function HomePage() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [clientError, setClientError] = useState('');

  const [wakingUp, setWakingUp] = useState(false);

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

  async function handleFileChange(e) {
    setClientError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setClientError('File exceeds the 200 KB limit.');
      return;
    }
    const contents = await file.text();
    setText(contents);
  }

  function handleSample() {
    setClientError('');
    setText(JSON.stringify(SAMPLE_PACKAGE_JSON, null, 2));
    // Runs a REAL scan against the live API.
    submitParsed(SAMPLE_PACKAGE_JSON);
  }

  const serverError = scanMutation.error
    ? scanMutation.error.status === 429
      ? 'Too many scan requests right now. Please wait a few minutes and try again.'
      : scanMutation.error.message
    : '';
  const errorMessage = clientError || serverError;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <section className="space-y-3 text-center sm:pt-4">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          Which of your dependencies may go quiet?
        </h1>
        <p className="mx-auto max-w-2xl text-base text-slate-600 sm:text-lg">
          Upload or paste your <code className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-sm">package.json</code>{' '}
          to rank direct npm dependencies by the risk of publishing no stable release in the next 24 months.
        </p>
      </section>

      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label
            htmlFor="pkg-file"
            className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-within:ring-2 focus-within:ring-slate-900"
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

          <button
            type="button"
            onClick={handleSample}
            disabled={scanMutation.isPending}
            className="inline-flex items-center justify-center rounded-lg border border-slate-400 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 shadow-sm hover:border-slate-900 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-900/20 disabled:opacity-50"
          >
            Try a sample project
          </button>
        </div>

        <div>
          <label htmlFor="pkg-textarea" className="mb-1.5 block text-sm font-medium text-slate-700">
            Or paste package.json
          </label>
          <textarea
            id="pkg-textarea"
            rows={10}
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder={'{\n  "dependencies": {\n    "express": "^4.21.0"\n  }\n}'}
            className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10 sm:text-sm"
          />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
          >
            {errorMessage}
          </div>
        )}

        {isSlow && (
          <div
            role="status"
            className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-sm text-sky-900"
          >
            The server is waking up (free hosting sleeps after inactivity). Your scan should finish in 30–60 seconds…
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="submit"
            disabled={scanMutation.isPending}
            className="inline-flex w-full items-center justify-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 sm:w-auto"
          >
            {scanMutation.isPending ? 'Scanning registry metadata…' : 'Scan dependencies'}
          </button>
          <Link to="/method" className="text-center text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900 sm:text-right">
            How it works &amp; accuracy
          </Link>
        </div>
      </form>

      <section className="rounded-xl border border-slate-200 bg-white/80 p-4 text-sm text-slate-600 sm:p-5">
        <h2 className="mb-2 font-semibold text-slate-900">Privacy &amp; limits</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Reads only dependency names and version ranges. Scripts, keys, and all other fields are discarded.</li>
          <li>Never installs or runs code from scanned packages. Local, git, and URL specs are skipped.</li>
          <li>Maximum 200 KB file and 200 direct dependencies per scan (no silent truncation).</li>
          <li>The 1,000-download training floor is <strong>not</strong> checked during live scans.</li>
          <li>Anyone with a scan link can view its results. Scan results expire and are deleted after 30 days.</li>
          <li>Optional GitHub sign-in requests no repository access and stores only your email and basic GitHub profile.</li>
        </ul>
      </section>
    </div>
  );
}
