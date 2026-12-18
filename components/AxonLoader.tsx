'use client';

import React from 'react';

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
  sm: 48,
  md: 72,
  lg: 96,
};

// Single continuous outer perimeter of the AXON "A" logo
const AXON_OUTER_PERIMETER =
  'M 50 9 L 55 9 L 59 12 L 90 79.5 L 90 91 L 61.5 91 L 55.5 74.5 Q 50 70.5 44.5 74.5 L 38.5 91 L 10 91 L 10 79.5 L 41 12 L 45 9 Z';

export default function AxonLoader({
  label,
  fullScreen = false,
  size = 'md',
  className = '',
}: AxonLoaderProps) {
  const px = SIZE_PX[size];

  const loader = (
    <div
      className={`inline-flex items-center justify-center select-none ${className}`}
      role="status"
      aria-label={label || 'กำลังโหลด'}
    >
      <svg viewBox="0 0 100 100" width={px} height={px}>
        <path
          d={AXON_OUTER_PERIMETER}
          fill="none"
          stroke="rgba(244, 63, 94, 0.2)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d={AXON_OUTER_PERIMETER}
          fill="none"
          stroke="#F43F5E"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={100}
          className="axon-single-trace"
        />
      </svg>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-screen w-full bg-[#080d1a] flex items-center justify-center p-6">
        {loader}
      </div>
    );
  }

  return loader;
}
