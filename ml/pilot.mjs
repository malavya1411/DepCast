// Pilot screening for M1: screens a random sample of npm packages across
// all 4 cutoffs using pre-cutoff 90-day downloads, then checks full eligibility
// on packages meeting the lowest threshold (1,000 downloads in any cutoff).
//
// Usage: node ml/pilot.mjs [--input ml/pilot-packages.txt] [--concurrency 6]
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectPackages, encodePackageName, fetchWithRetry, sleep } from './collect.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const DOWNLOADS_CACHE = path.join(CACHE_DIR, 'pilot-downloads');
const RAW_DIR = path.join(CACHE_DIR, 'pilot-raw');

const DAY = 86400000;
const CUTOFFS = ['2020-01-01', '2021-01-01', '2022-01-01', '2024-01-01'];
const THRESHOLDS = [1000, 5000, 13000];
const BULK_MAX = 128;
const MAX_URL_LENGTH = 3000;
const STABLE_SEMVER_RE = /^\d+\.\d+\.\d+(\+.*)?$/;

const addMonths = (t, m) => {
  const d = new Date(t);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.getTime();
};

const fmtDate = ms => new Date(ms).toISOString().slice(0, 10);

// Preceding 90 days strictly before cutoff T: [T - 90d, T - 1d] inclusive.
export function getPreCutoffWindow(cutoff) {
  const T = Date.parse(cutoff);
  return { start: fmtDate(T - 90 * DAY), end: fmtDate(T - DAY) };
}

export function chunkUnscoped(names, maxItems = BULK_MAX, maxUrlLen = MAX_URL_LENGTH) {
  const chunks = [];
  let current = [];
  let currentLen = 0;
  for (const name of names) {
    const encoded = encodeURIComponent(name);
    const addLen = encoded.length + (current.length ? 1 : 0);
    if (current.length > 0 && (current.length >= maxItems || currentLen + addLen > maxUrlLen)) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(name);
    currentLen += encoded.length + (current.length > 1 ? 1 : 0);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function isEligibleAndLabel(doc, cutoff) {
  const T = Date.parse(cutoff);
  // Stable releases only, using time[version], never time.modified.
  const releases = Object.entries(doc.time ?? {})
    .filter(([v]) => STABLE_SEMVER_RE.test(v))
    .map(([v, when]) => ({ v, t: Date.parse(when) }))
    .filter(r => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);

  const past = releases.filter(r => r.t < T);
  if (!past.length) return { eligible: false, reason: 'no_release_before_cutoff' };
  if (T - past[0].t < 365 * DAY) return { eligible: false, reason: 'too_new' };
  if (!past.some(r => r.t >= addMonths(T, -24))) return { eligible: false, reason: 'already_quiet' };

  const future = releases.filter(r => r.t >= T && r.t < addMonths(T, 24));
  return { eligible: true, wentQuiet: future.length === 0 ? 1 : 0 };
}

async function fetchDownloadsForCutoff(names, cutoff, concurrency, { skipScoped = false } = {}) {
  const { start, end } = getPreCutoffWindow(cutoff);
  const cutoffDir = path.join(DOWNLOADS_CACHE, cutoff);
  await mkdir(cutoffDir, { recursive: true });

  const unscoped = names.filter(n => !n.startsWith('@'));
  const scoped = skipScoped ? [] : names.filter(n => n.startsWith('@'));
  const chunks = chunkUnscoped(unscoped);

  const downloads = new Map();
  const stats = {
    cutoff,
    window: `${start}:${end}`,
    bulkChunks: chunks.length,
    scopedCount: scoped.length,
    requests: 0,
    cacheHits: 0,
    retries: 0,
    rateLimited: 0,
    timeouts: 0,
    errors: 0,
    nullResults: 0,
    zeroDownloads: 0,
  };

  // 1. Bulk requests for unscoped packages
  let chunkIdx = 0;
  async function bulkWorker() {
    while (true) {
      const i = chunkIdx++;
      if (i >= chunks.length) return;
      const chunk = chunks[i];
      const cacheFile = path.join(cutoffDir, `bulk-${String(i).padStart(4, '0')}.json`);

      let data = null;
      if (await access(cacheFile).then(() => true, () => false)) {
        data = JSON.parse(await readFile(cacheFile, 'utf8'));
        stats.cacheHits++;
      } else {
        const joined = chunk.map(encodeURIComponent).join(',');
        const url = `https://api.npmjs.org/downloads/point/${start}:${end}/${joined}`;
        const res = await fetchWithRetry(url, { maxAttempts: 8, baseDelayMs: 3000, timeoutMs: 20000, stats });
        if (!res.ok) {
          throw new Error(`Bulk downloads chunk ${i} failed for ${cutoff} with HTTP ${res.status} — refusing to treat as zero/null`);
        }
        data = await res.json();
        await writeFile(cacheFile, JSON.stringify(data));
        await sleep(400);
      }

      if (!data || typeof data !== 'object') {
        throw new Error(`Malformed bulk downloads payload for chunk ${i} @ ${cutoff}`);
      }
      for (const pkg of chunk) {
        const entry = data[pkg];
        if (entry && typeof entry.downloads === 'number') {
          downloads.set(pkg, entry.downloads);
          if (entry.downloads === 0) stats.zeroDownloads++;
        } else {
          stats.nullResults++;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, chunks.length)) }, () => bulkWorker()));

  // 2. Single requests for scoped packages (API returns 400 for scoped packages in bulk lookups)
  const scopedCacheFile = path.join(cutoffDir, 'scoped-results.json');
  let scopedMap = {};
  if (await access(scopedCacheFile).then(() => true, () => false)) {
    try { scopedMap = JSON.parse(await readFile(scopedCacheFile, 'utf8')); } catch {}
  }

  let scopedIdx = 0;
  let fetchedScoped = 0;
  async function scopedWorker() {
    while (true) {
      const i = scopedIdx++;
      if (i >= scoped.length) return;
      const pkg = scoped[i];

      if (Object.prototype.hasOwnProperty.call(scopedMap, pkg)) {
        stats.cacheHits++;
        const val = scopedMap[pkg];
        if (typeof val === 'number') {
          downloads.set(pkg, val);
          if (val === 0) stats.zeroDownloads++;
        } else {
          stats.nullResults++;
        }
        continue;
      }

      const url = `https://api.npmjs.org/downloads/point/${start}:${end}/${encodePackageName(pkg)}`;
      try {
        const res = await fetchWithRetry(url, { maxAttempts: 5, baseDelayMs: 1200, stats });
        if (res.ok) {
          const body = await res.json();
          const val = typeof body?.downloads === 'number' ? body.downloads : null;
          scopedMap[pkg] = val;
          if (val !== null) {
            downloads.set(pkg, val);
            if (val === 0) stats.zeroDownloads++;
          } else {
            stats.nullResults++;
          }
        } else if (res.status === 404) {
          scopedMap[pkg] = null;
          stats.nullResults++;
        } else {
          scopedMap[pkg] = 'error';
          stats.nullResults++;
        }
      } catch {
        scopedMap[pkg] = 'error';
        stats.nullResults++;
      }

      fetchedScoped++;
      if (fetchedScoped % 100 === 0) {
        await writeFile(scopedCacheFile, JSON.stringify(scopedMap));
        console.log(`  [scoped ${cutoff}] ${fetchedScoped}/${scoped.length} (reqs=${stats.requests}, 429s=${stats.rateLimited}, timeouts=${stats.timeouts}, retries=${stats.retries}, errs=${stats.errors})`);
      }
      await sleep(30);
    }
  }

  if (scoped.length > 0) {
    await Promise.all(Array.from({ length: Math.min(concurrency, scoped.length) }, () => scopedWorker()));
    await writeFile(scopedCacheFile, JSON.stringify(scopedMap));
  }

  return { downloads, stats };
}

function parseArgs(argv) {
  const args = { input: path.join(__dirname, 'pilot-packages.txt'), concurrency: 1, skipScoped: false };
  for (let i = 1; i < argv.length + 1; i++) {
    const a = argv[i - 1];
    if (a === '--input' && argv[i]) args.input = path.resolve(argv[i++]);
    else if (a === '--concurrency' && argv[i]) args.concurrency = Number(argv[i++]);
    else if (a === '--skip-scoped') args.skipScoped = true;
  }
  return args;
}

async function main() {
  const startedAt = Date.now();
  const { input, concurrency, skipScoped } = parseArgs(process.argv.slice(2));
  const raw = await readFile(input, 'utf8');
  const names = [...new Set(raw.split('\n').map(s => s.trim()).filter(Boolean))];
  const scopedCount = names.filter(n => n.startsWith('@')).length;

  console.log(`Starting pilot on ${names.length} unique random names (${scopedCount} scoped, ${names.length - scopedCount} unscoped, skipScoped=${skipScoped})...`);

  const downloadsByCutoff = new Map();
  const downloadStats = [];

  for (const cutoff of CUTOFFS) {
    console.log(`\n[Downloads] Cutoff ${cutoff} (${getPreCutoffWindow(cutoff).start} to ${getPreCutoffWindow(cutoff).end})...`);
    const { downloads, stats } = await fetchDownloadsForCutoff(names, cutoff, concurrency, { skipScoped });
    downloadsByCutoff.set(cutoff, downloads);
    downloadStats.push(stats);
    const over = Object.fromEntries(THRESHOLDS.map(th => [th, [...downloads.values()].filter(v => v >= th).length]));
    console.log(`  done: requests=${stats.requests}, cacheHits=${stats.cacheHits}, retries=${stats.retries}, 429s=${stats.rateLimited}, timeouts=${stats.timeouts}, errors=${stats.errors}, null=${stats.nullResults}, zero=${stats.zeroDownloads}`);
    console.log(`  downloads>= threshold:`, over);
  }

  // Candidates with >= min threshold (1,000) in at least one cutoff.
  const minThreshold = Math.min(...THRESHOLDS);
  const candidates = names.filter(name =>
    CUTOFFS.some(c => (downloadsByCutoff.get(c).get(name) ?? 0) >= minThreshold)
  );
  console.log(`\n[Packuments] Fetching ${candidates.length} candidates with >= ${minThreshold} downloads in at least one cutoff...`);
  const packumentStats = await collectPackages(candidates, {
    outDir: RAW_DIR,
    concurrency,
    delayMs: 30,
    log: () => {},
  });
  console.log(`  done:`, packumentStats);

  // Load packuments once and evaluate eligibility across cutoffs & thresholds.
  const eligibilityByCutoff = new Map();
  for (const cutoff of CUTOFFS) eligibilityByCutoff.set(cutoff, new Map());

  let loadedDocs = 0;
  let missingDocs = 0;
  for (const name of candidates) {
    const file = path.join(RAW_DIR, `${encodeURIComponent(name)}.json`);
    if (!(await access(file).then(() => true, () => false))) {
      missingDocs++;
      continue;
    }
    let doc;
    try {
      doc = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      missingDocs++;
      continue;
    }
    loadedDocs++;
    for (const cutoff of CUTOFFS) {
      eligibilityByCutoff.get(cutoff).set(name, isEligibleAndLabel(doc, cutoff));
    }
  }

  const summaryByThreshold = {};
  for (const th of THRESHOLDS) {
    const uniqueEligible = new Set();
    const perCutoff = {};

    for (const cutoff of CUTOFFS) {
      const dl = downloadsByCutoff.get(cutoff);
      const elig = eligibilityByCutoff.get(cutoff);
      let dlPass = 0;
      let eligible = 0;
      let wentQuiet = 0;
      const exclusions = { too_new: 0, already_quiet: 0, no_release_before_cutoff: 0, missing_packument: 0 };

      for (const name of names) {
        if ((dl.get(name) ?? 0) < th) continue;
        dlPass++;
        const e = elig.get(name);
        if (!e) {
          exclusions.missing_packument++;
          continue;
        }
        if (e.eligible) {
          eligible++;
          wentQuiet += e.wentQuiet;
          uniqueEligible.add(name);
        } else {
          exclusions[e.reason] = (exclusions[e.reason] ?? 0) + 1;
        }
      }

      perCutoff[cutoff] = {
        downloadsPass: dlPass,
        eligible,
        wentQuiet,
        wentQuietRate: eligible ? Number((wentQuiet / eligible).toFixed(3)) : null,
        exclusions,
      };
    }

    const totalUnique = uniqueEligible.size;
    summaryByThreshold[th] = {
      uniqueEligiblePackages: totalUnique,
      estimatedFullSampleFor5000: totalUnique > 0 ? Math.ceil((5000 / totalUnique) * names.length) : null,
      perCutoff,
    };
  }

  const report = {
    pilotSize: names.length,
    scopedCount,
    unscopedCount: names.length - scopedCount,
    candidatesMeeting1000InAnyCutoff: candidates.length,
    packumentsLoaded: loadedDocs,
    packumentsMissingOrUnpublished: missingDocs,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    downloadStats,
    packumentStats,
    summaryByThreshold,
  };

  const reportPath = path.join(__dirname, 'pilot-report.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nSaved full report to ${reportPath}`);
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
