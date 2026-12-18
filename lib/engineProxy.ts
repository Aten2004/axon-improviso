import { createClient } from '@supabase/supabase-js';

/**
 * Server-side proxy helper to authenticate the caller with Supabase
 * and forward job triggers to the Python audio engine with X-Engine-Secret.
 */
export async function proxyEngineTrigger(
  request: Request,
  endpoint: '/api/process-session' | '/api/process-song'
): Promise<Response> {
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!token) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return Response.json({ error: 'Server auth configuration missing' }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { id?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!id) {
    return Response.json({ error: 'Missing valid id' }, { status: 400 });
  }

  const engineUrl = (
    process.env.AUDIO_ENGINE_URL ||
    process.env.NEXT_PUBLIC_COLAB_API_URL ||
    ''
  ).replace(/\/$/, '');

  if (!engineUrl) {
    return Response.json({ queued: false, fallback: 'polling' });
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const engineSecret = process.env.AUDIO_ENGINE_SECRET?.trim();
  if (engineSecret) {
    headers['X-Engine-Secret'] = engineSecret;
  }

  try {
    const res = await fetch(`${engineUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return Response.json({ queued: false, fallback: 'polling' });
    }

    const data = await res.json().catch(() => ({ queued: true }));
    return Response.json(data);
  } catch {
    return Response.json({ queued: false, fallback: 'polling' });
  }
}
