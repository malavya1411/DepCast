import React from 'react';
import Notice from '../components/Notice.jsx';
import PageHeader from '../components/PageHeader.jsx';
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
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Method & accuracy"
        meta={
          <>
            Metrics below are loaded directly from{' '}
            <code className="rounded bg-dc-subtle px-1.5 py-0.5 font-mono text-xs text-dc-ink">
              client/src/data/method-report.json
            </code>
            .
          </>
        }
      />

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 text-sm leading-relaxed text-dc-ink-secondary sm:p-5">
        <h2 className="text-base font-semibold text-dc-ink">What the score means (and does not mean)</h2>
        <p>
          DepCast estimates the risk that an npm package that is at least 1 year old and published a stable release
          in the last 24 months will publish <strong className="font-semibold text-dc-ink">no stable release in the next 24 months</strong>.
        </p>
        <p>
          It does <strong className="font-semibold text-dc-ink">not</strong> prove a package is abandoned: small, finished utilities can legitimately go quiet.
          Risk bands are labelled <em>High risk</em>, <em>Medium risk</em>, and <em>Lower risk</em> (never &ldquo;safe&rdquo;),
          and no raw percentages are shown to users.
        </p>
      </section>

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 text-sm leading-relaxed text-dc-ink-secondary sm:p-5">
        <h2 className="text-base font-semibold text-dc-ink">Dataset &amp; splits</h2>
        <ul className="list-disc space-y-1.5 pl-5 tabular-nums">
          <li>
            <strong className="font-semibold text-dc-ink">Name list:</strong>{' '}
            <code className="rounded bg-dc-subtle px-1 py-0.5 font-mono text-xs text-dc-ink">{report.dataset.nameList}</code>{' '}
            (seed {report.dataset.seed})
          </li>
          <li>
            <strong className="font-semibold text-dc-ink">Dataset size:</strong>{' '}
            {report.dataset.totalRows.toLocaleString()} rows across {report.dataset.totalUniquePackages.toLocaleString()} unique eligible unscoped packages
            (went-quiet rate {report.dataset.overallPositiveRate})
          </li>
          <li>
            <strong className="font-semibold text-dc-ink">Training filter:</strong>{' '}
            at least {report.dataset.minDownloads90d.toLocaleString()} downloads in the 90 days before each cutoff. Note: this floor is{' '}
            <strong className="font-semibold text-dc-ink">not</strong> checked in live scans.
          </li>
          <li>
            <strong className="font-semibold text-dc-ink">Train:</strong>{' '}
            {report.splits.train.join(', ')} ({report.splits.trainRows.toLocaleString()} rows)
          </li>
          <li>
            <strong className="font-semibold text-dc-ink">Tune / early-stop / thresholds:</strong>{' '}
            {report.splits.valid} ({report.splits.validRows.toLocaleString()} rows)
          </li>
          <li>
            <strong className="font-semibold text-dc-ink">Held-out test (evaluated once):</strong>{' '}
            {report.splits.test} ({report.splits.testRows.toLocaleString()} rows)
          </li>
        </ul>
      </section>

      <section className="space-y-4 overflow-hidden rounded-lg border border-dc-border bg-white p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-dc-ink">Held-out 2024 test results</h2>
          <p className="mt-1 text-xs leading-relaxed text-dc-ink-muted">
            Shipped model:{' '}
            <code className="rounded bg-dc-subtle px-1 py-0.5 font-mono text-dc-ink">{report.shippedModel}</code>{' '}
            ({report.shippedModelVersion}). Locked 2022 winner was{' '}
            <code className="rounded bg-dc-subtle px-1 py-0.5 font-mono text-dc-ink">{report.lockedWinnerOn2022}</code>.{' '}
            {report.shippedReason}
          </p>
        </div>

        <div className="overflow-x-auto rounded-md border border-dc-border">
          <table className="min-w-full divide-y divide-dc-border text-left text-xs sm:text-sm">
            <thead className="bg-dc-subtle text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
              <tr>
                <th scope="col" className="px-3 py-2.5">Slice</th>
                <th scope="col" className="px-3 py-2.5">Rows</th>
                <th scope="col" className="px-3 py-2.5">Base</th>
                <th scope="col" className="px-3 py-2.5">Rule: quiet 12m<br />PR-AUC / P@10%</th>
                <th scope="col" className="px-3 py-2.5">Rule: days since<br />PR-AUC / P@10%</th>
                <th scope="col" className="px-3 py-2.5">Shipped model<br />PR-AUC / P@10%</th>
                <th scope="col" className="px-3 py-2.5">Model w/ downloads<br />PR-AUC / P@10%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dc-border/70 tabular-nums">
              {sliceRows.map(({ label, data, note }) => (
                <tr key={label} className="hover:bg-dc-subtle/40">
                  <td className="px-3 py-2.5 font-medium text-dc-ink">
                    <div>{label}</div>
                    <div className="text-[11px] font-normal text-dc-ink-muted">{note}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">{data.rows}</td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">{data.base_rate}</td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">
                    {data.rule_quiet_12m.pr_auc} / {data.rule_quiet_12m.precision_at_10}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">
                    {data.rule_days_since_release.pr_auc} / {data.rule_days_since_release.precision_at_10}
                  </td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-dc-ink">
                    {data.model_no_downloads.pr_auc} / {data.model_no_downloads.precision_at_10}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">
                    {data.model_with_downloads.pr_auc} / {data.model_with_downloads.precision_at_10}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Notice tone="info" title="Scoped-package evaluation (n=60): Inconclusive.">
          Because 10% of 60 packages is only 6 packages, confidence intervals are wide. Scoped packages carry a
          &ldquo;Less tested&rdquo; badge across the app.
        </Notice>

        <p className="text-xs leading-relaxed text-dc-ink-muted tabular-nums">
          <strong className="font-semibold text-dc-ink">
            Bootstrap 95% CI ({report.shippedModel} − days since release, {ci.n_boot.toLocaleString()} package-cluster resamples on 2024):
          </strong>{' '}
          PR-AUC diff mean <code className="font-mono text-dc-ink">+{ci.pr_auc_diff.mean}</code> ([+{ci.pr_auc_diff.ci95_low}, +{ci.pr_auc_diff.ci95_high}]);{' '}
          precision@10% diff mean <code className="font-mono text-dc-ink">+{ci.precision_at_10_diff.mean}</code> ([+{ci.precision_at_10_diff.ci95_low}, +{ci.precision_at_10_diff.ci95_high}]).
        </p>
      </section>

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 text-sm sm:p-5">
        <h2 className="text-base font-semibold text-dc-ink">2024 risk band distribution (thresholds set on 2022)</h2>
        <div className="overflow-x-auto rounded-md border border-dc-border">
          <table className="min-w-full divide-y divide-dc-border text-left text-sm">
            <thead className="bg-dc-subtle text-xs font-semibold uppercase tracking-wide text-dc-ink-secondary">
              <tr>
                <th scope="col" className="px-3 py-2.5">Band</th>
                <th scope="col" className="px-3 py-2.5">Rows</th>
                <th scope="col" className="px-3 py-2.5">Share</th>
                <th scope="col" className="px-3 py-2.5">Went quiet</th>
                <th scope="col" className="px-3 py-2.5">Went-quiet rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dc-border/70 tabular-nums">
              {report.bandDistribution2024NoDownloads.map(b => (
                <tr key={b.band} className="hover:bg-dc-subtle/40">
                  <td className="px-3 py-2.5 font-medium text-dc-ink">{b.band}</td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">{b.rows}</td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">{b.sharePct}%</td>
                  <td className="px-3 py-2.5 font-mono text-dc-ink-secondary">{b.wentQuiet}</td>
                  <td className="px-3 py-2.5 font-mono font-medium text-dc-ink">{b.wentQuietRate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs leading-relaxed text-dc-ink-muted tabular-nums">
          These are observed group rates from the held-out 2024 random unscoped npm sample (n={report.splits.testRows.toLocaleString()},
          at least {report.dataset.minDownloads90d.toLocaleString()} downloads in the preceding 90 days) — not probabilities for any individual package.
        </p>
        <Notice tone="warning" title="Lower risk packages with 2+ warning signals:" className="tabular-nums">
          2022:{' '}
          <code className="font-mono font-medium">
            {report.lowerRiskWith2PlusSignals['2022'].rows} / {report.lowerRiskWith2PlusSignals['2022'].bandTotal.toLocaleString()}
          </code>{' '}
          ({report.lowerRiskWith2PlusSignals['2022'].shareOfBandPct}%, went-quiet rate{' '}
          <code className="font-mono font-medium">{report.lowerRiskWith2PlusSignals['2022'].wentQuietRate}</code>) ·{' '}
          2024:{' '}
          <code className="font-mono font-medium">
            {report.lowerRiskWith2PlusSignals['2024'].rows} / {report.lowerRiskWith2PlusSignals['2024'].bandTotal.toLocaleString()}
          </code>{' '}
          ({report.lowerRiskWith2PlusSignals['2024'].shareOfBandPct}%, went-quiet rate{' '}
          <code className="font-mono font-medium">{report.lowerRiskWith2PlusSignals['2024'].wentQuietRate}</code>).
        </Notice>
      </section>

      <section className="space-y-3 rounded-lg border border-dc-border bg-white p-4 text-sm leading-relaxed text-dc-ink-secondary sm:p-5">
        <h2 className="text-base font-semibold text-dc-ink">Known limitations</h2>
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
