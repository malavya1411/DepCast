import React from 'react';

const VARIANTS = {
  primary:
    'bg-dc-action text-white border border-dc-action hover:bg-dc-action-hover disabled:opacity-60',
  secondary:
    'bg-white text-dc-ink border border-dc-border-strong hover:border-dc-action hover:bg-dc-subtle disabled:opacity-50',
  ghost:
    'bg-transparent text-dc-ink-secondary border border-transparent hover:bg-dc-subtle hover:text-dc-ink disabled:opacity-50',
  danger:
    'bg-rose-800 text-white border border-rose-800 hover:bg-rose-900 disabled:opacity-60',
};

const SIZES = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm min-h-[40px]',
  lg: 'px-5 py-2.5 text-sm min-h-[44px]',
};

export default function Button({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const variantCls = VARIANTS[variant] || VARIANTS.secondary;
  const sizeCls = SIZES[size] || SIZES.md;
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dc-focus focus-visible:ring-offset-2 disabled:cursor-not-allowed ${variantCls} ${sizeCls} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
