// Full unscoped M1 run (resumable, concurrency 1 for downloads API, never turns failures into 0/null).
// Reads settings from ml/m1-config.json.
// Usage: node ml/run-m1.mjs
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleWithoutReplacement } from './sample.mjs';
import { collectPackages, fetchWithRetry, sleep } from './collect.mjs';
import { chunkUnscoped, getPreCutoffWindow } from './pilot.mjs';
import { buildDataset } from './dataset.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'm1-config.json');
const CACHE_DIR = path.join(__dirname, '.cache');
const NAMES_JSON = path.join(CACHE_DIR, 'all-the-package-names.json');
const SAMPLE_FILE = path.join(__dirname, 'm1-unscoped-sample.txt');
const DOWNLOADS_DIR = path.join(CACHE_DIR, 'm1-downloads');
const RAW_DIR = path.join(__dirname, 'raw');
const DATASET_OUT = path.join(__dirname, 'dataset.csv');
const REPORT_OUT = path.join(__dirname, 'm1-report.json');

async function ensureSample(config) {
  if (await access(SAMPLE_FILE).then(() => true, () => false)) {
    const names = (await readFile(SAMPLE_FILE, 'utf8')).split('\n').map(s => s.trim()).filter(Boolean);
    console.log(`[Sample] Resuming existing sample: ${names.length} unscoped names`);
    return names;
  }
  const allNames = JSON.parse(await readFile(NAMES_JSON, 'utf8'));
  const unscopedUniverse = allNames.filter(n => !n.startsWith('@'));
  const sample = sampleWithoutReplacement(unscopedUniverse, config.sampleSize, config.seed);
  await writeFile(SAMPLE_FILE, sample.join('\n') + '\n');
  console.log(`[Sample] Drew ${sample.length} unscoped names from ${unscopedUniverse.length} unscoped (total ${allNames.length}), seed=${config.seed}`);
  return sample;
}

async function fetchAllDownloads(names, config) {
  const chunks = chunkUnscoped(names);
  const candidates = new Set();
  const downloadSummary = [];

  for (const cutoff of config.cutoffs) {
    const { start, end } = getPreCutoffWindow(cutoff);
    const cutoffDir = path.join(DOWNLOADS_DIR, cutoff);
    await mkdir(cutoffDir, { recursive: true });

    const stats = {
      cutoff,
      window: `${start}:${end}`,
      totalChunks: chunks.length,
      cacheHits: 0,
      requests: 0,
      retries: 0,
      rateLimited: 0,
      timeouts: 0,
      errors: 0,
      nullResults: 0,
      zeroDownloads: 0,
      geMinDownloads: 0,
    };

    console.log(`\n[Downloads] ${cutoff} (${start}:${end}) — ${chunks.length} chunks, concurrency=1`);
    const started = Date.now();

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const cacheFile = path.join(cutoffDir, `bulk-${String(i).padStart(4, '0')}.json`);
      let data = null;

      if (await access(cacheFile).then(() => true, () => false)) {
        data = JSON.parse(await readFile(cacheFile, 'utf8'));
        stats.cacheHits++;
      } else {
        const joined = chunk.map(encodeURIComponent).join(',');
        const url = `https://api.npmjs.org/downloads/point/${start}:${end}/${joined}`;
        const res = await fetchWithRetry(url, {
          maxAttempts: 10,
          baseDelayMs: 3000,
          timeoutMs: 25000,
          stats,
        });
        if (!res.ok) {
          throw new Error(
            `STOPPING: bulk chunk ${i}/${chunks.length} for ${cutoff} failed with HTTP ${res.status}. Re-run to resume from cache.`
          );
        }
        data = await res.json();
        if (!data || typeof data !== 'object') {
          throw new Error(`STOPPING: malformed payload in chunk ${i} for ${cutoff}.`);
        }
        await writeFile(cacheFile, JSON.stringify(data));
        await sleep(config.downloadsDelayMs);
      }

      for (const pkg of chunk) {
        const entry = data[pkg];
        if (entry && typeof entry.downloads === 'number') {
          if (entry.downloads === 0) stats.zeroDownloads++;
          if (entry.downloads >= config.minDownloads90d) {
            stats.geMinDownloads++;
            candidates.add(pkg);
          }
        } else {
          stats.nullResults++;
        }
      }

      if ((i + 1) % 100 === 0 || i === chunks.length - 1) {
        const elapsedS = Math.round((Date.now() - started) / 1000);
        console.log(`  [${cutoff}] ${i + 1}/${chunks.length} chunks (${elapsedS}s) — reqs=${stats.requests}, cache=${stats.cacheHits}, 429s=${stats.rateLimited}, retries=${stats.retries}, ge${config.minDownloads90d}=${stats.geMinDownloads}`);
      }
    }

    downloadSummary.push(stats);
  }

  return { candidates: [...candidates], downloadSummary };
}

async function main() {
  const startedAt = Date.now();
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const names = await ensureSample(config);

  const { candidates, downloadSummary } = await fetchAllDownloads(names, config);
  console.log(`\n[Packuments] Fetching ${candidates.length} unique candidates with >= ${config.minDownloads90d} downloads in any cutoff...`);
  const packumentStats = await collectPackages(candidates, {
    outDir: RAW_DIR,
    concurrency: config.packumentsConcurrency ?? 4,
    delayMs: config.packumentsDelayMs ?? 80,
    log: () => {},
  });
  console.log('[Packuments] Done:', JSON.stringify(packumentStats));

  console.log('\n[Dataset] Building dataset.csv and m1-report.json using shared/features.js...');
  const report = await buildDataset({
    rawDir: RAW_DIR,
    downloadsDir: DOWNLOADS_DIR,
    configPath: CONFIG_PATH,
    out: DATASET_OUT,
    report: REPORT_OUT,
  });

  report.runStats = {
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    sampleSize: names.length,
    candidatesMeetingMinDownloads: candidates.length,
    downloadSummary,
    packumentStats,
  };
  await writeFile(REPORT_OUT, JSON.stringify(report, null, 2));

  console.log(`\nM1 COMPLETE in ${report.runStats.elapsedSeconds}s`);
  console.log(`Total rows: ${report.totalRows}, Unique eligible packages: ${report.totalUniquePackages}, Positive rate: ${report.overallPositiveRate}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
