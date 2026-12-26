import React from 'react';

export default function PageHeader({ title, meta, actions, className = '' }) {
  return (
    <div className={`flex flex-col gap-3 border-b border-dc-border pb-4 sm:flex-row sm:items-end sm:justify-between ${className}`}>
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-dc-ink sm:text-[26px]">
          {title}
        </h1>
        {meta && (
          <div className="text-sm text-dc-ink-muted">
            {meta}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
