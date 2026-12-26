import React from 'react';

// High-contrast, non-green palette for Lower risk (green is reserved for success messages).
// Lower risk = crisp white chip with slate border; Already quiet = solid grey filled chip.
const STYLES = {
  high: 'bg-rose-50 text-rose-900 border-rose-300',
  medium: 'bg-amber-50 text-amber-900 border-amber-300',
  low: 'bg-white text-slate-800 border-slate-300',
  already_quiet: 'bg-slate-200 text-slate-900 border-slate-400',
  too_new: 'bg-sky-50 text-sky-900 border-sky-300',
  no_release_before_cutoff: 'bg-sky-50 text-sky-900 border-sky-300',
  unavailable: 'bg-slate-100 text-slate-700 border-slate-300',
  skipped: 'bg-slate-100 text-slate-700 border-slate-300',
};

// Decorative text markers so risk is never communicated by colour alone.
// Marked aria-hidden so screen readers read only the clear text label.
const MARKERS = {
  high: '!',
  medium: '~',
  low: '○',
  already_quiet: '×',
  too_new: '·',
  no_release_before_cutoff: '·',
  unavailable: '?',
  skipped: '—',
};

const LABELS = {
  high: 'High risk',
  medium: 'Medium risk',
  low: 'Lower risk',
  already_quiet: 'Already quiet',
  too_new: 'Too new',
  no_release_before_cutoff: 'No stable release yet',
  unavailable: 'Unavailable',
  skipped: 'Skipped',
};

export default function StatusBadge({ status, label }) {
  const cls = STYLES[status] || STYLES.unavailable;
  const text = label || LABELS[status] || status;
  const marker = MARKERS[status] || '';
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium leading-5 ${cls}`}
    >
      {marker && (
        <span aria-hidden="true" className="font-mono text-[11px] font-semibold leading-none">
          {marker}
        </span>
      )}
      <span>{text}</span>
    </span>
  );
}
