import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScorer, FEATURE_ORDER } from '../src/model/scorer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const FULL_PARITY_PATH = path.join(REPO_ROOT, 'ml/onnx-parity-2024.json');
const FIXTURE_PARITY_PATH = path.join(__dirname, 'fixtures/onnx-parity-sample.json');

async function loadFixture() {
  const hasFull = await access(FULL_PARITY_PATH).then(() => true, () => false);
  const p = hasFull ? FULL_PARITY_PATH : FIXTURE_PARITY_PATH;
  return { data: JSON.parse(await readFile(p, 'utf8')), isFull: hasFull };
}

function toFeatureObj(x) {
  const obj = {};
  for (let i = 0; i < FEATURE_ORDER.length; i++) {
    obj[FEATURE_ORDER[i]] = x[i] === null ? Number.NaN : x[i];
  }
  return obj;
}

test('ONNX runtime-node matches Python LightGBM on 2024 test rows (0 band mismatches)', async () => {
  const { data: fixture, isFull } = await loadFixture();
  const scorer = await createScorer({ mode: 'onnx' });

  let maxDiff = 0;
  let bandMismatches = 0;

  for (const row of fixture.rows_2024) {
    const out = await scorer.score(toFeatureObj(row.x));
    const diff = Math.abs(out.score - row.python_prob);
    if (diff > maxDiff) maxDiff = diff;
    if (out.status !== row.python_band) bandMismatches++;
  }

  console.log(`[ONNX parity 2024] full=${isFull}, rows=${fixture.rows_2024.length}, max_abs_diff=${maxDiff.toExponential(3)}, band_mismatches=${bandMismatches}`);
  assert.equal(bandMismatches, 0, `Expected 0 band mismatches, got ${bandMismatches}`);
  assert.ok(maxDiff < 1e-4, `Expected maxDiff < 1e-4, got ${maxDiff}`);
});

test('ONNX runtime-node matches Python LightGBM on missing-value (NaN) rows (0 band mismatches)', async () => {
  const { data: fixture } = await loadFixture();
  const scorer = await createScorer({ mode: 'onnx' });

  let maxDiff = 0;
  let bandMismatches = 0;

  for (const row of fixture.rows_nan) {
    const out = await scorer.score(toFeatureObj(row.x));
    const diff = Math.abs(out.score - row.python_prob);
    if (diff > maxDiff) maxDiff = diff;
    if (out.status !== row.python_band) bandMismatches++;
  }

  console.log(`[ONNX parity NaN] rows=${fixture.rows_nan.length}, max_abs_diff=${maxDiff.toExponential(3)}, band_mismatches=${bandMismatches}`);
  assert.equal(bandMismatches, 0, `Expected 0 NaN band mismatches, got ${bandMismatches}`);
  assert.ok(maxDiff < 1e-4, `Expected NaN maxDiff < 1e-4, got ${maxDiff}`);
});
