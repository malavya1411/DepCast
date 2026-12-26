import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp, parseTrustProxy, parseAllowedOrigins } from '../src/app.js';
import { createMemoryStore } from '../src/db/store.js';
import { createScorer } from '../src/model/scorer.js';
import { parsePackageJson } from '../src/services/parsePackageJson.js';
import { fetchFullPackument } from '../src/services/registry.js';
import { computeWarningSignals } from '../src/model/warningSignals.js';
import { CONFIG } from '../src/config.js';

function startTestServer(app) {
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

const NOW_ISO = '2026-12-25T00:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

const MOCK_DOCS = {
  'active-pkg': {
    name: 'active-pkg',
    description: 'An active package',
    'dist-tags': { latest: '2.0.0' },
    time: {
      '1.0.0': '2023-01-01T00:00:00.000Z',
      '1.5.0': '2025-06-01T00:00:00.000Z',
      '2.0.0': '2026-11-15T00:00:00.000Z',
    },
    versions: {
      '1.0.0': { _npmUser: { name: 'alice' }, dependencies: {} },
      '1.5.0': { _npmUser: { name: 'bob' }, dependencies: {} },
      '2.0.0': { _npmUser: { name: 'alice' }, dependencies: { ms: '2.1.3' } },
    },
  },
  '@scope/pkg': {
    name: '@scope/pkg',
    description: 'A scoped package',
    'dist-tags': { latest: '1.1.0' },
    time: {
      '1.0.0': '2024-01-01T00:00:00.000Z',
      '1.1.0': '2026-08-01T00:00:00.000Z',
    },
    versions: {
      '1.0.0': { _npmUser: { name: 'alice' }, dependencies: {} },
      '1.1.0': { _npmUser: { name: 'alice' }, dependencies: {} },
    },
  },
  'too-new-pkg': {
    name: 'too-new-pkg',
    'dist-tags': { latest: '0.2.0' },
    time: { '0.1.0': '2026-09-01T00:00:00.000Z', '0.2.0': '2026-10-01T00:00:00.000Z' },
    versions: { '0.1.0': {}, '0.2.0': {} },
  },
  'quiet-pkg': {
    name: 'quiet-pkg',
    'dist-tags': { latest: '1.0.0' },
    time: { '0.5.0': '2020-01-01T00:00:00.000Z', '1.0.0': '2022-01-01T00:00:00.000Z' },
    versions: { '0.5.0': {}, '1.0.0': { deprecated: 'use something else' } },
  },
  'prerelease-only-pkg': {
    name: 'prerelease-only-pkg',
    'dist-tags': { latest: '0.1.0-alpha.1' },
    time: { '0.1.0-alpha.1': '2025-01-01T00:00:00.000Z' },
    versions: { '0.1.0-alpha.1': {} },
  },
};

test('parsePackageJson discards non-dependency fields, skips non-registry specs, enforces cap', () => {
  const parsed = parsePackageJson({
    name: 'secret-app',
    scripts: { postinstall: 'echo nope' },
    dependencies: {
      lodash: '^4.17.21',
      localpkg: 'file:../local',
      gitpkg: 'git+https://github.com/org/repo.git',
      ghshort: 'org/repo#main',
    },
    devDependencies: {
      lodash: '^4.17.20', // duplicate — runtime must win
      '@babel/core': '^7.24.0',
    },
  });
  assert.equal(parsed.toFetch.length, 2);
  assert.equal(parsed.toFetch[0].name, 'lodash');
  assert.equal(parsed.toFetch[0].type, 'runtime');
  assert.equal(parsed.toFetch[1].name, '@babel/core');
  assert.equal(parsed.skipped.length, 3);
  for (const s of parsed.skipped) {
    assert.equal(s.version, 'non-registry');
  }

  const tooMany = {};
  for (let i = 0; i < CONFIG.maxDepsPerScan + 1; i++) tooMany[`pkg-${i}`] = '1.0.0';
  assert.throws(() => parsePackageJson({ dependencies: tooMany }), /Too many direct dependencies/);
  assert.throws(() => parsePackageJson('{not valid json'), /Invalid JSON/);
});

test('parsePackageJson allowlists valid semver ranges and dist-tags, redacts everything else', () => {
  const parsed = parsePackageJson({
    dependencies: {
      // Valid semver ranges and simple dist-tag (must stay unchanged)
      'caret-pkg': '^1.2.3',
      'range-pkg': '>=2 <3',
      'xrange-pkg': '1.x',
      'star-pkg': '*',
      'tag-pkg': 'latest',
      // Non-registry / credentialed / local specs (must become "non-registry")
      'git-cred': 'git+https://fake-user:fake-token@github.com/org/private.git',
      'http-cred': 'https://fake-user:fake-pass@example.com/pkg.tgz',
      'git-ssh': 'git@github.com:org/repo.git',
      'rel-path': '../local',
      'file-path': 'file:/Users/someone/secret',
      'link-path': 'link:../local',
      'ws-pkg': 'workspace:*',
    },
  });

  const fetched = Object.fromEntries(parsed.toFetch.map(d => [d.name, d.version]));
  assert.deepEqual(fetched, {
    'caret-pkg': '^1.2.3',
    'range-pkg': '>=2 <3',
    'xrange-pkg': '1.x',
    'star-pkg': '*',
    'tag-pkg': 'latest',
  });

  const serializedSkipped = JSON.stringify(parsed.skipped);
  assert.equal(parsed.skipped.length, 7);
  for (const s of parsed.skipped) {
    assert.equal(s.version, 'non-registry');
  }
  for (const leak of ['fake-token', 'fake-pass', 'git@github.com', '../local', '/Users/someone/secret', 'workspace:', '://']) {
    assert.ok(!serializedSkipped.includes(leak), `Leaked substring: ${leak}`);
  }
});

test('fetchFullPackument retries transient 429 and detects unpublished stubs', async () => {
  let calls = 0;
  const res = await fetchFullPackument('retry-pkg', {
    baseDelayMs: 1,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 429, headers: new Headers() };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ name: 'retry-pkg', versions: { '1.0.0': {} } }) };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(calls, 2);

  const stub = await fetchFullPackument('gone-pkg', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ name: 'gone-pkg', time: { unpublished: { time: '2025-01-01' } }, versions: {} }),
    }),
  });
  assert.equal(stub.ok, false);
  assert.equal(stub.reason, 'unpublished');
});

test('computeWarningSignals keeps only 3 validated rules (no single-publisher, 180-364d, or slowing pace)', () => {
  // 250 days + 1 publisher + slowing pace must produce NO warning signals.
  assert.deepEqual(computeWarningSignals({
    days_since_release: 250,
    releases_12m: 1,
    releases_24m: 6,
    total_releases: 20,
    publishers_24m: 1,
  }), []);

  // 420 days + low releases + few total fires all 3 remaining signals.
  const sigs = computeWarningSignals({
    days_since_release: 420,
    releases_12m: 0,
    releases_24m: 1,
    total_releases: 3,
    publishers_24m: 1,
  });
  assert.equal(sigs.length, 3);
  assert.match(sigs[0], /No stable release for 14 months/);
  assert.ok(!sigs.some(s => /single publisher/i.test(s)));
  assert.ok(!sigs.some(s => /slowed/i.test(s)));
});

test('Express API end-to-end: statuses, scoped caveat, lower risk label, caching, expiry deletion', async () => {
  let currentNow = NOW_MS;
  let fetchCount = 0;
  const store = createMemoryStore();
  const scorer = await createScorer({ mode: 'onnx' });

  const mockFetch = async name => {
    fetchCount++;
    if (MOCK_DOCS[name]) return { ok: true, doc: MOCK_DOCS[name] };
    return { ok: false, reason: 'not_found', status: 404 };
  };

  const app = createApp({ scorer, store, fetchPackumentImpl: mockFetch, nowFn: () => currentNow });
  const { server, baseUrl } = await startTestServer(app);

  try {
    // 1. Oversized upload (>200 KB) rejected with 413
    const huge = JSON.stringify({ dependencies: { a: 'x'.repeat(210 * 1024) } });
    const hugeRes = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    assert.equal(hugeRes.status, 413);

    // 1b. More than 200 dependencies is rejected clearly with HTTP 400 (none silently skipped)
    const manyDeps = {};
    for (let i = 0; i < 205; i++) manyDeps[`dep-${i}`] = '^1.0.0';
    const manyRes = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dependencies: manyDeps }),
    });
    assert.equal(manyRes.status, 400);
    const manyBody = await manyRes.json();
    console.log('[>200 deps response]', manyRes.status, JSON.stringify(manyBody));
    assert.match(manyBody.error, /205/);
    assert.match(manyBody.error, /200/);

    // 2. Scan with mixed dependency types
    const scanRes = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dependencies: {
          'active-pkg': '^2.0.0',
          '@scope/pkg': '^1.1.0',
          'missing-pkg': '^1.0.0',
          'local-pkg': 'file:../local',
          'too-new-pkg': '^0.2.0',
          'quiet-pkg': '^1.0.0',
          'prerelease-only-pkg': '^0.1.0-alpha.1',
        },
      }),
    });
    assert.equal(scanRes.status, 201);
    const { scanId } = await scanRes.json();
    assert.equal(fetchCount, 6);

    const getRes = await fetch(`${baseUrl}/api/scan/${scanId}`);
    assert.equal(getRes.status, 200);
    const body = await getRes.json();
    assert.equal(body.meta.downloadFloorChecked, false);

    const byName = Object.fromEntries(body.results.map(r => [r.name, r]));
    assert.equal(byName['active-pkg'].status, 'low');
    assert.equal(byName['active-pkg'].riskLabel, 'Lower risk');
    assert.equal(byName['@scope/pkg'].scopedLessTested, true);
    assert.equal(byName['too-new-pkg'].status, 'too_new');
    assert.equal(byName['quiet-pkg'].status, 'already_quiet');
    assert.equal(byName['quiet-pkg'].deprecated, true);
    assert.equal(byName['prerelease-only-pkg'].status, 'no_release_before_cutoff');
    assert.equal(byName['prerelease-only-pkg'].riskLabel, 'No stable release yet');
    assert.equal(byName['missing-pkg'].status, 'unavailable');
    assert.equal(byName['local-pkg'].status, 'skipped');
    assert.equal(byName['local-pkg'].version, 'non-registry');
    assert.ok(!JSON.stringify(body).includes('file:../local'));

    // 3. Second scan hits 24h package cache (no extra registry fetches for cached ok docs)
    const beforeSecond = fetchCount;
    await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dependencies: { 'active-pkg': '^2.0.0', '@scope/pkg': '^1.1.0' } }),
    });
    assert.equal(fetchCount, beforeSecond);

    // 4. URL-encoded scoped package detail route (no downloads chart)
    const pkgRes = await fetch(`${baseUrl}/api/package/${encodeURIComponent('@scope/pkg')}`);
    assert.equal(pkgRes.status, 200);
    const pkgBody = await pkgRes.json();
    assert.equal(pkgBody.name, '@scope/pkg');
    assert.equal(pkgBody.downloadsChartIncluded, false);
    assert.equal(pkgBody.scopedLessTested, true);
    assert.equal(pkgBody.releasesPerQuarter.length, 12);

    // 5. Expired scan is refused (410) AND deleted from store
    currentNow = NOW_MS + CONFIG.scanTtlMs + 1000;
    const expRes = await fetch(`${baseUrl}/api/scan/${scanId}`);
    assert.equal(expRes.status, 410);
    assert.equal(store._hasScanRaw(scanId), false);
    const afterExpRes = await fetch(`${baseUrl}/api/scan/${scanId}`);
    assert.equal(afterExpRes.status, 404);
  } finally {
    server.close();
  }
});

test('parseTrustProxy, CORS exact-match origins, and per-IP rate limiting behind proxy', async () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('0'), false);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('true'), true);
  assert.deepEqual(parseAllowedOrigins('https://a.example, https://b.example'), ['https://a.example', 'https://b.example']);

  const store = createMemoryStore();
  const scorer = await createScorer({ mode: 'onnx' });
  const app = createApp({
    scorer,
    store,
    rateLimitMax: 1,
    trustProxy: 1,
    corsOrigins: ['https://depcast.vercel.app'],
    fetchPackumentImpl: async name => ({ ok: true, doc: MOCK_DOCS[name] }),
  });
  const { server, baseUrl } = await startTestServer(app);

  try {
    // Allowed CORS origin echoed; disallowed origin omitted
    const okCors = await fetch(`${baseUrl}/api/health`, { headers: { Origin: 'https://depcast.vercel.app' } });
    assert.equal(okCors.headers.get('access-control-allow-origin'), 'https://depcast.vercel.app');
    const badCors = await fetch(`${baseUrl}/api/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);

    // Client A hits limit after 1 scan; Client B gets its own separate bucket
    const scanA1 = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ dependencies: { 'active-pkg': '^2.0.0' } }),
    });
    assert.equal(scanA1.status, 201);

    const scanA2 = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
      body: JSON.stringify({ dependencies: { 'active-pkg': '^2.0.0' } }),
    });
    assert.equal(scanA2.status, 429);

    const scanB1 = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.20' },
      body: JSON.stringify({ dependencies: { 'active-pkg': '^2.0.0' } }),
    });
    assert.equal(scanB1.status, 201);
  } finally {
    server.close();
  }
});

test('GET /api/package/:name and GET /api/scan/:id are rate-limited; /api/health stays usable', async () => {
  const store = createMemoryStore();
  const scorer = await createScorer({ mode: 'onnx' });
  const app = createApp({
    scorer,
    store,
    rateLimitMax: 5,
    packageRateLimitMax: 1,
    scanReadRateLimitMax: 1,
    trustProxy: 1,
    fetchPackumentImpl: async name => ({ ok: true, doc: MOCK_DOCS[name] }),
  });
  const { server, baseUrl } = await startTestServer(app);

  try {
    const pkg1 = await fetch(`${baseUrl}/api/package/active-pkg`, { headers: { 'X-Forwarded-For': '203.0.113.50' } });
    assert.equal(pkg1.status, 200);
    const pkg2 = await fetch(`${baseUrl}/api/package/active-pkg`, { headers: { 'X-Forwarded-For': '203.0.113.50' } });
    assert.equal(pkg2.status, 429);

    // Different IP gets its own package rate-limit bucket
    const pkgOther = await fetch(`${baseUrl}/api/package/active-pkg`, { headers: { 'X-Forwarded-For': '198.51.100.60' } });
    assert.equal(pkgOther.status, 200);

    const read1 = await fetch(`${baseUrl}/api/scan/missing-id`, { headers: { 'X-Forwarded-For': '203.0.113.50' } });
    assert.equal(read1.status, 404);
    const read2 = await fetch(`${baseUrl}/api/scan/missing-id`, { headers: { 'X-Forwarded-For': '203.0.113.50' } });
    assert.equal(read2.status, 429);

    // Health endpoint stays usable even after client hits all API rate limits
    for (let i = 0; i < 3; i++) {
      const h = await fetch(`${baseUrl}/api/health`, { headers: { 'X-Forwarded-For': '203.0.113.50' } });
      assert.equal(h.status, 200);
    }
  } finally {
    server.close();
  }
});
