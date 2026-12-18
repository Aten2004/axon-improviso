import { supabase } from '@/lib/supabaseClient';

interface TrackEventOptions {
  path?: string;
  bandId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Fires a non-blocking analytics event to /api/analytics/event.
 * Never throws or disrupts user flows.
 */
export function trackEvent(
  eventName: string,
  options: TrackEventOptions = {}
): void {
  if (typeof window === 'undefined') return;
  const currentPath = options.path ?? window.location.pathname;
  if (currentPath.startsWith('/admin')) return;

  void (async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      await fetch('/api/analytics/event', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          eventName,
          path: currentPath,
          bandId: options.bandId || null,
          metadata: options.metadata || {},
        }),
        keepalive: true,
      });
    } catch {
      // Ignore analytics delivery failures
    }
  })();
}
