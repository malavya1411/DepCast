// Shared feature calculation module used by BOTH training data (ml/dataset.mjs)
// and the API scorer (M3), so both compute identical values.
//
// Strict no-leakage guarantee:
//   Every timestamp read inside extractFeatures(doc, cutoffMs) MUST satisfy t < cutoffMs.
//   Never reads current stars, maintainers, scorecard, deprecation flags, or time.modified.

export const DAY_MS = 86400000;
export const STABLE_SEMVER_RE = /^\d+\.\d+\.\d+(\+.*)?$/;

export function addMonthsUTC(timestampMs, months) {
  const d = new Date(timestampMs);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

// Extracts sorted stable releases from packument.time using time[version] only.
// Never uses time.modified or time.created.
export function getStableReleases(doc) {
  const timeMap = doc?.time ?? {};
  return Object.entries(timeMap)
    .filter(([v]) => STABLE_SEMVER_RE.test(v))
    .map(([v, when]) => ({ v, t: Date.parse(when) }))
    .filter(r => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);
}

// Computes status eligibility and features strictly from releases with t < cutoffMs.
export function extractFeatures(doc, cutoffMs) {
  const allStable = getStableReleases(doc);
  const past = allStable.filter(r => r.t < cutoffMs);

  if (!past.length) {
    return { status: 'no_release_before_cutoff', features: null, past: [] };
  }
  if (cutoffMs - past[0].t < 365 * DAY_MS) {
    return { status: 'too_new', features: null, past };
  }

  const since = months => {
    const start = addMonthsUTC(cutoffMs, -months);
    return past.filter(r => r.t >= start);
  };

  const recent24m = since(24);
  if (!recent24m.length) {
    return { status: 'already_quiet', features: null, past };
  }

  const recent12m = since(12);
  const gaps = past
    .slice(1)
    .map((r, i) => (r.t - past[i].t) / DAY_MS)
    .sort((a, b) => a - b);

  const publishers = new Set(
    recent24m.map(r => doc?.versions?.[r.v]?._npmUser?.name).filter(Boolean)
  );
  const latestVersion = past.at(-1).v;
  const latestMeta = doc?.versions?.[latestVersion] ?? {};

  const features = {
    age_days: Math.round((cutoffMs - past[0].t) / DAY_MS),
    days_since_release: Math.round((cutoffMs - past.at(-1).t) / DAY_MS),
    releases_12m: recent12m.length,
    releases_24m: recent24m.length,
    total_releases: past.length,
    median_gap_days: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0),
    publishers_24m: publishers.size,
    dependency_count: Object.keys(latestMeta.dependencies ?? {}).length,
  };

  return {
    status: 'eligible',
    features,
    past,
    latestVersion,
    latestPublisher: latestMeta?._npmUser?.name ?? null,
    lastReleaseDate: new Date(past.at(-1).t).toISOString().slice(0, 10),
  };
}

// Binary training label using strictly [cutoffMs, cutoffMs + 24 months).
// Returns 1 if no stable release in the next 24 months ("went quiet"), 0 otherwise.
export function computeWentQuietLabel(doc, cutoffMs) {
  const end = addMonthsUTC(cutoffMs, 24);
  const future = getStableReleases(doc).filter(r => r.t >= cutoffMs && r.t < end);
  return future.length ? 0 : 1;
}

// Helper for leakage tests: asserts that every release timestamp used to build
// features is strictly earlier than cutoffMs.
export function assertNoLeakage(doc, cutoffMs, featureReleases) {
  for (const r of featureReleases) {
    if (r.t >= cutoffMs) {
      throw new Error(
        `Data leakage detected: release ${r.v} at ${new Date(r.t).toISOString()} is on or after cutoff ${new Date(cutoffMs).toISOString()}`
      );
    }
  }
  return true;
}
