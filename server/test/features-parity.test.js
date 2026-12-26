import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFeatures } from '../../shared/features.js';
import { FEATURE_ORDER } from '../src/model/scorer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const DATASET_PATH = path.join(REPO_ROOT, 'ml/dataset.csv');
const FIXTURE_PATH = path.join(__dirname, 'fixtures/packument-samples.json');

test('shared/features.js matches committed real packument fixtures (fresh-clone safe)', async () => {
  const samples = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'));
  assert.ok(samples.length >= 3);
  for (const s of samples) {
    const res = extractFeatures(s.doc, Date.parse(s.cutoff));
    assert.equal(res.status, 'eligible', `${s.package} @ ${s.cutoff}`);
    for (const feat of FEATURE_ORDER) {
      assert.equal(res.features[feat], s.expected[feat], `${s.package} feature=${feat}`);
    }
  }
});

test('shared/features.js produces exact same 8 features as dataset.csv from full packuments (when local cache exists)', async () => {
  const rawDir = path.join(REPO_ROOT, 'ml/raw');
  const hasFull = (await access(DATASET_PATH).then(() => true, () => false))
    && (await access(rawDir).then(() => true, () => false));
  if (!hasFull) return;

  const csvText = await readFile(DATASET_PATH, 'utf8');
  const lines = csvText.trim().split('\n');
  const header = lines[0].split(',');
  const idx = name => header.indexOf(name);

  const dataLines = lines.slice(1);
  const step = Math.max(1, Math.floor(dataLines.length / 100));
  let checked = 0;

  for (let i = 0; i < dataLines.length && checked < 100; i += step) {
    const cols = dataLines[i].split(',');
    const pkg = cols[idx('package')];
    const cutoff = cols[idx('cutoff')];
    const rawPath = path.join(REPO_ROOT, 'ml/raw', `${encodeURIComponent(pkg)}.json`);
    const doc = JSON.parse(await readFile(rawPath, 'utf8'));

    const res = extractFeatures(doc, Date.parse(cutoff));
    assert.equal(res.status, 'eligible', `${pkg} @ ${cutoff} should be eligible`);

    for (const feat of FEATURE_ORDER) {
      const expected = Number(cols[idx(feat)]);
      const actual = res.features[feat];
      assert.equal(actual, expected, `Mismatch for ${pkg} @ ${cutoff} feature=${feat}: js=${actual} csv=${expected}`);
    }
    checked++;
  }

  console.log(`[Feature parity] checked=${checked} full packuments against ml/dataset.csv, mismatches=0`);
  assert.equal(checked, 100);
});
