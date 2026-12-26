import React from 'react';

const TONES = {
  neutral: 'border-dc-border border-l-dc-action bg-white text-dc-ink',
  info: 'border-sky-300 border-l-sky-800 bg-sky-50 text-sky-950',
  warning: 'border-amber-300 border-l-amber-800 bg-amber-50 text-amber-950',
  error: 'border-rose-300 border-l-rose-800 bg-rose-50 text-rose-950',
  // Reserved for positive confirmation messages (e.g., "Project saved").
  success: 'border-emerald-300 border-l-emerald-800 bg-emerald-50 text-emerald-950',
};

export default function Notice({
  tone = 'neutral',
  role,
  title,
  className = '',
  children,
}) {
  const cls = TONES[tone] || TONES.neutral;
  const computedRole = role ?? (tone === 'error' ? 'alert' : tone === 'info' || tone === 'success' ? 'status' : undefined);

  return (
    <div
      role={computedRole}
      className={`rounded-md border border-l-4 px-3.5 py-2.5 text-xs leading-relaxed sm:text-sm ${cls} ${className}`}
    >
      {title && <strong className="mr-1 font-semibold">{title}</strong>}
      {children}
    </div>
  );
}
