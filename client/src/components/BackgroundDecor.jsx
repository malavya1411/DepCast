import React from 'react';

/**
 * Purely decorative background motifs for wide desktop screens.
 * Marked aria-hidden and pointer-events-none so they never affect
 * accessibility, keyboard focus, text contrast, or mobile layouts.
 */
export default function BackgroundDecor({ variant = 'default' }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Subtle architectural dot grid fading softly toward the edges */}
      <div className="dc-bg-grid absolute inset-0" />

      {/* Top hairline radial wash (very faint slate tint, no heavy gradient) */}
      <div
        className="absolute inset-x-0 top-0 h-[420px]"
        style={{
          background:
            'radial-gradient(60% 55% at 50% 0%, rgba(15, 23, 42, 0.045) 0%, rgba(15, 23, 42, 0) 75%)',
        }}
      />

      {variant === 'home' && (
        <>
          {/* Left margin: subtle dependency-graph node tree */}
          <div className="absolute left-6 top-28 hidden w-52 opacity-[0.42] xl:block 2xl:left-16">
            <div className="rounded-lg border border-slate-300/80 bg-white/75 p-3 font-mono text-[11px] text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.03)] backdrop-blur-[1px]">
              <div className="mb-2 flex items-center justify-between border-b border-slate-200/80 pb-1.5 text-[10px] uppercase tracking-wider text-slate-500">
                <span>dependency graph</span>
                <span>direct</span>
              </div>
              <svg
                viewBox="0 0 180 112"
                className="w-full"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Root node */}
                <circle cx="14" cy="18" r="5" fill="#0F172A" />
                <text x="27" y="21" fill="#334155" fontSize="10" fontFamily="ui-monospace, monospace">
                  package.json
                </text>

                {/* Orthogonal connector lines */}
                <path
                  d="M14 23V96 M14 44H34 M14 70H34 M14 96H34"
                  stroke="#94A3B8"
                  strokeWidth="1.25"
                />

                {/* Child 1 */}
                <circle cx="38" cy="44" r="3.5" fill="#FFFFFF" stroke="#475569" strokeWidth="1.5" />
                <rect x="48" y="38" width="76" height="12" rx="2" fill="#E2E8F0" />
                <rect x="132" y="39" width="28" height="10" rx="2" fill="#F1F5F9" stroke="#CBD5E1" strokeWidth="0.75" />

                {/* Child 2 */}
                <circle cx="38" cy="70" r="3.5" fill="#FFFBEB" stroke="#92400E" strokeWidth="1.5" />
                <rect x="48" y="64" width="60" height="12" rx="2" fill="#E2E8F0" />
                <rect x="132" y="65" width="28" height="10" rx="2" fill="#FFFBEB" stroke="#FCD34D" strokeWidth="0.75" />

                {/* Child 3 */}
                <circle cx="38" cy="96" r="3.5" fill="#FFF1F2" stroke="#9F1239" strokeWidth="1.5" />
                <rect x="48" y="90" width="84" height="12" rx="2" fill="#E2E8F0" />
                <rect x="138" y="91" width="22" height="10" rx="2" fill="#FFF1F2" stroke="#FDA4AF" strokeWidth="0.75" />
              </svg>
            </div>

            {/* Secondary faint metadata chip beneath */}
            <div className="mt-4 ml-6 inline-flex items-center gap-2 rounded-md border border-slate-300/70 bg-white/70 px-2.5 py-1.5 font-mono text-[10px] text-slate-600">
              <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
              <span>metadata-only · no install</span>
            </div>
          </div>

          {/* Right margin: subtle release-cadence timeline motif */}
          <div className="absolute right-6 top-36 hidden w-52 opacity-[0.42] xl:block 2xl:right-16">
            <div className="rounded-lg border border-slate-300/80 bg-white/75 p-3 font-mono text-[11px] text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.03)] backdrop-blur-[1px]">
              <div className="mb-2 flex items-center justify-between border-b border-slate-200/80 pb-1.5 text-[10px] uppercase tracking-wider text-slate-500">
                <span>release cadence</span>
                <span>24m</span>
              </div>
              <svg
                viewBox="0 0 180 78"
                className="w-full"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Baseline */}
                <line x1="6" y1="56" x2="174" y2="56" stroke="#CBD5E1" strokeWidth="1" />
                {/* Quarterly cadence bars (slate only, no green) */}
                {[
                  { x: 10, h: 24, f: '#CBD5E1' },
                  { x: 24, h: 32, f: '#94A3B8' },
                  { x: 38, h: 18, f: '#CBD5E1' },
                  { x: 52, h: 38, f: '#64748B' },
                  { x: 66, h: 26, f: '#94A3B8' },
                  { x: 80, h: 20, f: '#CBD5E1' },
                  { x: 94, h: 14, f: '#94A3B8' },
                  { x: 108, h: 10, f: '#CBD5E1' },
                  { x: 122, h: 6, f: '#E2E8F0' },
                  { x: 136, h: 4, f: '#FDE68A' },
                  { x: 150, h: 3, f: '#FECDD3' },
                  { x: 164, h: 2, f: '#FECDD3' },
                ].map((bar, idx) => (
                  <rect
                    key={idx}
                    x={bar.x}
                    y={56 - bar.h}
                    width="8"
                    height={bar.h}
                    rx="1.5"
                    fill={bar.f}
                  />
                ))}
                {/* Cutoff marker */}
                <line x1="132" y1="8" x2="132" y2="60" stroke="#475569" strokeWidth="1" strokeDasharray="3 2" />
                <text x="8" y="70" fill="#64748B" fontSize="9" fontFamily="ui-monospace, monospace">
                  t−24m
                </text>
                <text x="116" y="70" fill="#334155" fontSize="9" fontFamily="ui-monospace, monospace">
                  today
                </text>
              </svg>
            </div>

            {/* Secondary faint version pill */}
            <div className="mt-4 mr-4 ml-auto flex w-fit items-center gap-2 rounded-md border border-slate-300/70 bg-white/70 px-2.5 py-1.5 font-mono text-[10px] text-slate-600">
              <span>semver</span>
              <span className="text-slate-400">·</span>
              <span>stable only</span>
            </div>
          </div>

          {/* Faint bottom-left & bottom-right crosshair marks */}
          <svg
            viewBox="0 0 24 24"
            className="absolute bottom-24 left-12 hidden h-5 w-5 text-slate-400/50 lg:block"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          >
            <path d="M12 3v18M3 12h18" />
          </svg>
          <svg
            viewBox="0 0 24 24"
            className="absolute bottom-24 right-12 hidden h-5 w-5 text-slate-400/50 lg:block"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          >
            <path d="M12 3v18M3 12h18" />
          </svg>
        </>
      )}
    </div>
  );
}
