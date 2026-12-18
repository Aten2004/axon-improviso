import { createClient, SupabaseClient } from '@supabase/supabase-js';

export function getSupabaseAdmin(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function getAdminEmails(): string[] {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function verifyAdminRequest(
  request: Request
): Promise<{ userId: string; email: string; isSuperAdmin: boolean } | Response> {
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!token) {
    return Response.json({ error: 'UNAUTHORIZED', message: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return Response.json({ error: 'SERVER_CONFIG_ERROR', message: 'Server auth configuration missing' }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(token);

  if (error || !user) {
    return Response.json({ error: 'UNAUTHORIZED', message: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' }, { status: 401 });
  }

  const userEmail = (user.email || '').toLowerCase();
  if (!userEmail) {
    return Response.json(
      { error: 'FORBIDDEN', message: 'สำหรับผู้ดูแลระบบเท่านั้น' },
      { status: 403 }
    );
  }

  const adminEmails = getAdminEmails();
  if (adminEmails.includes(userEmail)) {
    return { userId: user.id, email: userEmail, isSuperAdmin: true };
  }

  let hasDbAdmin = false;
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { data: adminRow } = await supabaseAdmin
      .from('admin_users')
      .select('email')
      .eq('email', userEmail)
      .maybeSingle();
    if (adminRow?.email) {
      hasDbAdmin = true;
    }
  } catch {
    // Ignore missing admin_users table
  }

  if (hasDbAdmin) {
    return { userId: user.id, email: userEmail, isSuperAdmin: false };
  }

  if (adminEmails.length === 0) {
    return Response.json(
      {
        error: 'ADMIN_EMAILS_NOT_CONFIGURED',
        message: 'กรุณาตั้งค่า ADMIN_EMAILS ใน Environment Variables (Vercel / .env.local)',
      },
      { status: 403 }
    );
  }

  return Response.json(
    {
      error: 'FORBIDDEN',
      message: 'สำหรับผู้ดูแลระบบเท่านั้น',
    },
    { status: 403 }
  );
}
