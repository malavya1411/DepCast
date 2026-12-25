import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFeatures,
  computeAbandonedLabel,
  assertNoLeakage,
  getStableReleases,
} from './features.js';

const baseDoc = {
  name: 'example-pkg',
  time: {
    created: '2018-01-01T00:00:00.000Z',
    modified: '2026-06-01T00:00:00.000Z',
    '1.0.0': '2018-01-10T00:00:00.000Z',
    '1.1.0': '2018-07-10T00:00:00.000Z',
    '1.2.0-beta.1': '2019-11-01T00:00:00.000Z',
    '1.2.0': '2019-06-01T00:00:00.000Z',
  },
  versions: {
    '1.0.0': { _npmUser: { name: 'alice' }, dependencies: { a: '^1.0.0' } },
    '1.1.0': { _npmUser: { name: 'bob' }, dependencies: { a: '^1.0.0', b: '^2.0.0' } },
    '1.2.0-beta.1': { _npmUser: { name: 'charlie' }, dependencies: { c: '1.0.0' } },
    '1.2.0': { _npmUser: { name: 'alice' }, dependencies: { a: '^1.0.0' } },
  },
};

test('extractFeatures matches expected pre-cutoff values and ignores prereleases', () => {
  const cutoffMs = Date.parse('2020-01-01T00:00:00.000Z');
  const res = extractFeatures(baseDoc, cutoffMs);
  assert.equal(res.status, 'eligible');
  assert.equal(res.features.releases_12m, 1);
  assert.equal(res.features.releases_24m, 3);
  assert.equal(res.features.total_releases, 3);
  assert.equal(res.features.publishers_24m, 2); // alice and bob (prerelease charlie ignored)
  assert.equal(res.features.dependency_count, 1);
  assert.equal(res.lastReleaseDate, '2019-06-01');
  assert.equal(assertNoLeakage(baseDoc, cutoffMs, res.past), true);
});

test('no-leakage: adding releases on or after cutoff never changes features', () => {
  const cutoffMs = Date.parse('2020-01-01T00:00:00.000Z');
  const before = extractFeatures(baseDoc, cutoffMs);

  const mutated = structuredClone(baseDoc);
  mutated.time['2.0.0'] = '2020-01-01T00:00:00.000Z'; // exact boundary (on cutoff)
  mutated.time['2.1.0'] = '2020-06-15T00:00:00.000Z'; // after cutoff
  mutated.versions['2.0.0'] = { _npmUser: { name: 'mallory' }, dependencies: { x: '1', y: '2', z: '3' } };
  mutated.versions['2.1.0'] = { _npmUser: { name: 'eve' }, dependencies: {} };

  const after = extractFeatures(mutated, cutoffMs);
  assert.deepEqual(after.features, before.features);
  assert.equal(after.lastReleaseDate, before.lastReleaseDate);
  // Label DOES flip from 1 to 0 because of the release on/after cutoff
  assert.equal(computeAbandonedLabel(baseDoc, cutoffMs), 1);
  assert.equal(computeAbandonedLabel(mutated, cutoffMs), 0);
});

test('assertNoLeakage throws if any release timestamp is on or after cutoff', () => {
  const cutoffMs = Date.parse('2020-01-01T00:00:00.000Z');
  const leaky = [
    { v: '1.0.0', t: Date.parse('2019-01-01T00:00:00.000Z') },
    { v: '2.0.0', t: Date.parse('2020-01-01T00:00:00.000Z') }, // exact boundary
  ];
  assert.throws(() => assertNoLeakage(baseDoc, cutoffMs, leaky), /Data leakage detected/);

  const leakyAfter = [
    { v: '2.1.0', t: Date.parse('2020-05-01T00:00:00.000Z') },
  ];
  assert.throws(() => assertNoLeakage(baseDoc, cutoffMs, leakyAfter), /Data leakage detected/);
});

test('time.modified is never treated as a release', () => {
  const doc = {
    name: 'only-modified',
    time: { created: '2018-01-01T00:00:00.000Z', modified: '2025-01-01T00:00:00.000Z' },
  };
  assert.equal(getStableReleases(doc).length, 0);
  assert.equal(extractFeatures(doc, Date.parse('2020-01-01')).status, 'no_release_before_cutoff');
});
