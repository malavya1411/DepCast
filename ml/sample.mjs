// Sample N random package names deterministically from all-the-package-names.
// Usage: node ml/sample.mjs [--size 10000] [--seed 42] [--out ml/pilot-packages.txt]
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const NAMES_JSON = path.join(CACHE_DIR, 'all-the-package-names.json');

function parseArgs(argv) {
  const args = { size: 10000, seed: 42, out: path.join(__dirname, 'pilot-packages.txt') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--size' && argv[i + 1]) args.size = Number(argv[++i]);
    else if (argv[i] === '--seed' && argv[i + 1]) args.seed = Number(argv[++i]);
    else if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
  }
  return args;
}

// Deterministic PRNG (Mulberry32) so sampling is 100% reproducible.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Partial Fisher-Yates shuffle: uniform random sample without replacement.
export function sampleWithoutReplacement(items, count, seed) {
  if (count > items.length) {
    throw new Error(`Requested ${count} items, but only ${items.length} available`);
  }
  const rng = mulberry32(seed);
  const copy = items.slice();
  const result = new Array(count);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(rng() * (copy.length - i));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
    result[i] = copy[i];
  }
  return result;
}

async function ensureNamesList() {
  if (await access(NAMES_JSON).then(() => true, () => false)) {
    return JSON.parse(await readFile(NAMES_JSON, 'utf8'));
  }
  await mkdir(CACHE_DIR, { recursive: true });
  console.log('Fetching all-the-package-names metadata...');
  const metaRes = await fetch('https://registry.npmjs.org/all-the-package-names/latest');
  if (!metaRes.ok) throw new Error(`Failed to fetch metadata: HTTP ${metaRes.status}`);
  const meta = await metaRes.json();
  const tarballUrl = meta.dist?.tarball;
  if (!tarballUrl) throw new Error('Missing dist.tarball in all-the-package-names metadata');

  const tgzPath = path.join(CACHE_DIR, 'all-the-package-names.tgz');
  console.log(`Downloading ${meta.name}@${meta.version} tarball...`);
  const tarRes = await fetch(tarballUrl);
  if (!tarRes.ok) throw new Error(`Failed to download tarball: HTTP ${tarRes.status}`);
  const buf = Buffer.from(await tarRes.arrayBuffer());
  await writeFile(tgzPath, buf);

  console.log('Extracting package/names.json...');
  const { stdout } = await execFileAsync('tar', ['-xOzf', tgzPath, 'package/names.json'], {
    maxBuffer: 256 * 1024 * 1024,
  });
  await writeFile(NAMES_JSON, stdout);
  console.log(`Cached ${NAMES_JSON} (${(buf.length / 1e6).toFixed(1)} MB compressed)`);
  return JSON.parse(stdout);
}

async function main() {
  const { size, seed, out } = parseArgs(process.argv.slice(2));
  const allNames = await ensureNamesList();
  const sample = sampleWithoutReplacement(allNames, size, seed);
  const scopedCount = sample.filter(n => n.startsWith('@')).length;

  await writeFile(out, sample.join('\n') + '\n');
  console.log(JSON.stringify({
    universeSize: allNames.length,
    sampleSize: sample.length,
    seed,
    scopedCount,
    unscopedCount: sample.length - scopedCount,
    scopedPct: Number(((scopedCount / sample.length) * 100).toFixed(1)),
    out,
  }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
