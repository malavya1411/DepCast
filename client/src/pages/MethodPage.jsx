import React from 'react';
import report from '../data/method-report.json';

export default function MethodPage() {
  const allTest = report.slices.all_test_2024;
  const ge13k = report.slices.downloads_ge_13000;
  const absent = report.slices.absent_from_training;
  const scoped = report.slices.scoped_eval_2024;
  const ci = report.bootstrapVsDaysSinceRelease.model_no_downloads;

  const sliceRows = [
    { label: 'All 2024 test rows', data: allTest, note: 'Primary held-out evaluation' },
    { label: '13,000+ downloads (90d)', data: ge13k, note: 'More widely used subset' },
    { label: 'Absent from training (2020–2021)', data: absent, note: 'Unseen packages only' },
    { label: 'Scoped packages (eval-only)', data: scoped, note: 'Inconclusive (n=60)' },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <section className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Method &amp; accuracy</h1>
        <p className="text-sm text-slate-600">
          Metrics below are loaded directly from the committed evaluation report{' '}
          <code className="font-mono text-xs">client/src/data/method-report.json</code>.
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3 text-sm text-slate-700">
        <h2 className="text-lg font-semibold text-slate-900">What the score means (and does not mean)</h2>
        <p>
          DepCast estimates the risk that an npm package that is at least 1 year old and published a stable release
          in the last 24 months will publish <strong>no stable release in the next 24 months</strong>.
        </p>
        <p>
          It does <strong>not</strong> prove a package is abandoned: small, finished utilities can legitimately go quiet.
          Risk bands are labelled <em>High risk</em>, <em>Medium risk</em>, and <em>Lower risk</em> (never &ldquo;safe&rdquo;),
          and no raw percentages are shown to users.
        </p>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3 text-sm text-slate-700">
        <h2 className="text-lg font-semibold text-slate-900">Dataset &amp; splits</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li><strong>Name list:</strong> <code className="font-mono text-xs">{report.dataset.nameList}</code> (seed {report.dataset.seed})</li>
          <li><strong>Dataset size:</strong> {report.dataset.totalRows.toLocaleString()} rows across {report.dataset.totalUniquePackages.toLocaleString()} unique eligible unscoped packages (went-quiet rate {report.dataset.overallPositiveRate})</li>
          <li><strong>Training filter:</strong> at least {report.dataset.minDownloads90d.toLocaleString()} downloads in the 90 days before each cutoff. Note: this floor is <strong>not</strong> checked in live scans.</li>
          <li><strong>Train:</strong> {report.splits.train.join(', ')} ({report.splits.trainRows.toLocaleString()} rows)</li>
          <li><strong>Tune / early-stop / thresholds:</strong> {report.splits.valid} ({report.splits.validRows.toLocaleString()} rows)</li>
          <li><strong>Held-out test (evaluated once):</strong> {report.splits.test} ({report.splits.testRows.toLocaleString()} rows)</li>
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Held-out 2024 test results</h2>
          <p className="mt-1 text-xs text-slate-600">
            Shipped model: <code className="font-mono">{report.shippedModel}</code> ({report.shippedModelVersion}).
            Locked 2022 winner was <code className="font-mono">{report.lockedWinnerOn2022}</code>. {report.shippedReason}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Slice</th>
                <th className="px-3 py-2">Rows</th>
                <th className="px-3 py-2">Base</th>
                <th className="px-3 py-2">Rule: quiet 12m<br />PR-AUC / P@10%</th>
                <th className="px-3 py-2">Rule: days since<br />PR-AUC / P@10%</th>
                <th className="px-3 py-2">Shipped model<br />PR-AUC / P@10%</th>
                <th className="px-3 py-2">Model w/ downloads<br />PR-AUC / P@10%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sliceRows.map(({ label, data, note }) => (
                <tr key={label}>
                  <td className="px-3 py-2.5 font-medium text-slate-900">
                    <div>{label}</div>
                    <div className="text-[11px] font-normal text-slate-500">{note}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono">{data.rows}</td>
                  <td className="px-3 py-2.5 font-mono">{data.base_rate}</td>
                  <td className="px-3 py-2.5 font-mono">{data.rule_quiet_12m.pr_auc} / {data.rule_quiet_12m.precision_at_10}</td>
                  <td className="px-3 py-2.5 font-mono">{data.rule_days_since_release.pr_auc} / {data.rule_days_since_release.precision_at_10}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">{data.model_no_downloads.pr_auc} / {data.model_no_downloads.precision_at_10}</td>
                  <td className="px-3 py-2.5 font-mono">{data.model_with_downloads.pr_auc} / {data.model_with_downloads.precision_at_10}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
          <strong>Scoped-package evaluation (n=60): Inconclusive.</strong> Because 10% of 60 packages is only 6 packages,
          confidence intervals are wide. Scoped packages carry a &ldquo;Less tested&rdquo; badge across the app.
        </p>

        <div className="text-xs text-slate-600">
          <strong>Bootstrap 95% CI ({report.shippedModel} − days since release, {ci.n_boot.toLocaleString()} package-cluster resamples on 2024):</strong>{' '}
          PR-AUC diff mean <code className="font-mono">+{ci.pr_auc_diff.mean}</code> ([+{ci.pr_auc_diff.ci95_low}, +{ci.pr_auc_diff.ci95_high}]);{' '}
          precision@10% diff mean <code className="font-mono">+{ci.precision_at_10_diff.mean}</code> ([+{ci.precision_at_10_diff.ci95_low}, +{ci.precision_at_10_diff.ci95_high}]).
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3 text-sm">
        <h2 className="text-lg font-semibold text-slate-900">2024 risk band distribution (thresholds set on 2022)</h2>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Band</th>
                <th className="px-3 py-2">Rows</th>
                <th className="px-3 py-2">Share</th>
                <th className="px-3 py-2">Went quiet</th>
                <th className="px-3 py-2">Went-quiet rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.bandDistribution2024NoDownloads.map(b => (
                <tr key={b.band}>
                  <td className="px-3 py-2 font-medium">{b.band}</td>
                  <td className="px-3 py-2 font-mono">{b.rows}</td>
                  <td className="px-3 py-2 font-mono">{b.sharePct}%</td>
                  <td className="px-3 py-2 font-mono">{b.wentQuiet}</td>
                  <td className="px-3 py-2 font-mono">{b.wentQuietRate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-600">
          These are observed group rates from the held-out 2024 random unscoped npm sample (n={report.splits.testRows.toLocaleString()},
          at least {report.dataset.minDownloads90d.toLocaleString()} downloads in the preceding 90 days) — not probabilities for any individual package.
        </p>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <strong>Lower risk packages with 2+ warning signals:</strong>{' '}
          2022: <code className="font-mono">{report.lowerRiskWith2PlusSignals['2022'].rows} / {report.lowerRiskWith2PlusSignals['2022'].bandTotal.toLocaleString()}</code>{' '}
          ({report.lowerRiskWith2PlusSignals['2022'].shareOfBandPct}%, went-quiet rate{' '}
          <code className="font-mono">{report.lowerRiskWith2PlusSignals['2022'].wentQuietRate}</code>) ·{' '}
          2024: <code className="font-mono">{report.lowerRiskWith2PlusSignals['2024'].rows} / {report.lowerRiskWith2PlusSignals['2024'].bandTotal.toLocaleString()}</code>{' '}
          ({report.lowerRiskWith2PlusSignals['2024'].shareOfBandPct}%, went-quiet rate{' '}
          <code className="font-mono">{report.lowerRiskWith2PlusSignals['2024'].wentQuietRate}</code>).
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 space-y-3 text-sm text-slate-700">
        <h2 className="text-lg font-semibold text-slate-900">Known limitations</h2>
        <ul className="list-disc space-y-1.5 pl-5">
          {report.dataset.knownLimitations.map(item => (
            <li key={item}>{item}</li>
          ))}
          <li>The 1,000-download training floor is not enforced during live scans.</li>
          <li>No downloads chart is shown in v1 due to api.npmjs.org rate limits and historical gaps.</li>
          <li>Warning signals are fixed rule-based checks validated on 2020–2022 data, not model explanations.</li>
        </ul>
      </section>
    </div>
  );
}
