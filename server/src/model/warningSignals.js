// Rule-based warning signals checked empirically on eligible 2020-2022 rows (n=7,390, base rate=47.16%).
// Labelled "warning signals" — NOT reasons why the ML model made its decision.
//
// Dropped rules:
//   - age_days >= 1460        (lift -0.0224)
//   - dependency_count === 0  (lift +0.0893)
//   - median_gap_days >= 120  (lift +0.1417)
//   - releases_12m === 0      (redundant with days_since_release >= 365)
//   - days_since_release 180-364 (53.58% went-quiet vs 47.16% base; +0.0642)
//   - publishers_24m === 1    (dropped; kept as a neutral fact on package detail)

export function computeWarningSignals(features, maxSignals = 3) {
  if (!features) return [];
  const signals = [];
  const months = Math.max(1, Math.round(features.days_since_release / 30.44));

  // Ordered by empirical went-quiet rate/lift on 2020-2022:
  // 1. days_since_release >= 365 (78.27% went-quiet vs 32.00% otherwise, +0.4628 lift)
  if (features.days_since_release >= 365) {
    signals.push(`No stable release for ${months} months`);
  }

  // 2. releases_24m <= 2 (71.78% went-quiet vs 37.40% otherwise, +0.3439 lift)
  if (features.releases_24m <= 2) {
    const noun = features.releases_24m === 1 ? 'release' : 'releases';
    signals.push(`Only ${features.releases_24m} stable ${noun} in the last 24 months`);
  }

  // 3. total_releases <= 5 (72.54% went-quiet vs 42.30% otherwise, +0.3023 lift)
  if (features.total_releases <= 5) {
    signals.push(`Few stable releases overall (${features.total_releases})`);
  }

  // 4. Slowing pace: releases_12m < prior 12m (55.84% went-quiet vs 32.27% otherwise, +0.2357 lift)
  const prior12m = features.releases_24m - features.releases_12m;
  if (features.releases_12m < prior12m) {
    signals.push('Release pace slowed compared with the prior 12 months');
  }

  return signals.slice(0, maxSignals);
}
