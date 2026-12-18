import { SupabaseClient } from '@supabase/supabase-js';
import { getAdminEmails, getSupabaseAdmin, verifyAdminRequest } from '@/lib/adminAuth';
import type { AdminOverviewPayload, AdminUserItem, DailyMetricPoint } from '@/lib/adminTypes';

function toBangkokDateKey(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return bkk.toISOString().slice(0, 10);
}

function formatDayLabel(dateKey: string): string {
  const [, m, d] = dateKey.split('-');
  return `${d}/${m}`;
}

function calcPercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return Number((sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)).toFixed(1));
}

function computeDistributionStats(values: number[]) {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (clean.length === 0) {
    return { avg: 0, median: 0, p75: 0, p90: 0, max: 0, distribution: [] as number[] };
  }
  const sum = clean.reduce((a, b) => a + b, 0);
  return {
    avg: Number((sum / clean.length).toFixed(1)),
    median: calcPercentile(clean, 0.5),
    p75: calcPercentile(clean, 0.75),
    p90: calcPercentile(clean, 0.9),
    max: clean[clean.length - 1],
    distribution: clean,
  };
}

function detectStorageKind(url?: string | null): 's3' | 'supabase' | 'none' {
  if (!url) return 'none';
  const lower = url.toLowerCase();
  if (lower.includes('amazonaws.com') || lower.includes('.r2.')) return 's3';
  if (lower.includes('supabase')) return 'supabase';
  return 's3';
}

async function fetchAllTable(
  supabaseAdmin: SupabaseClient,
  table: string,
  selectCols = '*',
  pageSize = 1000
): Promise<any[]> {
  const all: any[] = [];
  let start = 0;
  while (true) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(selectCols)
      .range(start, start + pageSize - 1);
    if (error || !data) break;
    all.push(...data);
    if (data.length < pageSize || start >= 10000) break;
    start += pageSize;
  }
  return all;
}

async function fetchAllAuthUsers(supabaseAdmin: SupabaseClient): Promise<any[]> {
  const users: any[] = [];
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error || !data?.users) break;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return users;
}

export async function GET(request: Request) {
  const auth = await verifyAdminRequest(request);
  if (auth instanceof Response) return auth;

  const url = new URL(request.url);
  const daysParam = url.searchParams.get('days') || '30';
  const excludeDemo = url.searchParams.get('excludeDemo') !== 'false';
  const daysNum =
    daysParam === 'all' ? null : Math.max(1, Math.min(365, parseInt(daysParam, 10) || 30));

  const supabaseAdmin = getSupabaseAdmin();

  const [
    authUsers,
    profiles,
    bands,
    bandMembers,
    songs,
    sessions,
    highlights,
  ] = await Promise.all([
    fetchAllAuthUsers(supabaseAdmin),
    fetchAllTable(supabaseAdmin, 'profiles'),
    fetchAllTable(supabaseAdmin, 'bands'),
    fetchAllTable(supabaseAdmin, 'band_members'),
    fetchAllTable(supabaseAdmin, 'songs'),
    fetchAllTable(supabaseAdmin, 'practice_sessions'),
    fetchAllTable(supabaseAdmin, 'smart_highlights'),
  ]);

  let eventsTableReady = true;
  let analyticsEvents: any[] = [];
  try {
    const { data, error } = await supabaseAdmin
      .from('analytics_events')
      .select('id, user_id, band_id, event_name, path, metadata, created_at')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) {
      eventsTableReady = false;
    } else {
      analyticsEvents = data || [];
    }
  } catch {
    eventsTableReady = false;
  }

  let adminUsersTableReady = true;
  let dbAdminRows: any[] = [];
  try {
    const { data, error } = await supabaseAdmin
      .from('admin_users')
      .select('email, added_by, note, created_at')
      .order('created_at', { ascending: true });
    if (error) {
      adminUsersTableReady = false;
    } else {
      dbAdminRows = data || [];
    }
  } catch {
    adminUsersTableReady = false;
  }

  const envAdminSet = new Set(getAdminEmails());
  const admins: AdminUserItem[] = [
    ...Array.from(envAdminSet).map((email) => ({
      email,
      source: 'env' as const,
      addedBy: null,
      note: null,
      createdAt: null,
    })),
    ...dbAdminRows
      .filter((r) => !envAdminSet.has(String(r.email || '').toLowerCase()))
      .map((r) => ({
        email: String(r.email || '').toLowerCase(),
        source: 'db' as const,
        addedBy: r.added_by || null,
        note: r.note || null,
        createdAt: r.created_at || null,
      })),
  ];

  const nowMs = Date.now();
  const ms24h = nowMs - 24 * 60 * 60 * 1000;
  const ms7d = nowMs - 7 * 24 * 60 * 60 * 1000;
  const ms30d = nowMs - 30 * 24 * 60 * 60 * 1000;
  const rangeCutoffMs = daysNum ? nowMs - daysNum * 24 * 60 * 60 * 1000 : 0;
  const todayBkk = toBangkokDateKey(new Date(nowMs).toISOString());

  const demoBandIds = new Set<string>();
  const bandMap = new Map<string, any>();
  for (const b of bands) {
    bandMap.set(b.id, b);
    const isDemo =
      b.invite_code === 'AXON-DEMO01' ||
      String(b.name || '').trim().toLowerCase() === 'axon demo band';
    if (isDemo) demoBandIds.add(b.id);
  }

  const isExcludedBand = (bandId?: string | null) =>
    excludeDemo && Boolean(bandId && demoBandIds.has(bandId));

  const profileMap = new Map<string, any>();
  for (const p of profiles) {
    profileMap.set(p.id, p);
  }

  const filteredBands = bands.filter((b) => !isExcludedBand(b.id));
  const filteredBandMembers = bandMembers.filter((bm) => !isExcludedBand(bm.band_id));
  const filteredSongs = songs.filter((s) => !isExcludedBand(s.band_id));
  const filteredSessions = sessions.filter((s) => !isExcludedBand(s.band_id));
  const filteredSessionIdSet = new Set(filteredSessions.map((s) => s.id));
  const filteredHighlights = highlights.filter((h) => filteredSessionIdSet.has(h.session_id));
  const filteredEvents = analyticsEvents.filter((e) => !isExcludedBand(e.band_id));

  // User stats & Activity windows
  const authProviders = { google: 0, email: 0, other: 0 };
  let newUsersInRange = 0;
  let newUsersToday = 0;
  let activeUsers24h = 0;
  let activeUsers7d = 0;
  let activeUsers30d = 0;
  let returningUsersCount = 0;

  const userBandsCountMap = new Map<string, number>();
  for (const bm of filteredBandMembers) {
    userBandsCountMap.set(bm.user_id, (userBandsCountMap.get(bm.user_id) || 0) + 1);
  }

  const userSongsCountMap = new Map<string, number>();
  for (const s of filteredSongs) {
    if (s.created_by) {
      userSongsCountMap.set(s.created_by, (userSongsCountMap.get(s.created_by) || 0) + 1);
    }
  }

  const userSessionsCountMap = new Map<string, number>();
  const userSessions30dMap = new Map<string, number>();
  const userLastActivityMsMap = new Map<string, number>();

  for (const sess of filteredSessions) {
    const uid = sess.user_id;
    if (!uid) continue;
    userSessionsCountMap.set(uid, (userSessionsCountMap.get(uid) || 0) + 1);
    const t = new Date(sess.created_at).getTime();
    if (Number.isFinite(t)) {
      if (t >= ms30d) {
        userSessions30dMap.set(uid, (userSessions30dMap.get(uid) || 0) + 1);
      }
      if (t > (userLastActivityMsMap.get(uid) || 0)) {
        userLastActivityMsMap.set(uid, t);
      }
    }
  }

  for (const ev of filteredEvents) {
    if (!ev.user_id) continue;
    const t = new Date(ev.created_at).getTime();
    if (Number.isFinite(t) && t > (userLastActivityMsMap.get(ev.user_id) || 0)) {
      userLastActivityMsMap.set(ev.user_id, t);
    }
  }

  const usersList: AdminOverviewPayload['users'] = [];
  const planTiers = { free: 0, pro: 0, band: 0 };
  const roles = { managers: 0, members: 0, soloNoBand: 0 };
  const instrumentMap = new Map<string, number>();

  const filteredAuthUsers = excludeDemo
    ? authUsers.filter(
        (u) => !String(u.email || '').toLowerCase().endsWith('@axon-improviso.local')
      )
    : authUsers;

  for (const u of filteredAuthUsers) {
    const prof = profileMap.get(u.id);
    const createdMs = new Date(u.created_at).getTime();
    const lastSignInMs = u.last_sign_in_at ? new Date(u.last_sign_in_at).getTime() : 0;
    const lastActMs = Math.max(lastSignInMs, userLastActivityMsMap.get(u.id) || 0);

    if (createdMs >= rangeCutoffMs) newUsersInRange++;
    if (toBangkokDateKey(u.created_at) === todayBkk) newUsersToday++;
    if (lastActMs >= ms24h) activeUsers24h++;
    if (lastActMs >= ms7d) activeUsers7d++;
    if (lastActMs >= ms30d) activeUsers30d++;
    if (lastActMs - createdMs >= 24 * 60 * 60 * 1000) returningUsersCount++;

    const rawProvider = String(u.app_metadata?.provider || 'email').toLowerCase();
    if (rawProvider === 'google') authProviders.google++;
    else if (rawProvider === 'email') authProviders.email++;
    else authProviders.other++;

    const rawTier = String(prof?.plan_tier || 'free').toLowerCase();
    const planTier: 'free' | 'pro' | 'band' =
      rawTier === 'pro' ? 'pro' : rawTier === 'band' ? 'band' : 'free';
    planTiers[planTier]++;

    const bandsCount = userBandsCountMap.get(u.id) || (prof?.band_id && !isExcludedBand(prof.band_id) ? 1 : 0);
    const roleStr = String(prof?.role || 'Band Member');
    if (bandsCount === 0) roles.soloNoBand++;
    else if (roleStr === 'Band Manager' || roleStr === 'manager') roles.managers++;
    else roles.members++;

    const inst = String(prof?.instrument || 'ไม่ระบุ').trim() || 'ไม่ระบุ';
    instrumentMap.set(inst, (instrumentMap.get(inst) || 0) + 1);

    usersList.push({
      id: u.id,
      email: u.email || '-',
      fullName: prof?.full_name || u.user_metadata?.full_name || u.user_metadata?.name || 'นักดนตรี',
      provider: rawProvider,
      role: roleStr,
      instrument: inst,
      planTier,
      bandsCount,
      songsCount: userSongsCountMap.get(u.id) || 0,
      sessionsCount: userSessionsCountMap.get(u.id) || 0,
      sessions30d: userSessions30dMap.get(u.id) || 0,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at || null,
    });
  }

  usersList.sort((a, b) => {
    const tA = new Date(a.lastSignInAt || a.createdAt).getTime();
    const tB = new Date(b.lastSignInAt || b.createdAt).getTime();
    return tB - tA;
  });

  const totalUsers = filteredAuthUsers.length;
  const returningRatePct =
    totalUsers > 0 ? Number(((returningUsersCount / totalUsers) * 100).toFixed(1)) : 0;

  // Songs & Sessions KPIs + Feature Breakdown
  const songsInRange = filteredSongs.filter(
    (s) => new Date(s.created_at).getTime() >= rangeCutoffMs
  );
  const sessionsInRange = filteredSessions.filter(
    (s) => new Date(s.created_at).getTime() >= rangeCutoffMs
  );

  const mediaTypes = { audio: 0, video: 0 };
  const sessionScopes = { band: 0, personal: 0 };
  const analysisModes = { referenceCompare: 0, soloFree: 0 };
  let accSum = 0;
  let accCount = 0;
  let bpmStabSum = 0;
  let bpmStabCount = 0;
  let totalDurationSec = 0;
  let durationCount = 0;

  for (const s of filteredSessions) {
    if (s.media_type === 'video') mediaTypes.video++;
    else mediaTypes.audio++;

    if (s.session_scope === 'band' || s.is_band_rehearsal) sessionScopes.band++;
    else sessionScopes.personal++;

    if (s.song_id) analysisModes.referenceCompare++;
    else analysisModes.soloFree++;

    const acc = Number(s.accuracy_score ?? s.accuracy);
    if (s.status === 'completed' && Number.isFinite(acc) && acc > 0) {
      accSum += acc;
      accCount++;
    }
    const stab = Number(s.bpm_stability);
    if (s.status === 'completed' && Number.isFinite(stab) && stab > 0) {
      bpmStabSum += stab;
      bpmStabCount++;
    }
    const dur = Number(s.duration_seconds ?? s.practice_duration);
    if (Number.isFinite(dur) && dur > 0) {
      totalDurationSec += dur;
      durationCount++;
    }
  }

  const highlightTypes = { Tempo: 0, Precision: 0, Key: 0 };
  for (const h of filteredHighlights) {
    if (h.error_type === 'Tempo') highlightTypes.Tempo++;
    else if (h.error_type === 'Key') highlightTypes.Key++;
    else highlightTypes.Precision++;
  }

  // Events breakdown in range
  const eventsInRange = filteredEvents.filter(
    (e) => new Date(e.created_at).getTime() >= rangeCutoffMs
  );
  const pageViewsMap = new Map<string, number>();
  const featureClicksMap = new Map<string, number>();

  for (const ev of eventsInRange) {
    if (ev.event_name === 'page_view') {
      const p = ev.path || '/';
      pageViewsMap.set(p, (pageViewsMap.get(p) || 0) + 1);
    } else {
      featureClicksMap.set(ev.event_name, (featureClicksMap.get(ev.event_name) || 0) + 1);
    }
  }

  // Daily time series (last min(daysNum || 30, 30) days in Bangkok time)
  const seriesDays = Math.min(daysNum || 30, 30);
  const dailyMap = new Map<string, DailyMetricPoint>();
  for (let i = seriesDays - 1; i >= 0; i--) {
    const dayDate = toBangkokDateKey(new Date(nowMs - i * 24 * 60 * 60 * 1000).toISOString());
    dailyMap.set(dayDate, {
      date: dayDate,
      label: formatDayLabel(dayDate),
      newUsers: 0,
      songs: 0,
      sessions: 0,
      events: 0,
    });
  }

  for (const u of filteredAuthUsers) {
    const dk = toBangkokDateKey(u.created_at);
    const pt = dailyMap.get(dk);
    if (pt) pt.newUsers++;
  }
  for (const s of filteredSongs) {
    const dk = toBangkokDateKey(s.created_at);
    const pt = dailyMap.get(dk);
    if (pt) pt.songs++;
  }
  for (const s of filteredSessions) {
    const dk = toBangkokDateKey(s.created_at);
    const pt = dailyMap.get(dk);
    if (pt) pt.sessions++;
  }
  for (const e of filteredEvents) {
    const dk = toBangkokDateKey(e.created_at);
    const pt = dailyMap.get(dk);
    if (pt) pt.events++;
  }

  // Top Bands & Pricing Intelligence
  const bandMembersCount = new Map<string, number>();
  for (const bm of filteredBandMembers) {
    bandMembersCount.set(bm.band_id, (bandMembersCount.get(bm.band_id) || 0) + 1);
  }
  const bandSongsCount = new Map<string, number>();
  const bandLastAct = new Map<string, string>();
  for (const s of filteredSongs) {
    if (!s.band_id) continue;
    bandSongsCount.set(s.band_id, (bandSongsCount.get(s.band_id) || 0) + 1);
    const prev = bandLastAct.get(s.band_id);
    if (!prev || s.created_at > prev) bandLastAct.set(s.band_id, s.created_at);
  }
  const bandSessionsCount = new Map<string, number>();
  for (const s of filteredSessions) {
    if (!s.band_id) continue;
    bandSessionsCount.set(s.band_id, (bandSessionsCount.get(s.band_id) || 0) + 1);
    const prev = bandLastAct.get(s.band_id);
    if (!prev || s.created_at > prev) bandLastAct.set(s.band_id, s.created_at);
  }

  const topBands = filteredBands
    .map((b) => ({
      id: b.id,
      name: b.name,
      inviteCode: b.invite_code,
      isDemo: demoBandIds.has(b.id),
      membersCount: bandMembersCount.get(b.id) || 0,
      songsCount: bandSongsCount.get(b.id) || 0,
      sessionsCount: bandSessionsCount.get(b.id) || 0,
      lastActivityAt: bandLastAct.get(b.id) || null,
      createdAt: b.created_at,
    }))
    .sort((a, b) => b.sessionsCount + b.songsCount - (a.sessionsCount + a.songsCount));

  const songsPerBandStats = computeDistributionStats(topBands.map((b) => b.songsCount));
  const membersPerBandRaw = computeDistributionStats(topBands.map((b) => b.membersCount));
  const activeUserSessions30dDist = Array.from(userSessions30dMap.values());
  const sessionsPerActiveUserStats = computeDistributionStats(activeUserSessions30dDist);

  // Estimate monthly AWS infra cost based on actual data volume
  const estimatedGbStored = Number(
    ((songs.length * 16 + sessions.length * 18) / 1024).toFixed(2)
  );
  // AWS ap-southeast-2 (Sydney) On-Demand estimate:
  // EC2 t3.small (730h * $0.0264 = $19.27) + Public IPv4 (730h * $0.005 = $3.65) + EBS gp3 20GB ($1.92)
  const ec2Usd = Number((19.27 + 3.65 + 1.92).toFixed(2));
  const s3StorageUsd = Number((estimatedGbStored * 0.025).toFixed(2));
  // First 100 GB/month Data Transfer Out from AWS is free; $0.114/GB thereafter in Sydney
  const estimatedEgressGb = estimatedGbStored * 2;
  const s3EgressUsd = Number((Math.max(0, estimatedEgressGb - 100) * 0.114).toFixed(2));
  const totalUsd = Number((ec2Usd + s3StorageUsd + s3EgressUsd).toFixed(2));
  const totalThb = Math.round(totalUsd * 35);
  const costPerActiveUserThb =
    activeUsers30d > 0 ? Math.round(totalThb / activeUsers30d) : totalThb;

  // Data-driven recommendations
  const recommendations: string[] = [];
  if (filteredSessions.length > 0) {
    const bandPct = Math.round((sessionScopes.band / filteredSessions.length) * 100);
    if (bandPct >= 45) {
      recommendations.push(
        `สัดส่วน "ซ้อมรวมวง" สูงถึง ${bandPct}% ของรอบซ้อมทั้งหมด — แนะนำให้โฟกัสขาย Band Plan (หารกันทั้งวง) เป็นสินค้าหลัก`
      );
    } else {
      recommendations.push(
        `สัดส่วน "ซ้อมเดี่ยว" อยู่ที่ ${100 - bandPct}% — แนะนำดัน Solo Pro ราคาจับต้องง่าย (เช่น 99–129 บาท/เดือน) ควบคู่กับ Band Plan`
      );
    }
    const videoPct = Math.round((mediaTypes.video / filteredSessions.length) * 100);
    if (videoPct >= 40) {
      recommendations.push(
        `ผู้ใช้ชอบอัด/อัปโหลดวิดีโอ (${videoPct}%) ซึ่งกินพื้นที่ S3 มากกว่าเสียงล้วน — ควรกำหนดโควต้าความยาว/จำนวนคลิปในแผน Free ให้ชัดเจน`
      );
    }
  }
  if (songsPerBandStats.median > 0) {
    const suggestedSongCap = Math.max(2, Math.round(songsPerBandStats.median));
    recommendations.push(
      `ค่ากลางคลังเพลงต่อวงอยู่ที่ ${songsPerBandStats.median} เพลง (75% ของวงมีไม่เกิน ${songsPerBandStats.p75} เพลง) — ตั้งเพดาน Free ที่ ${suggestedSongCap}–${suggestedSongCap + 1} เพลงต่อวงจะกระตุ้นให้อัปเกรดได้กำลังดี`
    );
  }
  if (sessionsPerActiveUserStats.p75 > 0) {
    const suggestedClipCap = Math.max(3, Math.round(sessionsPerActiveUserStats.median));
    recommendations.push(
      `นักดนตรีที่ใช้งานจริงซ้อมเฉลี่ย ${sessionsPerActiveUserStats.avg} คลิป/30 วัน (P75 = ${sessionsPerActiveUserStats.p75}) — ตั้งเพดาน Free ที่ ${suggestedClipCap}–5 คลิป/เดือน`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'ยังอยู่ในช่วงเริ่มต้นเก็บข้อมูล — แนะนำเปิดใช้ฟรีเก็บฟีดแบ็กและดูกราฟ Engagement 7–14 วันก่อนกำหนดเพดาน Free'
    );
  }

  // Queue & Storage Health (ALL rows including Demo so ops sees true AWS load)
  const songQueueCounts = { separated: 0, processing: 0, pending_separation: 0, failed: 0, other: 0 };
  const storageStats = { songsS3: 0, songsSupabase: 0, sessionsS3: 0, sessionsSupabase: 0 };
  const failedSongs: AdminOverviewPayload['queueHealth']['failedSongs'] = [];

  for (const s of songs) {
    const st = String(s.reference_status || 'other');
    if (st === 'separated') songQueueCounts.separated++;
    else if (st === 'processing') songQueueCounts.processing++;
    else if (st === 'pending_separation') songQueueCounts.pending_separation++;
    else if (st === 'failed') {
      songQueueCounts.failed++;
      failedSongs.push({
        id: s.id,
        title: s.title || 'ไม่มีชื่อเพลง',
        bandName: s.band_id ? bandMap.get(s.band_id)?.name || '-' : 'คลังส่วนตัว',
        created_at: s.created_at,
        reference_audio_url: s.reference_audio_url || null,
      });
    } else songQueueCounts.other++;

    const kind = detectStorageKind(s.reference_audio_url);
    if (kind === 's3') storageStats.songsS3++;
    else if (kind === 'supabase') storageStats.songsSupabase++;
  }

  const sessQueueCounts = { completed: 0, processing: 0, pending_analysis: 0, failed: 0, other: 0 };
  const failedSessions: AdminOverviewPayload['queueHealth']['failedSessions'] = [];

  for (const s of sessions) {
    const st = String(s.status || 'other');
    if (st === 'completed') sessQueueCounts.completed++;
    else if (st === 'processing') sessQueueCounts.processing++;
    else if (st === 'pending_analysis') sessQueueCounts.pending_analysis++;
    else if (st === 'failed') {
      sessQueueCounts.failed++;
      failedSessions.push({
        id: s.id,
        title: s.title || s.session_title || 'รอบซ้อม',
        userName: profileMap.get(s.user_id)?.full_name || '-',
        bandName: s.band_id ? bandMap.get(s.band_id)?.name || '-' : 'ซ้อมเดี่ยว',
        created_at: s.created_at,
        error: String(s.warping_path_json?.error || 'ไม่ระบุสาเหตุ'),
      });
    } else sessQueueCounts.other++;

    const kind = detectStorageKind(s.media_url);
    if (kind === 's3') storageStats.sessionsS3++;
    else if (kind === 'supabase') storageStats.sessionsSupabase++;
  }

  // Recent Activity (25 latest items from filtered data)
  const recentActivity: AdminOverviewPayload['recentActivity'] = [
    ...filteredSongs.map((s) => ({
      kind: 'song' as const,
      id: s.id,
      title: s.title || 'ไม่มีชื่อเพลง',
      userName: s.created_by ? profileMap.get(s.created_by)?.full_name || '-' : '-',
      bandName: s.band_id ? bandMap.get(s.band_id)?.name || '-' : 'คลังส่วนตัว',
      status: String(s.reference_status || '-'),
      score: null,
      storage: detectStorageKind(s.reference_audio_url),
      createdAt: s.created_at,
    })),
    ...filteredSessions.map((s) => ({
      kind: 'session' as const,
      id: s.id,
      title: s.title || s.session_title || 'รอบซ้อม',
      userName: profileMap.get(s.user_id)?.full_name || '-',
      bandName: s.band_id ? bandMap.get(s.band_id)?.name || '-' : 'ซ้อมเดี่ยว',
      status: String(s.status || '-'),
      score: s.accuracy_score ?? s.accuracy ?? null,
      storage: detectStorageKind(s.media_url),
      createdAt: s.created_at,
    })),
  ]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 25);

  const payload: AdminOverviewPayload = {
    meta: {
      generatedAt: new Date(nowMs).toISOString(),
      days: daysParam,
      excludeDemo,
      adminEmail: auth.email,
      isSuperAdmin: auth.isSuperAdmin,
      eventsTableReady,
      adminUsersTableReady,
      demoBandIds: Array.from(demoBandIds),
    },
    kpis: {
      totalUsers,
      newUsersInRange,
      newUsersToday,
      activeUsers24h,
      activeUsers7d,
      activeUsers30d,
      returningUsersCount,
      returningRatePct,
      totalBands: filteredBands.length,
      totalSongs: filteredSongs.length,
      songsInRange: songsInRange.length,
      totalSessions: filteredSessions.length,
      sessionsInRange: sessionsInRange.length,
      totalHighlights: filteredHighlights.length,
      avgAccuracy: accCount > 0 ? Number((accSum / accCount).toFixed(1)) : 0,
      avgBpmStability: bpmStabCount > 0 ? Number((bpmStabSum / bpmStabCount).toFixed(1)) : 0,
      totalPracticeMinutes: Math.round(totalDurationSec / 60),
    },
    authProviders,
    dailySeries: Array.from(dailyMap.values()),
    featureBreakdown: {
      mediaTypes,
      sessionScopes,
      analysisModes,
      highlightTypes,
      instruments: Array.from(instrumentMap.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      roles,
      planTiers,
      events: {
        pageViewsByPath: Array.from(pageViewsMap.entries())
          .map(([path, count]) => ({ path, count }))
          .sort((a, b) => b.count - a.count),
        featureClicks: Array.from(featureClicksMap.entries())
          .map(([event, count]) => ({ event, count }))
          .sort((a, b) => b.count - a.count),
        totalEventsInRange: eventsInRange.length,
      },
    },
    pricingIntel: {
      songsPerBand: songsPerBandStats,
      sessionsPerActiveUser30d: sessionsPerActiveUserStats,
      membersPerBand: {
        avg: membersPerBandRaw.avg,
        median: membersPerBandRaw.median,
        p75: membersPerBandRaw.p75,
        max: membersPerBandRaw.max,
        distribution: membersPerBandRaw.distribution,
      },
      avgClipDurationSec: durationCount > 0 ? Math.round(totalDurationSec / durationCount) : 0,
      estimatedMonthlyInfra: {
        ec2Usd,
        s3StorageUsd,
        s3EgressUsd,
        totalUsd,
        totalThb,
        estimatedGbStored,
        costPerActiveUserThb,
      },
      recommendations,
    },
    queueHealth: {
      songs: songQueueCounts,
      sessions: sessQueueCounts,
      storage: storageStats,
      failedSongs: failedSongs.slice(0, 30),
      failedSessions: failedSessions.slice(0, 30),
    },
    topBands,
    admins,
    users: usersList,
    recentActivity,
  };

  return Response.json(payload);
}
