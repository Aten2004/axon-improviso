'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
import SmartHighlightsModal from '@/components/SmartHighlightsModal';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  MessageSquare,
  Crown,
  User,
  Send,
  Check,
  Loader2,
  BarChart2,
  RefreshCw,
  TrendingUp,
  Trash2,
  X,
  CheckCircle2,
  Music2,
  Clock,
  Activity,
  Copy,
  Download,
  Share2,
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Maximize2,
  Film,
  Headphones,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';
import { SessionTelemetry, triggerSessionAnalysis } from '@/lib/api';

interface PracticeSession {
  id: string;
  user_id: string;
  band_id: string | null;
  title: string;
  session_title?: string;
  bpm: number;
  key_signature: string;
  media_url: string | null;
  media_type: string;
  accuracy?: number | null;
  accuracy_score?: number | null;
  bpm_stability?: number | null;
  practice_duration?: number | null;
  duration_seconds?: number | null;
  warping_path_json?: SessionTelemetry | null;
  flagged_errors_count: number | null;
  manager_note: string | null;
  status: string;
  created_at: string;
}

interface SmartHighlight {
  id: string;
  session_id: string;
  timestamp_str: string;
  timestamp_seconds: number;
  time_seconds?: number;
  error_type: string;
  description: string;
}

interface MemberOption {
  id: string;
  full_name: string;
  instrument: string;
}

function getCategoryMeta(errorType: string) {
  if (errorType === 'Key') {
    return {
      shortLabel: 'คีย์ / โน้ต',
      label: 'คีย์ / ระดับเสียง (Key)',
      badgeClass: 'bg-purple-950/90 text-purple-300 border-purple-700/80',
      dotColor: 'bg-purple-400',
    };
  }
  if (errorType === 'Tempo') {
    return {
      shortLabel: 'จังหวะ',
      label: 'จังหวะเร่ง-ช้า (Tempo)',
      badgeClass: 'bg-amber-950/90 text-amber-300 border-amber-700/80',
      dotColor: 'bg-amber-400',
    };
  }
  return {
    shortLabel: 'เข้าท่อน',
    label: 'ความแม่นยำการเข้าท่อน (Precision)',
    badgeClass: 'bg-sky-950/90 text-sky-300 border-sky-700/80',
    dotColor: 'bg-sky-400',
  };
}

function formatPlayerTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isVideoMedia(session: PracticeSession): boolean {
  if (session.media_type === 'video') return true;
  const url = (session.media_url || '').toLowerCase();
  return /\.(mp4|mov|webm|mkv|avi)(\?|$)/.test(url);
}

function PracticeStackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlSessionId = searchParams.get('sessionId');
  const urlMemberId = searchParams.get('memberId');
  const { isManager, bandId, userName } = useUserRole();

  const [members, setMembers] = useState<MemberOption[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string>(urlMemberId || '');

  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<PracticeSession | null>(null);
  const [highlights, setHighlights] = useState<SmartHighlight[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeErrorTab, setActiveErrorTab] = useState<'All' | 'Tempo' | 'Precision' | 'Key'>('All');
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);

  // สถานะเครื่องเล่นสื่อแบบฝังในหน้า (YouTube-style Video / Studio Audio Player)
  const playerRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState<PracticeSession | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [managerNoteInput, setManagerNoteInput] = useState('');
  const [isNoteUpdated, setIsNoteUpdated] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 3000);
  };

  const roleTheme = isManager
    ? {
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        accentText: 'text-rose-400',
        accentBg: 'bg-rose-500',
        highlightBorder: 'border-slate-800 hover:border-rose-700/80',
        activeCard: 'bg-rose-950/35 border-rose-500/80',
        highlightBadge: 'bg-rose-950/90 text-rose-300 border-rose-800',
        spinner: 'text-rose-500',
        chartLine: '#f43f5e',
      }
    : {
        primaryBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        accentText: 'text-sky-400',
        accentBg: 'bg-sky-400',
        highlightBorder: 'border-slate-800 hover:border-sky-700/80',
        activeCard: 'bg-sky-950/35 border-sky-500/80',
        highlightBadge: 'bg-sky-950/90 text-sky-300 border-sky-800',
        spinner: 'text-sky-400',
        chartLine: '#0ea5e9',
      };

  useEffect(() => {
    if (urlMemberId) setSelectedMemberId(urlMemberId);
  }, [urlMemberId]);

  useEffect(() => {
    const fetchMembers = async () => {
      if (!isManager || !bandId) return;
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, full_name, instrument')
          .eq('band_id', bandId);

        if (error) throw error;
        if (data && data.length > 0) {
          setMembers(data);
          if (urlMemberId && data.some((m) => m.id === urlMemberId)) {
            setSelectedMemberId(urlMemberId);
          } else if (!selectedMemberId || !data.some((m) => m.id === selectedMemberId)) {
            setSelectedMemberId(data[0].id);
          }
        }
      } catch (err: any) {
        console.error('Fetch members error:', err.message);
      }
    };
    fetchMembers();
  }, [isManager, bandId, urlMemberId]);

  const fetchSessions = async (keepSelection = true) => {
    if (!keepSelection) setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const targetMemberId = isManager ? (selectedMemberId || urlMemberId) : null;
      if (isManager && !targetMemberId) {
        setLoading(false);
        return;
      }

      let query = supabase.from('practice_sessions').select('*');

      if (isManager && targetMemberId) {
        query = query.eq('user_id', targetMemberId);
      } else if (bandId) {
        query = query.or(`user_id.eq.${user.id},and(band_id.eq.${bandId},session_scope.eq.band)`);
      } else {
        query = query.eq('user_id', user.id);
      }

      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) throw error;

      const sessionList: PracticeSession[] = data || [];
      setSessions(sessionList);

      if (sessionList.length > 0) {
        if (selectedSession && sessionList.some((s) => s.id === selectedSession.id)) {
          const current = sessionList.find((s) => s.id === selectedSession.id);
          setSelectedSession(current || sessionList[0]);
        } else if (urlSessionId) {
          const matched = sessionList.find((s) => s.id === urlSessionId);
          setSelectedSession(matched || sessionList[0]);
        } else {
          setSelectedSession(sessionList[0]);
        }
      } else {
        setSelectedSession(null);
      }
    } catch (err: any) {
      console.error('Fetch sessions error:', err.message);
    } finally {
      if (!keepSelection) setLoading(false);
    }
  };

  useEffect(() => {
    if (isManager && !selectedMemberId && !urlMemberId) return;
    fetchSessions(false);
  }, [selectedMemberId, isManager, urlSessionId, urlMemberId]);

  useEffect(() => {
    if (selectedSession?.status !== 'pending_analysis') return;
    const poll = setInterval(() => {
      fetchSessions(true);
    }, 3000);
    return () => clearInterval(poll);
  }, [selectedSession?.id, selectedSession?.status]);

  useEffect(() => {
    if (!selectedSession?.id) return;

    const sessionChannel = supabase
      .channel(`realtime:practice_session:${selectedSession.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'practice_sessions',
          filter: `id=eq.${selectedSession.id}`,
        },
        (payload: any) => {
          if (payload.new) {
            setSelectedSession((prev) => (prev ? { ...prev, ...payload.new } : payload.new));
            setSessions((prev) =>
              prev.map((s) => (s.id === payload.new.id ? { ...s, ...payload.new } : s))
            );
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(sessionChannel);
    };
  }, [selectedSession?.id]);

  useEffect(() => {
    const fetchHighlights = async () => {
      if (!selectedSession?.id) {
        setHighlights([]);
        return;
      }
      const { data, error } = await supabase
        .from('smart_highlights')
        .select('*')
        .eq('session_id', selectedSession.id);

      if (!error && data) {
        const normalized: SmartHighlight[] = data
          .map((h: any) => ({
            id: h.id,
            session_id: h.session_id,
            timestamp_str: h.timestamp_str,
            timestamp_seconds: Number(h.time_seconds ?? h.timestamp_seconds ?? 0),
            time_seconds: Number(h.time_seconds ?? h.timestamp_seconds ?? 0),
            error_type: h.error_type,
            description: h.description,
          }))
          .sort((a, b) => a.timestamp_seconds - b.timestamp_seconds);

        setHighlights(normalized);
      }
    };

    fetchHighlights();
  }, [selectedSession?.id, selectedSession?.status]);

  // รีเซ็ตสถานะ Player เมื่อเปลี่ยนรอบซ้อม
  useEffect(() => {
    setManagerNoteInput('');
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(Number(selectedSession?.duration_seconds || selectedSession?.practice_duration || 0));
    setMediaError(false);
    setMediaLoading(Boolean(selectedSession?.media_url));
    setActiveHighlightId(null);
    setActiveErrorTab('All');
    if (playerRef.current) {
      playerRef.current.pause();
      playerRef.current.currentTime = 0;
      playerRef.current.playbackRate = playbackRate;
    }
  }, [selectedSession?.id]);

  // ฟังก์ชันควบคุม Media Player (YouTube-style & Studio Audio)
  const togglePlayPause = async () => {
    const el = playerRef.current;
    if (!el) return;
    try {
      if (el.paused) {
        await el.play();
        setIsPlaying(true);
      } else {
        el.pause();
        setIsPlaying(false);
      }
    } catch {
      setMediaError(true);
    }
  };

  const seekToSecond = async (sec: number, highlightId?: string) => {
    if (highlightId) setActiveHighlightId(highlightId);
    const el = playerRef.current;
    if (!el) return;
    const target = Math.max(0, sec - 1); // ถอยก่อนจุดพลาด 1 วินาทีเพื่อให้ฟังทัน
    try {
      el.currentTime = target;
      setCurrentTime(target);
      await el.play();
      setIsPlaying(true);
      // เลื่อนหน้าจอขึ้นไปที่ตัวเล่นด้านบนแบบนุ่มนวล
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      setCurrentTime(target);
    }
  };

  const skipSeconds = (delta: number) => {
    const el = playerRef.current;
    if (!el) return;
    const dur = el.duration || mediaDuration || 0;
    const next = Math.max(0, Math.min(dur, el.currentTime + delta));
    el.currentTime = next;
    setCurrentTime(next);
  };

  const getSafeDuration = (): number => {
    const elDur = playerRef.current?.duration;
    if (elDur && Number.isFinite(elDur) && elDur > 0) return elDur;
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) return mediaDuration;
    const dbDur = Number(selectedSession?.duration_seconds || selectedSession?.practice_duration || 0);
    return Number.isFinite(dbDur) && dbDur > 0 ? dbDur : 0;
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = playerRef.current;
    const dur = getSafeDuration();
    if (!el || dur <= 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || rect.width <= 0) return;

    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * dur;

    if (Number.isFinite(target) && target >= 0) {
      el.currentTime = target;
      setCurrentTime(target);
    }
  };

  const cyclePlaybackRate = () => {
    const rates = [0.75, 1, 1.25];
    const nextRate = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(nextRate);
    if (playerRef.current) {
      playerRef.current.playbackRate = nextRate;
    }
  };

  const toggleMute = () => {
    if (!playerRef.current) return;
    playerRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const handleFullscreen = () => {
    const el = playerRef.current as HTMLVideoElement | null;
    if (el && el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  const reloadMediaSource = () => {
    if (!playerRef.current || !selectedSession?.media_url) return;
    setMediaError(false);
    setMediaLoading(true);
    const sep = selectedSession.media_url.includes('?') ? '&' : '?';
    playerRef.current.src = `${selectedSession.media_url}${sep}t=${Date.now()}`;
    playerRef.current.load();
  };

  // สร้างข้อความสรุปจุดแก้ไขทั้งหมดของเพลงที่เลือก
  const buildErrorSummaryText = () => {
    if (!selectedSession) return '';
    const songTitle = selectedSession.title || selectedSession.session_title || 'รอบซ้อม';
    const dateStr = new Date(selectedSession.created_at).toLocaleDateString('th-TH', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const accVal = selectedSession.accuracy_score ?? selectedSession.accuracy;
    const accStr = accVal != null ? `${Number(accVal).toFixed(1)}%` : 'รอประมวลผล';
    const stabStr =
      selectedSession.bpm_stability != null
        ? `${Number(selectedSession.bpm_stability).toFixed(1)}%`
        : 'รอประมวลผล';
    const tel = selectedSession.warping_path_json;
    const detectedKey = tel?.detected_key || selectedSession.key_signature;
    const refKey = tel?.reference_key || selectedSession.key_signature;
    const keyStatus =
      tel?.key_match === false
        ? `ไม่ตรงต้นฉบับ (เล่น ${detectedKey} / ต้นฉบับ ${refKey})`
        : `ตรงตามคีย์ (${detectedKey})`;

    const lines: string[] = [
      `🎸 สรุปผลวิเคราะห์การซ้อม A.X.O.N. Improviso`,
      `• เพลง/รอบซ้อม: ${songTitle} (${dateStr})`,
      `• ความแม่นยำรวม: ${accStr} | ความนิ่งจังหวะ: ${stabStr} (BPM: ${selectedSession.bpm})`,
      `• คีย์เพลง: ${keyStatus}`,
      ``,
      `📌 จุดที่ควรแก้ไขทั้งหมด (${highlights.length} รายการ):`,
    ];

    if (highlights.length === 0) {
      lines.push(`- ไม่พบจุดหลุดจังหวะหรือคีย์เพี้ยนที่เกินเกณฑ์ในรอบซ้อมนี้`);
    } else {
      highlights.forEach((h, idx) => {
        const meta = getCategoryMeta(h.error_type);
        lines.push(`${idx + 1}. [${h.timestamp_str}] ${meta.label} — ${h.description}`);
      });
    }

    if (selectedSession.manager_note) {
      lines.push(``, `💬 คำแนะนำจากผู้จัดการวง: ${selectedSession.manager_note}`);
    }

    return lines.join('\n');
  };

  const handleCopyErrorSummary = async () => {
    const text = buildErrorSummaryText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedReport(true);
      showToast('คัดลอกสรุปจุดแก้ทั้งหมดลงคลิปบอร์ดแล้ว', 'success');
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      showToast('ไม่สามารถคัดลอกข้อความได้', 'error');
    }
  };

  const handleShareErrorSummary = async () => {
    const text = buildErrorSummaryText();
    if (!text || !selectedSession) return;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `จุดแก้ไขการซ้อม: ${selectedSession.title || 'A.X.O.N.'}`,
          text,
        });
        return;
      } catch {
        // Fallback Copy
      }
    }
    await handleCopyErrorSummary();
  };

  const handleDownloadErrorsCsv = () => {
    if (!selectedSession) return;
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;

    const songTitle = selectedSession.title || selectedSession.session_title || 'รอบซ้อม';
    const dateStr = new Date(selectedSession.created_at).toLocaleDateString('th-TH');
    const accVal = selectedSession.accuracy_score ?? selectedSession.accuracy ?? '';
    const stabVal = selectedSession.bpm_stability ?? '';
    const tel = selectedSession.warping_path_json;
    const detectedKey = tel?.detected_key || selectedSession.key_signature;
    const refKey = tel?.reference_key || selectedSession.key_signature;
    const managerNote = selectedSession.manager_note || '';

    const headers = [
      'ลำดับ',
      'ชื่อเพลง/รอบซ้อม',
      'วันที่ซ้อม',
      'BPM เป้าหมาย',
      'คีย์อ้างอิง',
      'คีย์ที่ตรวจพบ',
      'ความแม่นยำรวม (%)',
      'ความนิ่งจังหวะ (%)',
      'ช่วงเวลา (Timestamp)',
      'วินาทีที่ (Seconds)',
      'หมวดหมู่ข้อผิดพลาด',
      'รายละเอียดจุดแก้ไข',
      'คำแนะนำผู้จัดการวง',
    ];

    const rows =
      highlights.length > 0
        ? highlights.map((h, idx) => [
            idx + 1,
            songTitle,
            dateStr,
            selectedSession.bpm,
            refKey,
            detectedKey,
            accVal,
            stabVal,
            h.timestamp_str,
            h.timestamp_seconds,
            h.error_type,
            h.description,
            managerNote,
          ])
        : [[1, songTitle, dateStr, selectedSession.bpm, refKey, detectedKey, accVal, stabVal, '00:00', 0, 'Pass', 'ไม่พบจุดบกพร่อง', managerNote]];

    const csvContent = '\uFEFF' + [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeFileName = songTitle.replace(/[\\/:*?"<>|]/g, '_').trim() || 'session';
    link.href = url;
    link.setAttribute('download', `AXON_SmartHighlights_${safeFileName}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`ดาวน์โหลดไฟล์ CSV (${highlights.length} จุดแก้ไข) เรียบร้อยแล้ว`, 'success');
  };

  const handleReanalyzeSession = async () => {
    if (!selectedSession?.id) return;
    setReanalyzing(true);
    try {
      const { error } = await supabase
        .from('practice_sessions')
        .update({ status: 'pending_analysis' })
        .eq('id', selectedSession.id);

      if (error) throw error;
      setSelectedSession((prev) => (prev ? { ...prev, status: 'pending_analysis' } : null));
      triggerSessionAnalysis(selectedSession.id);
      showToast('ส่งคำสั่งวิเคราะห์รอบซ้อมใหม่เรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ส่งคำสั่งไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setReanalyzing(false);
    }
  };

  const handleSaveManagerNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession?.id || !managerNoteInput.trim()) return;

    setSavingNote(true);
    try {
      const cleanNote = managerNoteInput.trim();
      const { data, error } = await supabase
        .from('practice_sessions')
        .update({ manager_note: cleanNote })
        .eq('id', selectedSession.id)
        .select();

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('ไม่สามารถบันทึกได้เนื่องจากสิทธิ์ RLS');

      setSelectedSession((prev) => (prev ? { ...prev, manager_note: cleanNote } : null));
      setManagerNoteInput('');
      setIsNoteUpdated(true);
      setTimeout(() => setIsNoteUpdated(false), 2000);
      showToast('บันทึกคำแนะนำเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingSession) return;
    setIsDeleting(true);

    try {
      if (deletingSession.media_url) {
        try {
          const urlParts = deletingSession.media_url.split('/practice-recordings/');
          if (urlParts.length > 1) {
            const storagePath = decodeURIComponent(urlParts[1]);
            await supabase.storage.from('practice-recordings').remove([storagePath]);
          }
        } catch {
          // Ignore storage error
        }
      }

      await supabase.from('smart_highlights').delete().eq('session_id', deletingSession.id);
      const { error } = await supabase.from('practice_sessions').delete().eq('id', deletingSession.id);
      if (error) throw error;

      const updatedList = sessions.filter((s) => s.id !== deletingSession.id);
      setSessions(updatedList);
      if (selectedSession?.id === deletingSession.id) {
        setSelectedSession(updatedList.length > 0 ? updatedList[0] : null);
      }

      setDeletingSession(null);
      showToast('ลบรอบซ้อมเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ลบไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredHighlights = highlights.filter((h) => {
    if (activeErrorTab === 'All') return true;
    return h.error_type === activeErrorTab;
  });

  const chartSessions = [...sessions]
    .filter((s) => s.accuracy_score !== null || s.accuracy !== null)
    .slice(0, 6)
    .reverse();

  const selectedMemberName = members.find((m) => m.id === selectedMemberId)?.full_name;
  const currentAccuracy = selectedSession?.accuracy_score ?? selectedSession?.accuracy ?? null;
  const telemetry = selectedSession?.warping_path_json || null;
  const keyHighlight = highlights.find((h) => h.error_type === 'Key');
  const effectiveDuration = mediaDuration > 0 ? mediaDuration : Number(selectedSession?.duration_seconds || 0);
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div className="min-h-screen w-full bg-[#080d1a] text-white flex flex-col pb-32 md:pb-12">
      <TopHeader />

      {toast && (
        <div
          className="fixed top-5 right-5 z-50 flex items-center space-x-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md text-xs font-semibold"
          style={{
            backgroundColor: toast.type === 'success' ? '#062817ee' : '#2a0b12ee',
            borderColor: toast.type === 'success' ? '#10b98188' : '#f43f5e88',
            color: toast.type === 'success' ? '#6ee7b7' : '#fda4af',
          }}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="ml-2 text-slate-400 hover:text-white p-0.5 rounded-lg">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* 1. Header และตัวเลือกรอบซ้อม */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">ผลวิเคราะห์การซ้อม</h1>
              {isManager && (
                <span className="text-[10px] bg-rose-950 border border-rose-800 text-rose-300 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                  <Crown className="w-3 h-3 text-rose-400" />
                  <span>Manager</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {isManager
                ? `กำลังตรวจรอบซ้อมของ ${selectedMemberName || 'สมาชิกในวง'}`
                : `สรุปคะแนนและจุดที่ควรปรับปรุงของ ${userName}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isManager && members.length > 0 && (
              <div className="flex items-center space-x-1.5 bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs">
                <User className="w-3.5 h-3.5 text-rose-400" />
                <select
                  value={selectedMemberId}
                  onChange={(e) => {
                    const newId = e.target.value;
                    setSelectedMemberId(newId);
                    router.replace(`/stack?memberId=${newId}`);
                  }}
                  className="bg-transparent text-white focus:outline-none cursor-pointer"
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[#0f1422]">
                      {m.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {sessions.length > 0 && (
              <div className="flex items-center space-x-1.5 bg-slate-900 border border-slate-800 rounded-xl pl-3 pr-1 py-1 text-xs">
                <select
                  value={selectedSession?.id || ''}
                  onChange={(e) => {
                    const found = sessions.find((s) => s.id === e.target.value);
                    if (found) setSelectedSession(found);
                  }}
                  className="bg-transparent text-white font-semibold focus:outline-none cursor-pointer max-w-[190px] truncate mr-1"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id} className="bg-[#0f1422]">
                      {s.title || s.session_title || 'รอบซ้อม'} ({new Date(s.created_at).toLocaleDateString('th-TH')})
                    </option>
                  ))}
                </select>

                {selectedSession && (
                  <button
                    type="button"
                    onClick={() => setDeletingSession(selectedSession)}
                    className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition"
                    title="ลบรอบซ้อมนี้"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {selectedSession && (
              <button
                onClick={handleReanalyzeSession}
                disabled={reanalyzing}
                className="flex items-center space-x-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs text-slate-300 transition"
              >
                <Activity className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
                <span>วิเคราะห์ใหม่</span>
              </button>
            )}

            <button
              onClick={() => fetchSessions(true)}
              className="p-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 rounded-xl text-slate-300 transition"
              title="รีเฟรช"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <Loader2 className={`w-7 h-7 ${roleTheme.spinner} animate-spin mb-3`} />
            <p className="text-xs text-slate-400 font-mono">กำลังโหลดข้อมูลการซ้อม...</p>
          </div>
        ) : !selectedSession ? (
          <div className="p-10 bg-[#0f1422] border border-dashed border-slate-800 rounded-2xl text-center flex flex-col items-center">
            <BarChart2 className="w-10 h-10 text-slate-600 mb-2" />
            <h3 className="text-sm font-semibold text-slate-300">ยังไม่มีประวัติการซ้อม</h3>
            <p className="text-xs text-slate-500 mt-1">เริ่มต้นบันทึกเสียงหรือวิดีโอได้ที่เมนู "ห้องซ้อม"</p>
          </div>
        ) : (
          <>
            {selectedSession.status === 'pending_analysis' && (
              <div className="p-4 bg-amber-950/40 border border-amber-800/80 rounded-2xl flex items-center space-x-3">
                <RefreshCw className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                <div>
                  <h4 className="text-xs font-bold text-amber-300">ระบบกำลังแยกเสียงและตรวจจับจุดผิด...</h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    กำลังวิเคราะห์คีย์และเทียบจังหวะทุกโน้ต หน้านี้จะอัปเดตอัตโนมัติเมื่อเสร็จสิ้น
                  </p>
                </div>
              </div>
            )}

            {/* 2. ตัวเล่นคลิปซ้อมแบบฝังในหน้า (YouTube-style Video / Studio Audio Player) */}
            <div className="bg-[#0d1322] border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
              {!selectedSession.media_url ? (
                <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center">
                  <AlertTriangle className="w-6 h-6 text-slate-600 mb-1.5" />
                  <span>ไม่พบไฟล์เสียงหรือวิดีโอที่บันทึกไว้ในรอบซ้อมนี้</span>
                </div>
              ) : isVideoMedia(selectedSession) ? (
                /* --- โหมดวิดีโอสไตล์ YouTube --- */
                <div className="flex flex-col">
                  <div className="relative w-full aspect-video bg-black group">
                    <video
                      ref={playerRef as React.RefObject<HTMLVideoElement>}
                      src={selectedSession.media_url}
                      playsInline
                      preload="auto"
                      onClick={togglePlayPause}
                      // ใช้กับทั้ง <video> และ <audio>
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setMediaDuration(dur);
                        }
                        setMediaLoading(false);
                        setMediaError(false);
                      }}
                      onDurationChange={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setMediaDuration(dur);
                        }
                      }}
                      className="w-full h-full object-contain cursor-pointer"
                    />

                    {/* ปุ่ม Play กลางจอสไตล์ YouTube */}
                    {!isPlaying && !mediaError && (
                      <button
                        type="button"
                        onClick={togglePlayPause}
                        className="absolute inset-0 flex items-center justify-center bg-black/35 hover:bg-black/25 transition"
                      >
                        <div className="w-16 h-16 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white flex items-center justify-center shadow-2xl transition transform hover:scale-105">
                          <Play className="w-7 h-7 fill-current ml-1" />
                        </div>
                      </button>
                    )}

                    {mediaError && (
                      <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 text-center">
                        <AlertTriangle className="w-7 h-7 text-amber-400 mb-2" />
                        <p className="text-xs text-slate-300 mb-2">ไม่สามารถโหลดไฟล์วิดีโอได้ชั่วคราว</p>
                        <button
                          type="button"
                          onClick={reloadMediaSource}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-white"
                        >
                          ลองโหลดใหม่อีกครั้ง
                        </button>
                      </div>
                    )}
                  </div>

                  {/* แถบควบคุมใต้จอวิดีโอสไตล์ YouTube พร้อมจุดมาร์กเกอร์ Error */}
                  <div className="p-3 sm:p-4 bg-[#0b101d] space-y-2.5">
                    {/* แถบ Timeline + หมุดจุดผิด */}
                    <div
                      className="relative w-full h-2.5 bg-slate-800 rounded-full cursor-pointer group"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const target = ratio * effectiveDuration;
                        if (playerRef.current) playerRef.current.currentTime = target;
                        setCurrentTime(target);
                      }}
                    >
                      <div
                        className="h-full bg-rose-500 rounded-full transition-all duration-75"
                        style={{ width: `${progressPct}%` }}
                      />
                      {effectiveDuration > 0 &&
                        highlights.map((h) => {
                          const leftPct = Math.min(99, Math.max(0, (h.timestamp_seconds / effectiveDuration) * 100));
                          return (
                            <span
                              key={h.id}
                              title={`${h.timestamp_str} - ${h.error_type}`}
                              style={{ left: `${leftPct}%` }}
                              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950"
                            />
                          );
                        })}
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2.5">
                        <button
                          type="button"
                          onClick={togglePlayPause}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white transition"
                        >
                          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => skipSeconds(-5)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                          title="ถอยหลัง 5 วินาที"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => skipSeconds(5)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                          title="เดินหน้า 5 วินาที"
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={toggleMute}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                        >
                          {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
                        </button>
                        <span className="font-mono text-[11px] text-slate-300">
                          {formatPlayerTime(currentTime)} / {formatPlayerTime(effectiveDuration)}
                        </span>
                      </div>

                      <div className="flex items-center space-x-2">
                        <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-slate-400 bg-slate-900 px-2 py-1 rounded-md border border-slate-800">
                          <Film className="w-3 h-3 text-rose-400" />
                          <span>Video Mode</span>
                        </span>
                        <button
                          type="button"
                          onClick={cyclePlaybackRate}
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 font-mono text-[11px] text-slate-200"
                          title="เปลี่ยนความเร็วเล่น"
                        >
                          {playbackRate}x
                        </button>
                        <button
                          type="button"
                          onClick={handleFullscreen}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                          title="ขยายเต็มจอ"
                        >
                          <Maximize2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* --- โหมดไฟล์เสียงสไตล์ Studio Audio Player (ใช้ง่าย ไม่บัค) --- */
                <div className="p-4 sm:p-5 bg-gradient-to-r from-[#0f172a] via-[#11192e] to-[#0f172a]">
                  <audio
                    ref={playerRef as React.RefObject<HTMLAudioElement>}
                    src={selectedSession.media_url}
                    preload="auto"
                    // ใช้กับทั้ง <video> และ <audio>
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        setMediaDuration(dur);
                      }
                      setMediaLoading(false);
                      setMediaError(false);
                    }}
                    onDurationChange={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        setMediaDuration(dur);
                      }
                    }}
                    className="hidden"
                  />

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                    <div className="flex items-center space-x-3 min-w-0">
                      <button
                        type="button"
                        onClick={togglePlayPause}
                        disabled={mediaError}
                        className={`w-12 h-12 rounded-2xl ${roleTheme.primaryBtn} flex items-center justify-center shrink-0 transition transform active:scale-95`}
                      >
                        {isPlaying ? (
                          <Pause className="w-5 h-5 fill-current" />
                        ) : (
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        )}
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <Headphones className={`w-3.5 h-3.5 ${roleTheme.accentText} shrink-0`} />
                          <span className="text-[11px] text-slate-400 font-medium">ไฟล์เสียงบันทึกการซ้อม</span>
                        </div>
                        <h3 className="text-sm sm:text-base font-bold text-white truncate">
                          {selectedSession.title || selectedSession.session_title}
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-center space-x-2 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => skipSeconds(-5)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>-5s</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => skipSeconds(5)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1"
                      >
                        <span>+5s</span>
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cyclePlaybackRate}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 font-mono text-xs text-slate-200"
                      >
                        {playbackRate}x
                      </button>
                    </div>
                  </div>

                  {mediaError ? (
                    <div className="p-3 bg-rose-950/40 border border-rose-800/70 rounded-xl flex items-center justify-between text-xs">
                      <span className="text-rose-300">โหลดไฟล์เสียงไม่สำเร็จ กรุณากดลองใหม่</span>
                      <button
                        type="button"
                        onClick={reloadMediaSource}
                        className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-semibold"
                      >
                        โหลดใหม่
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {/* แถบ Progress Bar + หมุดจุดพลาดสีเหลือง */}
                      <div
                        className="relative w-full h-3 bg-slate-800/90 rounded-full cursor-pointer overflow-visible"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                          const target = ratio * effectiveDuration;
                          if (playerRef.current) playerRef.current.currentTime = target;
                          setCurrentTime(target);
                        }}
                      >
                        <div
                          className={`h-full ${roleTheme.accentBg} rounded-full transition-all duration-75`}
                          style={{ width: `${progressPct}%` }}
                        />
                        {effectiveDuration > 0 &&
                          highlights.map((h) => {
                            const leftPct = Math.min(99, Math.max(0, (h.timestamp_seconds / effectiveDuration) * 100));
                            return (
                              <span
                                key={h.id}
                                title={`${h.timestamp_str} (${getCategoryMeta(h.error_type).shortLabel})`}
                                style={{ left: `${leftPct}%` }}
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950"
                              />
                            );
                          })}
                      </div>

                      <div className="flex justify-between items-center text-[11px] font-mono text-slate-400">
                        <span>{formatPlayerTime(currentTime)}</span>
                        <span className="text-[10px] text-amber-400/90">
                          {mediaLoading
                            ? 'กำลังเตรียมไฟล์เสียง...'
                            : highlights.length > 0
                            ? 'จุดสีเหลืองบนแถบ = ตำแหน่งที่พบจุดแก้ไข'
                            : ''}
                        </span>
                        <span>{formatPlayerTime(effectiveDuration)}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* แถบแจ้งเตือนคีย์ไม่ตรง */}
            {telemetry && telemetry.key_match === false && (
              <div className="p-3.5 bg-purple-950/40 border border-purple-700/80 rounded-2xl flex items-start space-x-3">
                <Music2 className="w-5 h-5 text-purple-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-purple-200">
                    คีย์ไม่ตรงต้นฉบับ: เล่นคีย์ {telemetry.detected_key} (ต้นฉบับคือ {telemetry.reference_key})
                  </h4>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {keyHighlight?.description || 'ระดับเสียงหลักไม่ตรงกับคีย์เพลงอ้างอิง'}
                  </p>
                </div>
              </div>
            )}

            {/* 3. สรุปคะแนนหลัก 4 ช่องแบบกระชับอ่านง่าย */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ความแม่นยำรวม</span>
                <h3 className={`text-2xl font-black ${roleTheme.accentText} font-mono mt-1`}>
                  {currentAccuracy !== null ? `${Number(currentAccuracy).toFixed(1)}%` : 'รอผล'}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  เป้าหมาย {selectedSession.bpm} BPM
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">คีย์ที่ตรวจพบ</span>
                <h3
                  className={`text-xl sm:text-2xl font-black font-mono mt-1 ${
                    telemetry?.key_match === false ? 'text-purple-400' : 'text-emerald-400'
                  }`}
                >
                  {telemetry?.detected_key || selectedSession.key_signature}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {telemetry?.reference_key
                    ? telemetry.key_match
                      ? `ตรงคีย์ (${telemetry.reference_key})`
                      : `ต้นฉบับ ${telemetry.reference_key}`
                    : `อ้างอิง ${selectedSession.key_signature}`}
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ความนิ่งจังหวะ</span>
                <h3 className="text-2xl font-black text-emerald-400 font-mono mt-1">
                  {selectedSession.bpm_stability != null ? `${Number(selectedSession.bpm_stability).toFixed(1)}%` : 'รอผล'}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {telemetry?.mean_dev_ms != null ? `คลาดเคลื่อน ~${telemetry.mean_dev_ms} ms` : 'ความสม่ำเสมอ'}
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">จุดที่ควรแก้ไข</span>
                <h3 className="text-2xl font-black text-amber-400 font-mono mt-1">
                  {highlights.length} <span className="text-xs font-normal text-slate-400">จุด</span>
                </h3>
                <span className="text-[10px] text-emerald-400/90 mt-0.5 block">
                  {telemetry?.time_saved_pct != null && highlights.length > 0
                    ? `ประหยัดเวลาฟัง ${telemetry.time_saved_pct}%`
                    : 'กดที่รายการเพื่อฟังทันที'}
                </span>
              </div>
            </div>

            {/* 4. รายการจุดที่ควรแก้ไข (คลิกเพื่อกระโดดเล่นตรงจุดได้ทันที + ปุ่ม Copy / Share / CSV) */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-white">
                    จุดที่ควรแก้ไขในรอบนี้ ({filteredHighlights.length} รายการ)
                  </h2>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    แตะที่การ์ดจุดผิดด้านล่างเพื่อกระโดดไปฟังช่วงเวลานั้นทันที
                  </p>
                </div>

                {/* แถบปุ่มส่งออกและแชร์ */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyErrorSummary}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs text-slate-200 font-medium transition"
                  >
                    {copiedReport ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400">คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-sky-400" />
                        <span>คัดลอกจุดแก้</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleShareErrorSummary}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-xs text-slate-200 font-medium transition"
                  >
                    <Share2 className="w-3.5 h-3.5 text-purple-400" />
                    <span>แชร์</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadErrorsCsv}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-950/80 hover:bg-emerald-900/80 border border-emerald-700/80 rounded-xl text-xs text-emerald-300 font-semibold transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>โหลด CSV</span>
                  </button>
                </div>
              </div>

              {/* แท็บกรองหมวดหมู่ให้อ่านง่าย */}
              {highlights.length > 0 && (
                <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                  {(
                    [
                      { key: 'All', label: `ทั้งหมด (${highlights.length})` },
                      { key: 'Tempo', label: `จังหวะ (${highlights.filter((h) => h.error_type === 'Tempo').length})` },
                      { key: 'Precision', label: `เข้าท่อน (${highlights.filter((h) => h.error_type === 'Precision').length})` },
                      { key: 'Key', label: `คีย์ (${highlights.filter((h) => h.error_type === 'Key').length})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setActiveErrorTab(t.key)}
                      className={`flex-1 py-1.5 rounded-lg font-medium transition ${
                        activeErrorTab === t.key
                          ? 'bg-slate-800 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}

              {filteredHighlights.length === 0 ? (
                <div className="p-6 bg-slate-900/50 border border-slate-800/80 rounded-xl text-center">
                  <p className="text-xs text-slate-400">
                    {selectedSession.status === 'pending_analysis'
                      ? 'กำลังรอผลการวิเคราะห์...'
                      : 'ไม่พบจุดบกพร่องในหมวดหมู่นี้'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredHighlights.map((item) => {
                    const meta = getCategoryMeta(item.error_type);
                    const isSelected = activeHighlightId === item.id;
                    return (
                      <div
                        key={item.id}
                        onClick={() => seekToSecond(item.timestamp_seconds, item.id)}
                        className={`border rounded-xl p-3.5 cursor-pointer transition flex items-start justify-between gap-3 ${
                          isSelected ? roleTheme.activeCard : `bg-[#131a2c] ${roleTheme.highlightBorder}`
                        }`}
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${roleTheme.highlightBadge}`}>
                              {item.timestamp_str}
                            </span>
                            <span className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${meta.badgeClass}`}>
                              {meta.label}
                            </span>
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed">{item.description}</p>
                        </div>

                        <div className="w-8 h-8 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center shrink-0 self-center text-slate-300">
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 5. กราฟพัฒนาการความแม่นยำ */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-2">
                  <TrendingUp className={`w-4 h-4 ${roleTheme.accentText}`} />
                  <h3 className="text-xs sm:text-sm font-bold text-white">แนวโน้มพัฒนาการความแม่นยำ</h3>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">{chartSessions.length} รอบล่าสุด</span>
              </div>

              <div className="h-40 sm:h-48 w-full pt-3">
                {chartSessions.length > 1 ? (
                  <div className="w-full h-full flex flex-col justify-between">
                    <div className="flex-1 relative">
                      <svg className="w-full h-full overflow-visible" viewBox="0 0 500 120" preserveAspectRatio="none">
                        <defs>
                          <linearGradient id="trendGradient" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={roleTheme.chartLine} stopOpacity="0.35" />
                            <stop offset="100%" stopColor={roleTheme.chartLine} stopOpacity="0.0" />
                          </linearGradient>
                        </defs>

                        {[15, 40, 65, 90, 115].map((y, idx) => (
                          <line key={idx} x1="0" y1={y} x2="500" y2={y} stroke="#1e293b" strokeDasharray="3 3" strokeWidth="0.8" />
                        ))}

                        {(() => {
                          const points = chartSessions.map((s, idx) => {
                            const x = (idx / (chartSessions.length - 1)) * 500;
                            const scoreNum = Number(s.accuracy_score ?? s.accuracy ?? 0);
                            const score = Math.max(0, Math.min(100, scoreNum));
                            const y = 115 - (score / 100) * 95;
                            return `${x},${y}`;
                          });
                          const areaD = `M 0,120 L ${points.join(' L ')} L 500,120 Z`;
                          const lineD = `M ${points.join(' L ')}`;
                          return (
                            <>
                              <path d={areaD} fill="url(#trendGradient)" />
                              <path d={lineD} fill="none" stroke={roleTheme.chartLine} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                            </>
                          );
                        })()}

                        {chartSessions.map((s, idx) => {
                          const x = (idx / (chartSessions.length - 1)) * 500;
                          const scoreNum = Number(s.accuracy_score ?? s.accuracy ?? 0);
                          const score = Math.max(0, Math.min(100, scoreNum));
                          const y = 115 - (score / 100) * 95;
                          return (
                            <g key={s.id}>
                              <circle cx={x} cy={y} r="4.5" fill="#0f1422" stroke={roleTheme.chartLine} strokeWidth="2.5" />
                              <text x={x} y={y - 7} fill="#cbd5e1" fontSize="9" textAnchor="middle" fontFamily="monospace">
                                {score.toFixed(0)}%
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    <div className="flex justify-between text-[10px] text-slate-500 font-mono pt-2 border-t border-slate-800/60">
                      {chartSessions.map((s, idx) => (
                        <span key={s.id}>รอบที่ {idx + 1}</span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-center">
                    <p className="text-xs text-slate-500">ต้องมีประวัติการซ้อมอย่างน้อย 2 รอบขึ้นไปเพื่อแสดงกราฟแนวโน้ม</p>
                  </div>
                )}
              </div>
            </div>

            {/* 6. คำแนะนำจากผู้จัดการวง */}
            <div className="bg-[#0f1422] border border-amber-900/50 rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex items-start space-x-2.5">
                <MessageSquare className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <h4 className="text-xs font-bold text-amber-300">คำแนะนำจากผู้จัดการวง</h4>
                  <div className="text-xs text-slate-300 mt-2 bg-slate-900/90 p-3.5 rounded-xl border border-slate-800 min-h-[44px] whitespace-pre-line break-words leading-relaxed">
                    {selectedSession.manager_note || 'ยังไม่มีคำแนะนำสำหรับรอบซ้อมนี้'}
                  </div>
                </div>
              </div>

              {isManager && (
                <form onSubmit={handleSaveManagerNote} className="pt-3 border-t border-slate-800/80 space-y-2.5">
                  <textarea
                    rows={2}
                    required
                    value={managerNoteInput}
                    onChange={(e) => setManagerNoteInput(e.target.value)}
                    placeholder="เขียนคำแนะนำเพิ่มเติมให้สมาชิกวง..."
                    className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-amber-500 transition placeholder-slate-500 resize-y"
                  />
                  <div className="flex items-center justify-between">
                    {isNoteUpdated ? (
                      <span className="text-[11px] text-emerald-400 flex items-center gap-1.5 font-medium">
                        <Check className="w-3.5 h-3.5" />
                        <span>บันทึกเรียบร้อย</span>
                      </span>
                    ) : (
                      <div />
                    )}
                    <button
                      type="submit"
                      disabled={savingNote}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-500 disabled:bg-slate-800 rounded-xl text-xs font-semibold text-white transition flex items-center space-x-1.5 ml-auto"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{savingNote ? 'กำลังส่ง...' : 'บันทึกคำแนะนำ'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </main>

      {/* Modal ยืนยันการลบรอบซ้อม */}
      {deletingSession && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0f1422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-950/80 border border-rose-800 text-rose-400 flex items-center justify-center mx-auto">
              <Trash2 className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white">ยืนยันการลบรอบซ้อม</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                คุณต้องการลบรอบซ้อม{' '}
                <span className="text-rose-300 font-semibold">
                  "{deletingSession.title || deletingSession.session_title}"
                </span>{' '}
                ออกจากระบบใช่หรือไม่?
              </p>
            </div>
            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingSession(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 text-white text-xs font-semibold transition flex items-center justify-center space-x-1.5"
              >
                {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{isDeleting ? 'กำลังลบ...' : 'ยืนยันลบ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && selectedSession && (
        <SmartHighlightsModal
          session={selectedSession}
          highlights={highlights}
          initialHighlightId={activeHighlightId}
          onClose={() => setIsModalOpen(false)}
        />
      )}

      <BottomNav />
    </div>
  );
}

export default function PracticeStackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full bg-[#080d1a] flex items-center justify-center text-white">
          <Loader2 className="w-8 h-8 text-rose-500 animate-spin mb-3" />
        </div>
      }
    >
      <PracticeStackContent />
    </Suspense>
  );
}