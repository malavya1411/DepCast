import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFeatures } from '../../shared/features.js';
import { FEATURE_ORDER } from '../src/model/scorer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

test('shared/features.js produces exact same 8 features as dataset.csv from full packuments', async () => {
  const csvText = await readFile(path.join(REPO_ROOT, 'ml/dataset.csv'), 'utf8');
  const lines = csvText.trim().split('\n');
  const header = lines[0].split(',');
  const idx = name => header.indexOf(name);

  // Sample 100 evenly spaced rows across all 4 cutoffs from dataset.csv.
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
