'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { trackEvent } from '@/lib/analytics';

export default function AnalyticsTracker() {
  const pathname = usePathname();
  const lastPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || pathname.startsWith('/admin')) return;
    if (lastPathRef.current === pathname) return;
    lastPathRef.current = pathname;
    trackEvent('page_view', { path: pathname });
  }, [pathname]);

  return null;
}
