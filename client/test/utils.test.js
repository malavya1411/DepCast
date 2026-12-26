import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCsvCell, buildScanCsv } from '../src/utils/exportCsv.js';
import { readFile } from 'node:fs/promises';
import { filterResults, formatProjectChange, summarizeResults, sortScanResults, nextScanPollInterval, packageDetailPath } from '../src/utils/results.js';
import { resolveApiUrl, shouldRetryWakeUp } from '../src/api/url.js';
import { sanitizeNextPath } from '../src/utils/authRedirect.js';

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

test('sortScanResults orders High, Medium, Already quiet, Lower risk, Not scored; runtime before dev', () => {
  const input = [
    { name: 'skip-dev', status: 'skipped', type: 'development' },
    { name: 'low-dev', status: 'low', type: 'development' },
    { name: 'low-run', status: 'low', type: 'runtime' },
    { name: 'quiet-dev', status: 'already_quiet', type: 'development' },
    { name: 'quiet-run', status: 'already_quiet', type: 'runtime' },
    { name: 'unavail-run', status: 'unavailable', type: 'runtime' },
    { name: 'med-run', status: 'medium', type: 'runtime' },
    { name: 'high-dev', status: 'high', type: 'development' },
    { name: 'high-run', status: 'high', type: 'runtime' },
    { name: 'new-run', status: 'too_new', type: 'runtime' },
  ];
  const ordered = sortScanResults(input).map(r => r.name);
  assert.deepEqual(ordered, [
    'high-run',
    'high-dev',
    'med-run',
    'quiet-run',
    'quiet-dev',
    'low-run',
    'low-dev',
    'new-run',
    'unavail-run',
    'skip-dev',
  ]);
});

test('resolveApiUrl supports local Vite proxy and production VITE_API_BASE_URL', () => {
  assert.equal(resolveApiUrl('/api/scan', ''), '/api/scan');
  assert.equal(resolveApiUrl('/api/scan', undefined), '/api/scan');
  assert.equal(resolveApiUrl('/api/scan', 'https://depcast-api.onrender.com'), 'https://depcast-api.onrender.com/api/scan');
  assert.equal(resolveApiUrl('/api/scan', 'https://depcast-api.onrender.com/'), 'https://depcast-api.onrender.com/api/scan');
  assert.equal(resolveApiUrl('api/health', 'https://depcast-api.onrender.com///'), 'https://depcast-api.onrender.com/api/health');
});

test('nextScanPollInterval backs off so a 10-minute slow scan + 5 refreshes stays under 60 requests', () => {
  assert.equal(nextScanPollInterval('complete', 0), false);
  assert.equal(nextScanPollInterval(undefined, 0), false);

  let elapsedMs = 0;
  let polls = 0;
  const maxDurationMs = 10 * 60 * 1000;
  while (elapsedMs < maxDurationMs) {
    const wait = nextScanPollInterval('running', polls);
    assert.ok(typeof wait === 'number' && wait > 0);
    elapsedMs += wait;
    polls += 1;
  }
  const manualRefreshes = 5;
  const initialFetch = 1;
  assert.ok(initialFetch + polls + manualRefreshes < 60, `Expected < 60 total requests, got ${initialFetch + polls + manualRefreshes}`);
});

test('shouldRetryWakeUp retries GET 502/503 and non-JSON POST 502/503 only (reduces duplicate risk)', () => {
  assert.equal(shouldRetryWakeUp({ method: 'GET', status: 502, isJson: false }), true);
  assert.equal(shouldRetryWakeUp({ method: 'GET', status: 503, isJson: true }), true);
  assert.equal(shouldRetryWakeUp({ method: 'GET', status: 500, isJson: false }), false);
  assert.equal(shouldRetryWakeUp({ method: 'GET', status: 404, isJson: true }), false);

  // POST: retry only non-JSON 502/503 (proxy wake-up page); reduces—does not eliminate—duplicate risk
  assert.equal(shouldRetryWakeUp({ method: 'POST', status: 502, isJson: false }), true);
  assert.equal(shouldRetryWakeUp({ method: 'POST', status: 503, isJson: false }), true);
  assert.equal(shouldRetryWakeUp({ method: 'POST', status: 502, isJson: true }), false);
  assert.equal(shouldRetryWakeUp({ method: 'POST', status: 503, isJson: true }), false);
  assert.equal(shouldRetryWakeUp({ method: 'POST', status: 500, isJson: false }), false);
});

test('method-report.json 2024 band counts sum to 2,413 and match rates and shares', async () => {
  const reportUrl = new URL('../src/data/method-report.json', import.meta.url);
  const report = JSON.parse(await readFile(reportUrl, 'utf8'));
  const bands = report.bandDistribution2024NoDownloads;

  assert.equal(bands.length, 3);
  const totalRows = bands.reduce((sum, b) => sum + b.rows, 0);
  assert.equal(totalRows, 2413);
  assert.equal(totalRows, report.slices.all_test_2024.rows);

  for (const b of bands) {
    const expectedRate = Number((b.wentQuiet / b.rows).toFixed(4));
    const expectedShare = Number(((b.rows / totalRows) * 100).toFixed(2));
    assert.equal(b.wentQuietRate, expectedRate, `${b.band} rate mismatch`);
    assert.equal(b.sharePct, expectedShare, `${b.band} sharePct mismatch`);
  }

  const lr = report.lowerRiskWith2PlusSignals;
  assert.equal(lr['2022'].rows, 94);
  assert.equal(lr['2022'].bandTotal, 1724);
  assert.equal(lr['2024'].rows, 92);
  assert.equal(lr['2024'].bandTotal, 1719);
});

test('sanitizeNextPath prevents open redirects and allows internal paths', () => {
  assert.equal(sanitizeNextPath('/scan/abc123'), '/scan/abc123');
  assert.equal(sanitizeNextPath('/projects'), '/projects');
  assert.equal(sanitizeNextPath('https://evil.com'), '/projects');
  assert.equal(sanitizeNextPath('//evil.com'), '/projects');
  assert.equal(sanitizeNextPath('/\\evil.com'), '/projects');
  assert.equal(sanitizeNextPath('/javascript:alert(1)'), '/projects');
  assert.equal(sanitizeNextPath(undefined), '/projects');
});

test('formatProjectChange displays unavailable -> scored as "Now checked: <status>"', () => {
  assert.equal(
    formatProjectChange({ changeType: 'status_change', oldStatus: 'unavailable', newStatus: 'low', oldValue: 'Unavailable', newValue: 'Lower risk' }),
    'Now checked: Lower risk'
  );
  assert.equal(
    formatProjectChange({ changeType: 'status_change', oldStatus: 'low', newStatus: 'unavailable', oldValue: 'Lower risk', newValue: 'Unavailable' }),
    'Status: Lower risk → Unavailable'
  );
  assert.equal(
    formatProjectChange({ changeType: 'status_change', oldStatus: 'low', newStatus: 'high', oldValue: 'Lower risk', newValue: 'High risk' }),
    'Status: Lower risk → High risk'
  );
  assert.equal(
    formatProjectChange({ changeType: 'new_stable_release', oldValue: '2026-01-01', newValue: '2026-12-01' }),
    'New stable release: 2026-01-01 → 2026-12-01'
  );
  assert.equal(
    formatProjectChange({ changeType: 'new_deprecation' }),
    'Newly marked deprecated on npm'
  );
});
