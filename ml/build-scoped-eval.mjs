// Builds a small scoped-package evaluation-only test set for 2024-01-01.
// Strategy (zero leakage, respects api.npmjs.org limits):
//   1. Deterministically sample scoped names from cached all-the-package-names@2.0.2665 (seed=42).
//   2. Check registry packument eligibility at 2024-01-01 first (fast, no 429s).
//   3. Query api.npmjs.org/downloads/point/2023-10-03:2023-12-31/<pkg> at concurrency 1 with 450ms delay
//      ONLY for eligible scoped packages until we reach TARGET eligible packages with >= 1,000 downloads.
//   4. Save to ml/scoped-test-2024.csv (NEVER used in training or tuning).
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleWithoutReplacement } from './sample.mjs';
import { encodePackageName, fetchWithRetry, sleep } from './collect.mjs';
import { extractFeatures, computeWentQuietLabel, assertNoLeakage } from '../shared/features.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const NAMES_JSON = path.join(CACHE_DIR, 'all-the-package-names.json');
const SCOPED_RAW_DIR = path.join(CACHE_DIR, 'scoped-eval-raw');
const SCOPED_DL_CACHE = path.join(CACHE_DIR, 'scoped-eval-downloads.json');
const OUT_CSV = path.join(__dirname, 'scoped-test-2024.csv');

const CUTOFF = '2024-01-01';
const CUTOFF_MS = Date.parse(CUTOFF);
const DL_RANGE = '2023-10-03:2023-12-31';
const MIN_DOWNLOADS = 1000;
const TARGET_ELIGIBLE = 60;
const POOL_SIZE = 3000;
const PACKUMENT_CONCURRENCY = 6;

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function fetchPackument(name, stats) {
  const file = path.join(SCOPED_RAW_DIR, `${encodeURIComponent(name)}.json`);
  if (await access(file).then(() => true, () => false)) {
    return JSON.parse(await readFile(file, 'utf8'));
  }
  const url = `https://registry.npmjs.org/${encodePackageName(name)}`;
  const res = await fetchWithRetry(url, { maxAttempts: 4, baseDelayMs: 1500, timeoutMs: 15000, stats });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const text = await res.text();
  await writeFile(file, text);
  await sleep(60);
  return JSON.parse(text);
}

async function main() {
  await mkdir(SCOPED_RAW_DIR, { recursive: true });
  const allNames = JSON.parse(await readFile(NAMES_JSON, 'utf8'));
  const scopedUniverse = allNames.filter(n => n.startsWith('@'));
  const pool = sampleWithoutReplacement(scopedUniverse, POOL_SIZE, 42);

  let dlCache = {};
  if (await access(SCOPED_DL_CACHE).then(() => true, () => false)) {
    dlCache = JSON.parse(await readFile(SCOPED_DL_CACHE, 'utf8'));
  }

  const regStats = { requests: 0, retries: 0, rateLimited: 0, timeouts: 0, errors: 0 };
  const dlStats = { requests: 0, retries: 0, rateLimited: 0, timeouts: 0, errors: 0 };
  const rows = [];
  let checkedPackuments = 0;
  let eligibleBeforeDl = 0;
  let belowDl = 0;

  console.log(`[Scoped eval] Scanning pool of ${pool.length} random scoped packages (target=${TARGET_ELIGIBLE} eligible with >= ${MIN_DOWNLOADS} dl, packumentConcurrency=${PACKUMENT_CONCURRENCY}, downloadsConcurrency=1)...`);

  // Step 1: Fetch packuments in parallel (registry.npmjs.org handles this cleanly with 0 429s).
  // Step 2: Query api.npmjs.org downloads strictly at concurrency 1 with 450ms delay.
  const eligibleCandidates = [];
  let poolCursor = 0;

  while (rows.length < TARGET_ELIGIBLE && poolCursor < pool.length) {
    const batch = pool.slice(poolCursor, poolCursor + 120);
    poolCursor += batch.length;

    let idx = 0;
    async function regWorker() {
      while (true) {
        const i = idx++;
        if (i >= batch.length) return;
        const name = batch[i];
        checkedPackuments++;
        const doc = await fetchPackument(name, regStats);
        if (!doc?.name) continue;
        const feat = extractFeatures(doc, CUTOFF_MS);
        if (feat.status !== 'eligible') continue;
        assertNoLeakage(doc, CUTOFF_MS, feat.past);
        eligibleCandidates.push({ name, doc, feat });
      }
    }
    await Promise.all(Array.from({ length: PACKUMENT_CONCURRENCY }, () => regWorker()));

    while (eligibleCandidates.length > 0 && rows.length < TARGET_ELIGIBLE) {
      const { name, doc, feat } = eligibleCandidates.shift();
      eligibleBeforeDl++;

      let dl = null;
      if (Object.prototype.hasOwnProperty.call(dlCache, name)) {
        dl = dlCache[name];
      } else {
        const url = `https://api.npmjs.org/downloads/point/${DL_RANGE}/${encodePackageName(name)}`;
        const res = await fetchWithRetry(url, { maxAttempts: 8, baseDelayMs: 2500, timeoutMs: 20000, stats: dlStats });
        if (res.status === 404) {
          dl = null;
        } else if (!res.ok) {
          throw new Error(`STOPPING: scoped downloads failed for ${name} with HTTP ${res.status}`);
        } else {
          const body = await res.json();
          dl = typeof body?.downloads === 'number' ? body.downloads : null;
        }
        dlCache[name] = dl;
        await writeFile(SCOPED_DL_CACHE, JSON.stringify(dlCache));
        await sleep(450);
      }

      if (dl === null || dl < MIN_DOWNLOADS) {
        belowDl++;
        continue;
      }

      rows.push({
        package: doc.name,
        cutoff: CUTOFF,
        ...feat.features,
        downloads_90d: dl,
        publisher: feat.latestPublisher,
        went_quiet: computeWentQuietLabel(doc, CUTOFF_MS),
      });
    }

    console.log(`  [Scoped eval] scanned=${checkedPackuments}/${pool.length}, eligiblePreDl=${eligibleBeforeDl}, rows=${rows.length}/${TARGET_ELIGIBLE}, dlReqs=${dlStats.requests}, dl429s=${dlStats.rateLimited}`);
  }

  const cols = [
    'package', 'cutoff',
    'age_days', 'days_since_release', 'releases_12m', 'releases_24m',
    'total_releases', 'median_gap_days', 'publishers_24m', 'dependency_count',
    'downloads_90d', 'publisher', 'went_quiet',
  ];
  await writeFile(OUT_CSV, [cols.join(','), ...rows.map(r => cols.map(c => csvEscape(r[c])).join(','))].join('\n') + '\n');

  const wentQuiet = rows.filter(r => r.went_quiet === 1).length;
  console.log(JSON.stringify({
    saved: OUT_CSV,
    checkedPackuments,
    eligibleBeforeDl,
    belowDl,
    rows: rows.length,
    wentQuiet,
    positiveRate: rows.length ? Number((wentQuiet / rows.length).toFixed(4)) : null,
    regStats,
    dlStats,
  }, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
