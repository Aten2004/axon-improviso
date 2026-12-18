import { createClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '@/lib/adminAuth';

const EVENT_NAME_RE = /^[a-z0-9_.-]{1,64}$/i;

export async function POST(request: Request) {
  let body: {
    eventName?: unknown;
    path?: unknown;
    bandId?: unknown;
    metadata?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }

  const eventName = typeof body.eventName === 'string' ? body.eventName.trim() : '';
  if (!EVENT_NAME_RE.test(eventName)) {
    return Response.json({ ok: false, error: 'Invalid eventName' }, { status: 400 });
  }

  const path =
    typeof body.path === 'string' ? body.path.trim().slice(0, 200) : null;
  const bandId =
    typeof body.bandId === 'string' && body.bandId.trim()
      ? body.bandId.trim().slice(0, 64)
      : null;
  const metadata =
    body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
      ? body.metadata
      : {};

  let userId: string | null = null;
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (token && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    try {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        { auth: { autoRefreshToken: false, persistSession: false } }
      );
      const { data } = await supabase.auth.getUser(token);
      if (data.user?.id) userId = data.user.id;
    } catch {
      // Ignore auth lookup errors for analytics
    }
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin.from('analytics_events').insert({
      user_id: userId,
      band_id: bandId,
      event_name: eventName,
      path,
      metadata,
    });

    if (error) {
      return Response.json({ ok: false, skipped: true });
    }
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false, skipped: true });
  }
}
