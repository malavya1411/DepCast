import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCsvCell, buildScanCsv } from '../src/utils/exportCsv.js';
import { filterResults, summarizeResults, packageDetailPath } from '../src/utils/results.js';

test('sanitizeCsvCell neutralizes CSV formula injection prefixes and escapes quotes', () => {
  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('+cmd|calc'), `"'+cmd|calc"`);
  assert.equal(sanitizeCsvCell('-1+1'), `"'-1+1"`);
  assert.equal(sanitizeCsvCell('@evil'), `"'@evil"`);
  assert.equal(sanitizeCsvCell('\tfoo'), `"'\tfoo"`);
  assert.equal(sanitizeCsvCell('he said "hi"'), `"he said ""hi"""`);
  assert.equal(sanitizeCsvCell('lodash'), `"lodash"`);
});

test('buildScanCsv emits header and formula-safe rows', () => {
  const csv = buildScanCsv([
    {
      name: '=evil-pkg',
      version: '^1.0.0',
      type: 'runtime',
      status: 'low',
      riskLabel: 'Lower risk',
      deprecated: false,
      scopedLessTested: false,
      lastRelease: '2026-01-01',
      warningSignals: [],
      scoredAt: '2026-12-25',
      modelVersion: 'lgbm-no-dl-v1',
    },
  ]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].startsWith(`"'=evil-pkg"`));
});

test('summarizeResults and filterResults handle all status buckets and search', () => {
  const rows = [
    { name: 'a', status: 'high', type: 'runtime' },
    { name: '@scope/b', status: 'low', type: 'development' },
    { name: 'c', status: 'already_quiet', type: 'runtime' },
    { name: 'd', status: 'too_new', type: 'runtime' },
    { name: 'e', status: 'skipped', type: 'development' },
  ];
  assert.deepEqual(summarizeResults(rows), {
    high: 1,
    medium: 0,
    low: 1,
    already_quiet: 1,
    not_scored: 2,
  });
  assert.equal(filterResults(rows, { status: 'not_scored' }).length, 2);
  assert.equal(filterResults(rows, { type: 'development' }).length, 2);
  assert.equal(filterResults(rows, { query: 'SCOPE' }).length, 1);
  assert.equal(packageDetailPath('@babel/core'), '/package/%40babel%2Fcore');
});
