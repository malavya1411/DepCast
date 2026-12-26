// Scans direct dependencies using full npm packuments, shared/features.js,
// and the swappable score(features) function. Never shows raw percentages.
import { extractFeatures, getStableReleases } from '../../../shared/features.js';
import { CONFIG } from '../config.js';
import { computeWarningSignals } from '../model/warningSignals.js';
import { getPackumentWithCache } from './registry.js';

const STATUS_ORDER = {
  high: 0,
  medium: 1,
  low: 2,
  already_quiet: 3,
  too_new: 4,
  no_release_before_cutoff: 5,
  unavailable: 6,
  skipped: 7,
};

export function riskLabelForStatus(status) {
  switch (status) {
    case 'high': return 'High risk';
    case 'medium': return 'Medium risk';
    case 'low': return 'Lower risk'; // Explicitly "lower risk", never "safe".
    case 'already_quiet': return 'Already quiet';
    case 'too_new': return 'Too new';
    case 'no_release_before_cutoff': return 'No stable release yet';
    case 'unavailable': return 'Unavailable';
    case 'skipped': return 'Skipped';
    default: return status;
  }
}

export function isDeprecatedForDisplay(doc) {
  const latestTag = doc?.['dist-tags']?.latest;
  if (!latestTag) return false;
  return Boolean(doc?.versions?.[latestTag]?.deprecated);
}

export function buildQuarterlyReleases(doc, cutoffMs, quarters = 12) {
  const releases = getStableReleases(doc).filter(r => r.t < cutoffMs);
  const buckets = new Map();
  const now = new Date(cutoffMs);
  let y = now.getUTCFullYear();
  let q = Math.floor(now.getUTCMonth() / 3) + 1;

  for (let i = 0; i < quarters; i++) {
    buckets.set(`${y}-Q${q}`, 0);
    q--;
    if (q === 0) { q = 4; y--; }
  }

  for (const r of releases) {
    const d = new Date(r.t);
    const key = `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
    if (buckets.has(key)) buckets.set(key, buckets.get(key) + 1);
  }

  return [...buckets.entries()]
    .reverse()
    .map(([quarter, count]) => ({ quarter, count }));
}

export function sortResults(results) {
  return [...results].sort((a, b) => {
    const sDiff = (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99);
    if (sDiff !== 0) return sDiff;
    if (a.type !== b.type) return a.type === 'runtime' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function evaluatePackageDoc(name, doc, { scorer, cutoffMs = Date.now(), type = 'runtime', version = '' } = {}) {
  const scoredAt = new Date(cutoffMs).toISOString().slice(0, 10);
  const deprecated = isDeprecatedForDisplay(doc); // Display tag only — NEVER fed to model.
  const isScoped = name.startsWith('@');
  const feat = extractFeatures(doc, cutoffMs);

  const base = {
    name,
    version,
    type,
    deprecated,
    scoredAt,
    modelVersion: scorer.modelVersion,
    ...(isScoped ? { scopedLessTested: true, caveat: 'Scoped-package scores are less tested.' } : {}),
  };

  if (feat.status === 'no_release_before_cutoff') {
    return {
      result: {
        ...base,
        status: 'no_release_before_cutoff',
        riskLabel: riskLabelForStatus('no_release_before_cutoff'),
        lastRelease: null,
        warningSignals: [],
      },
      internalScore: null,
      features: null,
    };
  }

  if (feat.status === 'too_new') {
    const last = feat.past.length ? new Date(feat.past.at(-1).t).toISOString().slice(0, 10) : null;
    return {
      result: {
        ...base,
        status: 'too_new',
        riskLabel: riskLabelForStatus('too_new'),
        lastRelease: last,
        warningSignals: [],
      },
      internalScore: null,
      features: null,
    };
  }

  if (feat.status === 'already_quiet') {
    const last = feat.past.length ? new Date(feat.past.at(-1).t).toISOString().slice(0, 10) : null;
    const months = feat.past.length ? Math.round((cutoffMs - feat.past.at(-1).t) / (86400000 * 30.44)) : null;
    return {
      result: {
        ...base,
        status: 'already_quiet',
        riskLabel: riskLabelForStatus('already_quiet'),
        lastRelease: last,
        warningSignals: months ? [`No stable release for ${months} months`] : [],
      },
      internalScore: null,
      features: null,
    };
  }

  // Eligible package: score with single score(features) function (throws loudly on failure).
  const scored = await scorer.score(feat.features);
  const warningSignals = computeWarningSignals(feat.features, CONFIG.maxWarningSignals);

  return {
    result: {
      ...base,
      status: scored.status,
      riskLabel: riskLabelForStatus(scored.status),
      lastRelease: feat.lastReleaseDate,
      warningSignals,
      publishers24m: feat.features.publishers_24m,
    },
    internalScore: scored.score,
    features: feat.features,
  };
}

export async function scanSingleDependency(dep, { scorer, store, fetchPackumentImpl, cutoffMs = Date.now() }) {
  const scoredAt = new Date(cutoffMs).toISOString().slice(0, 10);
  const fetched = await getPackumentWithCache(dep.name, store, {
    nowMs: cutoffMs,
    fetchPackumentImpl,
  });

  if (!fetched.ok) {
    return {
      name: dep.name,
      version: dep.version,
      type: dep.type,
      status: 'unavailable',
      riskLabel: riskLabelForStatus('unavailable'),
      reason: fetched.reason,
      lastRelease: null,
      deprecated: false,
      warningSignals: [],
      scoredAt,
      modelVersion: scorer.modelVersion,
      ...(dep.name.startsWith('@') ? { scopedLessTested: true } : {}),
    };
  }

  const evaluated = await evaluatePackageDoc(dep.name, fetched.doc, {
    scorer,
    cutoffMs,
    type: dep.type,
    version: dep.version,
  });

  if (store) {
    await store.saveSnapshot({
      package: dep.name,
      date: scoredAt,
      features: evaluated.features,
      score: evaluated.internalScore,
      status: evaluated.result.status,
      model_version: scorer.modelVersion,
    });
  }

  return evaluated.result;
}

export async function runScanBatch(toFetch, skipped, {
  scorer,
  store,
  fetchPackumentImpl,
  concurrency = CONFIG.registryConcurrency,
  cutoffMs = Date.now(),
  onProgress,
}) {
  const scoredAt = new Date(cutoffMs).toISOString().slice(0, 10);
  const results = skipped.map(dep => ({
    name: dep.name,
    version: 'non-registry',
    type: dep.type,
    status: 'skipped',
    riskLabel: riskLabelForStatus('skipped'),
    reason: dep.reason,
    lastRelease: null,
    deprecated: false,
    warningSignals: [],
    scoredAt,
    modelVersion: scorer.modelVersion,
  }));

  let cursor = 0;
  let done = results.length;
  const total = toFetch.length + skipped.length;

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= toFetch.length) return;
      const dep = toFetch[i];
      const item = await scanSingleDependency(dep, { scorer, store, fetchPackumentImpl, cutoffMs });
      results.push(item);
      done++;
      if (onProgress) await onProgress({ done, total, results: sortResults(results) });
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, toFetch.length)) }, () => worker());
  await Promise.all(workers);

  return sortResults(results);
}
