import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, fetchAllSupabasePages } from '../src/db/store.js';
import { runRescoreJob, detectDependencyChanges } from '../src/jobs/rescoreProjects.js';

const fakeScorer = (modelVersion = 'lgbm-no-dl-v1') => ({
  modelVersion,
  async score(features) {
    // Simple deterministic mock score based on days_since_release
    if (features.days_since_release > 500) return { score: 0.9, status: 'high', modelVersion };
    if (features.days_since_release > 250) return { score: 0.75, status: 'medium', modelVersion };
    return { score: 0.2, status: 'low', modelVersion };
  },
});

test('fetchAllSupabasePages pages through more than 1,000 dependency rows without truncation', async () => {
  const dataset = Array.from({ length: 1250 }, (_, i) => ({ project_id: 'p1', package: `pkg-${i}` }));
  let pageCalls = 0;
  const rows = await fetchAllSupabasePages(async (from, to) => {
    pageCalls++;
    return dataset.slice(from, to + 1);
  }, 1000);
  assert.equal(pageCalls, 2);
  assert.equal(rows.length, 1250);
  assert.equal(rows[1249].package, 'pkg-1249');
});

test('detectDependencyChanges flags status, new stable release, new deprecation, and model version changes', () => {
  const prev = {
    package: 'alpha',
    last_status: 'low',
    last_risk_label: 'Lower risk',
    last_release: '2026-01-01',
    last_deprecated: false,
    last_model_version: 'lgbm-v1',
  };
  const next = {
    package: 'alpha',
    last_status: 'high',
    last_risk_label: 'High risk',
    last_release: '2026-06-15',
    last_deprecated: true,
    last_model_version: 'lgbm-v2',
  };
  const changes = detectDependencyChanges(prev, next);
  assert.equal(changes.length, 3);
  const sc = changes.find(c => c.change_type === 'status_change');
  assert.equal(sc.is_model_change, true);
  assert.equal(sc.old_model_version, 'lgbm-v1');
  assert.equal(sc.new_model_version, 'lgbm-v2');
  assert.equal(sc.old_status, 'low');
  assert.equal(sc.new_status, 'high');
  assert.ok(changes.some(c => c.change_type === 'new_stable_release' && c.new_value === '2026-06-15'));
  assert.ok(changes.some(c => c.change_type === 'new_deprecation'));
});

test('runRescoreJob: deduplicates fetches, skips non-registry, handles 404 vs transient failure, idempotent history, latest-check-only changes', async () => {
  const store = createMemoryStore();
  const saveTime = '2026-12-01T00:00:00.000Z';

  // Project A and B share 'shared-pkg'; Project A also has skipped, 404, and transient-fail deps.
  const { project: projA } = await store.saveProjectWithDeps({
    userId: 'user-a',
    name: 'Proj A',
    sourceScanId: 's-a',
    lastScanAt: saveTime,
    deps: [
      { package: 'shared-pkg', version: '^1.0.0', type: 'runtime', last_status: 'low', last_risk_label: 'Lower risk', last_release: '2026-10-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
      { package: 'gone-pkg', version: '^1.0.0', type: 'runtime', last_status: 'low', last_risk_label: 'Lower risk', last_release: '2026-05-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
      { package: 'flaky-pkg', version: '^1.0.0', type: 'runtime', last_status: 'low', last_risk_label: 'Lower risk', last_release: '2026-09-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
      { package: 'local-lib', version: 'non-registry', type: 'runtime', last_status: 'skipped', last_risk_label: 'Skipped', last_release: null, last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
    ],
  });

  await store.saveProjectWithDeps({
    userId: 'user-b',
    name: 'Proj B',
    sourceScanId: 's-b',
    lastScanAt: saveTime,
    deps: [
      { package: 'shared-pkg', version: '^1.0.0', type: 'runtime', last_status: 'low', last_risk_label: 'Lower risk', last_release: '2026-10-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
    ],
  });

  const fetchedNames = [];
  const mockFetch = async name => {
    fetchedNames.push(name);
    if (name === 'shared-pkg') {
      return {
        ok: true,
        doc: {
          name: 'shared-pkg',
          'dist-tags': { latest: '1.1.0' },
          time: { '1.0.0': '2024-01-01T00:00:00.000Z', '1.1.0': '2026-12-10T00:00:00.000Z' },
          versions: { '1.0.0': {}, '1.1.0': { deprecated: 'moved' } },
        },
      };
    }
    if (name === 'gone-pkg') {
      return { ok: false, reason: 'not_found', status: 404 };
    }
    if (name === 'flaky-pkg') {
      return { ok: false, reason: 'http_503', status: 503 };
    }
    throw new Error(`Unexpected fetch: ${name}`);
  };

  // Run 1 on 2026-12-26
  const week1Ms = Date.parse('2026-12-26T04:00:00.000Z');
  const sum1 = await runRescoreJob({ store, scorer: fakeScorer(), fetchPackumentImpl: mockFetch, delayMs: 0, nowMs: week1Ms, log: () => {} });

  // Deduplication: shared-pkg fetched EXACTLY ONCE; local-lib NEVER fetched.
  assert.equal(fetchedNames.filter(n => n === 'shared-pkg').length, 1);
  assert.ok(!fetchedNames.includes('local-lib'));
  assert.equal(sum1.skippedNonRegistry, 1);
  assert.equal(sum1.confirmedMissing, 1);
  assert.equal(sum1.transientFailed, 1);

  const detail1 = await store.getProjectByIdForUser(projA.id, 'user-a');
  assert.equal(detail1.lastCheckAt, '2026-12-26T04:00:00.000Z');
  assert.equal(detail1.lastCheckFailedCount, 1);
  // Confirmed 404 became unavailable
  assert.equal(detail1.dependencies.find(d => d.name === 'gone-pkg').status, 'unavailable');
  // Transient 503 kept old result (low, 2026-09-01) and recorded NO change
  const flaky = detail1.dependencies.find(d => d.name === 'flaky-pkg');
  assert.equal(flaky.status, 'low');
  assert.equal(flaky.lastRelease, '2026-09-01');
  assert.ok(!detail1.changes.some(c => c.package === 'flaky-pkg'));
  // Changes detected: shared-pkg new release + deprecation, gone-pkg -> unavailable
  assert.ok(detail1.changes.some(c => c.package === 'shared-pkg' && c.changeType === 'new_stable_release'));
  assert.ok(detail1.changes.some(c => c.package === 'shared-pkg' && c.changeType === 'new_deprecation'));
  assert.ok(detail1.changes.some(c => c.package === 'gone-pkg' && c.changeType === 'status_change' && c.newStatus === 'unavailable'));

  // Run 2 on the SAME day -> no duplicate history rows or change rows
  const sum1b = await runRescoreJob({ store, scorer: fakeScorer(), fetchPackumentImpl: mockFetch, delayMs: 0, nowMs: week1Ms + 3600000, log: () => {} });
  assert.equal(sum1b.checkDate, '2026-12-26');
  const detail1b = await store.getProjectByIdForUser(projA.id, 'user-a');
  assert.equal(detail1b.history.filter(h => h.date === '2026-12-26').length, 1);
  assert.equal(detail1b.history.length, 2); // initial 2026-12-01 + 2026-12-26

  // Run 3 a week later with NO changes -> latest check shows 0 changes (no stale week-1 changes!)
  const week2Ms = Date.parse('2027-01-02T04:00:00.000Z');
  await runRescoreJob({ store, scorer: fakeScorer(), fetchPackumentImpl: mockFetch, delayMs: 0, nowMs: week2Ms, log: () => {} });
  const detail2 = await store.getProjectByIdForUser(projA.id, 'user-a');
  assert.equal(detail2.lastCheckAt, '2027-01-02T04:00:00.000Z');
  assert.equal(detail2.changes.length, 0);
  assert.equal(detail2.history.length, 3);

  // Two-user isolation: User B cannot read User A's project (history/changes included)
  assert.equal(await store.getProjectByIdForUser(projA.id, 'user-b'), null);
});

test('runRescoreJob: zero successful fetches does NOT update last_check_at and sets majorityFailed', async () => {
  const store = createMemoryStore();
  const { project } = await store.saveProjectWithDeps({
    userId: 'user-c',
    name: 'All Fail',
    sourceScanId: 's-c',
    lastScanAt: '2026-12-01T00:00:00.000Z',
    deps: [
      { package: 'down-pkg', version: '^1.0.0', type: 'runtime', last_status: 'low', last_risk_label: 'Lower risk', last_release: '2026-10-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
    ],
  });

  const summary = await runRescoreJob({
    store,
    scorer: fakeScorer(),
    fetchPackumentImpl: async () => ({ ok: false, reason: 'network_error' }),
    delayMs: 0,
    nowMs: Date.parse('2026-12-26T04:00:00.000Z'),
    log: () => {},
  });

  assert.equal(summary.projectsUpdated, 0);
  assert.equal(summary.projectsSkippedAllFailed, 1);
  assert.equal(summary.majorityFailed, true);

  const detail = await store.getProjectByIdForUser(project.id, 'user-c');
  assert.equal(detail.lastCheckAt, null);
  assert.equal(detail.lastCheckFailedCount, 1);
  assert.equal(detail.history.length, 1); // only initial saved history row
});

test('runRescoreJob: DB error on one project logs ID, skips it, and continues updating other projects', async () => {
  const store = createMemoryStore();
  const { project: pFail } = await store.saveProjectWithDeps({
    userId: 'user-d',
    name: 'Fail Proj',
    sourceScanId: 's-d1',
    lastScanAt: '2026-12-01T00:00:00.000Z',
    deps: [
      { package: 'good-pkg', version: '^1.0.0', type: 'runtime', last_status: 'medium', last_risk_label: 'Medium risk', last_release: '2026-01-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
    ],
  });
  const { project: pOk } = await store.saveProjectWithDeps({
    userId: 'user-d',
    name: 'Ok Proj',
    sourceScanId: 's-d2',
    lastScanAt: '2026-12-01T00:00:00.000Z',
    deps: [
      { package: 'good-pkg', version: '^1.0.0', type: 'runtime', last_status: 'medium', last_risk_label: 'Medium risk', last_release: '2026-01-01', last_deprecated: false, last_warning_signals: [], last_scoped_less_tested: false, last_scored_at: '2026-12-01', last_model_version: 'lgbm-no-dl-v1' },
    ],
  });

  const logs = [];
  const wrappedStore = {
    ...store,
    applyProjectRescore: async args => {
      if (args.projectId === pFail.id) throw new Error('Simulated DB write error');
      return store.applyProjectRescore(args);
    },
  };

  const summary = await runRescoreJob({
    store: wrappedStore,
    scorer: fakeScorer(),
    fetchPackumentImpl: async () => ({
      ok: true,
      doc: {
        name: 'good-pkg',
        'dist-tags': { latest: '1.1.0' },
        time: { '1.0.0': '2024-01-01T00:00:00.000Z', '1.1.0': '2026-12-10T00:00:00.000Z' },
        versions: { '1.0.0': {}, '1.1.0': {} },
      },
    }),
    delayMs: 0,
    nowMs: Date.parse('2026-12-26T04:00:00.000Z'),
    log: (...args) => logs.push(args.join(' ')),
  });

  assert.equal(summary.projectsDbFailed, 1);
  assert.equal(summary.projectsUpdated, 1);
  assert.ok(logs.some(line => line.includes(pFail.id) && line.includes('Simulated DB write error')));

  const failDetail = await store.getProjectByIdForUser(pFail.id, 'user-d');
  assert.equal(failDetail.lastCheckAt, null);
  assert.equal(failDetail.dependencies[0].status, 'medium');

  const okDetail = await store.getProjectByIdForUser(pOk.id, 'user-d');
  assert.equal(okDetail.lastCheckAt, '2026-12-26T04:00:00.000Z');
  assert.equal(okDetail.dependencies[0].status, 'low');
});

test('detectDependencyChanges: unavailable -> scored skips new_stable_release; genuine first release records it', () => {
  // Case 1: previously unavailable (no earlier release stored) -> now scored
  const fromUnavailable = detectDependencyChanges(
    {
      package: 'revived',
      last_status: 'unavailable',
      last_risk_label: 'Unavailable',
      last_release: null,
      last_deprecated: false,
      last_model_version: 'lgbm-no-dl-v1',
    },
    {
      package: 'revived',
      last_status: 'low',
      last_risk_label: 'Lower risk',
      last_release: '2026-12-01',
      last_deprecated: false,
      last_model_version: 'lgbm-no-dl-v1',
    }
  );
  assert.equal(fromUnavailable.length, 1);
  assert.equal(fromUnavailable[0].change_type, 'status_change');
  assert.ok(!fromUnavailable.some(c => c.change_type === 'new_stable_release'));

  // Case 2: previously checked successfully with no stable release yet -> genuine first release
  const firstRelease = detectDependencyChanges(
    {
      package: 'brand-new',
      last_status: 'no_release_before_cutoff',
      last_risk_label: 'No stable release yet',
      last_release: null,
      last_deprecated: false,
      last_model_version: 'lgbm-no-dl-v1',
    },
    {
      package: 'brand-new',
      last_status: 'too_new',
      last_risk_label: 'Too new',
      last_release: '2026-12-20',
      last_deprecated: false,
      last_model_version: 'lgbm-no-dl-v1',
    }
  );
  const relChange = firstRelease.find(c => c.change_type === 'new_stable_release');
  assert.ok(relChange, 'Expected genuine first release to record new_stable_release');
  assert.equal(relChange.old_value, 'none');
  assert.equal(relChange.new_value, '2026-12-20');
});
