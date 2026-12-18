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

// Faint inner 6-blade AXON silhouette matching app/Logo.png
const AXON_INNER_BLADES: string[] = [
  'M 43 11 L 57 11 L 61 17 L 62 23 L 54 36 L 50 37 L 46 36 L 38 23 L 39 17 Z',
  'M 35 28 L 42 40 L 40 44 L 39 47 L 26 45 Z',
  'M 65 28 L 74 45 L 61 47 L 60 44 L 58 40 Z',
  'M 24 49 L 39 51 L 41 56 L 24 89 L 12 89 L 12 80 Z',
  'M 76 49 L 88 80 L 88 89 L 76 89 L 59 56 L 61 51 Z',
  'M 43 57 Q 50 61 57 57 L 70 89 L 60 89 L 56 75 Q 50 70 44 75 L 40 89 L 30 89 Z',
];

// Single continuous outer perimeter around the AXON "A" logo
const AXON_OUTER_PERIMETER =
  'M 50 9 L 55 9 L 59 12 L 90 79.5 L 90 91 L 61.5 91 L 55.5 74.5 Q 50 70.5 44.5 74.5 L 38.5 91 L 10 91 L 10 79.5 L 41 12 L 45 9 Z';

export default function AxonLoader({
  label,
  sublabel,
  fullScreen = false,
  size = 'md',
  showWordmark,
  className = '',
}: AxonLoaderProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `axon-rose-${uid}`;
  const glowId = `axon-rose-glow-${uid}`;
  const px = SIZE_PX[size];
  const shouldShowWordmark = showWordmark ?? fullScreen;

  const content = (
    <div className={`flex flex-col items-center justify-center select-none ${className}`}>
      <div
        className="relative flex items-center justify-center"
        style={{ width: px, height: px }}
        role="status"
        aria-label={label || 'กำลังโหลด'}
      >
        {/* Soft Manager Rose-Red ambient glow */}
        <div className="absolute inset-2 rounded-full bg-rose-500/20 blur-xl pointer-events-none" />

        <svg
          viewBox="0 0 100 100"
          width={px}
          height={px}
          className="relative z-10 overflow-visible"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E11D48" />
              <stop offset="50%" stopColor="#F43F5E" />
              <stop offset="100%" stopColor="#FB7185" />
            </linearGradient>
            <filter id={glowId} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="1.8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle interior AXON 6-blade silhouette */}
          {AXON_INNER_BLADES.map((d, idx) => (
            <path
              key={idx}
              d={d}
              fill="rgba(244, 63, 94, 0.08)"
              stroke="rgba(255, 255, 255, 0.08)"
              strokeWidth="0.6"
              strokeLinejoin="round"
            />
          ))}

          {/* Softly pulsing central core dot */}
          <circle
            cx="50"
            cy="48"
            r="5.2"
            fill="#F43F5E"
            opacity="0.75"
            className="axon-core-pulse"
          />

          {/* Faint base outer contour track */}
          <path
            d={AXON_OUTER_PERIMETER}
            fill="none"
            stroke="rgba(244, 63, 94, 0.22)"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />

          {/* Single continuous neon rose-red beam tracing the AXON outline */}
          <path
            d={AXON_OUTER_PERIMETER}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={100}
            filter={`url(#${glowId})`}
            className="axon-single-trace"
          />
        </svg>
      </div>

      {shouldShowWordmark && (
        <span className="mt-3 text-xs font-black tracking-[0.38em] pl-[0.38em] text-rose-400">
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
