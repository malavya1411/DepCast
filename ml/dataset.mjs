// Turns raw/*.json into dataset.csv: one row per (package, cutoff date)
import { readFile, readdir, writeFile } from 'node:fs/promises';

const CUTOFFS = ['2020-01-01', '2021-01-01', '2022-01-01', '2024-01-01'];
const DAY = 86400000;
const addMonths = (t, m) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + m); return d.getTime(); };
const rows = [];

for (const file of await readdir('raw')) {
  const doc = JSON.parse(await readFile(`raw/${file}`, 'utf8'));
  // Stable releases only: versions with "-" are pre-releases
  const releases = Object.entries(doc.time ?? {})
    .filter(([v]) => /^\d+\.\d+\.\d+(\+.*)?$/.test(v))
    .map(([v, when]) => ({ v, t: Date.parse(when) }))
    .sort((a, b) => a.t - b.t);

  for (const cutoff of CUTOFFS) {
    const T = Date.parse(cutoff);
    const past = releases.filter(r => r.t < T); // features see ONLY the past
    if (!past.length || T - past[0].t < 365 * DAY) continue; // too young
    const since = m => past.filter(r => r.t >= addMonths(T, -m));
    if (!since(24).length) continue; // already quiet: nothing to forecast

    const gaps = past.slice(1).map((r, i) => (r.t - past[i].t) / DAY).sort((a, b) => a - b);
    const publishers = new Set(since(24).map(r => doc.versions?.[r.v]?._npmUser?.name).filter(Boolean));
    const latest = doc.versions?.[past.at(-1).v] ?? {};
    const future = releases.filter(r => r.t >= T && r.t < addMonths(T, 24));

    rows.push({
      package: doc.name,
      cutoff,
      age_days: Math.round((T - past[0].t) / DAY),
      days_since_release: Math.round((T - past.at(-1).t) / DAY),
      releases_12m: since(12).length,
      releases_24m: since(24).length,
      total_releases: past.length,
      median_gap_days: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0),
      publishers_24m: publishers.size,
      dependency_count: Object.keys(latest.dependencies ?? {}).length,
      abandoned: future.length ? 0 : 1,
    });
  }
}

const cols = Object.keys(rows[0] ?? {});
await writeFile('dataset.csv', [cols.join(','), ...rows.map(r => cols.map(c => r[c]).join(','))].join('\n'));
console.log(`${rows.length} rows, ${rows.filter(r => r.abandoned).length} abandoned`);
