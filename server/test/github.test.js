import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseGitHubRepoInput, fetchGitHubPackageJson, searchGitHubRepos } from '../src/services/github.js';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/db/store.js';

function startServer(app) {
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('parseGitHubRepoInput parses valid URLs, shorthand, and subpaths, and rejects unsafe inputs', () => {
  assert.deepEqual(
    parseGitHubRepoInput('https://github.com/expressjs/express'),
    { owner: 'expressjs', repo: 'express', path: 'package.json' }
  );
  assert.deepEqual(
    parseGitHubRepoInput('expressjs/express.git'),
    { owner: 'expressjs', repo: 'express', path: 'package.json' }
  );
  assert.deepEqual(
    parseGitHubRepoInput('https://github.com/org/monorepo/tree/main/packages/web'),
    { owner: 'org', repo: 'monorepo', path: 'packages/web/package.json' }
  );
  assert.deepEqual(
    parseGitHubRepoInput('org/monorepo', 'apps/api'),
    { owner: 'org', repo: 'monorepo', path: 'apps/api/package.json' }
  );

  // Reject unsafe / non-GitHub inputs
  assert.equal(parseGitHubRepoInput('https://evil.com/owner/repo'), null);
  assert.equal(parseGitHubRepoInput('owner/../secret'), null);
  assert.equal(parseGitHubRepoInput('org/repo', '../../etc/passwd'), null);
  assert.equal(parseGitHubRepoInput('just-one-word'), null);
  assert.equal(parseGitHubRepoInput(''), null);
});

test('fetchGitHubPackageJson validates JSON, size, 404, and rate limits', async () => {
  const validRaw = JSON.stringify({ name: 'demo', dependencies: { express: '^4.21.0' } });
  const okRes = await fetchGitHubPackageJson('expressjs/express', {
    token: 'fake-token',
    fetchImpl: async (_url, opts) => {
      assert.equal(opts.headers.Authorization, 'Bearer fake-token');
      assert.equal(opts.headers.Accept, 'application/vnd.github.raw');
      return new Response(validRaw, { status: 200 });
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.fullName, 'expressjs/express');
  assert.equal(okRes.rawText, validRaw);

  const notFound = await fetchGitHubPackageJson('expressjs/missing', {
    fetchImpl: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.status, 404);

  const rateLimited = await fetchGitHubPackageJson('expressjs/express', {
    fetchImpl: async () => new Response('Forbidden', {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0' },
    }),
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.status, 429);

  const badJson = await fetchGitHubPackageJson('expressjs/express', {
    fetchImpl: async () => new Response('{not json', { status: 200 }),
  });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.status, 422);

  const tooLarge = await fetchGitHubPackageJson('expressjs/express', {
    maxBytes: 20,
    fetchImpl: async () => new Response(validRaw, { status: 200 }),
  });
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.status, 413);
});

test('searchGitHubRepos returns sanitized fields and rejects short queries', async () => {
  const tooShort = await searchGitHubRepos('a');
  assert.equal(tooShort.ok, false);
  assert.equal(tooShort.status, 400);

  const res = await searchGitHubRepos('express', {
    fetchImpl: async () => new Response(JSON.stringify({
      items: [{
        full_name: 'expressjs/express',
        description: 'Fast web framework',
        stargazers_count: 65000,
        html_url: 'https://github.com/expressjs/express',
        default_branch: 'master',
        pushed_at: '2026-12-01T10:00:00Z',
        private: false,
      }],
    }), { status: 200 }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.repos.length, 1);
  assert.deepEqual(res.repos[0], {
    fullName: 'expressjs/express',
    description: 'Fast web framework',
    stars: 65000,
    url: 'https://github.com/expressjs/express',
    defaultBranch: 'master',
    updatedAt: '2026-12-01',
  });
});

test('Express GitHub endpoints work, enforce rate limit, and return proper status codes', async () => {
  const store = createMemoryStore();
  const fakeScorer = { modelVersion: 'test-v1', mode: 'onnx', score: async () => ({ status: 'low', score: 0.1 }) };
  const app = createApp({
    scorer: fakeScorer,
    store,
    githubRateLimitMax: 2,
    githubSearchImpl: async q => ({
      ok: true,
      repos: [{ fullName: `org/${q}`, description: '', stars: 10, url: `https://github.com/org/${q}`, defaultBranch: 'main', updatedAt: '2026-12-01' }],
    }),
    githubFetchPackageJsonImpl: async repo => {
      if (repo === 'bad/input') return { ok: false, status: 400, error: 'Invalid repo' };
      return {
        ok: true,
        fullName: 'expressjs/express',
        path: 'package.json',
        repoUrl: 'https://github.com/expressjs/express',
        rawText: '{"dependencies":{"qs":"^6.11.0"}}',
      };
    },
  });

  const { server, baseUrl } = await startServer(app);
  try {
    const s1 = await fetch(`${baseUrl}/api/github/search?q=express`);
    assert.equal(s1.status, 200);
    const s1Body = await s1.json();
    assert.equal(s1Body.repos[0].fullName, 'org/express');

    const p1 = await fetch(`${baseUrl}/api/github/package-json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: 'expressjs/express' }),
    });
    assert.equal(p1.status, 200);
    const p1Body = await p1.json();
    assert.equal(p1Body.fullName, 'expressjs/express');
    assert.equal(p1Body.rawText, '{"dependencies":{"qs":"^6.11.0"}}');

    // 3rd call hits the per-IP rate limit (max 2)
    const p2 = await fetch(`${baseUrl}/api/github/package-json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: 'expressjs/express' }),
    });
    assert.equal(p2.status, 429);
  } finally {
    server.close();
  }
});
