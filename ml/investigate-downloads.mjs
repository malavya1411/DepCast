// Diagnostic script for M1:
// 1. Queries daily download ranges for 30 well-known unscoped packages across all 4 windows.
// 2. Checks 20 names that returned null in the cached 2020-01-01 bulk results against the npm registry.
// Uses concurrency 1 with polite delay and retries. Never treats failed requests as 0 or null.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWithRetry, encodePackageName, sleep } from './collect.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const OUT_FILE = path.join(__dirname, 'investigation-report.json');

const WINDOWS = [
  { cutoff: '2020-01-01', range: '2019-10-03:2019-12-31' },
  { cutoff: '2021-01-01', range: '2020-10-03:2020-12-31' },
  { cutoff: '2022-01-01', range: '2021-10-03:2021-12-31' },
  { cutoff: '2024-01-01', range: '2023-10-03:2023-12-31' },
];

const WELL_KNOWN = [
  'express', 'lodash', 'react', 'chalk', 'moment',
  'debug', 'axios', 'commander', 'yargs', 'uuid',
  'semver', 'async', 'underscore', 'mkdirp', 'rimraf',
  'glob', 'qs', 'minimist', 'dotenv', 'inherits',
  'ms', 'through2', 'core-js', 'tslib', 'body-parser',
  'cors', 'ws', 'mocha', 'webpack', 'vue',
];

async function checkDailyRanges() {
  const diagDir = path.join(CACHE_DIR, 'diag-daily');
  await mkdir(diagDir, { recursive: true });
  const stats = { requests: 0, retries: 0, rateLimited: 0, timeouts: 0, errors: 0 };
  const results = {};
  const failed = [];

  for (const { cutoff, range } of WINDOWS) {
    console.log(`\n[Daily range] Cutoff ${cutoff} (${range})...`);
    const dateZeroCounts = new Map();
    const pkgSummaries = {};
    let totalDaysExpected = 90;

    for (const pkg of WELL_KNOWN) {
      const cacheFile = path.join(diagDir, `${cutoff}__${encodeURIComponent(pkg)}.json`);
      let body = null;
      try {
        body = JSON.parse(await readFile(cacheFile, 'utf8'));
      } catch {
        const url = `https://api.npmjs.org/downloads/range/${range}/${encodePackageName(pkg)}`;
        const res = await fetchWithRetry(url, { maxAttempts: 6, baseDelayMs: 2500, timeoutMs: 20000, stats });
        if (!res.ok) {
          failed.push({ cutoff, pkg, status: res.status });
          console.log(`  FAILED ${pkg} @ ${cutoff}: HTTP ${res.status}`);
          continue;
        }
        body = await res.json();
        await writeFile(cacheFile, JSON.stringify(body));
        await sleep(350);
      }

      const days = Array.isArray(body?.downloads) ? body.downloads : [];
      const zeroDates = days.filter(d => d.downloads === 0).map(d => d.day);
      const total = days.reduce((s, d) => s + (d.downloads ?? 0), 0);
      for (const z of zeroDates) dateZeroCounts.set(z, (dateZeroCounts.get(z) ?? 0) + 1);

      pkgSummaries[pkg] = {
        daysReturned: days.length,
        totalDownloads: total,
        zeroDays: zeroDates.length,
        allZero: days.length > 0 && zeroDates.length === days.length,
        zeroRanges: zeroDates.length === days.length ? ['ALL_90_DAYS'] : compressDateRanges(zeroDates),
      };
      if (days.length) totalDaysExpected = days.length;
    }

    const commonZeroDates = [...dateZeroCounts.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, count]) => ({ day, zeroPkgCount: count }));

    const affectedPkgs = Object.entries(pkgSummaries)
      .filter(([, s]) => s.zeroDays > 0)
      .map(([pkg, s]) => ({ pkg, ...s }));

    console.log(`  done: ${Object.keys(pkgSummaries).length}/${WELL_KNOWN.length} ok, ${affectedPkgs.length} packages with >=1 zero day, ${commonZeroDates.length} dates with >=2 zero pkgs`);
    results[cutoff] = {
      range,
      daysExpected: totalDaysExpected,
      packagesChecked: Object.keys(pkgSummaries).length,
      packagesWithAnyZero: affectedPkgs.length,
      packagesAllZero: affectedPkgs.filter(p => p.allZero).map(p => p.pkg),
      commonZeroDates,
      affectedPackages: affectedPkgs,
    };
  }

  return { stats, failed, windows: results };
}

function compressDateRanges(dates) {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const diffDays = (Date.parse(cur) - Date.parse(prev)) / 86400000;
    if (diffDays === 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? start : `${start}..${prev}`);
      start = cur;
      prev = cur;
    }
  }
  ranges.push(start === prev ? start : `${start}..${prev}`);
  return ranges;
}

async function checkNullNames() {
  const dir = path.join(CACHE_DIR, 'pilot-downloads', '2020-01-01');
  const files = (await readdir(dir)).filter(f => f.startsWith('bulk-')).sort();
  const nullNames = [];
  for (const f of files) {
    const d = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
    for (const [k, v] of Object.entries(d)) {
      if (v === null) nullNames.push(k);
    }
  }

  const sample = nullNames.slice(0, 20);
  console.log(`\n[Null registry check] Checking ${sample.length} of ${nullNames.length} null names from 2020-01-01...`);
  const stats = { requests: 0, retries: 0, rateLimited: 0, timeouts: 0, errors: 0 };
  const checks = [];

  for (const name of sample) {
    const url = `https://registry.npmjs.org/${encodePackageName(name)}`;
    const res = await fetchWithRetry(url, { maxAttempts: 4, baseDelayMs: 1500, timeoutMs: 15000, stats });
    if (res.status === 404) {
      checks.push({ name, httpStatus: 404, classification: 'registry_404_not_found' });
    } else if (res.ok) {
      const doc = await res.json();
      const hasUnpublished = Boolean(doc?.time?.unpublished);
      const created = doc?.time?.created ?? null;
      const versionCount = Object.keys(doc?.versions ?? {}).length;
      let classification = 'published_on_registry';
      if (hasUnpublished) classification = 'unpublished_stub';
      else if (created && Date.parse(created) >= Date.parse('2020-01-01')) classification = 'created_after_2020_cutoff';
      else if (versionCount === 0) classification = 'no_versions';
      checks.push({ name, httpStatus: 200, classification, created, hasUnpublished, versionCount });
    } else {
      checks.push({ name, httpStatus: res.status, classification: `http_${res.status}` });
    }
    await sleep(200);
  }

  const counts = {};
  for (const c of checks) counts[c.classification] = (counts[c.classification] ?? 0) + 1;
  console.log('  classification counts:', counts);
  return { totalNullIn2020: nullNames.length, checked: sample.length, counts, stats, checks };
}

async function main() {
  const daily = await checkDailyRanges();
  const nullCheck = await checkNullNames();
  const report = { daily, nullCheck };
  await writeFile(OUT_FILE, JSON.stringify(report, null, 2));
  console.log(`\nSaved ${OUT_FILE}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
