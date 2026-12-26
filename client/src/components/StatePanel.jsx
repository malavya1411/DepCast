import React from 'react';

const TONE_BORDERS = {
  neutral: 'border-dc-border bg-white',
  info: 'border-sky-300 bg-sky-50',
  error: 'border-rose-300 bg-white',
};

export default function StatePanel({
  eyebrow,
  title,
  message,
  tone = 'neutral',
  role,
  actions,
  className = '',
  children,
}) {
  const boxCls = TONE_BORDERS[tone] || TONE_BORDERS.neutral;
  return (
    <div
      role={role}
      className={`mx-auto max-w-xl rounded-lg border p-6 text-center sm:p-8 ${boxCls} ${className}`}
    >
      {eyebrow && (
        <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-wide text-dc-ink-muted">
          {eyebrow}
        </p>
      )}
      <h1 className="text-xl font-semibold tracking-tight text-dc-ink">
        {title}
      </h1>
      {message && (
        <p className="mt-2 text-sm leading-relaxed text-dc-ink-secondary">
          {message}
        </p>
      )}
      {children}
      {actions && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {actions}
        </div>
      )}
    </div>
  );
}
