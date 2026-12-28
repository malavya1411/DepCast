// DepCast Express API (Step 2: no frontend yet).
import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { CONFIG } from './config.js';
import { parsePackageJson, sanitizeDeclaredVersion } from './services/parsePackageJson.js';
import { fetchFullPackument, getPackumentWithCache } from './services/registry.js';
import { runScanBatch, evaluatePackageDoc, buildQuarterlyReleases } from './services/scanner.js';
import { createRequireAuth } from './middleware/requireAuth.js';
import { searchGitHubRepos, fetchGitHubPackageJson } from './services/github.js';

export function parseTrustProxy(value) {
  if (value === undefined || value === null || value === '' || value === 'false' || value === '0') return false;
  if (value === 'true') return true;
  const num = Number(value);
  if (Number.isInteger(num) && num >= 0) return num;
  return value; // e.g. subnet string or Express preset
}

export function parseAllowedOrigins(value) {
  return String(value || 'http://localhost:5173')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

export function createApp({
  scorer,
  store,
  fetchPackumentImpl = fetchFullPackument,
  nowFn = () => Date.now(),
  rateLimitMax = CONFIG.rateLimitMaxScans,
  packageRateLimitMax = CONFIG.rateLimitMaxPackage,
  scanReadRateLimitMax = CONFIG.rateLimitMaxScanReads,
  projectReadRateLimitMax = CONFIG.rateLimitMaxProjects,
  projectWriteRateLimitMax = CONFIG.rateLimitMaxProjectWrites,
  githubRateLimitMax = CONFIG.rateLimitMaxGitHub,
  githubSearchImpl = searchGitHubRepos,
  githubFetchPackageJsonImpl = fetchGitHubPackageJson,
  verifyToken = token => store.verifyAccessToken?.(token),
  trustProxy = parseTrustProxy(process.env.TRUST_PROXY),
  corsOrigins = parseAllowedOrigins(process.env.CORS_ORIGIN),
} = {}) {
  const app = express();
  app.set('trust proxy', trustProxy);

  app.use(express.json({ limit: CONFIG.maxUploadBytes }));

  // Exact-match CORS header for configured origins only.
  const allowedOriginSet = new Set(corsOrigins);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOriginSet.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Catch oversized JSON payloads cleanly.
  app.use((err, _req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: `Upload exceeds ${CONFIG.maxUploadBytes / 1024} KB limit.` });
    }
    if (err instanceof SyntaxError && err.status === 400) {
      return res.status(400).json({ error: 'Invalid JSON body.' });
    }
    next(err);
  });

  const scanLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many scan requests. Please try again later.' },
  });

  const scanReadLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: scanReadRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many scan result requests. Please try again later.' },
  });

  const packageLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: packageRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many package detail requests. Please try again later.' },
  });

  const projectReadLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: projectReadRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many project requests. Please try again later.' },
  });

  const projectWriteLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: projectWriteRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many project changes. Please try again later.' },
  });

  const githubLimiter = rateLimit({
    windowMs: CONFIG.rateLimitWindowMs,
    limit: githubRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many GitHub repository lookups. Please try again later.' },
  });

  const requireAuth = createRequireAuth({ verifyToken });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storeType: store.type,
      modelVersion: scorer.modelVersion,
      scorerMode: scorer.mode,
      limits: {
        maxUploadBytes: CONFIG.maxUploadBytes,
        maxDepsPerScan: CONFIG.maxDepsPerScan,
        registryConcurrency: CONFIG.registryConcurrency,
        packageCacheTtlHours: CONFIG.packageCacheTtlMs / 3600000,
        scanTtlDays: CONFIG.scanTtlMs / 86400000,
      },
      trustProxy: app.get('trust proxy'),
      downloadFloorChecked: CONFIG.downloadFloorChecked,
    });
  });

  app.post('/api/scan', scanLimiter, async (req, res, next) => {
    try {
      const payload = req.body?.packageJson ?? req.body;
      const { toFetch, skipped, totalDeclared } = parsePackageJson(payload, {
        maxDeps: CONFIG.maxDepsPerScan,
      });

      const scanId = crypto.randomBytes(16).toString('hex');
      const nowMs = nowFn();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + CONFIG.scanTtlMs).toISOString();

      const meta = {
        downloadFloorChecked: CONFIG.downloadFloorChecked,
        downloadFloorNote: 'The 1,000-download training floor is not checked in live scans.',
        scorerMode: scorer.mode,
        modelVersion: scorer.modelVersion,
        storeType: store.type,
        skippedCount: skipped.length,
        scopedCaveat: 'Scoped-package scores are less tested.',
        maxDepsPerScan: CONFIG.maxDepsPerScan,
        registryConcurrency: CONFIG.registryConcurrency,
      };

      await store.createScan({
        id: scanId,
        state: 'running',
        total: totalDeclared,
        done: 0,
        results: [],
        meta,
        created_at: createdAt,
        expires_at: expiresAt,
      });

      // Run synchronously for step 2 simplicity while still updating progress in store.
      const finalResults = await runScanBatch(toFetch, skipped, {
        scorer,
        store,
        fetchPackumentImpl,
        concurrency: CONFIG.registryConcurrency,
        cutoffMs: nowMs,
        onProgress: async ({ done, total, results }) => {
          await store.updateScan(scanId, { done, total, results });
        },
      });

      await store.updateScan(scanId, {
        state: 'complete',
        done: totalDeclared,
        total: totalDeclared,
        results: finalResults,
      });

      res.status(201).json({
        scanId,
        total: totalDeclared,
        skippedCount: skipped.length,
        storeType: store.type,
        expiresAt,
      });
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      next(err);
    }
  });

  app.get('/api/scan/:id', scanReadLimiter, async (req, res, next) => {
    try {
      const { state, scan } = await store.getScan(req.params.id, nowFn());
      if (state === 'expired') {
        return res.status(410).json({ error: 'This scan has expired and was deleted.' });
      }
      if (state === 'not_found') {
        return res.status(404).json({ error: 'Scan not found.' });
      }
      res.json({
        scanId: scan.id,
        state: scan.state,
        done: scan.done,
        total: scan.total,
        createdAt: scan.created_at,
        expiresAt: scan.expires_at,
        meta: scan.meta,
        results: scan.results,
      });
    } catch (err) {
      next(err);
    }
  });

  // Supports URL-encoded scoped package names (e.g. /api/package/@babel%2Fcore).
  app.get('/api/package/:name', packageLimiter, async (req, res, next) => {
    try {
      const name = decodeURIComponent(req.params.name);
      const nowMs = nowFn();
      const fetched = await getPackumentWithCache(name, store, {
        nowMs,
        fetchPackumentImpl,
      });

      if (!fetched.ok) {
        return res.status(fetched.reason === 'not_found' || fetched.reason === 'unpublished' ? 404 : 502).json({
          name,
          status: 'unavailable',
          reason: fetched.reason,
        });
      }

      const doc = fetched.doc;
      const evaluated = await evaluatePackageDoc(name, doc, { scorer, cutoffMs: nowMs });
      const repoUrl = typeof doc.repository === 'string'
        ? doc.repository
        : doc.repository?.url ?? null;

      res.json({
        ...evaluated.result,
        description: doc.description ?? null,
        npmUrl: `https://www.npmjs.com/package/${name}`,
        repositoryUrl: repoUrl,
        releasesPerQuarter: buildQuarterlyReleases(doc, nowMs, 12),
        // Explicitly NO downloads chart in DepCast v1.
        downloadsChartIncluded: false,
        downloadFloorChecked: CONFIG.downloadFloorChecked,
        note: 'This is a warning to check, not a verdict.',
      });
    } catch (err) {
      next(err);
    }
  });

  // F6: Saved projects (authenticated; every query filters by verified req.user.id).
  app.get('/api/projects', projectReadLimiter, requireAuth, async (req, res, next) => {
    try {
      const projects = await store.listProjectsByUser(req.user.id);
      res.json({ projects, maxProjects: CONFIG.maxProjectsPerUser });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/projects', projectWriteLimiter, requireAuth, async (req, res, next) => {
    try {
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const scanId = typeof req.body?.scanId === 'string' ? req.body.scanId.trim() : '';
      if (!rawName || rawName.length > 80) {
        return res.status(400).json({ error: 'Project name must be between 1 and 80 characters.' });
      }
      if (!scanId) {
        return res.status(400).json({ error: 'A valid scanId is required to save a project.' });
      }

      const { state, scan } = await store.getScan(scanId, nowFn());
      if (state === 'expired') {
        return res.status(410).json({ error: 'This scan has expired and cannot be saved.' });
      }
      if (state === 'not_found') {
        return res.status(404).json({ error: 'Scan not found.' });
      }
      if (scan.state !== 'complete') {
        return res.status(409).json({ error: 'Only completed scans can be saved as a project.' });
      }

      // Copy ONLY dependency names, allowlisted versions, types, and scoring results.
      const deps = (scan.results || []).map(item => ({
        package: String(item.name),
        version: item.status === 'skipped' ? 'non-registry' : sanitizeDeclaredVersion(item.version),
        type: item.type === 'development' ? 'development' : 'runtime',
        last_status: item.status ?? null,
        last_risk_label: item.riskLabel ?? null,
        last_release: item.lastRelease ?? null,
        last_deprecated: Boolean(item.deprecated),
        last_warning_signals: Array.isArray(item.warningSignals) ? item.warningSignals.slice(0, 3) : [],
        last_scoped_less_tested: Boolean(item.scopedLessTested),
        last_scored_at: item.scoredAt ?? null,
        last_model_version: item.modelVersion ?? null,
      }));

      // Never trust any user_id sent by the client; always use verified req.user.id.
      const saved = await store.saveProjectWithDeps({
        userId: req.user.id,
        name: rawName,
        sourceScanId: scanId,
        lastScanAt: scan.created_at || new Date(nowFn()).toISOString(),
        deps,
        maxProjects: CONFIG.maxProjectsPerUser,
      });

      if (saved.status === 'limit_reached') {
        return res.status(409).json({ error: `You can save up to ${CONFIG.maxProjectsPerUser} projects. Delete one to save another.` });
      }
      if (saved.status === 'duplicate') {
        return res.status(200).json({
          project: { id: saved.project.id, name: saved.project.name },
          alreadySaved: true,
        });
      }

      res.status(201).json({
        project: { id: saved.project.id, name: saved.project.name },
        alreadySaved: false,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/projects/:id', projectReadLimiter, requireAuth, async (req, res, next) => {
    try {
      const project = await store.getProjectByIdForUser(req.params.id, req.user.id);
      if (!project) return res.status(404).json({ error: 'Project not found.' });
      res.json({ project });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/projects/:id', projectWriteLimiter, requireAuth, async (req, res, next) => {
    try {
      const deleted = await store.deleteProjectForUser(req.params.id, req.user.id);
      if (!deleted) return res.status(404).json({ error: 'Project not found.' });
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Public GitHub repository search & package.json lookup (server-side GITHUB_TOKEN only).
  app.get('/api/github/search', githubLimiter, async (req, res, next) => {
    try {
      const result = await githubSearchImpl(req.query.q);
      if (!result.ok) {
        return res.status(result.status || 502).json({ error: result.error });
      }
      res.json({ repos: result.repos });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/github/package-json', githubLimiter, async (req, res, next) => {
    try {
      const repoInput = req.body?.repo;
      const explicitPath = req.body?.path;
      const result = await githubFetchPackageJsonImpl(repoInput, { path: explicitPath });
      if (!result.ok) {
        return res.status(result.status || 502).json({ error: result.error });
      }
      res.json({
        fullName: result.fullName,
        path: result.path,
        repoUrl: result.repoUrl,
        rawText: result.rawText,
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((err, _req, res, _next) => {
    console.error('[API error]', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
