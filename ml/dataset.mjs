// Turns raw/*.json into dataset.csv: one row per (package, cutoff date).
// Uses the shared feature module so training data and the API compute identical values.
// Usage: node ml/dataset.mjs [--raw-dir ml/raw] [--downloads-dir ...] [--out ml/dataset.csv] [--report ml/m1-report.json]
import { readFile, readdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractFeatures,
  computeWentQuietLabel,
  getStableReleases,
  assertNoLeakage,
  addMonthsUTC,
} from '../shared/features.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CUTOFFS = ['2020-01-01', '2021-01-01', '2022-01-01', '2024-01-01'];

function parseArgs(argv) {
  const args = {
    rawDir: path.join(__dirname, 'raw'),
    downloadsDir: null,
    configPath: path.join(__dirname, 'm1-config.json'),
    out: path.join(__dirname, 'dataset.csv'),
    report: path.join(__dirname, 'm1-report.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raw-dir' && argv[i + 1]) args.rawDir = path.resolve(argv[++i]);
    else if (argv[i] === '--downloads-dir' && argv[i + 1]) args.downloadsDir = path.resolve(argv[++i]);
    else if (argv[i] === '--config' && argv[i + 1]) args.configPath = path.resolve(argv[++i]);
    else if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (argv[i] === '--report' && argv[i + 1]) args.report = path.resolve(argv[++i]);
  }
  return args;
}

async function loadDownloadsMap(downloadsDir, cutoffs) {
  const byCutoff = new Map();
  if (!downloadsDir) return byCutoff;
  for (const cutoff of cutoffs) {
    const dir = path.join(downloadsDir, cutoff);
    const map = new Map();
    if (await access(dir).then(() => true, () => false)) {
      const files = (await readdir(dir)).filter(f => f.startsWith('bulk-') && f.endsWith('.json'));
      for (const f of files) {
        const chunk = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
        for (const [pkg, entry] of Object.entries(chunk)) {
          if (entry && typeof entry.downloads === 'number') {
            map.set(pkg, entry.downloads);
          }
        }
      }
    }
    byCutoff.set(cutoff, map);
  }
  return byCutoff;
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function pickRandomRows(rows, count, seed = 42) {
  let a = seed >>> 0;
  const rng = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = rows.slice();
  const out = [];
  const n = Math.min(count, copy.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (copy.length - i));
    [copy[i], copy[j]] = [copy[j], copy[i]];
    out.push(copy[i]);
  }
  return out;
}

export async function buildDataset({ rawDir, downloadsDir, configPath, out, report }) {
  let config = { cutoffs: DEFAULT_CUTOFFS, minDownloads90d: 0 };
  if (configPath && await access(configPath).then(() => true, () => false)) {
    config = JSON.parse(await readFile(configPath, 'utf8'));
  }
  const cutoffs = config.cutoffs ?? DEFAULT_CUTOFFS;
  const minDownloads = downloadsDir ? (config.minDownloads90d ?? 1000) : 0;

  const downloadsByCutoff = await loadDownloadsMap(downloadsDir, cutoffs);
  const rawFiles = (await readdir(rawDir)).filter(f => f.endsWith('.json') && !f.startsWith('_'));

  const rows = [];
  const auditSamples = [];
  const perCutoff = {};
  for (const c of cutoffs) {
    perCutoff[c] = {
      rows: 0,
      uniquePackages: new Set(),
      wentQuiet: 0,
      publisherRows: new Map(),
      exclusions: { below_download_floor: 0, missing_download_entry: 0, no_release_before_cutoff: 0, too_new: 0, already_quiet: 0 },
    };
  }

  for (const file of rawFiles) {
    let doc;
    try {
      doc = JSON.parse(await readFile(path.join(rawDir, file), 'utf8'));
    } catch {
      continue;
    }
    if (!doc?.name) continue;
    const allStable = getStableReleases(doc);

    for (const cutoff of cutoffs) {
      const stats = perCutoff[cutoff];
      let dl90d = null;
      if (downloadsDir) {
        const dlMap = downloadsByCutoff.get(cutoff);
        if (!dlMap.has(doc.name)) {
          stats.exclusions.missing_download_entry++;
          continue;
        }
        dl90d = dlMap.get(doc.name);
        if (dl90d < minDownloads) {
          stats.exclusions.below_download_floor++;
          continue;
        }
      }

      const T = Date.parse(cutoff);
      const res = extractFeatures(doc, T);
      if (res.status !== 'eligible') {
        stats.exclusions[res.status] = (stats.exclusions[res.status] ?? 0) + 1;
        continue;
      }

      // Enforce no-leakage invariant on every single generated row.
      assertNoLeakage(doc, T, res.past);

      const wentQuiet = computeWentQuietLabel(doc, T);
      const row = {
        package: doc.name,
        cutoff,
        ...res.features,
        downloads_90d: dl90d,
        publisher: res.latestPublisher,
        went_quiet: wentQuiet,
      };
      rows.push(row);

      const futureEnd = addMonthsUTC(T, 24);
      const nearPast = res.past.slice(-3).map(r => `${r.v}@${new Date(r.t).toISOString().slice(0, 10)}`);
      const nearFuture = allStable
        .filter(r => r.t >= T && r.t < futureEnd)
        .slice(0, 3)
        .map(r => `${r.v}@${new Date(r.t).toISOString().slice(0, 10)}`);

      auditSamples.push({
        package: doc.name,
        cutoff,
        downloads_90d: dl90d,
        features: res.features,
        went_quiet: wentQuiet,
        lastReleasesBeforeCutoff: nearPast,
        firstReleasesInNext24m: nearFuture,
      });

      const pubKey = res.latestPublisher ?? '(unknown)';
      stats.rows++;
      stats.uniquePackages.add(doc.name);
      stats.wentQuiet += wentQuiet;
      stats.publisherRows.set(pubKey, (stats.publisherRows.get(pubKey) ?? 0) + 1);
    }
  }

  const cols = [
    'package', 'cutoff',
    'age_days', 'days_since_release', 'releases_12m', 'releases_24m',
    'total_releases', 'median_gap_days', 'publishers_24m', 'dependency_count',
    'downloads_90d', 'publisher', 'went_quiet',
  ];
  await writeFile(out, [cols.join(','), ...rows.map(r => cols.map(c => csvEscape(r[c])).join(','))].join('\n') + '\n');

  // Data quality checks: missing values & duplicate (package, cutoff) rows
  const missingByCol = {};
  for (const c of cols) missingByCol[c] = 0;
  const seenKeys = new Set();
  let duplicateKeys = 0;
  const uniqueAll = new Set();
  const publisherRows = new Map();
  const publisherPkgs = new Map();

  for (const r of rows) {
    uniqueAll.add(r.package);
    const key = `${r.package}@@${r.cutoff}`;
    if (seenKeys.has(key)) duplicateKeys++;
    seenKeys.add(key);

    for (const c of cols) {
      if (r[c] === null || r[c] === undefined || r[c] === '' || Number.isNaN(r[c])) {
        missingByCol[c]++;
      }
    }

    const pub = r.publisher ?? '(unknown)';
    publisherRows.set(pub, (publisherRows.get(pub) ?? 0) + 1);
    if (!publisherPkgs.has(pub)) publisherPkgs.set(pub, new Set());
    publisherPkgs.get(pub).add(r.package);
  }

  const topPublishers = [...publisherRows.entries()]
    .map(([publisher, rowCount]) => ({
      publisher,
      rowCount,
      uniquePackages: publisherPkgs.get(publisher).size,
      shareOfRowsPct: rows.length ? Number(((rowCount / rows.length) * 100).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.rowCount - a.rowCount)
    .slice(0, 20);

  const summaryPerCutoff = {};
  const topPublishersPerCutoff = {};
  for (const c of cutoffs) {
    const s = perCutoff[c];
    summaryPerCutoff[c] = {
      rows: s.rows,
      uniquePackages: s.uniquePackages.size,
      wentQuiet: s.wentQuiet,
      positiveRate: s.rows ? Number((s.wentQuiet / s.rows).toFixed(4)) : null,
      exclusions: s.exclusions,
    };
    topPublishersPerCutoff[c] = [...s.publisherRows.entries()]
      .map(([publisher, rowCount]) => ({
        publisher,
        rowCount,
        shareOfCutoffRowsPct: s.rows ? Number(((rowCount / s.rows) * 100).toFixed(2)) : 0,
      }))
      .sort((a, b) => b.rowCount - a.rowCount)
      .slice(0, 10);
  }

  let existingRunStats = null;
  if (report && await access(report).then(() => true, () => false)) {
    try {
      existingRunStats = JSON.parse(await readFile(report, 'utf8')).runStats ?? null;
    } catch {}
  }

  const totalWentQuiet = rows.filter(r => r.went_quiet === 1).length;
  const reportData = {
    generatedAt: new Date().toISOString(),
    config,
    totalRows: rows.length,
    totalUniquePackages: uniqueAll.size,
    totalWentQuiet,
    overallPositiveRate: rows.length ? Number((totalWentQuiet / rows.length).toFixed(4)) : null,
    duplicatePackageCutoffRows: duplicateKeys,
    missingValuesByColumn: missingByCol,
    perCutoff: summaryPerCutoff,
    topPublishersByRowCount: topPublishers,
    topPublishersPerCutoff,
    random20AuditRows: pickRandomRows(auditSamples, 20, config.seed ?? 42),
    ...(existingRunStats ? { runStats: existingRunStats } : {}),
  };

  if (report) {
    await writeFile(report, JSON.stringify(reportData, null, 2));
  }

  console.log(`${rows.length} rows, ${uniqueAll.size} unique packages, ${totalWentQuiet} went quiet`);
  return reportData;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  await buildDataset(args);
}
