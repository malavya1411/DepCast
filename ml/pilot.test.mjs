import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePackageName, fetchWithRetry } from './collect.mjs';
import { sampleWithoutReplacement } from './sample.mjs';
import { chunkUnscoped, getPreCutoffWindow, isEligibleAndLabel } from './pilot.mjs';

test('encodePackageName handles scoped and unscoped names', () => {
  assert.equal(encodePackageName('lodash'), 'lodash');
  assert.equal(encodePackageName('@babel/core'), '@babel%2Fcore');
});

test('sampleWithoutReplacement is deterministic for a fixed seed', () => {
  const items = Array.from({ length: 100 }, (_, i) => `pkg-${i}`);
  const a = sampleWithoutReplacement(items, 15, 42);
  const b = sampleWithoutReplacement(items, 15, 42);
  const c = sampleWithoutReplacement(items, 15, 99);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(new Set(a).size, 15);
});

test('getPreCutoffWindow covers the 90 days strictly before cutoff', () => {
  assert.deepEqual(getPreCutoffWindow('2020-01-01'), { start: '2019-10-03', end: '2019-12-31' });
  assert.deepEqual(getPreCutoffWindow('2024-01-01'), { start: '2023-10-03', end: '2023-12-31' });
});

test('chunkUnscoped respects maxItems and maxUrlLen', () => {
  const names = Array.from({ length: 300 }, (_, i) => `p${i}`);
  const chunks = chunkUnscoped(names, 128, 3000);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 128);
  assert.equal(chunks[1].length, 128);
  assert.equal(chunks[2].length, 44);
});

test('isEligibleAndLabel ignores prereleases, modified, and future timestamps for eligibility', () => {
  const doc = {
    name: 'example',
    time: {
      created: '2018-01-01T00:00:00.000Z',
      modified: '2025-01-01T00:00:00.000Z',
      '1.0.0-alpha.1': '2017-01-01T00:00:00.000Z',
      '1.0.0': '2018-06-01T00:00:00.000Z',
      '1.1.0': '2019-06-01T00:00:00.000Z',
      '2.0.0-beta.1': '2020-06-01T00:00:00.000Z',
    },
  };
  // At 2020-01-01: age from 1.0.0 is ~1.5y (>=1y), last stable release 2019-06-01 (within 24m)
  // Future [2020-01-01, 2022-01-01) has only prerelease 2.0.0-beta.1 => wentQuiet = 1
  assert.deepEqual(isEligibleAndLabel(doc, '2020-01-01'), { eligible: true, wentQuiet: 1 });

  // At 2022-01-01: last stable release 2019-06-01 (>24m ago) => already_quiet
  assert.deepEqual(isEligibleAndLabel(doc, '2022-01-01'), { eligible: false, reason: 'already_quiet' });

  // If first stable release is < 1 year before cutoff => too_new
  const youngDoc = {
    name: 'young',
    time: {
      '0.1.0': '2019-06-01T00:00:00.000Z',
      '0.2.0': '2019-12-01T00:00:00.000Z',
    },
  };
  assert.deepEqual(isEligibleAndLabel(youngDoc, '2020-01-01'), { eligible: false, reason: 'too_new' });
});

test('fetchWithRetry retries transient 500 errors and tracks stats', async () => {
  let calls = 0;
  const stats = { requests: 0, retries: 0, rateLimited: 0, errors: 0 };
  const fakeFetch = async () => {
    calls++;
    if (calls < 3) return { ok: false, status: 500, headers: new Headers() };
    return { ok: true, status: 200, headers: new Headers(), text: async () => '{}' };
  };
  const res = await fetchWithRetry('https://example.com', { fetchImpl: fakeFetch, maxAttempts: 4, baseDelayMs: 1, stats });
  assert.equal(res.ok, true);
  assert.equal(stats.requests, 3);
  assert.equal(stats.retries, 2);
  assert.equal(stats.errors, 0);
});
