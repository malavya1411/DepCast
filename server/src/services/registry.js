// Fetches FULL npm packuments (never abbreviated metadata) with 24h caching,
// retry/backoff, and scoped-name encoding. Never installs or runs package code.
import { CONFIG } from '../config.js';

export function encodePackageName(name) {
  return name.startsWith('@')
    ? '@' + encodeURIComponent(name.slice(1))
    : encodeURIComponent(name);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function isUnpublishedStub(doc) {
  if (!doc || typeof doc !== 'object') return false;
  const hasUnpublished = Boolean(doc?.time?.unpublished);
  const versionCount = Object.keys(doc?.versions ?? {}).length;
  return hasUnpublished && versionCount === 0;
}

export async function fetchFullPackument(name, {
  fetchImpl = fetch,
  maxAttempts = 3,
  baseDelayMs = 400,
  timeoutMs = 15000,
} = {}) {
  const url = `https://registry.npmjs.org/${encodePackageName(name)}`;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res = null;
    try {
      const opts = {
        // Request the FULL packument explicitly (contains time[version] and _npmUser).
        headers: { Accept: 'application/json' },
        ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      };
      res = await fetchImpl(url, opts);
    } catch (err) {
      if (attempt === maxAttempts) {
        return { ok: false, reason: 'network_error', error: err.message };
      }
      await sleep(baseDelayMs * (2 ** (attempt - 1)) + Math.floor(Math.random() * 200));
      continue;
    }

    if (res.status === 404) {
      return { ok: false, reason: 'not_found', status: 404 };
    }

    if (res.ok) {
      let doc;
      try {
        doc = await res.json();
      } catch {
        return { ok: false, reason: 'invalid_json', status: res.status };
      }
      if (isUnpublishedStub(doc)) {
        return { ok: false, reason: 'unpublished', status: res.status };
      }
      return { ok: true, doc };
    }

    if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
      const retryAfter = Number(res.headers?.get?.('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : baseDelayMs * (2 ** (attempt - 1)) + Math.floor(Math.random() * 200);
      await sleep(delay);
      continue;
    }

    return { ok: false, reason: `http_${res.status}`, status: res.status };
  }

  return { ok: false, reason: 'fetch_failed' };
}

export async function getPackumentWithCache(name, store, {
  ttlMs = CONFIG.packageCacheTtlMs,
  nowMs = Date.now(),
  fetchPackumentImpl = fetchFullPackument,
} = {}) {
  if (store) {
    const cached = await store.getCachedPackage(name, ttlMs, nowMs);
    if (cached) {
      return { ok: true, doc: cached.metadata, fromCache: true };
    }
  }

  const fetched = await fetchPackumentImpl(name);
  if (fetched.ok && store) {
    await store.saveCachedPackage(name, fetched.doc, new Date(nowMs).toISOString());
  }
  return { ...fetched, fromCache: false };
}
