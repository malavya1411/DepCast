import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/db/store.js';
import { createScorer } from '../src/model/scorer.js';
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

const TOKENS = {
  'token-user-a': { id: 'user-a-uuid' },
  'token-user-b': { id: 'user-b-uuid' },
  // expired or forged tokens intentionally absent
};

const verifyToken = async token => TOKENS[token] || null;

const MOCK_DOC = {
  name: 'lodash',
  'dist-tags': { latest: '4.17.21' },
  time: {
    '4.17.0': '2022-01-01T00:00:00.000Z',
    '4.17.21': '2026-06-01T00:00:00.000Z',
  },
  versions: {
    '4.17.0': { _npmUser: { name: 'jdalton' }, dependencies: {} },
    '4.17.21': { _npmUser: { name: 'jdalton' }, dependencies: {} },
  },
};

test('F6 auth, two-user isolation, allowlist on save, completed-only, atomic save, cap, duplicates, expiry survival, and CORS DELETE', async () => {
  let currentNow = Date.parse('2026-12-26T00:00:00.000Z');
  const store = createMemoryStore();
  const scorer = await createScorer({ mode: 'onnx' });

  const app = createApp({
    scorer,
    store,
    verifyToken,
    nowFn: () => currentNow,
    rateLimitMax: 50,
    projectWriteRateLimitMax: 50,
    corsOrigins: ['https://dep-cast.vercel.app'],
    fetchPackumentImpl: async () => ({ ok: true, doc: MOCK_DOC }),
  });
  const { server, baseUrl } = await startTestServer(app);

  try {
    // CORS preflight allows DELETE and Authorization
    const preflight = await fetch(`${baseUrl}/api/projects/some-id`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://dep-cast.vercel.app',
        'Access-Control-Request-Method': 'DELETE',
        'Access-Control-Request-Headers': 'Authorization, Content-Type',
      },
    });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/);
    assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/);

    // Missing, forged, and expired tokens rejected with 401
    for (const [label, authHeader] of [
      ['missing', undefined],
      ['forged', 'Bearer forged-token'],
      ['expired', 'Bearer expired-token'],
    ]) {
      const headers = authHeader ? { Authorization: authHeader } : {};
      const r1 = await fetch(`${baseUrl}/api/projects`, { headers });
      assert.equal(r1.status, 401, `${label} GET /api/projects`);
      const r2 = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ name: 'test', scanId: 'abc' }),
      });
      assert.equal(r2.status, 401, `${label} POST /api/projects`);
      const r3 = await fetch(`${baseUrl}/api/projects/123`, { headers });
      assert.equal(r3.status, 401, `${label} GET /api/projects/:id`);
      const r4 = await fetch(`${baseUrl}/api/projects/123`, { method: 'DELETE', headers });
      assert.equal(r4.status, 401, `${label} DELETE /api/projects/:id`);
    }

    // Anonymous scan works without sign-in
    const scanRes = await fetch(`${baseUrl}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dependencies: {
          lodash: '^4.17.21',
          'cred-git': 'git+https://fake-user:fake-token@github.com/org/private.git',
        },
      }),
    });
    assert.equal(scanRes.status, 201);
    const { scanId } = await scanRes.json();

    // Item 2: non-completed ("running") scan cannot be saved
    await store.createScan({
      id: 'running-scan-1',
      state: 'running',
      total: 1,
      done: 0,
      results: [],
      meta: {},
      created_at: new Date(currentNow).toISOString(),
      expires_at: new Date(currentNow + CONFIG.scanTtlMs).toISOString(),
    });
    const runSave = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-user-a' },
      body: JSON.stringify({ name: 'should-fail', scanId: 'running-scan-1' }),
    });
    assert.equal(runSave.status, 409);

    // Item 3: atomic save — failure during dep insert leaves 0 orphaned projects
    store._setFailNextDepsInsert(true);
    const failSave = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-user-a' },
      body: JSON.stringify({ name: 'atomic-fail', scanId }),
    });
    assert.equal(failSave.status, 500);
    assert.equal(store._countProjectsRaw(), 0);

    // User A saves project (passing forged user_id in body — must be ignored!)
    const saveA = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-user-a' },
      body: JSON.stringify({ name: 'User A App', scanId, user_id: 'user-b-uuid' }),
    });
    assert.equal(saveA.status, 201);
    const { project: projA, alreadySaved } = await saveA.json();
    assert.equal(alreadySaved, false);

    // Item 4: double-click duplicate save returns existing project without duplicating
    const saveADup = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-user-a' },
      body: JSON.stringify({ name: 'User A App', scanId }),
    });
    assert.equal(saveADup.status, 200);
    const dupBody = await saveADup.json();
    assert.equal(dupBody.alreadySaved, true);
    assert.equal(dupBody.project.id, projA.id);
    assert.equal(store._countProjectsRaw(), 1);

    // Two-user isolation: User B cannot list, read, or delete User A's project
    const listB = await fetch(`${baseUrl}/api/projects`, {
      headers: { Authorization: 'Bearer token-user-b' },
    });
    assert.equal(listB.status, 200);
    assert.equal((await listB.json()).projects.length, 0);

    const getB = await fetch(`${baseUrl}/api/projects/${projA.id}`, {
      headers: { Authorization: 'Bearer token-user-b' },
    });
    assert.equal(getB.status, 404);

    const delB = await fetch(`${baseUrl}/api/projects/${projA.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-user-b' },
    });
    assert.equal(delB.status, 404);

    // Saved project survives 30-day scan expiry AND stores only sanitized version
    currentNow += CONFIG.scanTtlMs + 1000;
    const expiredScan = await fetch(`${baseUrl}/api/scan/${scanId}`);
    assert.equal(expiredScan.status, 410);

    const getA = await fetch(`${baseUrl}/api/projects/${projA.id}`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(getA.status, 200);
    const projADetail = (await getA.json()).project;
    assert.equal(projADetail.dependencies.length, 2);
    const credDep = projADetail.dependencies.find(d => d.name === 'cred-git');
    assert.equal(credDep.version, 'non-registry');
    assert.ok(!JSON.stringify(projADetail).includes('fake-token'));

    // Item 4: enforce 20-project cap per user
    for (let i = 1; i < CONFIG.maxProjectsPerUser; i++) {
      await store.saveProjectWithDeps({
        userId: 'user-a-uuid',
        name: `proj-${i}`,
        sourceScanId: `scan-${i}`,
        lastScanAt: new Date(currentNow).toISOString(),
        deps: [],
        maxProjects: CONFIG.maxProjectsPerUser,
      });
    }
    const extraScanId = 'scan-21';
    await store.createScan({
      id: extraScanId,
      state: 'complete',
      total: 0,
      done: 0,
      results: [],
      meta: {},
      created_at: new Date(currentNow).toISOString(),
      expires_at: new Date(currentNow + CONFIG.scanTtlMs).toISOString(),
    });
    const overCap = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-user-a' },
      body: JSON.stringify({ name: 'over-cap', scanId: extraScanId }),
    });
    assert.equal(overCap.status, 409);

    // User A can delete their own project
    const delA = await fetch(`${baseUrl}/api/projects/${projA.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(delA.status, 200);
    const getAfterDel = await fetch(`${baseUrl}/api/projects/${projA.id}`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(getAfterDel.status, 404);
  } finally {
    server.close();
  }
});
