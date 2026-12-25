// Usage: node ml/collect.mjs packages.txt [--out-dir raw] [--concurrency 6]
// Extended with retry/backoff, scoped package support, resume status log, and stats.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function encodePackageName(name) {
  return name.startsWith('@')
    ? '@' + encodeURIComponent(name.slice(1))
    : encodeURIComponent(name);
}

export async function fetchWithRetry(url, { fetchImpl = fetch, maxAttempts = 4, baseDelayMs = 1000, timeoutMs = 15000, stats } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (stats) stats.requests++;
    let res = null;
    let err = null;
    try {
      const opts = timeoutMs > 0 && typeof AbortSignal?.timeout === 'function'
        ? { signal: AbortSignal.timeout(timeoutMs) }
        : undefined;
      res = await fetchImpl(url, opts);
    } catch (e) {
      err = e;
      if (stats && (e?.name === 'TimeoutError' || e?.name === 'AbortError')) {
        stats.timeouts = (stats.timeouts ?? 0) + 1;
      }
    }

    if (res?.ok) return res;
    if (res?.status === 404) return res;

    if (res?.status === 429 && stats) stats.rateLimited++;
    if (attempt < maxAttempts) {
      if (stats) stats.retries++;
      const retryAfter = Number(res?.headers?.get?.('retry-after'));
      const jitter = Math.floor(Math.random() * 400);
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000 + jitter
        : baseDelayMs * (2 ** (attempt - 1)) + jitter;
      await sleep(delay);
    } else {
      if (stats) stats.errors++;
      if (res) return res;
      throw err ?? new Error(`Failed to fetch ${url}`);
    }
  }
}

export async function collectPackages(names, {
  outDir = 'raw',
  concurrency = 6,
  delayMs = 50,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  await mkdir(outDir, { recursive: true });
  const statusFile = path.join(outDir, '_status.json');
  let statusMap = {};
  if (await access(statusFile).then(() => true, () => false)) {
    try { statusMap = JSON.parse(await readFile(statusFile, 'utf8')); } catch {}
  }

  const stats = { total: names.length, cached: 0, fetched: 0, missing: 0, failed: 0, requests: 0, retries: 0, rateLimited: 0, errors: 0 };
  let cursor = 0;

  async function saveStatus() {
    await writeFile(statusFile, JSON.stringify(statusMap));
  }

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= names.length) return;
      const name = names[idx];
      const file = path.join(outDir, `${encodeURIComponent(name)}.json`);

      if (await access(file).then(() => true, () => false)) {
        stats.cached++;
        continue;
      }
      if (statusMap[name] === 404) {
        stats.missing++;
        continue;
      }

      try {
        const url = `https://registry.npmjs.org/${encodePackageName(name)}`;
        const res = await fetchWithRetry(url, { fetchImpl, stats });
        if (res.ok) {
          await writeFile(file, await res.text());
          statusMap[name] = 'ok';
          stats.fetched++;
        } else if (res.status === 404) {
          statusMap[name] = 404;
          stats.missing++;
          log(`missing: ${name}`);
        } else {
          statusMap[name] = res.status;
          stats.failed++;
          log(`failed: ${name} ${res.status}`);
        }
      } catch (e) {
        statusMap[name] = 'error';
        stats.failed++;
        log(`failed: ${name} ${e.message}`);
      }

      if ((stats.fetched + stats.missing + stats.failed) % 100 === 0) {
        await saveStatus();
      }
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, names.length)) }, () => worker());
  await Promise.all(workers);
  await saveStatus();
  return stats;
}

function parseArgs(argv) {
  const args = { file: argv[0], outDir: 'raw', concurrency: 6 };
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (argv[i] === '--concurrency' && argv[i + 1]) args.concurrency = Number(argv[++i]);
  }
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('Usage: node ml/collect.mjs <packages.txt> [--out-dir raw] [--concurrency 6]');
    process.exit(1);
  }
  const raw = await readFile(args.file, 'utf8');
  const names = [...new Set(raw.split('\n').map(s => s.trim()).filter(Boolean))];
  const stats = await collectPackages(names, { outDir: args.outDir, concurrency: args.concurrency });
  console.log('Done:', JSON.stringify(stats));
}
