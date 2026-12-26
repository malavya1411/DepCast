export const SAMPLE_PACKAGE_JSON = {
  name: 'depcast-sample-app',
  version: '1.0.0',
  dependencies: {
    express: '^4.21.0',
    lodash: '^4.17.21',
    '@babel/core': '^7.24.0',
    request: '^2.88.2',
    'local-helper': 'file:../local-helper',
    'custom-fork': 'git+https://github.com/example/custom-fork.git',
  },
  devDependencies: {
    moment: '^2.30.1',
    chalk: '^5.3.0',
  },
};

export const NOT_SCORED_STATUSES = new Set([
  'too_new',
  'no_release_before_cutoff',
  'unavailable',
  'skipped',
]);

export function summarizeResults(results = []) {
  const counts = {
    high: 0,
    medium: 0,
    low: 0,
    already_quiet: 0,
    not_scored: 0,
  };
  for (const r of results) {
    if (r.status === 'high') counts.high++;
    else if (r.status === 'medium') counts.medium++;
    else if (r.status === 'low') counts.low++;
    else if (r.status === 'already_quiet') counts.already_quiet++;
    else counts.not_scored++;
  }
  return counts;
}

export const DEFAULT_SORT_ORDER = {
  high: 0,
  medium: 1,
  already_quiet: 2,
  low: 3,
  too_new: 4,
  no_release_before_cutoff: 4,
  unavailable: 4,
  skipped: 4,
};

export function sortScanResults(results = []) {
  return [...results].sort((a, b) => {
    const rankA = DEFAULT_SORT_ORDER[a.status] ?? 4;
    const rankB = DEFAULT_SORT_ORDER[b.status] ?? 4;
    if (rankA !== rankB) return rankA - rankB;
    if (a.type !== b.type) return a.type === 'runtime' ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
}

export function filterResults(results = [], { status = 'all', type = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  const filtered = results.filter(r => {
    if (status === 'not_scored') {
      if (!NOT_SCORED_STATUSES.has(r.status)) return false;
    } else if (status !== 'all' && r.status !== status) {
      return false;
    }
    if (type !== 'all' && r.type !== type) return false;
    if (q && !r.name.toLowerCase().includes(q)) return false;
    return true;
  });
  return sortScanResults(filtered);
}

export const LOWER_RISK_MANY_SIGNALS_NOTE =
  'Lower risk by the model, but it has several warning signals. In past tests, about 2 in 3 such packages went quiet.';

export function hasLowerRiskManySignals(item) {
  return item?.status === 'low' && (item?.warningSignals?.length ?? 0) >= 2;
}

export function packageDetailPath(name) {
  return `/package/${encodeURIComponent(name)}`;
}

// Progressive polling backoff so even a slow 200-dep scan + refreshes stays
// well under the 60 requests / 15 min / IP limit on GET /api/scan/:id.
export function nextScanPollInterval(state, pollCount = 0) {
  if (state !== 'running') return false;
  if (pollCount < 10) return 3000;
  if (pollCount < 20) return 6000;
  if (pollCount < 30) return 12000;
  return 20000;
}

export function formatProjectChange(change) {
  if (change.changeType === 'status_change') {
    if (change.oldStatus === 'unavailable' && change.newStatus !== 'unavailable') {
      return `Now checked: ${change.newValue}`;
    }
    return `Status: ${change.oldValue} → ${change.newValue}`;
  }
  if (change.changeType === 'new_stable_release') {
    return `New stable release: ${change.oldValue} → ${change.newValue}`;
  }
  if (change.changeType === 'new_deprecation') {
    return 'Newly marked deprecated on npm';
  }
  return '';
}
