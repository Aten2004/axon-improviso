import { getAdminEmails, getSupabaseAdmin, verifyAdminRequest } from '@/lib/adminAuth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  const auth = await verifyAdminRequest(request);
  if (auth instanceof Response) return auth;

  let body: {
    action?: unknown;
    id?: unknown;
    userId?: unknown;
    planTier?: unknown;
    email?: unknown;
    note?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const supabaseAdmin = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  if (action === 'retry_song') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return Response.json({ error: 'Missing song id' }, { status: 400 });

    const { error } = await supabaseAdmin
      .from('songs')
      .update({ reference_status: 'pending_separation', updated_at: nowIso })
      .eq('id', id);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true });
  }

  if (action === 'retry_session') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return Response.json({ error: 'Missing session id' }, { status: 400 });

    const { error } = await supabaseAdmin
      .from('practice_sessions')
      .update({ status: 'pending_analysis', updated_at: nowIso })
      .eq('id', id);
    if (error) {
      const fallback = await supabaseAdmin
        .from('practice_sessions')
        .update({ status: 'pending_analysis' })
        .eq('id', id);
      if (fallback.error) {
        return Response.json({ error: fallback.error.message }, { status: 500 });
      }
    }
    return Response.json({ ok: true });
  }

  if (action === 'retry_all_failed_songs') {
    const { error } = await supabaseAdmin
      .from('songs')
      .update({ reference_status: 'pending_separation', updated_at: nowIso })
      .eq('reference_status', 'failed')
      .not('reference_audio_url', 'is', null);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true });
  }

  if (action === 'retry_all_failed_sessions') {
    const { error } = await supabaseAdmin
      .from('practice_sessions')
      .update({ status: 'pending_analysis', updated_at: nowIso })
      .eq('status', 'failed')
      .not('media_url', 'is', null);
    if (error) {
      const fallback = await supabaseAdmin
        .from('practice_sessions')
        .update({ status: 'pending_analysis' })
        .eq('status', 'failed')
        .not('media_url', 'is', null);
      if (fallback.error) {
        return Response.json({ error: fallback.error.message }, { status: 500 });
      }
    }
    return Response.json({ ok: true });
  }

  if (action === 'update_plan_tier') {
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const planTier = typeof body.planTier === 'string' ? body.planTier.trim() : '';
    if (!userId || !['free', 'pro', 'band'].includes(planTier)) {
      return Response.json({ error: 'Invalid userId or planTier' }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from('profiles')
      .update({ plan_tier: planTier })
      .eq('id', userId);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true });
  }

  if (action === 'add_admin') {
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(rawEmail)) {
      return Response.json({ error: 'รูปแบบอีเมลไม่ถูกต้อง' }, { status: 400 });
    }

    if (getAdminEmails().includes(rawEmail)) {
      return Response.json({ ok: true, alreadySuperAdmin: true });
    }

    const cleanNote =
      typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 120) : null;

    const { error } = await supabaseAdmin
      .from('admin_users')
      .upsert(
        {
          email: rawEmail,
          added_by: auth.email,
          note: cleanNote,
        },
        { onConflict: 'email' }
      );

    if (error) {
      return Response.json(
        {
          error:
            'ยังไม่ได้สร้างตาราง admin_users ใน Supabase (กรุณากดคัดลอก SQL ไป Run ใน Supabase SQL Editor ก่อน)',
        },
        { status: 400 }
      );
    }
    return Response.json({ ok: true });
  }

  if (action === 'remove_admin') {
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!rawEmail) {
      return Response.json({ error: 'กรุณาระบุอีเมล' }, { status: 400 });
    }
    if (getAdminEmails().includes(rawEmail)) {
      return Response.json(
        { error: 'ไม่สามารถลบ Super Admin ที่ตั้งไว้ใน ADMIN_EMAILS ได้' },
        { status: 400 }
      );
    }
    if (rawEmail === auth.email) {
      return Response.json(
        { error: 'ไม่สามารถลบสิทธิ์ Admin ของตัวเองได้' },
        { status: 400 }
      );
    }

    const { error } = await supabaseAdmin
      .from('admin_users')
      .delete()
      .eq('email', rawEmail);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
