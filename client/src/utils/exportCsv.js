// Formula-injection-safe CSV export helper (RFC 4180 + leading formula neutralization).
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildScanCsv(results = []) {
  const headers = [
    'package',
    'declared_version',
    'type',
    'status',
    'risk_label',
    'deprecated',
    'scoped_less_tested',
    'last_release',
    'warning_signals',
    'scored_at',
    'model_version',
  ];

  const rows = results.map(r => [
    r.name,
    r.version,
    r.type,
    r.status,
    r.riskLabel,
    r.deprecated ? 'yes' : 'no',
    r.scopedLessTested ? 'yes' : 'no',
    r.lastRelease || '',
    (r.warningSignals || []).join(' | '),
    r.scoredAt || '',
    r.modelVersion || '',
  ]);

  return [headers, ...rows]
    .map(row => row.map(sanitizeCsvCell).join(','))
    .join('\r\n') + '\r\n';
}

export function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
