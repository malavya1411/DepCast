import React from 'react';

/**
 * Purely decorative architectural grid background.
 * Marked aria-hidden and pointer-events-none so it never affects
 * accessibility, keyboard focus, text contrast, or mobile layouts.
 */
export default function BackgroundDecor() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Subtle architectural grid fading softly toward the edges */}
      <div className="dc-bg-grid absolute inset-0" />

      {/* Very faint top slate wash (no heavy gradient) */}
      <div
        className="absolute inset-x-0 top-0 h-[420px]"
        style={{
          background:
            'radial-gradient(60% 55% at 50% 0%, rgba(15, 23, 42, 0.045) 0%, rgba(15, 23, 42, 0) 75%)',
        }}
      />
    </div>
  );
}
