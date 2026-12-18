'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Database,
  DollarSign,
  EyeOff,
  Film,
  HardDrive,
  Headphones,
  Layers,
  Loader2,
  Lock,
  Music,
  Plus,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import type { AdminOverviewPayload } from '@/lib/adminTypes';
import AxonLoader from '@/components/AxonLoader';

type AdminTab = 'overview' | 'features' | 'pricing' | 'users' | 'system';
type ChartMetricKey = 'sessions' | 'songs' | 'newUsers' | 'events';

interface SimPlan {
  id: string;
  name: string;
  target: 'user_clips' | 'band_songs';
  threshold: number;
  priceThb: number;
  conversionPct: number;
}

const ANALYTICS_EVENTS_SQL = `-- สร้างตารางเก็บพฤติกรรมการใช้งานหน้าเว็บและฟีเจอร์ (รันใน Supabase SQL Editor)
CREATE TABLE IF NOT EXISTS public.analytics_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid,
  band_id uuid,
  event_name text NOT NULL,
  path text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT analytics_events_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at
  ON public.analytics_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_events_name_created
  ON public.analytics_events (event_name, created_at DESC);`;

const ADMIN_USERS_SQL = `-- สร้างตารางจัดการสิทธิ์ผู้ดูแลระบบ (รันใน Supabase SQL Editor)
CREATE TABLE IF NOT EXISTS public.admin_users (
  email text NOT NULL,
  added_by text,
  note text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT admin_users_pkey PRIMARY KEY (email)
);

-- เปิด RLS โดยไม่มี policy สาธารณะ เพื่อให้อ่าน/เขียนได้เฉพาะฝั่ง Server (Service Role Key) เท่านั้น
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;`;

const EVENT_LABELS: Record<string, string> = {
  open_stem_player: 'เปิดฟังแยก 7 แทร็ก (Stem Player)',
  open_detailed_charts: 'เปิดดูกราฟวิเคราะห์เชิงลึก (DTW/Chroma)',
  use_metronome: 'เปิดใช้งานเครื่องให้จังหวะ (Metronome)',
  upload_song: 'เพิ่มเพลงใหม่เข้าคลังเพลง',
  upload_practice: 'ส่งคลิปซ้อมเข้าวิเคราะห์',
};

function formatDateTimeTh(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function CompareBar({
  labelA,
  countA,
  colorA,
  labelB,
  countB,
  colorB,
}: {
  labelA: string;
  countA: number;
  colorA: string;
  labelB: string;
  countB: number;
  colorB: string;
}) {
  const total = countA + countB;
  const pctA = total > 0 ? Math.round((countA / total) * 100) : 50;
  const pctB = total > 0 ? 100 - pctA : 50;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-slate-200 font-medium">
          {labelA}: <strong className="font-mono">{countA}</strong> ({total > 0 ? pctA : 0}%)
        </span>
        <span className="text-slate-300 font-medium">
          {labelB}: <strong className="font-mono">{countB}</strong> ({total > 0 ? pctB : 0}%)
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden flex">
        <div className={`${colorA} transition-all`} style={{ width: `${total > 0 ? pctA : 0}%` }} />
        <div className={`${colorB} transition-all`} style={{ width: `${total > 0 ? pctB : 0}%` }} />
      </div>
    </div>
  );
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authState, setAuthState] = useState<'ok' | 'unauth' | 'no_config' | 'forbidden'>('ok');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [days, setDays] = useState<'7' | '14' | '30' | 'all'>('30');
  const [excludeDemo, setExcludeDemo] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [chartMetric, setChartMetric] = useState<ChartMetricKey>('sessions');

  // Pricing simulator state (dynamic customizable plans)
  const [simPlans, setSimPlans] = useState<SimPlan[]>([
    {
      id: 'solo-pro',
      name: 'Solo Pro',
      target: 'user_clips',
      threshold: 5,
      priceThb: 129,
      conversionPct: 25,
    },
    {
      id: 'band-plan',
      name: 'Band Plan',
      target: 'band_songs',
      threshold: 3,
      priceThb: 349,
      conversionPct: 25,
    },
  ]);
  const [monthlyInfraThb, setMonthlyInfraThb] = useState(850);
  const [infraInitialized, setInfraInitialized] = useState(false);

  const addSimPlan = () => {
    setSimPlans((prev) => [
      ...prev,
      {
        id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `แพ็กเกจใหม่ ${prev.length + 1}`,
        target: 'user_clips',
        threshold: 10,
        priceThb: 199,
        conversionPct: 20,
      },
    ]);
  };

  const updateSimPlan = (id: string, patch: Partial<SimPlan>) => {
    setSimPlans((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const removeSimPlan = (id: string) => {
    setSimPlans((prev) => prev.filter((p) => p.id !== id));
  };

  // Users & Ops state
  const [userSearch, setUserSearch] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [copiedAdminSql, setCopiedAdminSql] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminNote, setNewAdminNote] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const fetchOverview = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session?.access_token) {
          setAuthState('unauth');
          return;
        }

        const res = await fetch(
          `/api/admin/overview?days=${days}&excludeDemo=${excludeDemo}`,
          {
            headers: {
              Authorization: `Bearer ${session.access_token}`,
            },
          }
        );

        const body = await res.json().catch(() => ({}));

        if (res.status === 401) {
          setAuthState('unauth');
          return;
        }
        if (res.status === 403) {
          setAuthState(
            body.error === 'ADMIN_EMAILS_NOT_CONFIGURED' ? 'no_config' : 'forbidden'
          );
          setErrorMsg(body.message || null);
          return;
        }
        if (!res.ok) {
          throw new Error(body.message || body.error || 'โหลดข้อมูลไม่สำเร็จ');
        }

        setAuthState('ok');
        setData(body as AdminOverviewPayload);
        if (!infraInitialized && body?.pricingIntel?.estimatedMonthlyInfra?.totalThb) {
          setMonthlyInfraThb(body.pricingIntel.estimatedMonthlyInfra.totalThb);
          setInfraInitialized(true);
        }
      } catch (err: any) {
        setErrorMsg(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูล Admin');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days, excludeDemo, infraInitialized]
  );

  useEffect(() => {
    fetchOverview(false);
  }, [fetchOverview]);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (authState !== 'ok') return;

    const scheduleSync = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void fetchOverview(true);
      }, 800);
    };

    const tables = [
      'songs',
      'practice_sessions',
      'profiles',
      'bands',
      'band_members',
      'smart_highlights',
      'analytics_events',
      'admin_users',
    ];

    let channel = supabase.channel(`realtime:admin:${Date.now()}`);
    for (const table of tables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        scheduleSync
      );
    }
    channel.subscribe();

    const intervalId = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchOverview(true);
      }
    }, 15000);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      clearInterval(intervalId);
      void supabase.removeChannel(channel);
    };
  }, [authState, fetchOverview]);

  const runAdminAction = async (
    payload: Record<string, unknown>,
    busyKey: string,
    okText: string
  ): Promise<boolean> => {
    setActionBusyId(busyKey);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) return false;

      const res = await fetch('/api/admin/actions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'ดำเนินการไม่สำเร็จ');

      showToast(okText);
      await fetchOverview(true);
      return true;
    } catch (err: any) {
      showToast(`ผิดพลาด: ${err.message}`);
      return false;
    } finally {
      setActionBusyId(null);
    }
  };

  // Dynamic Paywall & ROI Simulator computed from real usage distributions
  const sim = useMemo(() => {
    const userDist = data?.pricingIntel.sessionsPerActiveUser30d.distribution ?? [];
    const bandDist = data?.pricingIntel.songsPerBand.distribution ?? [];

    const planResults = simPlans.map((plan) => {
      const dist = plan.target === 'user_clips' ? userDist : bandDist;
      const threshold = Math.max(0, Number(plan.threshold) || 0);
      const priceThb = Math.max(0, Number(plan.priceThb) || 0);
      const conversionPct = Math.max(0, Math.min(100, Number(plan.conversionPct) || 0));

      const eligibleCount = data ? dist.filter((c) => c > threshold).length : 0;
      const payingCount = Math.round(eligibleCount * (conversionPct / 100));
      const revenueThb = payingCount * priceThb;
      const breakEvenCount = priceThb > 0 ? Math.ceil(monthlyInfraThb / priceThb) : 0;
      const unitLabel = plan.target === 'user_clips' ? 'คน' : 'วง';

      return {
        plan,
        eligibleCount,
        payingCount,
        revenueThb,
        breakEvenCount,
        unitLabel,
      };
    });

    const totalEligible = planResults.reduce((acc, r) => acc + r.eligibleCount, 0);
    const totalPaying = planResults.reduce((acc, r) => acc + r.payingCount, 0);
    const totalRevenueThb = planResults.reduce((acc, r) => acc + r.revenueThb, 0);
    const profitThb = totalRevenueThb - monthlyInfraThb;

    const avgPrice =
      totalPaying > 0
        ? totalRevenueThb / totalPaying
        : simPlans.length > 0
        ? simPlans.reduce((acc, p) => acc + Math.max(0, Number(p.priceThb) || 0), 0) /
          simPlans.length
        : 0;
    const blendedBreakEven = avgPrice > 0 ? Math.ceil(monthlyInfraThb / avgPrice) : 0;

    return {
      planResults,
      totalEligible,
      totalPaying,
      totalRevenueThb,
      profitThb,
      blendedBreakEven,
    };
  }, [data, simPlans, monthlyInfraThb]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return data.users;
    return data.users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.instrument.toLowerCase().includes(q)
    );
  }, [data, userSearch]);

  if (loading) {
    return (
      <AxonLoader
        fullScreen
        size="lg"
        accent="sky"
        label="กำลังรวบรวมสถิติและข้อมูลวิเคราะห์ระบบ..."
      />
    );
  }

  if (authState === 'unauth') {
    return (
      <div className="min-h-screen bg-[#080d1a] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#0f1422] border border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <Lock className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-bold">กรุณาเข้าสู่ระบบก่อนเข้าหน้า Admin</h1>
          <p className="text-xs text-slate-400">
            หน้านี้สงวนสิทธิ์เฉพาะเจ้าของระบบเพื่อดูสถิติผู้ใช้งานและจัดการคิวงาน
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition"
          >
            ไปหน้าเข้าสู่ระบบ
          </Link>
        </div>
      </div>
    );
  }

  if (authState === 'no_config') {
    return (
      <div className="min-h-screen bg-[#080d1a] text-white flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#0f1422] border border-amber-800/70 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-amber-400">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h1 className="text-base font-bold">ยังไม่ได้ตั้งค่าอีเมลผู้ดูแลระบบ (ADMIN_EMAILS)</h1>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            เพื่อความปลอดภัย ระบบจะบล็อกหน้า Admin จนกว่าคุณจะระบุอีเมลเจ้าของระบบในไฟล์{' '}
            <code className="px-1.5 py-0.5 rounded bg-slate-900 text-sky-300">.env.local</code>{' '}
            และใน <strong>Vercel Environment Variables</strong>:
          </p>
          <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 overflow-x-auto">
            ADMIN_EMAILS=your-email@gmail.com
          </pre>
          <div className="flex items-center justify-between pt-2">
            <Link href="/practice" className="text-xs text-slate-400 hover:text-white">
              ← กลับหน้าห้องซ้อม
            </Link>
            <button
              onClick={() => fetchOverview(false)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold"
            >
              ตรวจสอบอีกครั้ง
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authState === 'forbidden' || !data) {
    return (
      <div className="min-h-screen bg-[#080d1a] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#0f1422] border border-rose-900/70 rounded-2xl p-6 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold">ไม่มีสิทธิ์เข้าถึงหน้าผู้ดูแลระบบ</h1>
          <p className="text-xs text-slate-400">
            {errorMsg || 'บัญชีที่เข้าสู่ระบบอยู่ไม่อยู่ในรายการ ADMIN_EMAILS'}
          </p>
          <Link
            href="/practice"
            className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs transition"
          >
            กลับไปหน้าห้องซ้อม
          </Link>
        </div>
      </div>
    );
  }

  const maxDailyVal = Math.max(
    1,
    ...data.dailySeries.map((d) => d[chartMetric])
  );
  const totalSongsStorage = data.queueHealth.storage.songsS3 + data.queueHealth.storage.songsSupabase;
  const totalSessStorage = data.queueHealth.storage.sessionsS3 + data.queueHealth.storage.sessionsSupabase;

  return (
    <div className="min-h-screen bg-[#080d1a] text-white pb-12">
      {toast && (
        <div className="fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl bg-emerald-950/95 border border-emerald-700 text-emerald-200 text-xs font-semibold shadow-2xl">
          {toast}
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#080d1a]/95 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/band"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700 transition"
              title="กลับหน้าหลัก"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base sm:text-lg font-bold tracking-tight flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-sky-400" />
                  <span>AXON Admin &amp; Pricing Intelligence</span>
                </h1>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-800 text-emerald-300 font-mono">
                  {data.meta.adminEmail}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                วิเคราะห์ผู้ใช้งานจริง พฤติกรรมฟีเจอร์ คิว AWS และจำลองแผนรายเดือน • อัปเดตเมื่อ{' '}
                {formatDateTimeTh(data.meta.generatedAt)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Date Range */}
            <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-0.5 text-xs">
              {(['7', '14', '30', 'all'] as const).map((opt) => (
                <button
                  key={opt}
                  onClick={() => setDays(opt)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition ${
                    days === opt
                      ? 'bg-sky-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt === 'all' ? 'ทั้งหมด' : `${opt} วัน`}
                </button>
              ))}
            </div>

            {/* Demo Band Toggle */}
            <button
              onClick={() => setExcludeDemo((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                excludeDemo
                  ? 'bg-purple-950/70 border-purple-700 text-purple-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
              }`}
              title="ซ่อนข้อมูลทดสอบของวง AXON Demo Band ออกจากสถิติธุรกิจ"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>{excludeDemo ? 'ซ่อนวง Demo แล้ว' : 'รวมวง Demo'}</span>
            </button>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-950/50 border border-emerald-800/70 text-xs font-medium text-emerald-300">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
              <span>{refreshing ? 'กำลังซิงก์...' : 'เรียลไทม์'}</span>
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex gap-1.5 overflow-x-auto pb-2.5">
          {(
            [
              { id: 'overview', label: 'ภาพรวม (Overview)', icon: Activity },
              { id: 'features', label: 'พฤติกรรม & ฟีเจอร์', icon: Sparkles },
              { id: 'pricing', label: 'วางแผนรายเดือน & ROI', icon: DollarSign },
              { id: 'users', label: 'ผู้ใช้ & วงดนตรี', icon: Users },
              {
                id: 'system',
                label: `ระบบ & คิว AWS${
                  data.queueHealth.songs.failed + data.queueHealth.sessions.failed > 0
                    ? ` (${data.queueHealth.songs.failed + data.queueHealth.sessions.failed} พลาด)`
                    : ''
                }`,
                icon: Server,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-white hover:bg-slate-900/70 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* ================= TAB 1: OVERVIEW ================= */}
        {activeTab === 'overview' && (
          <>
            {/* 6 KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ผู้ใช้ทั้งหมด</span>
                <div className="text-2xl font-bold font-mono mt-1">{data.kpis.totalUsers}</div>
                <div className="text-[11px] text-emerald-400 mt-1">
                  +{data.kpis.newUsersInRange} ในช่วงที่เลือก (วันนี้ +{data.kpis.newUsersToday})
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ใช้งานจริง (Active)</span>
                <div className="text-2xl font-bold font-mono mt-1 text-sky-400">
                  {data.kpis.activeUsers7d}
                  <span className="text-xs text-slate-400 font-normal"> / 7 วัน</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  24 ชม.: {data.kpis.activeUsers24h} • 30 วัน: {data.kpis.activeUsers30d}
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">กลับมาใช้ซ้ำ (Retention)</span>
                <div className="text-2xl font-bold font-mono mt-1 text-purple-400">
                  {data.kpis.returningRatePct}%
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  {data.kpis.returningUsersCount} จาก {data.kpis.totalUsers} บัญชี
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">วงดนตรี &amp; เพลง</span>
                <div className="text-2xl font-bold font-mono mt-1">
                  {data.kpis.totalBands} <span className="text-xs text-slate-400 font-normal">วง</span>
                </div>
                <div className="text-[11px] text-amber-300 mt-1">
                  เพลงในคลัง {data.kpis.totalSongs} (+{data.kpis.songsInRange})
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">คลิปซ้อมทั้งหมด</span>
                <div className="text-2xl font-bold font-mono mt-1 text-emerald-400">
                  {data.kpis.totalSessions}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  รวม {data.kpis.totalPracticeMinutes} นาที • {data.kpis.totalHighlights} จุดเตือน
                </div>
              </div>

              {(() => {
                const googleCount = data.authProviders.google;
                const emailCount = data.authProviders.email;
                const otherCount = data.authProviders.other;
                const totalAuth = googleCount + emailCount + otherCount;
                const googlePct = totalAuth > 0 ? Math.round((googleCount / totalAuth) * 100) : 0;
                const emailPct = totalAuth > 0 ? Math.round((emailCount / totalAuth) * 100) : 0;
                return (
                  <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                    <span className="text-[11px] text-slate-400">ช่องทางเข้าสู่ระบบ (Login)</span>
                    <div className="text-xl font-bold font-mono mt-1 flex items-baseline gap-2 flex-wrap">
                      <span className="text-sky-400">Google {googleCount}</span>
                      <span className="text-slate-600 text-sm">/</span>
                      <span className="text-emerald-400">Email {emailCount}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      Google {googlePct}% • Email {emailPct}%
                      {otherCount > 0 ? ` • อื่นๆ ${otherCount}` : ''}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Daily Activity Bar Chart */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-100">
                    ความเคลื่อนไหวรายวัน ({data.dailySeries.length} วันล่าสุด)
                  </h2>
                  <p className="text-xs text-slate-400">
                    เช็กแนวโน้มว่าคนเข้ามาใช้งานจริงต่อเนื่องแค่ไหนหลังปล่อยเว็บ
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      { k: 'sessions', label: 'คลิปซ้อม' },
                      { k: 'songs', label: 'เพิ่มเพลง' },
                      { k: 'newUsers', label: 'สมัครใหม่' },
                      { k: 'events', label: 'Event คลิก/เข้าหน้า' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.k}
                      onClick={() => setChartMetric(item.k)}
                      className={`px-2.5 py-1 rounded-lg border transition ${
                        chartMetric === item.k
                          ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 font-semibold'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-44 flex items-end gap-1 sm:gap-1.5 pt-4 border-b border-slate-800/80 pb-2">
                {data.dailySeries.map((pt) => {
                  const val = pt[chartMetric];
                  const heightPct = val > 0 ? Math.max(8, Math.round((val / maxDailyVal) * 100)) : 3;
                  return (
                    <div
                      key={pt.date}
                      className="flex-1 flex flex-col items-center justify-end h-full group relative"
                      title={`${pt.date}: ${val}`}
                    >
                      <span className="text-[10px] font-mono text-slate-300 opacity-0 group-hover:opacity-100 mb-1 transition">
                        {val}
                      </span>
                      <div
                        className={`w-full max-w-[22px] rounded-t-md transition-all ${
                          val > 0 ? 'bg-sky-500 group-hover:bg-sky-400' : 'bg-slate-800/60'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] font-mono text-slate-500">
                <span>{data.dailySeries[0]?.label || ''}</span>
                <span>{data.dailySeries[Math.floor(data.dailySeries.length / 2)]?.label || ''}</span>
                <span>{data.dailySeries[data.dailySeries.length - 1]?.label || ''}</span>
              </div>
            </div>

            {/* Recent Activity Feed */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-slate-100 mb-3">
                กิจกรรมล่าสุด (25 รายการ)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-[11px] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">ประเภท</th>
                      <th className="py-2 pr-3">ชื่อรายการ</th>
                      <th className="py-2 pr-3">ผู้ใช้งาน / วง</th>
                      <th className="py-2 pr-3">Storage</th>
                      <th className="py-2 pr-3">สถานะ</th>
                      <th className="py-2 text-right">เวลา</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {data.recentActivity.map((item) => (
                      <tr key={`${item.kind}-${item.id}`} className="hover:bg-slate-900/40">
                        <td className="py-2.5 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                              item.kind === 'song'
                                ? 'bg-purple-950 text-purple-300 border border-purple-800/80'
                                : 'bg-sky-950 text-sky-300 border border-sky-800/80'
                            }`}
                          >
                            {item.kind === 'song' ? 'เพลง' : 'ซ้อม'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-200 max-w-[220px] truncate">
                          {item.title}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-400">
                          {item.userName} • <span className="text-slate-300">{item.bandName}</span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              item.storage === 's3'
                                ? 'bg-emerald-950 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {item.storage.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`text-[11px] ${
                              item.status === 'separated' || item.status === 'completed'
                                ? 'text-emerald-400'
                                : item.status === 'failed'
                                  ? 'text-rose-400'
                                  : 'text-amber-400'
                            }`}
                          >
                            {item.status}
                            {item.score !== null ? ` (${item.score}%)` : ''}
                          </span>
                        </td>
                        <td className="py-2.5 text-right text-slate-500 whitespace-nowrap">
                          {formatDateTimeTh(item.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: FEATURES & BEHAVIOR ================= */}
        {activeTab === 'features' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Session & Analysis Breakdown */}
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-5">
                <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Video className="w-4 h-4 text-sky-400" />
                  <span>รูปแบบการใช้งานห้องซ้อมที่คนนิยม</span>
                </h2>
                <CompareBar
                  labelA="บันทึกเสียง (Audio)"
                  countA={data.featureBreakdown.mediaTypes.audio}
                  colorA="bg-sky-500"
                  labelB="เสียง+วิดีโอ (Video)"
                  countB={data.featureBreakdown.mediaTypes.video}
                  colorB="bg-purple-500"
                />
                <CompareBar
                  labelA="ซ้อมรวมวง (Band)"
                  countA={data.featureBreakdown.sessionScopes.band}
                  colorA="bg-rose-500"
                  labelB="ซ้อมเดี่ยว (Personal)"
                  countB={data.featureBreakdown.sessionScopes.personal}
                  colorB="bg-emerald-500"
                />
                <CompareBar
                  labelA="เทียบเพลงต้นฉบับ"
                  countA={data.featureBreakdown.analysisModes.referenceCompare}
                  colorA="bg-amber-500"
                  labelB="ซ้อมอิสระ (Solo BPM)"
                  countB={data.featureBreakdown.analysisModes.soloFree}
                  colorB="bg-cyan-500"
                />
              </div>

              {/* Highlights & Roles Breakdown */}
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-5">
                <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-amber-400" />
                  <span>หมวดจุดผิดที่พบ &amp; ประเภทผู้ใช้</span>
                </h2>

                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-amber-300">จังหวะ (Tempo)</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.highlightTypes.Tempo}
                    </div>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-sky-300">เข้าท่อน (Precision)</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.highlightTypes.Precision}
                    </div>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-purple-300">คีย์ (Key)</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.highlightTypes.Key}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-rose-300">ผู้จัดการวง</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.roles.managers}
                    </div>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-sky-300">สมาชิกในวง</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.roles.members}
                    </div>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-slate-300">ยังไม่มีวง (เดี่ยว)</div>
                    <div className="text-xl font-bold font-mono mt-1">
                      {data.featureBreakdown.roles.soloNoBand}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Instruments */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-slate-100 mb-3">
                ตำแหน่งเครื่องดนตรีของผู้ใช้งาน
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.featureBreakdown.instruments.map((inst) => {
                  const pct =
                    data.kpis.totalUsers > 0
                      ? Math.round((inst.count / data.kpis.totalUsers) * 100)
                      : 0;
                  return (
                    <div
                      key={inst.label}
                      className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1.5"
                    >
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-200 truncate pr-2">{inst.label}</span>
                        <span className="font-mono text-sky-400">
                          {inst.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                        <div className="h-full bg-sky-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Event Telemetry */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-100">
                    สถิติการกดใช้ฟีเจอร์ &amp; การเข้าชมแต่ละหน้า (Event Telemetry)
                  </h2>
                  <p className="text-xs text-slate-400">
                    วัดจริงว่าคนเปิดฟังแยก 7 แทร็ก, ดูกราฟวิเคราะห์เชิงลึก หรือใช้ Metronome บ่อยแค่ไหน
                  </p>
                </div>
                {data.meta.eventsTableReady && (
                  <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-emerald-950 text-emerald-300 border border-emerald-800">
                    {data.featureBreakdown.events.totalEventsInRange} events ในช่วงที่เลือก
                  </span>
                )}
              </div>

              {!data.meta.eventsTableReady ? (
                <div className="bg-amber-950/30 border border-amber-800/70 rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-xs font-bold text-amber-300">
                        ยังไม่ได้สร้างตาราง analytics_events ใน Supabase
                      </h3>
                      <p className="text-[11px] text-slate-300 mt-0.5">
                        กดคัดลอก SQL ด้านล่างไป Run ใน <strong>Supabase → SQL Editor</strong>{' '}
                        เพื่อเริ่มเก็บสถิติการเข้าชมหน้าเว็บและปุ่มฟีเจอร์ต่างๆ ทันที
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(ANALYTICS_EVENTS_SQL);
                        setCopiedSql(true);
                        setTimeout(() => setCopiedSql(false), 2000);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                    >
                      {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSql ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 overflow-x-auto">
                    {ANALYTICS_EVENTS_SQL}
                  </pre>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-slate-200">หน้าที่คนเปิดดูบ่อย</h3>
                    {data.featureBreakdown.events.pageViewsByPath.length === 0 ? (
                      <p className="text-xs text-slate-500">ยังไม่มีข้อมูลการเข้าชมหน้าเว็บ</p>
                    ) : (
                      data.featureBreakdown.events.pageViewsByPath.map((pv) => (
                        <div key={pv.path} className="flex justify-between text-xs border-b border-slate-800/60 pb-1.5">
                          <span className="font-mono text-sky-300">{pv.path}</span>
                          <span className="font-mono text-slate-200">{pv.count} ครั้ง</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold text-slate-200">ฟีเจอร์ที่ถูกกดใช้งาน</h3>
                    {data.featureBreakdown.events.featureClicks.length === 0 ? (
                      <p className="text-xs text-slate-500">ยังไม่มีข้อมูลการกดฟีเจอร์</p>
                    ) : (
                      data.featureBreakdown.events.featureClicks.map((fc) => (
                        <div key={fc.event} className="flex justify-between text-xs border-b border-slate-800/60 pb-1.5">
                          <span className="text-slate-200">{EVENT_LABELS[fc.event] || fc.event}</span>
                          <span className="font-mono text-emerald-300">{fc.count} ครั้ง</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= TAB 3: PRICING & ROI SIMULATOR ================= */}
        {activeTab === 'pricing' && (
          <div className="space-y-6">
            {/* Usage Percentiles */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 space-y-1">
                <span className="text-[11px] text-slate-400">คลิปซ้อม / คน (30 วัน)</span>
                <div className="text-xl font-bold font-mono text-sky-400">
                  เฉลี่ย {data.pricingIntel.sessionsPerActiveUser30d.avg} คลิป
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  Median {data.pricingIntel.sessionsPerActiveUser30d.median} • P75{' '}
                  {data.pricingIntel.sessionsPerActiveUser30d.p75} • Max{' '}
                  {data.pricingIntel.sessionsPerActiveUser30d.max}
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 space-y-1">
                <span className="text-[11px] text-slate-400">เพลงต้นฉบับ / วง</span>
                <div className="text-xl font-bold font-mono text-purple-400">
                  เฉลี่ย {data.pricingIntel.songsPerBand.avg} เพลง
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  Median {data.pricingIntel.songsPerBand.median} • P75{' '}
                  {data.pricingIntel.songsPerBand.p75} • Max {data.pricingIntel.songsPerBand.max}
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 space-y-1">
                <span className="text-[11px] text-slate-400">สมาชิก / วง</span>
                <div className="text-xl font-bold font-mono text-emerald-400">
                  เฉลี่ย {data.pricingIntel.membersPerBand.avg} คน
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  Median {data.pricingIntel.membersPerBand.median} • Max{' '}
                  {data.pricingIntel.membersPerBand.max} • คลิปเฉลี่ย {data.pricingIntel.avgClipDurationSec}s
                </div>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 space-y-1">
                <span className="text-[11px] text-slate-400">ประมาณการต้นทุน AWS/เดือน</span>
                <div className="text-xl font-bold font-mono text-amber-400">
                  ~{data.pricingIntel.estimatedMonthlyInfra.totalThb.toLocaleString()} ฿
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  ~${data.pricingIntel.estimatedMonthlyInfra.totalUsd} ({data.pricingIntel.estimatedMonthlyInfra.estimatedGbStored} GB บน S3)
                </div>
              </div>
            </div>

            {/* Interactive Monthly Plan Simulator */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <span>จำลองแผนจ่ายรายเดือนจากฐานข้อมูลจริง (Paywall &amp; Break-even Simulator)</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    เพิ่ม แก้ไข หรือลบแพ็กเกจได้อย่างอิสระ เพื่อคำนวณจำนวนคนชนเกณฑ์ รายได้ และจุดคุ้มทุนจากข้อมูลผู้ใช้จริง
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="flex items-center gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
                    <span className="text-[11px] text-slate-400 whitespace-nowrap">
                      ต้นทุน AWS/เดือน (฿)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      value={monthlyInfraThb}
                      onChange={(e) => setMonthlyInfraThb(Math.max(0, Number(e.target.value) || 0))}
                      className="w-24 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono text-amber-300 text-right"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={addSimPlan}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>เพิ่มแพ็กเกจ</span>
                  </button>
                </div>
              </div>

              {sim.planResults.length === 0 ? (
                <div className="bg-slate-900/50 border border-dashed border-slate-700 rounded-xl p-6 text-center text-xs text-slate-400">
                  ยังไม่มีแพ็กเกจจำลอง กดปุ่ม <strong className="text-sky-400">+ เพิ่มแพ็กเกจ</strong> ด้านบนเพื่อเริ่มตั้งราคา
                </div>
              ) : (
                <div className="space-y-3">
                  {sim.planResults.map(({ plan, eligibleCount, payingCount, revenueThb, breakEvenCount, unitLabel }) => (
                    <div
                      key={plan.id}
                      className="bg-slate-900/80 border border-slate-800 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
                        <label className="lg:col-span-3 space-y-1 block">
                          <span className="text-[11px] text-slate-400 block">ชื่อแพ็กเกจ</span>
                          <input
                            type="text"
                            value={plan.name}
                            onChange={(e) => updateSimPlan(plan.id, { name: e.target.value })}
                            placeholder="เช่น Solo Pro"
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white"
                          />
                        </label>

                        <label className="lg:col-span-3 space-y-1 block">
                          <span className="text-[11px] text-slate-400 block">เกณฑ์วัดจากฐานข้อมูล</span>
                          <select
                            value={plan.target}
                            onChange={(e) =>
                              updateSimPlan(plan.id, {
                                target: e.target.value as SimPlan['target'],
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                          >
                            <option value="user_clips">คลิปซ้อม / คน (30 วัน)</option>
                            <option value="band_songs">เพลงในคลัง / วง</option>
                          </select>
                        </label>

                        <label className="lg:col-span-2 space-y-1 block">
                          <span className="text-[11px] text-slate-400 block">เกินกว่า (Free Cap)</span>
                          <input
                            type="number"
                            min={0}
                            max={500}
                            value={plan.threshold}
                            onChange={(e) =>
                              updateSimPlan(plan.id, {
                                threshold: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                          />
                        </label>

                        <label className="lg:col-span-2 space-y-1 block">
                          <span className="text-[11px] text-slate-400 block">ราคา (฿/เดือน)</span>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={plan.priceThb}
                            onChange={(e) =>
                              updateSimPlan(plan.id, {
                                priceThb: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-sky-300"
                          />
                        </label>

                        <div className="lg:col-span-2 flex items-end gap-2">
                          <label className="flex-1 space-y-1 block">
                            <span className="text-[11px] text-slate-400 block">อัปเกรด (%)</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={plan.conversionPct}
                              onChange={(e) =>
                                updateSimPlan(plan.id, {
                                  conversionPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-emerald-300"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => removeSimPlan(plan.id)}
                            title="ลบแพ็กเกจนี้"
                            className="p-2 rounded-lg bg-rose-950/60 hover:bg-rose-900/80 border border-rose-800/80 text-rose-300 transition shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400 border-t border-slate-800/80 pt-2">
                        <span>
                          ชนเกณฑ์จริง:{' '}
                          <strong className="font-mono text-slate-200">
                            {eligibleCount} {unitLabel}
                          </strong>
                        </span>
                        <span>
                          คาดว่าจะจ่าย:{' '}
                          <strong className="font-mono text-sky-300">
                            {payingCount} {unitLabel}
                          </strong>
                        </span>
                        <span>
                          รายได้แพ็กเกจนี้:{' '}
                          <strong className="font-mono text-emerald-400">
                            {revenueThb.toLocaleString()} ฿/เดือน
                          </strong>
                        </span>
                        <span>
                          คุ้มทุน AWS ที่:{' '}
                          <strong className="font-mono text-amber-300">
                            {breakEvenCount} {unitLabel}
                          </strong>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
                  <span className="text-[11px] text-slate-400">แพ็กเกจที่จำลอง</span>
                  <div className="text-lg font-bold font-mono mt-1">
                    {simPlans.length} แพ็กเกจ
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    ชนเกณฑ์ {sim.totalEligible} ราย • คาดว่าจะจ่าย {sim.totalPaying} ราย
                  </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
                  <span className="text-[11px] text-slate-400">รายได้คาดการณ์รวม / เดือน</span>
                  <div className="text-2xl font-bold font-mono text-sky-400 mt-1">
                    {sim.totalRevenueThb.toLocaleString()} ฿
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    รวมทุกแพ็กเกจที่ตั้งค่าไว้ด้านบน
                  </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
                  <span className="text-[11px] text-slate-400">กำไรสุทธิคาดการณ์ / เดือน</span>
                  <div
                    className={`text-2xl font-bold font-mono mt-1 ${
                      sim.profitThb >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {sim.profitThb >= 0 ? '+' : ''}
                    {sim.profitThb.toLocaleString()} ฿
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    หักต้นทุน {monthlyInfraThb.toLocaleString()} ฿ แล้ว
                  </div>
                </div>

                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
                  <span className="text-[11px] text-slate-400">จุดคุ้มทุนค่า AWS (เฉลี่ย)</span>
                  <div className="text-lg font-bold font-mono text-amber-300 mt-1">
                    {sim.blendedBreakEven} ราย
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    ถึงจุดนี้เว็บเลี้ยงตัวเองได้ 100%
                  </div>
                </div>
              </div>
            </div>

            {/* Auto Recommendations */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>คำแนะนำจากข้อมูลการใช้งานจริงของคุณ</span>
              </h2>
              <ul className="space-y-2">
                {data.pricingIntel.recommendations.map((rec, idx) => (
                  <li
                    key={idx}
                    className="text-xs text-slate-200 bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5 leading-relaxed"
                  >
                    • {rec}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* ================= TAB 4: USERS & BANDS ================= */}
        {activeTab === 'users' && (
          <div className="space-y-6">
            {/* Admin Management Card */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>จัดการผู้ดูแลระบบ (Admins • {data.admins.length} คน)</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    เพิ่มหรือถอดสิทธิ์ผู้ดูแลที่สามารถเข้ามาดูหน้า /admin และจัดการคิวงานได้
                  </p>
                </div>
              </div>

              {!data.meta.adminUsersTableReady && (
                <div className="bg-amber-950/30 border border-amber-800/70 rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className="text-xs font-bold text-amber-300">
                        ยังไม่ได้สร้างตาราง admin_users ใน Supabase
                      </h3>
                      <p className="text-[11px] text-slate-300 mt-0.5">
                        กดคัดลอก SQL ด้านล่างไป Run ใน <strong>Supabase → SQL Editor</strong>{' '}
                        เพื่อเปิดใช้การเพิ่ม/ลบ Admin จากหน้าเว็บได้ทันที
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(ADMIN_USERS_SQL);
                        setCopiedAdminSql(true);
                        setTimeout(() => setCopiedAdminSql(false), 2000);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
                    >
                      {copiedAdminSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedAdminSql ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 overflow-x-auto">
                    {ADMIN_USERS_SQL}
                  </pre>
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const clean = newAdminEmail.trim().toLowerCase();
                  if (!clean) return;
                  const ok = await runAdminAction(
                    {
                      action: 'add_admin',
                      email: clean,
                      note: newAdminNote.trim() || null,
                    },
                    'add-admin-form',
                    `เพิ่ม ${clean} เป็น Admin เรียบร้อยแล้ว`
                  );
                  if (ok) {
                    setNewAdminEmail('');
                    setNewAdminNote('');
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5"
              >
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="อีเมลของผู้ที่จะตั้งเป็น Admin (เช่น friend@gmail.com)"
                  className="sm:col-span-5 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={newAdminNote}
                  onChange={(e) => setNewAdminNote(e.target.value)}
                  placeholder="หมายเหตุ / ตำแหน่ง (ไม่บังคับ)"
                  className="sm:col-span-4 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  disabled={actionBusyId === 'add-admin-form' || !newAdminEmail.trim()}
                  className="sm:col-span-3 flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-xs transition"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{actionBusyId === 'add-admin-form' ? 'กำลังเพิ่ม...' : 'เพิ่ม Admin'}</span>
                </button>
              </form>

              <div className="space-y-2">
                {data.admins.map((adm) => {
                  const isSelf = adm.email === data.meta.adminEmail.toLowerCase();
                  return (
                    <div
                      key={adm.email}
                      className="flex items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-semibold text-slate-100">{adm.email}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                            ADMIN
                          </span>
                          {isSelf && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-950 text-sky-300">
                              คุณ
                            </span>
                          )}
                        </div>
                        {adm.source === 'db' && (adm.note || adm.addedBy || adm.createdAt) && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {adm.note ? `${adm.note} • ` : ''}
                            {adm.addedBy ? `เพิ่มโดย: ${adm.addedBy}` : ''}
                            {adm.createdAt ? ` • ${formatDateTimeTh(adm.createdAt)}` : ''}
                          </div>
                        )}
                      </div>

                      {adm.source === 'db' && !isSelf && (
                        <button
                          type="button"
                          disabled={actionBusyId === `rm-admin-${adm.email}`}
                          onClick={() =>
                            runAdminAction(
                              { action: 'remove_admin', email: adm.email },
                              `rm-admin-${adm.email}`,
                              `ถอดสิทธิ์ Admin ของ ${adm.email} แล้ว`
                            )
                          }
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 border border-rose-800 text-rose-200 text-[11px] font-semibold shrink-0 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>ลบสิทธิ์</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bands Table */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-slate-100 mb-3">
                วงดนตรีทั้งหมด ({data.topBands.length} วง)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-[11px] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">ชื่อวง</th>
                      <th className="py-2 pr-3">รหัสเชิญ</th>
                      <th className="py-2 pr-3 text-right">สมาชิก</th>
                      <th className="py-2 pr-3 text-right">เพลง</th>
                      <th className="py-2 pr-3 text-right">คลิปซ้อม</th>
                      <th className="py-2 text-right">ใช้งานล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {data.topBands.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-900/40">
                        <td className="py-2.5 pr-3 font-semibold text-slate-100">
                          {b.name}
                          {b.isDemo && (
                            <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800">
                              DEMO
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-sky-300">{b.inviteCode}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{b.membersCount}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">{b.songsCount}</td>
                        <td className="py-2.5 pr-3 text-right font-mono text-emerald-400">
                          {b.sessionsCount}
                        </td>
                        <td className="py-2.5 text-right text-slate-400">
                          {formatDateTimeTh(b.lastActivityAt || b.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Users Table */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-slate-100">
                  รายชื่อผู้ใช้งานทั้งหมด ({filteredUsers.length} คน)
                </h2>
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="ค้นหาชื่อ, อีเมล, เครื่องดนตรี..."
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-[11px] text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">ชื่อ / อีเมล</th>
                      <th className="py-2 pr-3">Login</th>
                      <th className="py-2 pr-3">ตำแหน่ง</th>
                      <th className="py-2 pr-3 text-right">ซ้อม 30 วัน (รวม)</th>
                      <th className="py-2 text-right">เข้าล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-900/40">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-100">{u.fullName}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{u.email}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                            {u.provider}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-300">{u.instrument}</td>
                        <td className="py-2.5 pr-3 text-right font-mono">
                          <span className="text-sky-400">{u.sessions30d}</span>{' '}
                          <span className="text-slate-500">({u.sessionsCount})</span>
                        </td>
                        <td className="py-2.5 text-right text-slate-400 whitespace-nowrap">
                          {formatDateTimeTh(u.lastSignInAt || u.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ================= TAB 5: SYSTEM & QUEUE ================= */}
        {activeTab === 'system' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Queue Health */}
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Server className="w-4 h-4 text-emerald-400" />
                  <span>สถานะคิวประมวลผลบน AWS EC2 (รวมทุกวง)</span>
                </h2>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="text-slate-400">เพลงแยก 7 แทร็ก</div>
                    <div className="flex justify-between">
                      <span>เสร็จแล้ว (separated)</span>
                      <strong className="font-mono text-emerald-400">
                        {data.queueHealth.songs.separated}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>กำลังแยก (processing)</span>
                      <strong className="font-mono text-amber-400">
                        {data.queueHealth.songs.processing}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>รอคิว (pending)</span>
                      <strong className="font-mono text-sky-400">
                        {data.queueHealth.songs.pending_separation}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>ล้มเหลว (failed)</span>
                      <strong className="font-mono text-rose-400">
                        {data.queueHealth.songs.failed}
                      </strong>
                    </div>
                  </div>

                  <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1">
                    <div className="text-slate-400">วิเคราะห์คลิปซ้อม</div>
                    <div className="flex justify-between">
                      <span>เสร็จแล้ว (completed)</span>
                      <strong className="font-mono text-emerald-400">
                        {data.queueHealth.sessions.completed}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>กำลังวิเคราะห์</span>
                      <strong className="font-mono text-amber-400">
                        {data.queueHealth.sessions.processing}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>รอคิว (pending)</span>
                      <strong className="font-mono text-sky-400">
                        {data.queueHealth.sessions.pending_analysis}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span>ล้มเหลว (failed)</span>
                      <strong className="font-mono text-rose-400">
                        {data.queueHealth.sessions.failed}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Storage Health */}
              {(() => {
                const { songsS3, songsSupabase, sessionsS3, sessionsSupabase } =
                  data.queueHealth.storage;
                const totalS3 = songsS3 + sessionsS3;
                const totalSupabase = songsSupabase + sessionsSupabase;
                const allMigrated = totalSupabase === 0;
                return (
                  <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                        <HardDrive className="w-4 h-4 text-sky-400" />
                        <span>ที่เก็บไฟล์เสียงและวิดีโอ (AWS S3 vs Supabase)</span>
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full font-semibold border ${
                          allMigrated
                            ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
                            : 'bg-amber-950/70 text-amber-300 border-amber-800'
                        }`}
                      >
                        {allMigrated ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>ย้ายขึ้น AWS S3 ครบ 100%</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3 h-3" />
                            <span>มีไฟล์ค้างบน Supabase {totalSupabase} ไฟล์</span>
                          </>
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1.5">
                        <div className="text-slate-400">AWS S3 (พื้นที่หลัก)</div>
                        <div className="flex justify-between">
                          <span>เพลงต้นฉบับ</span>
                          <strong className="font-mono text-emerald-400">{songsS3}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>คลิปซ้อม</span>
                          <strong className="font-mono text-emerald-400">{sessionsS3}</strong>
                        </div>
                        <div className="flex justify-between border-t border-slate-800 pt-1.5">
                          <span className="text-slate-300">รวมบน S3</span>
                          <strong className="font-mono text-emerald-300">{totalS3} ไฟล์</strong>
                        </div>
                      </div>

                      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1.5">
                        <div className="text-slate-400">Supabase Storage (เดิม)</div>
                        <div className="flex justify-between">
                          <span>เพลงต้นฉบับ</span>
                          <strong
                            className={`font-mono ${
                              songsSupabase === 0 ? 'text-slate-400' : 'text-amber-400'
                            }`}
                          >
                            {songsSupabase}
                          </strong>
                        </div>
                        <div className="flex justify-between">
                          <span>คลิปซ้อม</span>
                          <strong
                            className={`font-mono ${
                              sessionsSupabase === 0 ? 'text-slate-400' : 'text-amber-400'
                            }`}
                          >
                            {sessionsSupabase}
                          </strong>
                        </div>
                        <div className="flex justify-between border-t border-slate-800 pt-1.5">
                          <span className="text-slate-300">คงค้างบน Supabase</span>
                          <strong
                            className={`font-mono ${
                              allMigrated ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {totalSupabase} ไฟล์
                          </strong>
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400">
                      ทั้งหมด {totalSongsStorage + totalSessStorage} ไฟล์ (เพลง {totalSongsStorage} • คลิปซ้อม{' '}
                      {totalSessStorage}) — ไฟล์ใหม่ทั้งหมดถูกอัปโหลดขึ้น AWS S3 อัตโนมัติ
                    </p>
                  </div>
                );
              })()}
            </div>

            {/* Failed Songs */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-bold text-slate-100">
                  เพลงที่แยกเสียงไม่สำเร็จ ({data.queueHealth.failedSongs.length})
                </h2>
                {data.queueHealth.failedSongs.length > 0 && (
                  <button
                    disabled={actionBusyId === 'retry-all-songs'}
                    onClick={() =>
                      runAdminAction(
                        { action: 'retry_all_failed_songs' },
                        'retry-all-songs',
                        'ส่งเพลงที่ failed ทั้งหมดเข้าคิว AWS ใหม่แล้ว'
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ส่งใหม่ทั้งหมด</span>
                  </button>
                )}
              </div>
              {data.queueHealth.failedSongs.length === 0 ? (
                <p className="text-xs text-emerald-400">ไม่มีเพลงที่ failed ในระบบ</p>
              ) : (
                <div className="space-y-2">
                  {data.queueHealth.failedSongs.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-100">{s.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {s.bandName} • {formatDateTimeTh(s.created_at)}
                        </div>
                      </div>
                      <button
                        disabled={actionBusyId === `song-${s.id}`}
                        onClick={() =>
                          runAdminAction(
                            { action: 'retry_song', id: s.id },
                            `song-${s.id}`,
                            `ส่งเพลง "${s.title}" เข้าคิวแยกเสียงใหม่แล้ว`
                          )
                        }
                        className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-semibold"
                      >
                        Retry
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Failed Sessions */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-bold text-slate-100">
                  คลิปซ้อมที่วิเคราะห์ไม่สำเร็จ ({data.queueHealth.failedSessions.length})
                </h2>
                {data.queueHealth.failedSessions.length > 0 && (
                  <button
                    disabled={actionBusyId === 'retry-all-sess'}
                    onClick={() =>
                      runAdminAction(
                        { action: 'retry_all_failed_sessions' },
                        'retry-all-sess',
                        'ส่งคลิปซ้อมที่ failed ทั้งหมดเข้าคิว AWS ใหม่แล้ว'
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ส่งใหม่ทั้งหมด</span>
                  </button>
                )}
              </div>
              {data.queueHealth.failedSessions.length === 0 ? (
                <p className="text-xs text-emerald-400">ไม่มีคลิปซ้อมที่ failed ในระบบ</p>
              ) : (
                <div className="space-y-2">
                  {data.queueHealth.failedSessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100">{s.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {s.userName} • {s.bandName} • {formatDateTimeTh(s.created_at)}
                        </div>
                        <div className="text-[11px] text-rose-400 truncate">{s.error}</div>
                      </div>
                      <button
                        disabled={actionBusyId === `sess-${s.id}`}
                        onClick={() =>
                          runAdminAction(
                            { action: 'retry_session', id: s.id },
                            `sess-${s.id}`,
                            `ส่งคลิป "${s.title}" เข้าคิววิเคราะห์ใหม่แล้ว`
                          )
                        }
                        className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-semibold shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
