// Rule-based warning signals checked empirically on eligible 2020-2022 rows (n=7,390, base rate=47.16%).
// Labelled "warning signals" — NOT reasons why the ML model made its decision.
//
// Dropped rules (weak/negative lift on 2020-2022):
//   - age_days >= 1460        (lift -0.0224)
//   - dependency_count === 0  (lift +0.0893)
//   - median_gap_days >= 120  (lift +0.1417)
//   - releases_12m === 0      (redundant with days_since_release >= 365)

export function computeWarningSignals(features, maxSignals = 3) {
  if (!features) return [];
  const signals = [];
  const months = Math.max(1, Math.round(features.days_since_release / 30.44));

  // Ordered by empirical went-quiet lift on 2020-2022:
  // 1. days_since_release >= 365 (+0.4628 lift) or >= 180 (+0.4650 lift)
  if (features.days_since_release >= 365) {
    signals.push(`No stable release for ${months} months`);
  } else if (features.days_since_release >= 180) {
    signals.push(`No stable release for ${months} months`);
  }

  // 2. releases_24m <= 2 (+0.3439 lift)
  if (features.releases_24m <= 2) {
    const noun = features.releases_24m === 1 ? 'release' : 'releases';
    signals.push(`Only ${features.releases_24m} stable ${noun} in the last 24 months`);
  }

  // 3. total_releases <= 5 (+0.3023 lift)
  if (features.total_releases <= 5) {
    signals.push(`Few stable releases overall (${features.total_releases})`);
  }

  // 4. Slowing pace: releases_12m < prior 12m (+0.2357 lift)
  const prior12m = features.releases_24m - features.releases_12m;
  if (features.releases_12m < prior12m) {
    signals.push('Release pace slowed compared with the prior 12 months');
  }

  // 5. publishers_24m === 1 (+0.2350 lift)
  if (features.publishers_24m === 1) {
    signals.push('Single publisher in the last 24 months');
  }

  return signals.slice(0, maxSignals);
}
