'use client';

import React, { useState, useEffect, useRef, Suspense, useCallback } from 'react';
import { useTour } from '@/components/TourProvider';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
import SmartHighlightsModal from '@/components/SmartHighlightsModal';
import { normalizeKeyId } from '@/lib/musicKeys';
import { useRouter, useSearchParams } from 'next/navigation';
import DetailedAnalysisView from '@/components/DetailedAnalysisView';
import {
  AlertTriangle,
  MessageSquare,
  Crown,
  User,
  Users,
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
  Search,
  Disc3,
  Radio,
  Clock,
  ArrowLeftRight,
  ExternalLink,
  LayoutList,
  LineChart,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';
import { SessionTelemetry, triggerSessionAnalysis } from '@/lib/api';
import { deleteMediaFiles } from '@/lib/mediaStorage';
import { trackEvent } from '@/lib/analytics';

interface HighlightDetailTelemetry {
  timestamp_str?: string;
  time_seconds?: number;
  end_seconds?: number;
  error_type?: string;
  frequency_band?: string;
  severity_pct?: number;
  avg_dev_ms?: number;
  harm_sim_pct?: number;
  description?: string;
}

interface ExtendedTelemetry extends SessionTelemetry {
  highlight_details?: HighlightDetailTelemetry[];
}

interface PracticeSession {
  id: string;
  user_id: string;
  band_id: string | null;
  song_id?: string | null;
  title: string;
  session_title?: string;
  bpm: number;
  key_signature: string;
  media_url: string | null;
  media_type: string;
  session_scope?: string | null;
  is_band_rehearsal?: boolean | null;
  accuracy?: number | null;
  accuracy_score?: number | null;
  bpm_stability?: number | null;
  practice_duration?: number | null;
  duration_seconds?: number | null;
  warping_path_json?: ExtendedTelemetry | null;
  flagged_errors_count: number | null;
  manager_note: string | null;
  status: string;
  created_at: string;
}

interface ReferenceSongInfo {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  key_signature: string;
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
  role?: string;
}

interface ManagerCommentItem {
  id: string;
  author_name: string;
  author_id?: string;
  text: string;
  created_at: string;
}

const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

const isSessionAnalyzing = (status?: string | null) =>
  status === 'pending_analysis' || status === 'processing';

const formatKeyThai = (rawKey?: string | null) => {
  if (!rawKey) return '-';
  const norm = normalizeKeyId(rawKey);
  return norm.replace(' Major', ' เมเจอร์').replace(' Minor', ' ไมเนอร์');
};

function parseManagerComments(rawNote: string | null | undefined): ManagerCommentItem[] {
  if (!rawNote || !rawNote.trim()) return [];
  const trimmed = rawNote.trim();

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item) => item && typeof item.text === 'string' && item.text.trim() !== '')
          .map((item, index) => ({
            id: String(item.id || `comment-${index}`),
            author_name: String(item.author_name || 'ผู้จัดการวง'),
            author_id: item.author_id ? String(item.author_id) : undefined,
            text: String(item.text).trim(),
            created_at: String(item.created_at || ''),
          }))
          .sort((a, b) => {
            const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
            const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
            return timeB - timeA;
          });
      }
    } catch {
      // กรณีไม่ใช่รูปแบบ JSON ให้แสดงเป็นข้อความเดิม
    }
  }

  return [
    {
      id: 'legacy-note',
      author_name: 'ผู้จัดการวง',
      text: trimmed,
      created_at: '',
    },
  ];
}

function formatCommentTimestamp(isoString: string, fallbackIso?: string): string {
  const targetIso = isoString || fallbackIso || '';
  if (!targetIso) return '-';
  const date = new Date(targetIso);
  if (Number.isNaN(date.getTime())) return '-';
  const datePart = date.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${datePart} เวลา ${timePart} น.`;
}

function getCategoryMeta(errorType: string) {
  if (errorType === 'Key') {
    return {
      shortLabel: 'คีย์และโน้ต',
      label: 'คีย์และระดับเสียง',
      badgeClass: 'bg-purple-950/90 text-purple-300 border-purple-700/80',
      dotColor: 'bg-purple-400',
    };
  }
  if (errorType === 'Tempo') {
    return {
      shortLabel: 'จังหวะ',
      label: 'จังหวะเร่งหรือช้า',
      badgeClass: 'bg-amber-950/90 text-amber-300 border-amber-700/80',
      dotColor: 'bg-amber-400',
    };
  }
  return {
    shortLabel: 'เข้าท่อน',
    label: 'ความแม่นยำการเข้าท่อน',
    badgeClass: 'bg-sky-950/90 text-sky-300 border-sky-700/80',
    dotColor: 'bg-sky-400',
  };
}

function cleanEnglishLabels(text: string): string {
  return text
    .replace(/\s*\((?:Harmonic|Percussive|Vocal Mid|Backing Side|Kick Low|Hi-Hat High|Harmonic \/ Vocal Mid)\)/gi, '')
    .replace(/\bMajor\b/g, 'เมเจอร์')
    .replace(/\bMinor\b/g, 'ไมเนอร์')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseHighlightDisplay(
  item: SmartHighlight,
  details?: HighlightDetailTelemetry[]
): { frequencyBand: string; cleanText: string; detail?: HighlightDetailTelemetry } {
  const matchedDetail = details?.find(
    (d) =>
      (d.timestamp_str === item.timestamp_str && d.error_type === item.error_type) ||
      (d.time_seconds !== undefined &&
        Math.abs(Number(d.time_seconds) - item.timestamp_seconds) < 0.6 &&
        d.error_type === item.error_type)
  );

  let raw = item.description || '';
  let frequencyBand = matchedDetail?.frequency_band || '';

  const bracketMatch = raw.match(/^\[([^\]]+)\]\s*/);
  if (bracketMatch) {
    if (!frequencyBand) frequencyBand = bracketMatch[1].trim();
    raw = raw.slice(bracketMatch[0].length);
  }

  if (!frequencyBand) {
    if (item.error_type === 'Key') {
      frequencyBand = 'ย่านเสียงกลาง คอร์ดและทำนอง';
    } else if (item.error_type === 'Tempo') {
      frequencyBand = 'ย่านเสียงกลองและจังหวะรวม';
    } else {
      frequencyBand = 'ย่านเสียงจังหวะและเครื่องดนตรีหลัก';
    }
  } else {
    frequencyBand = cleanEnglishLabels(frequencyBand);
  }

  const cleanText = cleanEnglishLabels(
    raw
      .replace(/\s*\([^)]*%\s*[^)]*\)/g, '')
      .replace(/\b\d+(\.\d+)?%/g, '')
  );

  return { frequencyBand, cleanText, detail: matchedDetail };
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
  const { isManager, bandId, bandName, userName, loading: roleLoading } = useUserRole();

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string>(urlMemberId || '');

  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [availableSongs, setAvailableSongs] = useState<ReferenceSongInfo[]>([]);
  const [songMap, setSongMap] = useState<Record<string, ReferenceSongInfo>>({});
  const [searchSessionTerm, setSearchSessionTerm] = useState('');
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  const [selectedSession, setSelectedSession] = useState<PracticeSession | null>(null);
  const [highlights, setHighlights] = useState<SmartHighlight[]>([]);
  const [loading, setLoading] = useState(true);

  // ระบบเลือก / สลับเพลงต้นฉบับที่ใช้เทียบ
  const [isCompareModalOpen, setIsCompareModalOpen] = useState(false);
  const [pendingCompareSongId, setPendingCompareSongId] = useState<string>('');
  const [savingCompareSong, setSavingCompareSong] = useState(false);

  const [activeErrorTab, setActiveErrorTab] = useState<'All' | 'Tempo' | 'Precision' | 'Key'>('All');
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [analysisViewMode, setAnalysisViewMode] = useState<'normal' | 'detailed'>('normal');

  const { currentStep } = useTour();

  useEffect(() => {
    if (!currentStep) return;
    if (currentStep.id.startsWith('stack-chart-')) {
      setAnalysisViewMode('detailed');
    } else if (currentStep.id === 'stack-highlights') {
      setAnalysisViewMode('normal');
    }
  }, [currentStep]);

  // สถานะเครื่องเล่นสื่อแบบฝังในหน้า
  const playerRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState<PracticeSession | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deletingComment, setDeletingComment] = useState<ManagerCommentItem | null>(null);
  const [isDeletingComment, setIsDeletingComment] = useState(false);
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

  const getLastSessionStorageKey = (uid: string | null, bId: string | null, mId?: string) =>
    `axon_last_session_${uid || 'anon'}_${bId || 'solo'}_${mId || 'self'}`;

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

  // ปิดรายการค้นหาเมื่อคลิกพื้นที่อื่น
  useEffect(() => {
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setIsSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, []);

  useEffect(() => {
    if (urlMemberId) setSelectedMemberId(urlMemberId);
  }, [urlMemberId]);

  useEffect(() => {
    const initUserAndMembers = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setCurrentUserId(user.id);

      if (!isManager || !bandId) return;

      try {
        const { data: bmRows } = await supabase
          .from('band_members')
          .select('user_id, role, instrument')
          .eq('band_id', bandId);

        const idSet = new Set<string>([user.id]);
        (bmRows || []).forEach((r: any) => idSet.add(r.user_id));

        const { data: profilesData } = await supabase
          .from('profiles')
          .select('id, full_name, instrument, role')
          .in('id', Array.from(idSet));

        if (profilesData && profilesData.length > 0) {
          const sorted = [...profilesData].sort((a, b) => {
            if (a.id === user.id) return -1;
            if (b.id === user.id) return 1;
            return (a.full_name || '').localeCompare(b.full_name || '', 'th');
          });
          setMembers(sorted);

          if (urlMemberId && sorted.some((m) => m.id === urlMemberId)) {
            setSelectedMemberId(urlMemberId);
          } else if (!selectedMemberId || !sorted.some((m) => m.id === selectedMemberId)) {
            setSelectedMemberId(sorted[0].id);
          }
        }
      } catch (err: any) {
        console.error('Fetch members error:', err.message);
      }
    };

    if (!roleLoading) initUserAndMembers();
  }, [isManager, bandId, urlMemberId, roleLoading]);

  const selectSessionAndRemember = useCallback(
    (session: PracticeSession | null) => {
      setSelectedSession(session);
      if (session && typeof window !== 'undefined') {
        const key = getLastSessionStorageKey(
          currentUserId,
          bandId,
          isManager ? selectedMemberId : 'self'
        );
        try {
          localStorage.setItem(key, session.id);
        } catch {
          // ข้ามข้อผิดพลาดพื้นที่จัดเก็บเต็ม
        }
      }
    },
    [currentUserId, bandId, isManager, selectedMemberId]
  );

  const fetchSessions = useCallback(
    async (keepSelection = true) => {
      if (!keepSelection) setLoading(true);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;
        setCurrentUserId(user.id);

        const targetMemberId = isManager ? selectedMemberId || urlMemberId || user.id : user.id;

        // โหลดรายการเพลงทั้งหมดในคลังของวง/ผู้ใช้ เพื่อให้สามารถเลือกหรือสลับเพลงเทียบได้
        let songsQuery = supabase
          .from('songs')
          .select('id, title, artist, bpm, key_signature')
          .order('created_at', { ascending: false });

        if (bandId) {
          songsQuery = songsQuery.eq('band_id', bandId);
        } else {
          songsQuery = songsQuery.is('band_id', null);
        }

        const { data: allSongsData } = await songsQuery;
        const map: Record<string, ReferenceSongInfo> = {};
        if (allSongsData) {
          setAvailableSongs(allSongsData);
          allSongsData.forEach((s: any) => {
            map[s.id] = s;
          });
        } else {
          setAvailableSongs([]);
        }

        let query = supabase.from('practice_sessions').select('*');

        if (bandId) {
          query = query
            .eq('band_id', bandId)
            .or(
              `user_id.eq.${targetMemberId},session_scope.eq.band,is_band_rehearsal.eq.true`
            );
        } else {
          query = query.eq('user_id', user.id).is('band_id', null);
        }

        const { data, error } = await query.order('created_at', { ascending: false });
        if (error) throw error;

        const sessionList: PracticeSession[] = data || [];
        setSessions(sessionList);

        // เติมข้อมูลเพลงต้นฉบับกรณีมี song_id ที่อยู่นอกเหนือรายการข้างต้น
        const missingSongIds = Array.from(
          new Set(
            sessionList
              .map((s) => s.song_id)
              .filter((sid): sid is string => Boolean(sid) && !map[sid as string])
          )
        );
        if (missingSongIds.length > 0) {
          const { data: extraSongs } = await supabase
            .from('songs')
            .select('id, title, artist, bpm, key_signature')
            .in('id', missingSongIds);

          (extraSongs || []).forEach((s: any) => {
            map[s.id] = s;
          });
        }
        setSongMap(map);

        if (sessionList.length > 0) {
          if (urlSessionId && !keepSelection) {
            const matched = sessionList.find((s) => s.id === urlSessionId);
            if (matched) {
              setSelectedSession(matched);
              return;
            }
          }

          if (keepSelection && selectedSession && sessionList.some((s) => s.id === selectedSession.id)) {
            const updated = sessionList.find((s) => s.id === selectedSession.id);
            setSelectedSession(updated || sessionList[0]);
            return;
          }

          const storageKey = getLastSessionStorageKey(
            user.id,
            bandId,
            isManager ? targetMemberId : 'self'
          );
          const savedLastId =
            typeof window !== 'undefined' ? localStorage.getItem(storageKey) : null;
          const lastOpened = savedLastId
            ? sessionList.find((s) => s.id === savedLastId)
            : null;

          setSelectedSession(lastOpened || sessionList[0]);
        } else {
          setSelectedSession(null);
        }
      } catch (err: any) {
        console.error('Fetch sessions error:', err.message);
      } finally {
        if (!keepSelection) setLoading(false);
      }
    },
    [bandId, isManager, selectedMemberId, urlMemberId, urlSessionId, selectedSession]
  );

  useEffect(() => {
    if (roleLoading) return;
    if (isManager && bandId && !selectedMemberId && !urlMemberId) return;
    fetchSessions(false);
  }, [selectedMemberId, isManager, bandId, urlSessionId, urlMemberId, roleLoading]);

  useEffect(() => {
    if (!isSessionAnalyzing(selectedSession?.status)) return;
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

  useEffect(() => {
    setManagerNoteInput('');
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(
      Number(selectedSession?.duration_seconds || selectedSession?.practice_duration || 0)
    );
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

  useEffect(() => {
    if (playerRef.current) {
      playerRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // กดเลือกผลลัพธ์จากการค้นหา เพื่อเปิดดูและเล่นคลิปซ้อมนั้นทันที
  const handleSelectSearchedSession = (session: PracticeSession) => {
    const isAlreadyCurrent = selectedSession?.id === session.id;
    selectSessionAndRemember(session);
    setIsSearchDropdownOpen(false);
    router.replace(
      isManager && selectedMemberId
        ? `/stack?memberId=${selectedMemberId}&sessionId=${session.id}`
        : `/stack?sessionId=${session.id}`
    );

    setTimeout(() => {
      const el = playerRef.current;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (isAlreadyCurrent && el.paused) {
          el.play().catch(() => {});
        }
      }
    }, 120);
  };

  // เปิดหน้าต่างเลือกหรือสลับเพลงต้นฉบับที่ใช้เทียบ
  const openCompareSongModal = () => {
    if (!selectedSession) return;
    setPendingCompareSongId(selectedSession.song_id || '');
    setIsCompareModalOpen(true);
  };

  // ยืนยันการเลือกหรือสลับเพลงที่ใช้เทียบ และเริ่มวิเคราะห์ใหม่
  const handleConfirmCompareSong = async () => {
    if (!selectedSession?.id) return;
    setSavingCompareSong(true);

    try {
      const chosenSong = pendingCompareSongId ? songMap[pendingCompareSongId] : null;
      const nextSongId = chosenSong ? chosenSong.id : null;
      const nextBpm = chosenSong ? Number(chosenSong.bpm) || selectedSession.bpm : selectedSession.bpm;
      const nextKey = chosenSong
        ? normalizeKeyId(chosenSong.key_signature)
        : selectedSession.key_signature;

      const { error } = await supabase
        .from('practice_sessions')
        .update({
          song_id: nextSongId,
          bpm: nextBpm,
          key_signature: nextKey,
          status: 'pending_analysis',
        })
        .eq('id', selectedSession.id);

      if (error) throw error;

      const updatedFields = {
        song_id: nextSongId,
        bpm: nextBpm,
        key_signature: nextKey,
        status: 'pending_analysis',
      };

      setSelectedSession((prev) => (prev ? { ...prev, ...updatedFields } : null));
      setSessions((prev) =>
        prev.map((s) => (s.id === selectedSession.id ? { ...s, ...updatedFields } : s))
      );

      triggerSessionAnalysis(selectedSession.id);
      setIsCompareModalOpen(false);
      showToast(
        chosenSong
          ? `เปลี่ยนเพลงเทียบเป็น "${chosenSong.title}" และเริ่มวิเคราะห์ใหม่แล้ว`
          : 'เปลี่ยนเป็นโหมดซ้อมอิสระและเริ่มวิเคราะห์ใหม่แล้ว',
        'success'
      );
    } catch (err: any) {
      showToast(`บันทึกเพลงเทียบไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setSavingCompareSong(false);
    }
  };

  const togglePlayPause = async () => {
    const el = playerRef.current;
    if (!el) return;
    try {
      if (el.paused) {
        el.playbackRate = playbackRate;
        await el.play();
      } else {
        el.pause();
      }
    } catch {
      setMediaError(true);
    }
  };

  const seekToSecond = async (sec: number, highlightId?: string) => {
    const el = playerRef.current;
    if (!el) return;

    if (highlightId && activeHighlightId === highlightId && !el.paused) {
      el.pause();
      return;
    }

    if (highlightId) setActiveHighlightId(highlightId);
    const target = Math.max(0, sec - 1);

    try {
      el.currentTime = target;
      setCurrentTime(target);
      el.playbackRate = playbackRate;
      await el.play();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      setCurrentTime(target);
    }
  };

  const skipSeconds = (delta: number) => {
    const el = playerRef.current;
    if (!el) return;
    const dur = getSafeDuration();
    const next = Math.max(0, Math.min(dur || el.currentTime + delta, el.currentTime + delta));
    el.currentTime = next;
    setCurrentTime(next);
  };

  const getSafeDuration = (): number => {
    const elDur = playerRef.current?.duration;
    if (elDur && Number.isFinite(elDur) && elDur > 0) return elDur;
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) return mediaDuration;
    const dbDur = Number(
      selectedSession?.duration_seconds || selectedSession?.practice_duration || 0
    );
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

  const handleSpeedChange = (newRate: number) => {
    setPlaybackRate(newRate);
    if (playerRef.current) {
      playerRef.current.playbackRate = newRate;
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

  const parsedComments = parseManagerComments(selectedSession?.manager_note);

  const buildErrorSummaryText = () => {
    if (!selectedSession) return '';
    const songTitle = selectedSession.title || selectedSession.session_title || 'รอบซ้อม';
    const refSong = selectedSession.song_id ? songMap[selectedSession.song_id] : null;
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
    const detectedKey = formatKeyThai(tel?.detected_key || selectedSession.key_signature);
    const refKey = formatKeyThai(tel?.reference_key || selectedSession.key_signature);
    const keyStatus =
      tel?.key_match === false
        ? `ไม่ตรงต้นฉบับ (เล่นคีย์ ${detectedKey} / ต้นฉบับ ${refKey})`
        : `ตรงตามคีย์ (${detectedKey})`;

    const lines: string[] = [
      `สรุปผลวิเคราะห์การซ้อมดนตรี`,
      `• รอบซ้อม: ${songTitle} (${dateStr})`,
      `• เพลงต้นฉบับที่เทียบ: ${refSong ? `${refSong.title} - ${refSong.artist}` : 'ซ้อมอิสระ'}`,
      `• ความแม่นยำรวม: ${accStr} | ความนิ่งจังหวะ: ${stabStr} (ความเร็ว ${selectedSession.bpm} จังหวะ/นาที)`,
      `• คีย์เพลง: ${keyStatus}`,
      ``,
      `จุดที่ควรแก้ไขทั้งหมด (${highlights.length} รายการ):`,
    ];

    if (highlights.length === 0) {
      lines.push(`- ไม่พบจุดหลุดจังหวะหรือคีย์เพี้ยนที่เกินเกณฑ์ในรอบซ้อมนี้`);
    } else {
      highlights.forEach((h, idx) => {
        const meta = getCategoryMeta(h.error_type);
        const parsed = parseHighlightDisplay(h, tel?.highlight_details);
        lines.push(
          `${idx + 1}. [${h.timestamp_str}] ${meta.label} (${parsed.frequencyBand}) — ${parsed.cleanText}`
        );
      });
    }

    if (parsedComments.length > 0) {
      lines.push(``, `คำแนะนำจากผู้จัดการวง (${parsedComments.length} รายการ):`);
      parsedComments.forEach((c, idx) => {
        const timeInfo = ` (${formatCommentTimestamp(c.created_at, selectedSession.created_at)})`;
        lines.push(`${idx + 1}. ${c.author_name}${timeInfo}: ${c.text}`);
      });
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
          title: `จุดแก้ไขการซ้อม: ${selectedSession.title || 'รอบซ้อมดนตรี'}`,
          text,
        });
        return;
      } catch {
        // กรณีแชร์ไม่สำเร็จให้คัดลอกข้อความแทน
      }
    }
    await handleCopyErrorSummary();
  };

  const handleDownloadErrorsCsv = () => {
    if (!selectedSession) return;
    const escapeCsv = (val: unknown) =>
      `"${String(val ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""')}"`;

    const songTitle = selectedSession.title || selectedSession.session_title || 'รอบซ้อม';
    const refSong = selectedSession.song_id ? songMap[selectedSession.song_id] : null;
    const dateStr = new Date(selectedSession.created_at).toLocaleDateString('th-TH');
    const accVal = selectedSession.accuracy_score ?? selectedSession.accuracy ?? '';
    const stabVal = selectedSession.bpm_stability ?? '';
    const tel = selectedSession.warping_path_json;
    const detectedKey = formatKeyThai(tel?.detected_key || selectedSession.key_signature);
    const refKey = formatKeyThai(tel?.reference_key || selectedSession.key_signature);
    const combinedComments =
      parsedComments.length > 0
        ? parsedComments
            .map(
              (c) =>
                `[${c.author_name} - ${formatCommentTimestamp(c.created_at, selectedSession.created_at)}]: ${c.text}`
            )
            .join(' | ')
        : '';

    const headers = [
      'ลำดับ',
      'ชื่อรอบซ้อม',
      'เพลงต้นฉบับที่เทียบ',
      'วันที่ซ้อม',
      'ความเร็วเป้าหมาย (จังหวะ/นาที)',
      'คีย์อ้างอิง',
      'คีย์ที่ตรวจพบ',
      'ความแม่นยำรวม (%)',
      'ความนิ่งจังหวะ (%)',
      'ช่วงเวลา',
      'วินาทีที่',
      'หมวดหมู่ข้อผิดพลาด',
      'ย่านเสียงที่วิเคราะห์',
      'ความรุนแรงข้อผิดพลาด (%)',
      'ความคลาดเคลื่อนจังหวะ (มิลลิวินาที)',
      'ความสอดคล้องโน้ตและคอร์ด (%)',
      'รายละเอียดจุดแก้ไข',
      'คำแนะนำผู้จัดการวง',
    ];

    const rows =
      highlights.length > 0
        ? highlights.map((h, idx) => {
            const parsed = parseHighlightDisplay(h, tel?.highlight_details);
            const det = parsed.detail;
            const meta = getCategoryMeta(h.error_type);
            return [
              idx + 1,
              songTitle,
              refSong ? `${refSong.title} (${refSong.artist})` : 'ซ้อมอิสระ',
              dateStr,
              selectedSession.bpm,
              refKey,
              detectedKey,
              accVal,
              stabVal,
              h.timestamp_str,
              h.timestamp_seconds,
              meta.label,
              parsed.frequencyBand,
              det?.severity_pct != null ? `${det.severity_pct}%` : '-',
              det?.avg_dev_ms != null ? `${det.avg_dev_ms} มิลลิวินาที` : '-',
              det?.harm_sim_pct != null ? `${det.harm_sim_pct}%` : '-',
              cleanEnglishLabels(h.description),
              combinedComments,
            ];
          })
        : [
            [
              1,
              songTitle,
              refSong ? `${refSong.title} (${refSong.artist})` : 'ซ้อมอิสระ',
              dateStr,
              selectedSession.bpm,
              refKey,
              detectedKey,
              accVal,
              stabVal,
              '00:00',
              0,
              'ผ่านเกณฑ์',
              '-',
              '0%',
              '0 มิลลิวินาที',
              '100%',
              'ไม่พบจุดบกพร่อง',
              combinedComments,
            ],
          ];

    const csvContent =
      '\uFEFF' + [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeFileName = songTitle.replace(/[\\/:*?"<>|]/g, '_').trim() || 'session';
    link.href = url;
    link.setAttribute('download', `รายงานการซ้อม_${safeFileName}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`ดาวน์โหลดรายงานแบบละเอียด (${highlights.length} จุดแก้ไข) แล้ว`, 'success');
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
      const existingComments = parseManagerComments(selectedSession.manager_note);

      const newComment: ManagerCommentItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        author_name: (userName || '').trim() || 'ผู้จัดการวง',
        author_id: currentUserId || undefined,
        text: cleanNote,
        created_at: new Date().toISOString(),
      };

      const updatedComments = [newComment, ...existingComments];
      const serializedComments = JSON.stringify(updatedComments);

      const { data, error } = await supabase
        .from('practice_sessions')
        .update({ manager_note: serializedComments })
        .eq('id', selectedSession.id)
        .select();

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('ไม่สามารถบันทึกได้เนื่องจากสิทธิ์การเข้าถึง');

      setSelectedSession((prev) => (prev ? { ...prev, manager_note: serializedComments } : null));
      setSessions((prev) =>
        prev.map((s) =>
          s.id === selectedSession.id ? { ...s, manager_note: serializedComments } : s
        )
      );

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

  const handleConfirmDeleteComment = async () => {
    if (!selectedSession?.id || !isManager || !deletingComment) return;
    setIsDeletingComment(true);
    try {
      const existingComments = parseManagerComments(selectedSession.manager_note);
      const remaining = existingComments.filter((c) => c.id !== deletingComment.id);
      const nextValue = remaining.length > 0 ? JSON.stringify(remaining) : null;

      const { error } = await supabase
        .from('practice_sessions')
        .update({ manager_note: nextValue })
        .eq('id', selectedSession.id);

      if (error) throw error;

      setSelectedSession((prev) => (prev ? { ...prev, manager_note: nextValue } : null));
      setSessions((prev) =>
        prev.map((s) => (s.id === selectedSession.id ? { ...s, manager_note: nextValue } : s))
      );
      setDeletingComment(null);
      showToast('ลบคำแนะนำรายการนี้แล้ว', 'success');
    } catch (err: any) {
      showToast(`ลบคำแนะนำไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setIsDeletingComment(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingSession) return;
    setIsDeleting(true);

    try {
      if (deletingSession.media_url) {
        await deleteMediaFiles({
          supabaseBucket: 'practice-recordings',
          urls: [deletingSession.media_url],
        });
      }

      await supabase.from('smart_highlights').delete().eq('session_id', deletingSession.id);
      const { error } = await supabase
        .from('practice_sessions')
        .delete()
        .eq('id', deletingSession.id);
      if (error) throw error;

      if (isManager && currentUserId && bandId) {
        const clipTitle = deletingSession.title || deletingSession.session_title || 'รอบซ้อม';
        const isBandClip =
          deletingSession.session_scope === 'band' || deletingSession.is_band_rehearsal;

        if (isBandClip) {
          const { data: bmRows } = await supabase
            .from('band_members')
            .select('user_id')
            .eq('band_id', bandId);

          const recipientIds = (bmRows || [])
            .map((r: any) => r.user_id)
            .filter((uid: string) => uid !== currentUserId);

          if (recipientIds.length > 0) {
            await supabase.from('notifications').insert(
              recipientIds.map((uid: string) => ({
                band_id: bandId,
                recipient_user_id: uid,
                target_role: 'all',
                type: 'practice_deleted',
                title: 'ผู้จัดการวงลบคลิปซ้อมรวมวง',
                message: `ผู้จัดการวงได้ลบคลิปซ้อมรวมวง "${clipTitle}" ออกจากวง "${bandName || ''}"`,
              }))
            );
          }
        } else if (deletingSession.user_id !== currentUserId) {
          await supabase.from('notifications').insert({
            band_id: bandId,
            recipient_user_id: deletingSession.user_id,
            target_role: 'member',
            type: 'practice_deleted',
            title: 'ผู้จัดการวงลบคลิปซ้อม',
            message: `ผู้จัดการวงได้ลบคลิปซ้อม "${clipTitle}" ของคุณออกจากระบบ`,
          });
        }
      }

      const updatedList = sessions.filter((s) => s.id !== deletingSession.id);
      setSessions(updatedList);
      if (selectedSession?.id === deletingSession.id) {
        selectSessionAndRemember(updatedList.length > 0 ? updatedList[0] : null);
      }

      setDeletingSession(null);
      showToast('ลบรอบซ้อมเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ลบไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredSessions = sessions.filter((s) => {
    if (!searchSessionTerm.trim()) return true;
    const q = searchSessionTerm.toLowerCase();
    const title = (s.title || s.session_title || '').toLowerCase();
    const refSong = s.song_id ? songMap[s.song_id] : null;
    const refSongTitle = (refSong?.title || '').toLowerCase();
    const refSongArtist = (refSong?.artist || '').toLowerCase();
    const dateStr = new Date(s.created_at).toLocaleDateString('th-TH');
    return (
      title.includes(q) ||
      refSongTitle.includes(q) ||
      refSongArtist.includes(q) ||
      dateStr.includes(q)
    );
  });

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
  const referenceSong = selectedSession?.song_id ? songMap[selectedSession.song_id] : null;
  const pendingPreviewSong = pendingCompareSongId ? songMap[pendingCompareSongId] : null;
  const isBandRehearsalClip = Boolean(
    selectedSession &&
      (selectedSession.session_scope === 'band' || selectedSession.is_band_rehearsal)
  );
  const canEditSelected = Boolean(
    selectedSession && (isManager || selectedSession.user_id === currentUserId)
  );

  const effectiveDuration =
    mediaDuration > 0 ? mediaDuration : Number(selectedSession?.duration_seconds || 0);
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div className="min-h-screen w-full bg-[#080d1a] text-white flex flex-col pb-32 md:pb-12 overflow-x-hidden">
      <TopHeader />

      {toast && (
        <div
          className="fixed top-5 right-5 z-50 flex items-center space-x-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md text-xs font-semibold max-w-[calc(100vw-2.5rem)]"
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
          <span className="truncate">{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="ml-2 text-slate-400 hover:text-white p-0.5 rounded-lg shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* 1. ส่วนหัวและตัวค้นหาหรือเลือกรอบซ้อม */}
        <div
          data-tour="stack-list"
          className="flex flex-col gap-3 pb-4 border-b border-slate-800/80"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight">ผลวิเคราะห์การซ้อม</h1>
                {isManager && (
                  <span className="text-[10px] bg-rose-950 border border-rose-800 text-rose-300 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                    <Crown className="w-3 h-3 text-rose-400" />
                    <span>ผู้จัดการวง</span>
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
                  <User className="w-3.5 h-3.5 text-rose-400 shrink-0" />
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
                        {m.id === currentUserId ? ' (คุณ)' : ''}
                      </option>
                    ))}
                  </select>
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
            </div>
          </div>

          {/* ช่องค้นหาชื่อคลิปซ้อม หรือเพลงต้นฉบับ (กดเลือกรายการที่ค้นหาเพื่อเปิดเล่นและดูผลวิเคราะห์ได้ทันที) */}
          {sessions.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-2 w-full min-w-0">
              <div ref={searchContainerRef} className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                <input
                  type="text"
                  value={searchSessionTerm}
                  onFocus={() => setIsSearchDropdownOpen(true)}
                  onChange={(e) => {
                    setSearchSessionTerm(e.target.value);
                    setIsSearchDropdownOpen(true);
                  }}
                  placeholder="ค้นหาชื่อคลิปซ้อม หรือเพลงต้นฉบับ..."
                  className="w-full bg-[#0f1422] border border-slate-800 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-slate-600 transition"
                />
                {searchSessionTerm && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchSessionTerm('');
                      setIsSearchDropdownOpen(false);
                    }}
                    className="absolute right-2.5 top-2 text-slate-500 hover:text-white p-0.5"
                    title="ล้างคำค้นหา"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* รายการผลลัพธ์การค้นหาแบบคลิกเปิดดูคลิปได้ทันที */}
                {isSearchDropdownOpen && searchSessionTerm.trim() !== '' && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 bg-[#101626] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden z-40 max-h-72 overflow-y-auto divide-y divide-slate-800/70">
                    {filteredSessions.length === 0 ? (
                      <div className="px-4 py-5 text-center text-xs text-slate-400">
                        ไม่พบคลิปซ้อมหรือเพลงต้นฉบับที่ตรงกับ &quot;{searchSessionTerm}&quot;
                      </div>
                    ) : (
                      filteredSessions.map((item) => {
                        const itemRefSong = item.song_id ? songMap[item.song_id] : null;
                        const isCurrent = selectedSession?.id === item.id;
                        const itemAcc = item.accuracy_score ?? item.accuracy;

                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectSearchedSession(item)}
                            className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition ${
                              isCurrent
                                ? 'bg-slate-800/90'
                                : 'hover:bg-slate-800/60'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center space-x-1.5">
                                <span className="text-xs font-bold text-white truncate">
                                  {item.title || item.session_title || 'รอบซ้อม'}
                                </span>
                                {isCurrent && (
                                  <span
                                    className={`text-[9px] px-1.5 py-0.2 rounded font-semibold shrink-0 ${roleTheme.highlightBadge}`}
                                  >
                                    กำลังดูอยู่
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 mt-0.5">
                                <span className="truncate">
                                  เพลงเทียบ: {itemRefSong ? itemRefSong.title : 'ซ้อมอิสระ'}
                                </span>
                                <span>•</span>
                                <span>
                                  {new Date(item.created_at).toLocaleDateString('th-TH')}
                                </span>
                                {itemAcc != null && (
                                  <>
                                    <span>•</span>
                                    <span className={roleTheme.accentText}>
                                      แม่นยำ {Number(itemAcc).toFixed(0)}%
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="w-7 h-7 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center shrink-0 text-slate-200">
                              <Play className="w-3 h-3 fill-current ml-0.5" />
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-[#0f1422] border border-slate-800 rounded-xl pl-3 pr-1.5 py-1 text-xs w-full sm:w-auto sm:min-w-[270px] sm:max-w-[360px] min-w-0">
                <select
                  value={selectedSession?.id || ''}
                  onChange={(e) => {
                    const found = sessions.find((s) => s.id === e.target.value);
                    if (found) selectSessionAndRemember(found);
                  }}
                  className="w-0 flex-1 min-w-0 bg-transparent text-white font-semibold focus:outline-none cursor-pointer truncate py-1"
                >
                  {filteredSessions.length === 0 ? (
                    <option value="" className="bg-[#0f1422]">
                      ไม่พบคลิปที่ตรงกับคำค้นหา
                    </option>
                  ) : (
                    filteredSessions.map((s) => {
                      const isBand = s.session_scope === 'band' || s.is_band_rehearsal;
                      return (
                        <option key={s.id} value={s.id} className="bg-[#0f1422]">
                          {isBand ? '[ซ้อมรวมวง] ' : ''}
                          {s.title || s.session_title || 'รอบซ้อม'} (
                          {new Date(s.created_at).toLocaleDateString('th-TH')})
                        </option>
                      );
                    })
                  )}
                </select>

                {canEditSelected && selectedSession && (
                  <button
                    type="button"
                    onClick={() => setDeletingSession(selectedSession)}
                    className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition shrink-0"
                    title="ลบรอบซ้อมนี้"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <Loader2 className={`w-7 h-7 ${roleTheme.spinner} animate-spin mb-3`} />
            <p className="text-xs text-slate-400">กำลังโหลดข้อมูลการซ้อม...</p>
          </div>
        ) : !selectedSession ? (
          <div
            data-tour="stack-highlights"
            className="p-10 bg-[#0f1422] border border-dashed border-slate-800 rounded-2xl text-center flex flex-col items-center"
          >
            <BarChart2 className="w-10 h-10 text-slate-600 mb-2" />
            <h3 className="text-sm font-semibold text-slate-300">ยังไม่มีประวัติการซ้อม</h3>
            <p className="text-xs text-slate-500 mt-1">
              เริ่มต้นบันทึกเสียงหรือวิดีโอได้ที่เมนู &quot;ห้องซ้อม&quot;
            </p>
          </div>
        ) : (
          <>
            {/* แถบแสดงชื่อเพลงต้นฉบับที่เทียบ + ปุ่มเลือกหรือสลับเพลงเทียบ */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#0f1422] border border-slate-800/90">
              <div className="flex items-center space-x-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center shrink-0">
                  <Disc3 className={`w-4 h-4 ${roleTheme.accentText}`} />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 block">เพลงต้นฉบับที่ใช้อ้างอิงเทียบ</span>
                  <p className="text-xs sm:text-sm font-bold text-white truncate">
                    {referenceSong
                      ? `${referenceSong.title} — ${referenceSong.artist}`
                      : 'ยังไม่ได้เลือกเพลงเทียบ (ซ้อมอิสระ)'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {referenceSong && (
                  <span className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300">
                    {referenceSong.bpm} จังหวะ/นาที • คีย์ {formatKeyThai(referenceSong.key_signature)}
                  </span>
                )}
                {isBandRehearsalClip && (
                  <span className="inline-flex items-center space-x-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-indigo-950/80 border border-indigo-700/80 text-indigo-300">
                    <Users className="w-3 h-3" />
                    <span>ซ้อมรวมวง</span>
                  </span>
                )}

                {canEditSelected && (
                  <button
                    type="button"
                    onClick={openCompareSongModal}
                    className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      referenceSong
                        ? 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                        : 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-700/80 text-amber-200'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>{referenceSong ? 'สลับเพลงเทียบ' : 'เลือกเพลงเทียบ'}</span>
                  </button>
                )}
              </div>
            </div>

            {isSessionAnalyzing(selectedSession.status) && (
              <div className="p-4 bg-amber-950/40 border border-amber-800/80 rounded-2xl flex items-center space-x-3">
                <RefreshCw className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                <div>
                  <h4 className="text-xs font-bold text-amber-300">
                    ระบบกำลังแยกเสียงและตรวจจับจุดผิด...
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    กำลังวิเคราะห์คีย์และเทียบจังหวะทุกโน้ต หน้านี้จะอัปเดตอัตโนมัติเมื่อเสร็จสิ้น
                  </p>
                </div>
              </div>
            )}

            {/* 2. ตัวเล่นคลิปซ้อมแบบฝังในหน้า */}
            <div className="bg-[#0d1322] border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
              {!selectedSession.media_url ? (
                <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center">
                  <AlertTriangle className="w-6 h-6 text-slate-600 mb-1.5" />
                  <span>ไม่พบไฟล์เสียงหรือวิดีโอที่บันทึกไว้ในรอบซ้อมนี้</span>
                </div>
              ) : isVideoMedia(selectedSession) ? (
                <div className="flex flex-col">
                  <div className="relative w-full bg-black flex items-center justify-center max-h-[60vh] overflow-hidden group">
                    <video
                      ref={playerRef as React.RefObject<HTMLVideoElement>}
                      src={selectedSession.media_url}
                      playsInline
                      preload="auto"
                      onClick={togglePlayPause}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onError={() => {
                        setMediaError(true);
                        setMediaLoading(false);
                      }}
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
                        e.currentTarget.playbackRate = playbackRate;
                        setMediaLoading(false);
                        setMediaError(false);
                      }}
                      onDurationChange={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
                      }}
                      className="max-h-[60vh] w-full object-contain cursor-pointer"
                    />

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
                        <p className="text-xs text-slate-300 mb-2">
                          ไม่สามารถโหลดไฟล์วิดีโอได้ชั่วคราว
                        </p>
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

                  <div className="p-3 sm:p-4 bg-[#0b101d] space-y-2.5">
                    <div
                      className="relative w-full h-2.5 bg-slate-800 rounded-full cursor-pointer group"
                      onClick={handleTimelineClick}
                    >
                      <div
                        className="h-full bg-rose-500 rounded-full transition-all duration-75"
                        style={{ width: `${progressPct}%` }}
                      />
                      {effectiveDuration > 0 &&
                        highlights.map((h) => {
                          const leftPct = Math.min(
                            99,
                            Math.max(0, (h.timestamp_seconds / effectiveDuration) * 100)
                          );
                          return (
                            <span
                              key={h.id}
                              title={`${h.timestamp_str} - ${getCategoryMeta(h.error_type).shortLabel}`}
                              style={{ left: `${leftPct}%` }}
                              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950"
                            />
                          );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={togglePlayPause}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white transition"
                          title={isPlaying ? 'หยุดเล่น' : 'เล่น'}
                        >
                          {isPlaying ? (
                            <Pause className="w-4 h-4" />
                          ) : (
                            <Play className="w-4 h-4 fill-current" />
                          )}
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
                          {isMuted ? (
                            <VolumeX className="w-4 h-4 text-rose-400" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                        <span className="font-mono text-[11px] text-slate-300">
                          {formatPlayerTime(currentTime)} / {formatPlayerTime(effectiveDuration)}
                        </span>
                      </div>

                      <div className="flex items-center space-x-2">
                        <span className="hidden sm:inline-flex items-center gap-1 text-[10px] text-slate-400 bg-slate-900 px-2 py-1 rounded-md border border-slate-800">
                          <Film className="w-3 h-3 text-rose-400" />
                          <span>โหมดวิดีโอ</span>
                        </span>
                        <select
                          value={playbackRate}
                          onChange={(e) => handleSpeedChange(parseFloat(e.target.value))}
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 focus:outline-none cursor-pointer"
                          title="เลือกความเร็วในการเล่น"
                        >
                          {PLAYBACK_RATES.map((r) => (
                            <option key={r} value={r} className="bg-[#0f1422]">
                              {r.toFixed(2)} เท่า
                            </option>
                          ))}
                        </select>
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
                <div className="p-4 sm:p-5 bg-gradient-to-r from-[#0f172a] via-[#11192e] to-[#0f172a]">
                  <audio
                    ref={playerRef as React.RefObject<HTMLAudioElement>}
                    src={selectedSession.media_url}
                    preload="auto"
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    onError={() => {
                      setMediaError(true);
                      setMediaLoading(false);
                    }}
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
                      e.currentTarget.playbackRate = playbackRate;
                      setMediaLoading(false);
                      setMediaError(false);
                    }}
                    onDurationChange={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur);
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
                          <span className="text-[11px] text-slate-400 font-medium">
                            ไฟล์เสียงบันทึกการซ้อม
                          </span>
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
                        <span>-5 วิ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => skipSeconds(5)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1"
                      >
                        <span>+5 วิ</span>
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <select
                        value={playbackRate}
                        onChange={(e) => handleSpeedChange(parseFloat(e.target.value))}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none cursor-pointer"
                        title="เลือกความเร็วในการเล่น"
                      >
                        {PLAYBACK_RATES.map((r) => (
                          <option key={r} value={r} className="bg-[#0f1422]">
                            {r.toFixed(2)} เท่า
                          </option>
                        ))}
                      </select>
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
                      <div
                        className="relative w-full h-3 bg-slate-800/90 rounded-full cursor-pointer overflow-visible"
                        onClick={handleTimelineClick}
                      >
                        <div
                          className={`h-full ${roleTheme.accentBg} rounded-full transition-all duration-75`}
                          style={{ width: `${progressPct}%` }}
                        />
                        {effectiveDuration > 0 &&
                          highlights.map((h) => {
                            const leftPct = Math.min(
                              99,
                              Math.max(0, (h.timestamp_seconds / effectiveDuration) * 100)
                            );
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
                        <span className="text-[10px] font-sans text-amber-400/90">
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
                    คีย์ไม่ตรงต้นฉบับ: เล่นคีย์ {formatKeyThai(telemetry.detected_key)} (ต้นฉบับคือ{' '}
                    {formatKeyThai(telemetry.reference_key)})
                  </h4>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {keyHighlight?.description
                      ? cleanEnglishLabels(keyHighlight.description)
                      : 'ระดับเสียงหลักไม่ตรงกับคีย์เพลงอ้างอิง'}
                  </p>
                </div>
              </div>
            )}

            {/* 3. สรุปคะแนนหลัก 4 ช่อง */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ความแม่นยำรวม</span>
                <h3 className={`text-2xl font-black ${roleTheme.accentText} font-mono mt-1`}>
                  {currentAccuracy !== null ? `${Number(currentAccuracy).toFixed(1)}%` : 'รอผล'}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  เป้าหมาย {selectedSession.bpm} จังหวะ/นาที
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">คีย์ที่ตรวจพบ</span>
                <h3
                  className={`text-lg sm:text-xl font-black mt-1 ${
                    telemetry?.key_match === false ? 'text-purple-400' : 'text-emerald-400'
                  }`}
                >
                  {formatKeyThai(telemetry?.detected_key || selectedSession.key_signature)}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {telemetry?.reference_key
                    ? telemetry.key_match
                      ? `ตรงตามคีย์ (${formatKeyThai(telemetry.reference_key)})`
                      : `ต้นฉบับ ${formatKeyThai(telemetry.reference_key)}`
                    : `อ้างอิง ${formatKeyThai(selectedSession.key_signature)}`}
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">ความนิ่งจังหวะ</span>
                <h3 className="text-2xl font-black text-emerald-400 font-mono mt-1">
                  {selectedSession.bpm_stability != null
                    ? `${Number(selectedSession.bpm_stability).toFixed(1)}%`
                    : 'รอผล'}
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {telemetry?.mean_dev_ms != null
                    ? `คลาดเคลื่อนเฉลี่ย ~${telemetry.mean_dev_ms} มิลลิวินาที`
                    : 'ความสม่ำเสมอ'}
                </span>
              </div>

              <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4">
                <span className="text-[11px] text-slate-400">จุดที่ควรแก้ไข</span>
                <h3 className="text-2xl font-black text-amber-400 font-mono mt-1">
                  {highlights.length}{' '}
                  <span className="text-xs font-sans font-normal text-slate-400">จุด</span>
                </h3>
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  กดที่รายการเพื่อกระโดดไปฟังทันที
                </span>
              </div>
            </div>

            {/* 4. รายการจุดที่ควรแก้ไข / มุมมองวิเคราะห์เชิงลึก */}
            <div
              data-tour="stack-highlights"
              className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-white">
                    {analysisViewMode === 'detailed'
                      ? 'วิเคราะห์เชิงลึกและกราฟสัญญาณเสียง'
                      : `จุดที่ควรแก้ไขในรอบนี้ (${filteredHighlights.length} รายการ)`}
                  </h2>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {analysisViewMode === 'detailed'
                      ? 'ดูกราฟ Onset Alignment, Bounded DTW, Error Density และ 12-Note Chroma พร้อมคลิกข้ามเวลาบนกราฟได้ทันที'
                      : 'แตะที่การ์ดเพื่อกระโดดไปเล่นตรงจุดนั้นทันที (แตะซ้ำเพื่อหยุดเล่น) • ดูตัวเลขอย่างละเอียดได้ที่ปุ่มดาวน์โหลดรายงาน'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* ปุ่มสลับโหมด มุมมองปกติ / วิเคราะห์เชิงลึก */}
                  <div data-tour="stack-mode-toggle" className="inline-flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => setAnalysisViewMode('normal')}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition ${
                        analysisViewMode === 'normal'
                          ? 'bg-slate-800 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <LayoutList className="w-3.5 h-3.5" />
                      <span>มุมมองปกติ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAnalysisViewMode('detailed');
                        trackEvent('open_detailed_charts', {
                          bandId,
                          metadata: { session_id: selectedSession?.id },
                        });
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition ${
                        analysisViewMode === 'detailed'
                          ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <LineChart className="w-3.5 h-3.5" />
                      <span>วิเคราะห์เชิงลึก</span>
                    </button>
                  </div>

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
                    <span>ดาวน์โหลดรายงาน (ละเอียด)</span>
                  </button>
                </div>
              </div>

              {analysisViewMode === 'detailed' ? (
                <DetailedAnalysisView
                  bpm={selectedSession.bpm}
                  telemetry={telemetry}
                  highlights={highlights}
                  currentTime={currentTime}
                  duration={effectiveDuration}
                  accentColor={roleTheme.chartLine}
                  onSeek={(sec) => seekToSecond(sec)}
                  onReanalyze={handleReanalyzeSession}
                  reanalyzing={reanalyzing}
                />
              ) : (
                <>
                  {highlights.length > 0 && (
                    <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                      {(
                        [
                          { key: 'All', label: `ทั้งหมด (${highlights.length})` },
                          {
                            key: 'Tempo',
                            label: `จังหวะ (${highlights.filter((h) => h.error_type === 'Tempo').length})`,
                          },
                          {
                            key: 'Precision',
                            label: `เข้าท่อน (${highlights.filter((h) => h.error_type === 'Precision').length})`,
                          },
                          {
                            key: 'Key',
                            label: `คีย์ (${highlights.filter((h) => h.error_type === 'Key').length})`,
                          },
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
                        {isSessionAnalyzing(selectedSession.status)
                          ? 'กำลังรอผลการวิเคราะห์...'
                          : 'ไม่พบจุดบกพร่องในหมวดหมู่นี้'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredHighlights.map((item) => {
                        const meta = getCategoryMeta(item.error_type);
                        const parsed = parseHighlightDisplay(item, telemetry?.highlight_details);
                        const isSelected = activeHighlightId === item.id;
                        const isThisPlaying = isSelected && isPlaying;

                        return (
                          <div
                            key={item.id}
                            onClick={() => seekToSecond(item.timestamp_seconds, item.id)}
                            className={`border rounded-xl p-3.5 cursor-pointer transition flex items-start justify-between gap-3 ${
                              isSelected
                                ? roleTheme.activeCard
                                : `bg-[#131a2c] ${roleTheme.highlightBorder}`
                            }`}
                          >
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${roleTheme.highlightBadge}`}
                                >
                                  {item.timestamp_str}
                                </span>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                              </div>

                              <div className="inline-flex items-center space-x-1 text-[10px] text-cyan-300 bg-cyan-950/50 border border-cyan-800/60 px-2 py-0.5 rounded-md">
                                <Radio className="w-3 h-3 shrink-0" />
                                <span>{parsed.frequencyBand}</span>
                              </div>

                              <p className="text-xs text-slate-200 leading-relaxed">
                                {parsed.cleanText}
                              </p>
                            </div>

                            <div className="w-8 h-8 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center shrink-0 self-center text-slate-300">
                              {isThisPlaying ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 5. กราฟพัฒนาการความแม่นยำ */}
            <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-2">
                  <TrendingUp className={`w-4 h-4 ${roleTheme.accentText}`} />
                  <h3 className="text-xs sm:text-sm font-bold text-white">
                    แนวโน้มพัฒนาการความแม่นยำ
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400">
                  {chartSessions.length} รอบล่าสุด
                </span>
              </div>

              <div className="h-40 sm:h-48 w-full pt-3">
                {chartSessions.length > 1 ? (
                  <div className="w-full h-full flex flex-col justify-between">
                    <div className="flex-1 relative">
                      <svg
                        className="w-full h-full overflow-visible"
                        viewBox="0 0 500 120"
                        preserveAspectRatio="none"
                      >
                        <defs>
                          <linearGradient id="trendGradient" x1="0" y1="0" x2="0" y2="1">
                            <stop
                              offset="0%"
                              stopColor={roleTheme.chartLine}
                              stopOpacity="0.35"
                            />
                            <stop
                              offset="100%"
                              stopColor={roleTheme.chartLine}
                              stopOpacity="0.0"
                            />
                          </linearGradient>
                        </defs>

                        {[15, 40, 65, 90, 115].map((y, idx) => (
                          <line
                            key={idx}
                            x1="0"
                            y1={y}
                            x2="500"
                            y2={y}
                            stroke="#1e293b"
                            strokeDasharray="3 3"
                            strokeWidth="0.8"
                          />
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
                              <path
                                d={lineD}
                                fill="none"
                                stroke={roleTheme.chartLine}
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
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
                              <circle
                                cx={x}
                                cy={y}
                                r="4.5"
                                fill="#0f1422"
                                stroke={roleTheme.chartLine}
                                strokeWidth="2.5"
                              />
                              <text
                                x={x}
                                y={y - 7}
                                fill="#cbd5e1"
                                fontSize="9"
                                textAnchor="middle"
                                fontFamily="monospace"
                              >
                                {score.toFixed(0)}%
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    <div className="flex justify-between text-[10px] text-slate-500 pt-2 border-t border-slate-800/60">
                      {chartSessions.map((s, idx) => (
                        <span key={s.id}>รอบที่ {idx + 1}</span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-center">
                    <p className="text-xs text-slate-500">
                      ต้องมีประวัติการซ้อมอย่างน้อย 2 รอบขึ้นไปเพื่อแสดงกราฟแนวโน้ม
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* 6. คำแนะนำจากผู้จัดการวง */}
            <div className="bg-[#0f1422] border border-amber-900/50 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <MessageSquare className="w-4 h-4 text-amber-400 shrink-0" />
                  <h4 className="text-xs sm:text-sm font-bold text-amber-300">
                    คำแนะนำจากผู้จัดการวง ({parsedComments.length} รายการ)
                  </h4>
                </div>
                {parsedComments.length > 0 && (
                  <span className="text-[10px] text-slate-400">เรียงจากล่าสุด</span>
                )}
              </div>

              {parsedComments.length === 0 ? (
                <div className="text-xs text-slate-400 bg-slate-900/90 p-3.5 rounded-xl border border-slate-800">
                  ยังไม่มีคำแนะนำสำหรับรอบซ้อมนี้
                </div>
              ) : (
                <div className="space-y-2.5">
                  {parsedComments.map((comment, idx) => (
                    <div
                      key={comment.id}
                      className={`p-3.5 rounded-xl border transition space-y-2 ${
                        idx === 0
                          ? 'bg-amber-950/20 border-amber-800/60'
                          : 'bg-slate-900/90 border-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2 min-w-0">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-950/80 border border-amber-800/70 text-[11px] font-semibold text-amber-300 shrink-0">
                            <Crown className="w-3 h-3 text-amber-400" />
                            <span>{comment.author_name}</span>
                          </span>
                          {idx === 0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-800/70 text-emerald-300 font-medium">
                              ล่าสุด
                            </span>
                          )}
                        </div>

                        <div className="flex items-center space-x-2 shrink-0">
                          <span className="text-[10px] text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                            <span>
                              {formatCommentTimestamp(
                                comment.created_at,
                                selectedSession.created_at
                              )}
                            </span>
                          </span>
                          {isManager && (
                            <button
                              type="button"
                              onClick={() => setDeletingComment(comment)}
                              className="p-1 text-slate-500 hover:text-rose-400 rounded-md hover:bg-slate-800 transition"
                              title="ลบคำแนะนำรายการนี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-200 whitespace-pre-line break-words leading-relaxed">
                        {comment.text}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {isManager && (
                <form
                  onSubmit={handleSaveManagerNote}
                  className="pt-3 border-t border-slate-800/80 space-y-2.5"
                >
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
                        <span>บันทึกคำแนะนำเรียบร้อย</span>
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
                      <span>{savingNote ? 'กำลังส่ง...' : 'ส่งคำแนะนำ'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </main>

      {/* หน้าต่างเลือกหรือสลับเพลงต้นฉบับที่ใช้เทียบ (ให้ตรวจสอบรายละเอียดก่อนกดยืนยัน) */}
      {isCompareModalOpen && selectedSession && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0f1422] border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-800">
              <div className="flex items-center space-x-2">
                <Disc3 className={`w-4 h-4 ${roleTheme.accentText}`} />
                <h3 className="text-sm font-bold text-white">
                  เลือกหรือสลับเพลงต้นฉบับที่ใช้เทียบ
                </h3>
              </div>
              <button
                type="button"
                disabled={savingCompareSong}
                onClick={() => setIsCompareModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">
                เลือกเพลงต้นฉบับจากคลังเพลง
              </label>
              <select
                value={pendingCompareSongId}
                onChange={(e) => setPendingCompareSongId(e.target.value)}
                className="w-full bg-[#161b2a] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-slate-500 cursor-pointer"
              >
                <option value="" className="bg-[#0f1422]">
                  -- ซ้อมอิสระ (ไม่เทียบกับเพลงต้นฉบับ) --
                </option>
                {availableSongs.map((s) => (
                  <option key={s.id} value={s.id} className="bg-[#0f1422]">
                    {s.title} — {s.artist} ({s.bpm} BPM | {formatKeyThai(s.key_signature)})
                  </option>
                ))}
              </select>

              {availableSongs.length === 0 && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800/70 text-[11px] text-amber-200 space-y-1.5">
                  <p>ยังไม่มีเพลงต้นฉบับในคลังเพลง คุณสามารถไปอัปโหลดเพลงต้นฉบับก่อนได้</p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCompareModalOpen(false);
                      router.push('/songs');
                    }}
                    className="inline-flex items-center space-x-1 text-amber-300 underline font-semibold"
                  >
                    <span>ไปที่หน้าคลังเพลง</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {/* กล่องแสดงรายละเอียดเพลงที่เลือกให้ผู้ใช้ตรวจสอบความถูกต้องก่อนยืนยัน */}
            <div className="p-4 rounded-2xl bg-[#141b2e] border border-slate-700/80 space-y-2.5">
              <span className="text-[11px] font-semibold text-slate-400 block">
                ตรวจสอบข้อมูลเพลงที่จะใช้เปรียบเทียบ:
              </span>

              {pendingPreviewSong ? (
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">ชื่อเพลง:</span>
                    <span className="font-bold text-white text-right">
                      {pendingPreviewSong.title}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">ศิลปิน:</span>
                    <span className="text-slate-200 text-right">
                      {pendingPreviewSong.artist || '-'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">ความเร็ว (BPM):</span>
                    <span className="font-mono font-bold text-emerald-400">
                      {pendingPreviewSong.bpm} จังหวะ/นาที
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">คีย์ต้นฉบับ:</span>
                    <span className="font-bold text-sky-400">
                      {formatKeyThai(pendingPreviewSong.key_signature)}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-300">
                  โหมดซ้อมอิสระ — วิเคราะห์ตามความเร็ว{' '}
                  <span className="font-mono font-bold text-white">{selectedSession.bpm} BPM</span>{' '}
                  และคีย์{' '}
                  <span className="font-bold text-white">
                    {formatKeyThai(selectedSession.key_signature)}
                  </span>{' '}
                  ที่ตั้งค่าไว้ในรอบซ้อมนี้
                </p>
              )}
            </div>

            <div className="flex items-center space-x-2.5 pt-1">
              <button
                type="button"
                disabled={savingCompareSong}
                onClick={() => setIsCompareModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={
                  savingCompareSong ||
                  (pendingCompareSongId || null) === (selectedSession.song_id || null)
                }
                onClick={handleConfirmCompareSong}
                className={`flex-[1.4] py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1.5 disabled:bg-slate-800 disabled:text-slate-500 ${roleTheme.primaryBtn}`}
              >
                {savingCompareSong ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังบันทึก...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>ยืนยันและเริ่มวิเคราะห์เทียบ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันการลบรอบซ้อม */}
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
                  &quot;{deletingSession.title || deletingSession.session_title}&quot;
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
                {isDeleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isDeleting ? 'กำลังลบ...' : 'ยืนยันลบ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Modal สีเข้มยืนยันการลบคำแนะนำ */}
      {deletingComment && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0f1422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-950/80 border border-amber-800 text-amber-400 flex items-center justify-center mx-auto">
              <Trash2 className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h3 className="text-base font-bold text-white">ยืนยันการลบคำแนะนำ</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                คุณต้องการลบคำแนะนำของ{' '}
                <span className="text-amber-300 font-semibold">{deletingComment.author_name}</span>{' '}
                ออกจากรายการใช่หรือไม่?
              </p>
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] text-slate-300 line-clamp-3 text-left break-words">
                &quot;{deletingComment.text}&quot;
              </div>
            </div>
            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={isDeletingComment}
                onClick={() => setDeletingComment(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeletingComment}
                onClick={handleConfirmDeleteComment}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 text-white text-xs font-semibold transition flex items-center justify-center space-x-1.5"
              >
                {isDeletingComment ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isDeletingComment ? 'กำลังลบ...' : 'ยืนยันลบ'}</span>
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