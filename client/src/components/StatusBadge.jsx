import React from 'react';

const STYLES = {
  high: 'bg-rose-50 text-rose-800 border-rose-200',
  medium: 'bg-amber-50 text-amber-800 border-amber-200',
  low: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  already_quiet: 'bg-slate-200 text-slate-800 border-slate-300',
  too_new: 'bg-sky-50 text-sky-800 border-sky-200',
  no_release_before_cutoff: 'bg-sky-50 text-sky-800 border-sky-200',
  unavailable: 'bg-slate-100 text-slate-600 border-slate-200',
  skipped: 'bg-slate-100 text-slate-500 border-slate-200',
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
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {text}
    </span>
  );
}
