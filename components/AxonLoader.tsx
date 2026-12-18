'use client';

import React, { useId } from 'react';

export interface AxonLoaderProps {
  label?: string;
  sublabel?: string;
  fullScreen?: boolean;
  size?: 'sm' | 'md' | 'lg';
  accent?: 'brand' | 'rose' | 'sky';
  showWordmark?: boolean;
  className?: string;
}

const SIZE_PX: Record<'sm' | 'md' | 'lg', number> = {
  sm: 52,
  md: 80,
  lg: 104,
};

const ACCENT_PALETTE: Record<
  'brand' | 'rose' | 'sky',
  {
    c1: string;
    c2: string;
    c3: string;
    glowClass: string;
    wordmarkClass: string;
  }
> = {
  brand: {
    c1: '#FF2E63',
    c2: '#38BDF8',
    c3: '#A855F7',
    glowClass: 'bg-[#FF2E63]/20',
    wordmarkClass: 'text-[#FF2E63]',
  },
  rose: {
    c1: '#FF2E63',
    c2: '#FB7185',
    c3: '#F43F5E',
    glowClass: 'bg-rose-500/20',
    wordmarkClass: 'text-rose-400',
  },
  sky: {
    c1: '#38BDF8',
    c2: '#22D3EE',
    c3: '#818CF8',
    glowClass: 'bg-sky-500/20',
    wordmarkClass: 'text-sky-400',
  },
};

// Geometric 6-blade paths matching app/Logo.png in a 100x100 viewBox
const AXON_BLADES: Array<{ d: string; delay: string }> = [
  // 1. Top capstone blade
  {
    d: 'M 43 9 L 57 9 L 62 16 L 63 23 L 54 36 L 50 37 L 46 36 L 37 23 L 38 16 Z',
    delay: '0s',
  },
  // 2. Left upper triangle blade
  {
    d: 'M 35 28 L 42 40 L 40 44 L 39 47 L 26 45 Z',
    delay: '-0.35s',
  },
  // 3. Right upper triangle blade
  {
    d: 'M 65 28 L 74 45 L 61 47 L 60 44 L 58 40 Z',
    delay: '-0.7s',
  },
  // 4. Left outer lower wing
  {
    d: 'M 24 49 L 39 51 L 41 56 L 23 91 L 10 91 L 10 80 Z',
    delay: '-1.05s',
  },
  // 5. Right outer lower wing
  {
    d: 'M 76 49 L 90 80 L 90 91 L 77 91 L 59 56 L 61 51 Z',
    delay: '-0.5s',
  },
  // 6. Center lower A-arch bridge
  {
    d: 'M 43 57 Q 50 61 57 57 L 72 91 L 60 91 L 56 75 Q 50 70 44 75 L 40 91 L 28 91 Z',
    delay: '-0.85s',
  },
];

export default function AxonLoader({
  label,
  sublabel,
  fullScreen = false,
  size = 'md',
  accent = 'brand',
  showWordmark,
  className = '',
}: AxonLoaderProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `axon-grad-${uid}`;
  const glowId = `axon-glow-${uid}`;
  const px = SIZE_PX[size];
  const palette = ACCENT_PALETTE[accent];
  const shouldShowWordmark = showWordmark ?? fullScreen;

  const content = (
    <div className={`flex flex-col items-center justify-center select-none ${className}`}>
      <div
        className="relative flex items-center justify-center"
        style={{ width: px, height: px }}
        role="status"
        aria-label={label || 'กำลังโหลด'}
      >
        {/* Ambient breathing glow */}
        <div
          className={`absolute inset-1 rounded-full blur-xl pointer-events-none axon-glow-breathe ${palette.glowClass}`}
        />

        <svg
          viewBox="0 0 100 100"
          width={px}
          height={px}
          className="relative z-10 overflow-visible"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={palette.c1} />
              <stop offset="52%" stopColor={palette.c2} />
              <stop offset="100%" stopColor={palette.c3} />
            </linearGradient>
            <filter id={glowId} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="1.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle outer orbiting ring */}
          <circle
            cx="50"
            cy="50"
            r="48"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="1.25"
            strokeLinecap="round"
            pathLength={100}
            opacity="0.32"
            className="axon-trace-line-rev"
          />

          {/* Ghost base silhouette + animated neon tracing lines */}
          {AXON_BLADES.map((blade, idx) => (
            <g key={idx}>
              <path
                d={blade.d}
                fill="rgba(255, 255, 255, 0.05)"
                stroke="rgba(148, 163, 184, 0.22)"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <path
                d={blade.d}
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={100}
                filter={`url(#${glowId})`}
                className="axon-trace-line"
                style={{ animationDelay: blade.delay }}
              />
            </g>
          ))}

          {/* Reverse-tracing inner ring around central node */}
          <circle
            cx="50"
            cy="48"
            r="10.2"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="1.5"
            strokeLinecap="round"
            pathLength={100}
            opacity="0.7"
            className="axon-trace-line-rev"
          />

          {/* Pulsing central core */}
          <circle
            cx="50"
            cy="48"
            r="5.6"
            fill={`url(#${gradId})`}
            filter={`url(#${glowId})`}
            className="axon-core-pulse"
          />
          <circle cx="50" cy="48" r="2.6" fill="#ffffff" opacity="0.9" />
        </svg>
      </div>

      {shouldShowWordmark && (
        <span
          className={`mt-3 text-xs font-black tracking-[0.38em] pl-[0.38em] ${palette.wordmarkClass}`}
        >
          A.X.O.N.
        </span>
      )}

      {label && (
        <p className="mt-2 text-xs sm:text-sm font-medium text-slate-300 tracking-wide text-center">
          {label}
        </p>
      )}

      {sublabel && (
        <span className="mt-1 text-[11px] text-slate-400 font-mono text-center">
          {sublabel}
        </span>
      )}
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-screen w-full bg-[#080d1a] text-white flex items-center justify-center p-6">
        {content}
      </div>
    );
  }

  return content;
}
