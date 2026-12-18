'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
import {
  Users,
  Send,
  CheckCircle2,
  Video,
  Crown,
  MessageSquare,
  Copy,
  Check,
  LogIn,
  AlertCircle,
  Loader2,
  Sparkles,
  Music2,
  PlusCircle,
  LogOut,
  X,
  UserMinus,
  Trash2,
  ArrowLeftRight,
  FileText,
  UserCheck,
  ShieldOff,
  ChevronDown,
  Search,
  Clock,
  Sliders,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';
import { generateBandInviteCode } from '@/lib/inviteCode';

interface BandMember {
  id: string;
  full_name: string;
  role: string;
  instrument: string;
  bio?: string | null;
  status?: string;
  avatar_url?: string | null;
  created_at: string;
}

interface UserBandItem {
  band_id: string;
  band_name: string;
  invite_code: string;
  role: 'manager' | 'member';
}

const INSTRUMENT_OPTIONS = [
  'นักร้อง (Vocal)',
  'กีตาร์ (Guitar)',
  'เบส (Bass)',
  'กลอง (Drums)',
  'คีย์บอร์ด / เปียโน (Keyboard / Piano)',
  'เครื่องเป่า (Wind / Brass)',
  'อื่น ๆ (Extra)',
  'ไม่ระบุ (ผู้จัดการอย่างเดียว)',
];

const normalizeInstrumentLabel = (instrument?: string | null) => {
  const cleanInst = (instrument || '').trim();
  if (!cleanInst) return '';
  if (
    cleanInst.includes('กีตาร์โซโล่') ||
    cleanInst.includes('กีตาร์คอร์ด') ||
    cleanInst === 'Lead Guitar' ||
    cleanInst === 'Rhythm Guitar'
  ) {
    return 'กีตาร์ (Guitar)';
  }
  if (
    cleanInst.includes('ร้องนำ') ||
    cleanInst === 'Lead Vocal' ||
    cleanInst === 'ร้องนำ (Lead Vocal)'
  ) {
    return 'นักร้อง (Vocal)';
  }
  return cleanInst;
};

const formatRoleAndInstrument = (role: string, instrument?: string | null) => {
  const isMgr = role === 'Band Manager' || role === 'manager';
  const cleanInst = normalizeInstrumentLabel(instrument);
  const hasRealInstrument =
    cleanInst !== '' &&
    cleanInst !== 'Band Manager' &&
    cleanInst !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)';

  if (isMgr) {
    return hasRealInstrument ? `ผู้จัดการวง / ${cleanInst}` : 'ผู้จัดการวง';
  }
  return hasRealInstrument ? `นักดนตรี / ${cleanInst}` : 'นักดนตรี';
};

export default function BandOverviewPage() {
  const router = useRouter();
  const { isManager, bandId, bandName, bandCode, loading: roleLoading } = useUserRole();

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>('สมาชิก');
  const [currentUserInstrument, setCurrentUserInstrument] = useState<string>('อื่น ๆ (Extra)');
  const [bandCreatorId, setBandCreatorId] = useState<string | null>(null);

  const [members, setMembers] = useState<BandMember[]>([]);
  const [expandedMemberIds, setExpandedMemberIds] = useState<Record<string, boolean>>({});
  const [memberSearch, setMemberSearch] = useState('');
  const [instrumentFilter, setInstrumentFilter] = useState('ALL');

  const [userBands, setUserBands] = useState<UserBandItem[]>([]);
  const [switchingBandId, setSwitchingBandId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // กระดานประกาศจากวงดนตรี
  const [managerReport, setManagerReport] = useState('');
  const [latestAnnouncement, setLatestAnnouncement] = useState('ยังไม่มีประกาศจากวงในขณะนี้');
  const [isSent, setIsSent] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [managerReport]);

  // ระบบเข้าร่วมวง
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joinSuccess, setJoinSuccess] = useState('');
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);

  // ระบบสร้างวงดนตรีใหม่
  const [activeTab, setActiveTab] = useState<'join' | 'create'>('join');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newBandNameInput, setNewBandNameInput] = useState('');
  const [creatingBand, setCreatingBand] = useState(false);

  // ระบบออกจากวงดนตรีสำหรับสมาชิก
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const [leavingBand, setLeavingBand] = useState(false);

  // ระบบเตะสมาชิกออก
  const [kickTarget, setKickTarget] = useState<BandMember | null>(null);
  const [kickingMember, setKickingMember] = useState(false);

  // ระบบขอสิทธิ์เป็นผู้จัดการ (สำหรับสมาชิก)
  const [hasPendingManagerRequest, setHasPendingManagerRequest] = useState(false);
  const [isRequestManagerModalOpen, setIsRequestManagerModalOpen] = useState(false);
  const [requestingManager, setRequestingManager] = useState(false);

  // ระบบแต่งตั้งผู้จัดการวง
  const [promoteTarget, setPromoteTarget] = useState<BandMember | null>(null);
  const [promoteMode, setPromoteMode] = useState<'co' | 'transfer'>('co');
  const [confirmPromoteStep, setConfirmPromoteStep] = useState(false);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteStatusMessage, setInviteStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // ระบบยกเลิกการเป็นผู้จัดการวง
  const [demoteTarget, setDemoteTarget] = useState<BandMember | null>(null);
  const [demotingManager, setDemotingManager] = useState(false);

  // ระบบเปลี่ยนตำแหน่งเครื่องดนตรีในวง
  const [instrumentTarget, setInstrumentTarget] = useState<BandMember | null>(null);
  const [selectedNewInstrument, setSelectedNewInstrument] = useState<string>('นักร้อง (Vocal)');
  const [confirmInstrumentStep, setConfirmInstrumentStep] = useState(false);
  const [savingInstrument, setSavingInstrument] = useState(false);

  // ระบบยุบวงสำหรับผู้จัดการ
  const [isDisbandModalOpen, setIsDisbandModalOpen] = useState(false);
  const [disbandConfirmText, setDisbandConfirmText] = useState('');
  const [disbandingBand, setDisbandingBand] = useState(false);

  const managersCount = members.filter((m) => m.role === 'Band Manager').length;
  const isCreator = Boolean(currentUserId && bandCreatorId && currentUserId === bandCreatorId);

  const toggleMemberExpand = (id: string) => {
    setExpandedMemberIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const roleTheme = isManager
    ? {
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        accentText: 'text-rose-400',
        accentBg: 'bg-rose-500',
        borderFocus: 'focus:border-rose-500',
        badge: 'bg-rose-950/80 border-rose-800 text-rose-300',
        cardBorder: 'border-rose-900/60',
        codeBg: 'bg-rose-950/40 hover:bg-rose-950/60 border-rose-900/60 text-rose-300',
        boardHeader: 'text-rose-300',
        boardIcon: 'text-rose-400',
        boardBadge: 'bg-rose-950 text-rose-400 border-rose-800',
        spinner: 'text-rose-500',
      }
    : {
        primaryBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        accentText: 'text-sky-400',
        accentBg: 'bg-sky-400',
        borderFocus: 'focus:border-sky-500',
        badge: 'bg-sky-950/80 border-sky-800 text-sky-300',
        cardBorder: 'border-sky-900/60',
        codeBg: 'bg-sky-950/40 hover:bg-sky-950/60 border-sky-900/60 text-sky-300',
        boardHeader: 'text-sky-300',
        boardIcon: 'text-sky-400',
        boardBadge: 'bg-sky-950 text-sky-400 border-sky-800',
        spinner: 'text-sky-400',
      };

  const fetchCurrentUserAndBands = useCallback(async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setCurrentUserId(user.id);

      const { data: myProfile } = await supabase
        .from('profiles')
        .select('full_name, instrument, role, band_id')
        .eq('id', user.id)
        .maybeSingle();

      if (myProfile) {
        setCurrentUserName(myProfile.full_name || 'สมาชิก');
        setCurrentUserInstrument(
          normalizeInstrumentLabel(myProfile.instrument) || 'อื่น ๆ (Extra)'
        );
      }

      const { data: memberships } = await supabase
        .from('band_members')
        .select('band_id, role')
        .eq('user_id', user.id);

      const roleMap = new Map<string, 'manager' | 'member'>();
      (memberships || []).forEach((m: any) => {
        roleMap.set(m.band_id, m.role === 'manager' ? 'manager' : 'member');
      });

      const bandIds = Array.from(roleMap.keys());
      if (bandIds.length === 0) {
        setUserBands([]);
        return;
      }

      const { data: bandsData } = await supabase
        .from('bands')
        .select('id, name, invite_code')
        .in('id', bandIds);

      const list: UserBandItem[] = (bandsData || []).map((b: any) => ({
        band_id: b.id,
        band_name: b.name,
        invite_code: b.invite_code,
        role: roleMap.get(b.id) || 'member',
      }));

      setUserBands(list);
    } catch (err) {
      console.error('Fetch user bands error:', err);
    }
  }, []);

  const fetchBandData = useCallback(async () => {
    if (!bandId) return;
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      // ดึงข้อมูลผู้สร้างวง (created_by)
      const { data: bandRow } = await supabase
        .from('bands')
        .select('created_by')
        .eq('id', bandId)
        .maybeSingle();

      if (bandRow?.created_by) {
        setBandCreatorId(bandRow.created_by);
      }

      // ตรวจสอบสถานะคำขอสิทธิ์ผู้จัดการที่ค้างอยู่ (สำหรับสมาชิก)
      if (user?.id) {
        const { data: pendingReq } = await supabase.rpc('has_pending_manager_request', {
          p_band_id: bandId,
        });
        setHasPendingManagerRequest(Boolean(pendingReq));
      }

      // ดึงรายชื่อสมาชิกจากตาราง band_members เป็นหลัก (ป้องกันชื่อค้างหลังออกจากวง)
      const { data: bmRows, error: bmErr } = await supabase
        .from('band_members')
        .select('*')
        .eq('band_id', bandId);

      if (bmErr) throw bmErr;

      const bmMap = new Map<string, any>();
      const memberIdSet = new Set<string>();

      (bmRows || []).forEach((r: any) => {
        memberIdSet.add(r.user_id);
        bmMap.set(r.user_id, r);
      });

      // กรณีข้อมูลเก่าที่ยังไม่มีใน band_members เลย ให้ดึงจาก profiles เป็นสำรอง
      if (memberIdSet.size === 0) {
        const { data: legacyProfiles } = await supabase
          .from('profiles')
          .select('id')
          .eq('band_id', bandId);
        (legacyProfiles || []).forEach((p: any) => memberIdSet.add(p.id));
      }

      const allIds = Array.from(memberIdSet);
      let combinedMembers: BandMember[] = [];

      if (allIds.length > 0) {
        const { data: allProfiles, error: profErr } = await supabase
          .from('profiles')
          .select('*')
          .in('id', allIds);

        if (profErr) throw profErr;

        combinedMembers = (allProfiles || []).map((p: any) => {
          const bm = bmMap.get(p.id);
          const roleInThisBand = bm
            ? bm.role === 'manager'
              ? 'Band Manager'
              : 'Band Member'
            : p.role;
          const rawInst =
            bm?.instrument ||
            (p.instrument && p.instrument !== 'Band Manager' ? p.instrument : null) ||
            p.instrument ||
            '';

          return {
            id: p.id,
            full_name: p.full_name || 'ไม่ระบุชื่อ',
            role: roleInThisBand,
            instrument: normalizeInstrumentLabel(rawInst),
            bio: p.bio || '',
            status: p.status || '',
            avatar_url: p.avatar_url || null,
            created_at: bm?.joined_at || bm?.created_at || p.created_at || new Date().toISOString(),
          };
        });

        combinedMembers.sort((a, b) => {
          if (bandRow?.created_by) {
            if (a.id === bandRow.created_by) return -1;
            if (b.id === bandRow.created_by) return 1;
          }
          if (a.role === 'Band Manager' && b.role !== 'Band Manager') return -1;
          if (a.role !== 'Band Manager' && b.role === 'Band Manager') return 1;
          return a.full_name.localeCompare(b.full_name, 'th');
        });
      }

      setMembers(combinedMembers);

      const { data: annData, error: annError } = await supabase
        .from('band_announcements')
        .select('message, created_at')
        .eq('band_id', bandId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!annError && annData) {
        setLatestAnnouncement(annData.message);
      } else {
        setLatestAnnouncement('ยังไม่มีประกาศจากวงในขณะนี้');
      }
    } catch (err) {
      console.error('Fetch band data error:', err);
    }
  }, [bandId]);

  useEffect(() => {
    fetchCurrentUserAndBands();
  }, [fetchCurrentUserAndBands]);

  useEffect(() => {
    if (!bandId) return;
    fetchBandData();

    const announcementChannel = supabase
      .channel(`realtime:band_announcements:${bandId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'band_announcements',
          filter: `band_id=eq.${bandId}`,
        },
        (payload: any) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            if (payload.new && payload.new.message) {
              setLatestAnnouncement(payload.new.message);
            }
          } else if (payload.eventType === 'DELETE') {
            fetchBandData();
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'band_members',
          filter: `band_id=eq.${bandId}`,
        },
        () => {
          fetchBandData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(announcementChannel);
    };
  }, [bandId, fetchBandData]);

  const copyInviteCode = () => {
    if (!bandCode || bandCode === '-') return;
    navigator.clipboard.writeText(bandCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSwitchBand = async (target: UserBandItem) => {
    if (!currentUserId || target.band_id === bandId) return;
    setSwitchingBandId(target.band_id);
    try {
      const nextRole = target.role === 'manager' ? 'Band Manager' : 'Band Member';
      const { error } = await supabase
        .from('profiles')
        .update({
          band_id: target.band_id,
          active_band_id: target.band_id,
          role: nextRole,
        })
        .eq('id', currentUserId);

      if (error) throw error;
      window.location.reload();
    } catch (err: any) {
      alert(`สลับวงไม่สำเร็จ: ${err.message}`);
      setSwitchingBandId(null);
    }
  };

  const handleJoinBand = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = joinCodeInput.trim().toUpperCase();
    if (!cleanCode) return;

    setJoinLoading(true);
    setJoinError('');
    setJoinSuccess('');

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('กรุณาเข้าสู่ระบบก่อนดำเนินการ');

      const { data: bandData, error: bandFetchError } = await supabase
        .from('bands')
        .select('id, name')
        .eq('invite_code', cleanCode)
        .maybeSingle();

      if (bandFetchError || !bandData) {
        throw new Error(`ไม่พบรหัสวง "${cleanCode}" ในระบบ`);
      }

      const { data: existingMembership } = await supabase
        .from('band_members')
        .select('role')
        .eq('band_id', bandData.id)
        .eq('user_id', user.id)
        .maybeSingle();

      const memberRoleInBand = existingMembership?.role || 'member';

      if (!existingMembership) {
        const { error: bmErr } = await supabase.from('band_members').insert({
          band_id: bandData.id,
          user_id: user.id,
          role: 'member',
          instrument: currentUserInstrument || 'อื่น ๆ (Extra)',
        });
        if (bmErr) throw bmErr;
      }

      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          band_id: bandData.id,
          active_band_id: bandData.id,
          role: memberRoleInBand === 'manager' ? 'Band Manager' : 'Band Member',
        })
        .eq('id', user.id);

      if (updateError) throw updateError;

      setJoinSuccess(`เข้าร่วมวง "${bandData.name}" สำเร็จ...`);
      setJoinCodeInput('');
      setTimeout(() => {
        setIsJoinModalOpen(false);
        window.location.reload();
      }, 900);
    } catch (err: any) {
      setJoinError(err.message || 'เกิดข้อผิดพลาดในการเข้าร่วมวง');
    } finally {
      setJoinLoading(false);
    }
  };

  const handleCreateBand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBandNameInput.trim()) return;

    setCreatingBand(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('กรุณาเข้าสู่ระบบก่อนสร้างวง');

      const newInviteCode = generateBandInviteCode();

      const { data: createdBand, error: createError } = await supabase
        .from('bands')
        .insert({
          name: newBandNameInput.trim(),
          invite_code: newInviteCode,
          created_by: user.id,
        })
        .select('id')
        .single();

      if (createError) throw createError;

      const preservedInst =
        currentUserInstrument && currentUserInstrument !== 'Band Manager'
          ? currentUserInstrument
          : 'ไม่ระบุ (ผู้จัดการอย่างเดียว)';

      await supabase.from('band_members').upsert(
        {
          band_id: createdBand.id,
          user_id: user.id,
          role: 'manager',
          instrument: preservedInst,
        },
        { onConflict: 'band_id,user_id' }
      );

      const { error: profileError } = await supabase
        .from('profiles')
        .update({
          role: 'Band Manager',
          band_id: createdBand.id,
          active_band_id: createdBand.id,
        })
        .eq('id', user.id);

      if (profileError) throw profileError;

      setIsCreateModalOpen(false);
      window.location.reload();
    } catch (err: any) {
      alert(`สร้างวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setCreatingBand(false);
    }
  };

  // สมาชิกส่งคำขอสิทธิ์เป็นผู้จัดการวง
  const handleRequestManagerRole = async () => {
    if (!bandId || requestingManager) return;
    setRequestingManager(true);
    try {
      const { error } = await supabase.rpc('request_manager_role', {
        p_band_id: bandId,
      });
      if (error) throw error;

      setHasPendingManagerRequest(true);
      setIsRequestManagerModalOpen(false);
    } catch (err: any) {
      alert(`ส่งคำขอไม่สำเร็จ: ${err.message}`);
    } finally {
      setRequestingManager(false);
    }
  };

  // ส่งคำเชิญแต่งตั้งผู้จัดการวง (ยังไม่เปลี่ยน role จนกว่าสมาชิกคนนั้นจะกดยืนยัน)
  const handleSendManagerInvite = async () => {
    if (!promoteTarget || !bandId || !currentUserId) return;
    setSendingInvite(true);
    setInviteStatusMessage(null);

    try {
      const { data: existingInvites } = await supabase
        .from('notifications')
        .select('id')
        .eq('band_id', bandId)
        .eq('recipient_user_id', promoteTarget.id)
        .in('type', ['manager_invite_co', 'manager_invite_transfer']);

      if (existingInvites && existingInvites.length > 0) {
        setInviteStatusMessage({
          type: 'error',
          text: `ได้ส่งคำเชิญไปยัง ${promoteTarget.full_name} แล้ว รอสมาชิกกดยืนยันในหน้าต่างแจ้งเตือน`,
        });
        setSendingInvite(false);
        return;
      }

      const inviteType =
        promoteMode === 'co' ? 'manager_invite_co' : 'manager_invite_transfer';
      const inviteTitle =
        promoteMode === 'co'
          ? 'คำเชิญเป็นผู้จัดการร่วม'
          : 'คำเชิญรับโอนสิทธิ์ผู้จัดการวง';
      const inviteMessage =
        promoteMode === 'co'
          ? `${currentUserName} เชิญคุณเป็นผู้จัดการร่วมของวง "${bandName}" กรุณากดยืนยันเพื่อรับตำแหน่ง`
          : `${currentUserName} ต้องการโอนสิทธิ์ตำแหน่งผู้จัดการวง "${bandName}" ให้คุณ (ผู้จัดการเดิมจะเปลี่ยนเป็นสมาชิกวง)`;

      const { error } = await supabase.from('notifications').insert({
        band_id: bandId,
        recipient_user_id: promoteTarget.id,
        sender_user_id: currentUserId,
        target_role: 'member',
        type: inviteType,
        title: inviteTitle,
        message: inviteMessage,
        is_read: false,
      });

      if (error) throw error;

      setInviteStatusMessage({
        type: 'success',
        text: `ส่งแจ้งเตือนเชิญ ${promoteTarget.full_name} เรียบร้อยแล้ว`,
      });
      setTimeout(() => {
        setPromoteTarget(null);
        setConfirmPromoteStep(false);
        setInviteStatusMessage(null);
      }, 1200);
    } catch (err: any) {
      setInviteStatusMessage({
        type: 'error',
        text: err.message || 'ส่งคำเชิญไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setSendingInvite(false);
    }
  };

  // ยกเลิกตำแหน่งผู้จัดการวง (ผ่าน RPC ที่ตรวจสอบสิทธิ์ผู้สร้างวง)
  const handleDemoteManager = async () => {
    if (!demoteTarget || !bandId) return;
    setDemotingManager(true);

    try {
      const { error } = await supabase.rpc('demote_band_manager', {
        p_band_id: bandId,
        p_target_user_id: demoteTarget.id,
      });

      if (error) throw error;

      if (demoteTarget.id !== currentUserId) {
        setDemoteTarget(null);
        await fetchBandData();
      } else {
        setDemoteTarget(null);
        window.location.reload();
      }
    } catch (err: any) {
      alert(`ยกเลิกการเป็นผู้จัดการวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setDemotingManager(false);
    }
  };

  // บันทึกการเปลี่ยนตำแหน่งเครื่องดนตรีในวง
  const handleUpdateMemberInstrument = async () => {
    if (!instrumentTarget || !bandId) return;
    setSavingInstrument(true);
    try {
      const { error } = await supabase.rpc('update_band_member_instrument', {
        p_band_id: bandId,
        p_target_user_id: instrumentTarget.id,
        p_instrument: selectedNewInstrument,
      });

      if (error) throw error;

      setInstrumentTarget(null);
      setConfirmInstrumentStep(false);
      await fetchBandData();
      if (instrumentTarget.id === currentUserId) {
        window.location.reload();
      }
    } catch (err: any) {
      alert(`เปลี่ยนตำแหน่งไม่สำเร็จ: ${err.message}`);
    } finally {
      setSavingInstrument(false);
    }
  };

  // สมาชิกออกจากวงผ่าน RPC (ลบออกจาก band_members ทันทีโดยไม่ติด RLS)
  const handleLeaveBand = async () => {
    if (!bandId) return;
    setLeavingBand(true);
    try {
      const { error } = await supabase.rpc('leave_band', {
        p_band_id: bandId,
      });

      if (error) throw error;

      setIsLeaveModalOpen(false);
      window.location.reload();
    } catch (err: any) {
      alert(`ออกจากวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setLeavingBand(false);
    }
  };

  // ผู้จัดการลบสมาชิกออกจากวงผ่าน RPC
  const handleKickMember = async () => {
    if (!kickTarget || !bandId) return;
    setKickingMember(true);
    try {
      const { error } = await supabase.rpc('kick_band_member', {
        p_band_id: bandId,
        p_target_user_id: kickTarget.id,
      });

      if (error) throw error;

      setKickTarget(null);
      await fetchBandData();
    } catch (err: any) {
      alert(`ยกเลิกการเป็นสมาชิกไม่สำเร็จ: ${err.message}`);
    } finally {
      setKickingMember(false);
    }
  };

  const handleDisbandBand = async () => {
    if (!bandId || !currentUserId || !isCreator) return;
    setDisbandingBand(true);
    try {
      const otherMembers = members.filter((m) => m.id !== currentUserId);
      if (otherMembers.length > 0) {
        const notifRows = otherMembers.map((m) => ({
          band_id: null,
          recipient_user_id: m.id,
          target_role: 'all',
          type: 'band_disbanded',
          title: 'วงดนตรีถูกยุบแล้ว',
          message: `วง "${bandName}" ถูกยุบโดยผู้จัดการวงแล้ว`,
        }));
        await supabase.from('notifications').insert(notifRows);
      }

      for (const m of members) {
        const { data: mOtherBands } = await supabase
          .from('band_members')
          .select('band_id, role')
          .eq('user_id', m.id)
          .neq('band_id', bandId);

        const nextB = mOtherBands?.[0] || null;
        await supabase
          .from('profiles')
          .update({
            band_id: nextB ? nextB.band_id : null,
            active_band_id: nextB ? nextB.band_id : null,
            role: nextB
              ? nextB.role === 'manager'
                ? 'Band Manager'
                : 'Band Member'
              : 'Band Member',
          })
          .eq('id', m.id)
          .eq('band_id', bandId);
      }

      const { error: delErr } = await supabase.from('bands').delete().eq('id', bandId);
      if (delErr) throw delErr;

      setIsDisbandModalOpen(false);
      window.location.reload();
    } catch (err: any) {
      alert(`ยุบวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setDisbandingBand(false);
    }
  };

  const handleSendReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerReport.trim() || !bandId || sendingReport) return;

    setSendingReport(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('กรุณาเข้าสู่ระบบก่อนส่งประกาศ');

      const { error } = await supabase.from('band_announcements').insert({
        band_id: bandId,
        author_id: user.id,
        message: managerReport.trim(),
      });

      if (error) throw error;

      setLatestAnnouncement(managerReport.trim());
      setIsSent(true);
      setManagerReport('');
      setTimeout(() => setIsSent(false), 2500);
    } catch (err: any) {
      alert(`บันทึกประกาศไม่สำเร็จ: ${err.message}`);
    } finally {
      setSendingReport(false);
    }
  };

  // รายชื่อตำแหน่งที่มีในวงสำหรับตัวกรอง
  const availableInstruments = Array.from(
    new Set(
      members
        .map((m) => m.instrument)
        .filter((inst) => inst && inst !== 'Band Manager' && inst !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)')
    )
  );

  // กรองรายชื่อสมาชิกตามคำค้นหาและตำแหน่ง
  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    const roleText = formatRoleAndInstrument(m.role, m.instrument).toLowerCase();
    const matchesSearch =
      !q ||
      m.full_name.toLowerCase().includes(q) ||
      (m.instrument || '').toLowerCase().includes(q) ||
      roleText.includes(q);

    const matchesInstrument =
      instrumentFilter === 'ALL' ||
      (instrumentFilter === 'MANAGER' && m.role === 'Band Manager') ||
      m.instrument === instrumentFilter;

    return matchesSearch && matchesInstrument;
  });

  if (roleLoading) {
    return (
      <div className="min-h-screen w-full bg-[#080d1a] flex flex-col items-center justify-center text-white">
        <Loader2 className={`w-8 h-8 ${roleTheme.spinner} animate-spin mb-3`} />
        <p className="text-xs text-slate-400 tracking-wider">
          กำลังโหลดข้อมูลวงดนตรี...
        </p>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen w-full bg-[#080d1a] text-white flex flex-col ${
        bandId && isManager ? 'pb-40 md:pb-28' : 'pb-24 md:pb-10'
      }`}
    >
      <TopHeader />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* กรณีที่ 1: ผู้ใช้ยังไม่มีสังกัดวง */}
        {!bandId ? (
          <div className="max-w-xl mx-auto mt-6 sm:mt-12">
            <div data-tour="band-members" className="bg-[#101422] border border-[#1F263B] rounded-[32px] p-6 sm:p-10 shadow-sm relative overflow-hidden">
              <div className="flex flex-col sm:flex-row items-center sm:items-start space-y-4 sm:space-y-0 sm:space-x-5">
                <div
                  className={`w-16 h-16 rounded-2xl bg-[#181D2E] border border-slate-800 flex items-center justify-center ${roleTheme.accentText} shadow-sm shrink-0`}
                >
                  <Users className="w-8 h-8" />
                </div>
                <div>
                  <div className="inline-flex items-center space-x-1.5 px-3 py-0.5 rounded-full bg-[#181D2E] border border-slate-700/60 text-[10px] text-slate-300 font-medium mb-1">
                    <Sparkles className={`w-3 h-3 ${roleTheme.accentText}`} />
                    <span>โหมดฝึกซ้อมเดี่ยว</span>
                  </div>
                  <h2 className="text-2xl font-black tracking-tight text-white">
                    การจัดการวงดนตรี
                  </h2>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    คุณสามารถเลือกเข้าร่วมวงที่มีอยู่แล้ว หรือสร้างวงใหม่เพื่อเป็นผู้จัดการวง
                  </p>
                </div>
              </div>

              {/* สลับแท็บ */}
              <div className="flex bg-slate-950 p-1 rounded-2xl border border-slate-800 text-xs mt-6">
                <button
                  type="button"
                  onClick={() => setActiveTab('join')}
                  className={`flex-1 py-2 rounded-xl font-semibold transition ${
                    activeTab === 'join'
                      ? 'bg-sky-500 text-slate-950 font-bold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  เข้าร่วมวงด้วยรหัส
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('create')}
                  className={`flex-1 py-2 rounded-xl font-semibold transition ${
                    activeTab === 'create'
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  สร้างวงดนตรีใหม่
                </button>
              </div>

              {joinError && (
                <div className="mt-4 p-3 bg-red-950/60 border border-red-800 rounded-xl text-xs text-red-300 flex items-start space-x-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{joinError}</span>
                </div>
              )}

              {joinSuccess && (
                <div className="mt-4 p-3 bg-emerald-950/60 border border-emerald-800 rounded-xl text-xs text-emerald-300 flex items-start space-x-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                  <span>{joinSuccess}</span>
                </div>
              )}

              {activeTab === 'join' ? (
                <form onSubmit={handleJoinBand} className="mt-5 space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                      รหัสคำเชิญเข้าวงดนตรี
                    </label>
                    <input
                      type="text"
                      required
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value)}
                      placeholder="เช่น AXON-1234"
                      className={`w-full uppercase font-mono tracking-widest bg-[#161B2E] border border-[#2B3552] rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none ${roleTheme.borderFocus} transition`}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={joinLoading}
                    className="w-full py-3 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-2xl text-xs sm:text-sm shadow-sm transition flex items-center justify-center space-x-2"
                  >
                    {joinLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>ยืนยันเข้าร่วมวง</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleCreateBand} className="mt-5 space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-300 block mb-1.5">
                      ตั้งชื่อวงดนตรีของคุณ
                    </label>
                    <input
                      type="text"
                      required
                      value={newBandNameInput}
                      onChange={(e) => setNewBandNameInput(e.target.value)}
                      placeholder="เช่น วงบอดี้สแลม, เดอะพาร์กินสัน"
                      className="w-full bg-[#161B2E] border border-[#2B3552] rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500 transition"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingBand}
                    className="w-full py-3 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-2xl text-xs sm:text-sm shadow-sm transition flex items-center justify-center space-x-2"
                  >
                    {creatingBand ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Crown className="w-4 h-4" />
                    )}
                    <span>สร้างวงใหม่และเป็นผู้จัดการ</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          /* กรณีที่ 2: มีสังกัดวงแล้ว */
          <>
            {/* แถบสลับวงดนตรี */}
            {userBands.length > 1 && (
              <div className="mb-5 p-3.5 rounded-2xl bg-[#0e1422] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center space-x-2 text-xs text-slate-300 font-semibold shrink-0">
                  <ArrowLeftRight className={`w-4 h-4 ${roleTheme.accentText}`} />
                  <span>สลับวงดนตรี ({userBands.length} วง):</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {userBands.map((b) => {
                    const isActive = b.band_id === bandId;
                    return (
                      <button
                        key={b.band_id}
                        type="button"
                        disabled={isActive || switchingBandId !== null}
                        onClick={() => handleSwitchBand(b)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center space-x-1.5 ${
                          isActive
                            ? b.role === 'manager'
                              ? 'bg-rose-600 border-rose-500 text-white shadow-sm'
                              : 'bg-sky-500 border-sky-400 text-slate-950 font-bold shadow-sm'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white'
                        }`}
                      >
                        {switchingBandId === b.band_id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : b.role === 'manager' ? (
                          <Crown className="w-3 h-3" />
                        ) : (
                          <Users className="w-3 h-3" />
                        )}
                        <span>{b.band_name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <h1 className="text-2xl font-bold tracking-tight">
                    วงดนตรี: {bandName || '...'}
                  </h1>
                  {isManager ? (
                    <span className="flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-950 border border-rose-800 text-rose-400">
                      <Crown className="w-3 h-3" />
                      <span>{isCreator ? 'ผู้สร้างวง / ผู้จัดการ' : 'ผู้จัดการวง'}</span>
                    </span>
                  ) : (
                    <span className="text-xs text-sky-400 font-semibold px-2 py-0.5 rounded bg-sky-950 border border-sky-800">
                      สมาชิกวง
                    </span>
                  )}
                </div>

                <div className="flex items-center space-x-2 mt-1.5">
                  <span className="text-xs text-slate-400">รหัสเชิญเข้าวง:</span>
                  <button
                    onClick={copyInviteCode}
                    className={`flex items-center space-x-1.5 px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold border transition ${roleTheme.codeBg}`}
                  >
                    <span>{bandCode || '...'}</span>
                    {copied ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 opacity-70" />
                    )}
                  </button>
                </div>
              </div>

              {/* ปุ่มจัดการวง */}
              <div className="flex flex-wrap items-center gap-2">
                {!isManager && (
                  <button
                    type="button"
                    disabled={hasPendingManagerRequest}
                    onClick={() => setIsRequestManagerModalOpen(true)}
                    className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      hasPendingManagerRequest
                        ? 'bg-amber-950/40 border-amber-800/70 text-amber-300/80 cursor-not-allowed'
                        : 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-700/80 text-amber-200 shadow-sm'
                    }`}
                  >
                    {hasPendingManagerRequest ? (
                      <>
                        <Clock className="w-3.5 h-3.5 text-amber-400" />
                        <span>ส่งคำขอแล้ว (รออนุมัติ)</span>
                      </>
                    ) : (
                      <>
                        <Crown className="w-3.5 h-3.5 text-amber-400" />
                        <span>ขอสิทธิ์เป็นผู้จัดการ</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  onClick={() => {
                    setJoinError('');
                    setJoinSuccess('');
                    setIsJoinModalOpen(true);
                  }}
                  className="flex items-center space-x-1.5 px-3 py-1.5 bg-sky-950/60 hover:bg-sky-900 border border-sky-800 rounded-xl text-xs text-sky-300 font-medium transition"
                >
                  <LogIn className="w-3.5 h-3.5 text-sky-400" />
                  <span>เข้าร่วมวงอื่น</span>
                </button>

                <button
                  onClick={() => setIsCreateModalOpen(true)}
                  className="flex items-center space-x-1.5 px-3 py-1.5 bg-rose-950/60 hover:bg-rose-900 border border-rose-800 rounded-xl text-xs text-rose-300 font-medium transition"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-rose-400" />
                  <span>สร้างวงใหม่</span>
                </button>

                {isCreator ? (
                  <button
                    onClick={() => {
                      setDisbandConfirmText('');
                      setIsDisbandModalOpen(true);
                    }}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-red-950/70 hover:bg-red-900/90 border border-red-800/80 rounded-xl text-xs text-red-300 font-medium transition active:scale-95 shadow-sm"
                    title="ยุบวงดนตรีนี้ถาวร"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-400" />
                    <span>ยุบวง</span>
                  </button>
                ) : (
                  <button
                    onClick={() => setIsLeaveModalOpen(true)}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-red-950/70 hover:bg-red-900/90 border border-red-800/80 rounded-xl text-xs text-red-300 font-medium transition active:scale-95 shadow-sm"
                    title="ออกจากสังกัดวงดนตรีปัจจุบัน"
                  >
                    <LogOut className="w-3.5 h-3.5 text-red-400" />
                    <span>ออกจากวง</span>
                  </button>
                )}
              </div>
            </div>

            {/* กระดานประกาศเรียลไทม์ */}
            <div
              data-tour="band-activity"
              className={`border rounded-3xl p-5 mt-6 shadow-sm bg-[#0e1422] ${roleTheme.cardBorder}`}
            >
              <div className="flex items-start space-x-3">
                <MessageSquare className={`w-5 h-5 shrink-0 mt-0.5 ${roleTheme.boardIcon}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-2">
                    <h4 className={`text-sm font-bold ${roleTheme.boardHeader}`}>
                      ประกาศล่าสุดจากวง
                    </h4>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full border ${roleTheme.boardBadge}`}
                    >
                      เรียลไทม์
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 mt-2 leading-relaxed bg-[#070b14] p-3.5 rounded-xl border border-slate-800/80 font-light whitespace-pre-line break-words">
                    {latestAnnouncement}
                  </p>
                </div>
              </div>
            </div>

            {/* รายชื่อสมาชิก */}
            <div data-tour="band-members" className="mt-7">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="flex items-center space-x-2">
                  <Users className={`w-5 h-5 ${roleTheme.accentText}`} />
                  <h2 className="text-base font-bold text-slate-200">
                    สมาชิกในวง ({filteredMembers.length}/{members.length} คน)
                  </h2>
                  {managersCount > 1 && (
                    <span className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-800/80 px-2.5 py-0.5 rounded-full">
                      ผู้จัดการร่วม {managersCount} คน
                    </span>
                  )}
                </div>

                {/* ช่องค้นหาชื่อและตำแหน่ง + ตัวกรองตำแหน่ง */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="relative flex-1 sm:w-56">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="ค้นหาชื่อ หรือตำแหน่ง..."
                      className="w-full bg-[#0f1422] border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-slate-600"
                    />
                  </div>

                  <select
                    value={instrumentFilter}
                    onChange={(e) => setInstrumentFilter(e.target.value)}
                    className="bg-[#0f1422] border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-slate-600 cursor-pointer"
                  >
                    <option value="ALL" className="bg-[#0f1422]">
                      ทุกตำแหน่ง ({members.length})
                    </option>
                    <option value="MANAGER" className="bg-[#0f1422]">
                      ผู้จัดการวง ({managersCount})
                    </option>
                    {availableInstruments.map((inst) => (
                      <option key={inst} value={inst} className="bg-[#0f1422]">
                        {inst.split(' (')[0]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {filteredMembers.length === 0 ? (
                <div className="p-8 bg-[#111728] border border-slate-800 rounded-2xl text-center text-xs text-slate-400">
                  ไม่พบสมาชิกที่ตรงกับคำค้นหาหรือตำแหน่งที่เลือก
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
                  {filteredMembers.map((member) => {
                    const isSelf = member.id === currentUserId;
                    const isMemberManager = member.role === 'Band Manager';
                    const isMemberCreator = Boolean(bandCreatorId && member.id === bandCreatorId);
                    const isExpanded = Boolean(expandedMemberIds[member.id]);
                    const shortInstrument =
                      member.instrument &&
                      member.instrument !== 'Band Manager' &&
                      member.instrument !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)'
                        ? member.instrument.split(' (')[0]
                        : isMemberManager
                          ? 'ผู้จัดการ'
                          : 'นักดนตรี';

                    // เงื่อนไขการปลดตำแหน่งผู้จัดการ:
                    // 1. ผู้สร้างวงไม่สามารถปลดตัวเองได้ และไม่มีใครปลดผู้สร้างวงได้
                    // 2. เฉพาะผู้สร้างวงเท่านั้นที่ปลดผู้จัดการคนอื่นได้
                    // 3. ผู้จัดการร่วมคนอื่นสามารถปลดตัวเอง (สละสิทธิ์) ได้
                    const canDemoteThisMember =
                      isMemberManager &&
                      !isMemberCreator &&
                      managersCount > 1 &&
                      (isCreator || isSelf);

                    return (
                      <div
                        key={member.id}
                        className={`bg-[#111728] border rounded-2xl shadow-sm transition overflow-hidden ${
                          isExpanded
                            ? 'border-slate-700'
                            : 'border-slate-800/90 hover:border-slate-700'
                        }`}
                      >
                        {/* ส่วนหัวการ์ดแบบกะทัดรัด */}
                        <button
                          type="button"
                          onClick={() => toggleMemberExpand(member.id)}
                          className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-slate-800/30 transition"
                        >
                          <div className="flex items-center space-x-3 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-full bg-slate-800 border-2 flex items-center justify-center font-bold text-sm overflow-hidden shrink-0 ${
                                isMemberManager
                                  ? 'border-rose-600 text-rose-300'
                                  : 'border-sky-600 text-sky-300'
                              }`}
                            >
                              {member.avatar_url ? (
                                <img
                                  src={member.avatar_url}
                                  alt={member.full_name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>
                                  {member.full_name ? member.full_name.charAt(0).toUpperCase() : 'M'}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0">
                              <div className="flex items-center space-x-1.5">
                                <h4 className="text-sm font-bold text-white truncate">
                                  {member.full_name}
                                </h4>
                                {isSelf && (
                                  <span className="text-[10px] text-slate-400 shrink-0">(คุณ)</span>
                                )}
                                {isMemberManager && (
                                  <Crown className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                )}
                              </div>
                              <div className="flex items-center space-x-1.5">
                                <span
                                  className={`inline-block text-[11px] truncate ${
                                    isMemberManager ? 'text-rose-300/90' : 'text-sky-400/90'
                                  }`}
                                >
                                  {shortInstrument}
                                </span>
                                {isMemberCreator && (
                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-950/90 border border-rose-800/80 text-rose-300 shrink-0">
                                    ผู้สร้างวง
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center space-x-1.5 shrink-0">
                            <span className="text-[10px] text-slate-400 hidden xs:inline">
                              {isExpanded ? 'ย่อ' : 'ดูเพิ่ม'}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180 text-white' : ''
                              }`}
                            />
                          </div>
                        </button>

                        {/* ส่วนรายละเอียดเมื่อกดขยาย */}
                        {isExpanded && (
                          <div className="px-4 pb-4 pt-2.5 border-t border-slate-800/80 bg-[#0d1220] space-y-3">
                            {member.bio && member.bio.trim() !== '' && (
                              <div className="p-2.5 rounded-xl bg-[#080d1a] border border-slate-800/80">
                                <div className="flex items-start space-x-1.5">
                                  <FileText className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                  <p className="text-[11px] text-slate-300 leading-relaxed whitespace-pre-line break-words">
                                    {member.bio}
                                  </p>
                                </div>
                              </div>
                            )}

                            <div className="space-y-1.5 text-xs">
                              <div className="flex justify-between items-center gap-2">
                                <span className="text-slate-400 shrink-0">บทบาทและตำแหน่ง:</span>
                                <span
                                  className={`font-semibold text-right truncate flex items-center gap-1 ${
                                    isMemberManager ? 'text-rose-400' : 'text-sky-400'
                                  }`}
                                >
                                  <Music2 className="w-3 h-3 shrink-0" />
                                  <span>
                                    {formatRoleAndInstrument(member.role, member.instrument)}
                                  </span>
                                </span>
                              </div>
                              <div className="flex justify-between items-center">
                                <span className="text-slate-400">เข้าร่วมเมื่อ:</span>
                                <span className="font-mono text-slate-400 text-[11px]">
                                  {new Date(member.created_at).toLocaleDateString('th-TH')}
                                </span>
                              </div>
                            </div>

                            {/* ปุ่มเปลี่ยนตำแหน่งเครื่องดนตรีในวง (ผู้จัดการเปลี่ยนให้ใครก็ได้ / สมาชิกเปลี่ยนให้ตัวเองได้) */}
                            {(isManager || isSelf) && (
                              <div className="pt-2 border-t border-slate-800/70">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInstrumentTarget(member);
                                    setSelectedNewInstrument(
                                      INSTRUMENT_OPTIONS.includes(member.instrument)
                                        ? member.instrument
                                        : 'นักร้อง (Vocal)'
                                    );
                                    setConfirmInstrumentStep(false);
                                  }}
                                  className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-slate-200 text-xs font-medium flex items-center justify-center space-x-1.5 transition"
                                >
                                  <Sliders className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                                  <span>เปลี่ยนตำแหน่งในวง</span>
                                </button>
                              </div>
                            )}

                            {/* ปุ่มจัดการสิทธิ์สำหรับผู้จัดการวง */}
                            {isManager && (
                              <div className="pt-2 border-t border-slate-800/70 flex flex-col gap-2">
                                <button
                                  type="button"
                                  onClick={() => router.push(`/stack?memberId=${member.id}`)}
                                  className="w-full py-2 px-3 bg-rose-950/60 hover:bg-rose-900 border border-rose-800 rounded-xl text-rose-200 text-xs font-medium flex items-center justify-center space-x-1.5 transition"
                                >
                                  <Video className="w-3.5 h-3.5 shrink-0" />
                                  <span>{isSelf ? 'ดูคลิปซ้อมของฉัน' : 'ตรวจคลิปซ้อม'}</span>
                                </button>

                                {!isSelf && !isMemberManager && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPromoteTarget(member);
                                      setPromoteMode('co');
                                      setConfirmPromoteStep(false);
                                      setInviteStatusMessage(null);
                                    }}
                                    className="w-full py-2 px-3 bg-amber-950/50 hover:bg-amber-900/70 border border-amber-700/70 rounded-xl text-amber-200 text-xs font-medium flex items-center justify-center space-x-1.5 transition"
                                  >
                                    <UserCheck className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                                    <span>แต่งตั้งเป็นผู้จัดการวง</span>
                                  </button>
                                )}

                                {canDemoteThisMember && (
                                  <button
                                    type="button"
                                    onClick={() => setDemoteTarget(member)}
                                    className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-xl text-slate-200 text-xs font-medium flex items-center justify-center space-x-1.5 transition"
                                  >
                                    <ShieldOff className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                                    <span>
                                      {isSelf
                                        ? 'ยกเลิกการเป็นผู้จัดการวง (สละสิทธิ์)'
                                        : 'ยกเลิกการเป็นผู้จัดการวง'}
                                    </span>
                                  </button>
                                )}

                                {!isSelf && !isMemberCreator && (!isMemberManager || isCreator) && (
                                  <button
                                    type="button"
                                    onClick={() => setKickTarget(member)}
                                    className="w-full py-2 px-3 bg-red-950/50 hover:bg-red-900/80 border border-red-900/80 rounded-xl text-red-300 text-xs font-medium flex items-center justify-center space-x-1.5 transition"
                                  >
                                    <UserMinus className="w-3.5 h-3.5 shrink-0" />
                                    <span>ยกเลิกการเป็นสมาชิกวง</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </main>

      {/* ช่องพิมพ์ประกาศติดด้านล่างตลอด (สำหรับผู้จัดการวง) */}
      {bandId && isManager && (
        <div className="fixed inset-x-0 bottom-16 sm:bottom-[70px] md:bottom-0 z-30 bg-[#0b101d]/95 backdrop-blur-xl border-t border-slate-800/90 shadow-[0_-6px_24px_rgba(0,0,0,0.45)]">
          <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-2.5">
            {isSent && (
              <div className="mb-1.5 text-[11px] text-emerald-400 flex items-center space-x-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>ส่งประกาศถึงสมาชิกในวงเรียบร้อยแล้ว</span>
              </div>
            )}
            <form onSubmit={handleSendReport} className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                rows={1}
                required
                value={managerReport}
                onChange={(e) => setManagerReport(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    if (managerReport.trim() && !sendingReport) {
                      e.currentTarget.form?.requestSubmit();
                    }
                  }
                }}
                placeholder="พิมพ์ประกาศถึงสมาชิกในวง... (กด Enter เพื่อขึ้นบรรทัดใหม่)"
                className="flex-1 bg-[#161e31] border border-slate-700/90 rounded-2xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-rose-500 transition resize-none leading-relaxed max-h-32 overflow-y-auto"
              />
              <button
                type="submit"
                disabled={sendingReport || !managerReport.trim()}
                className="px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-bold transition flex items-center space-x-1.5 shrink-0 shadow-sm h-10"
              >
                {sendingReport ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span className="hidden xs:inline">ส่งประกาศ</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันขอสิทธิ์เป็นผู้จัดการ (สำหรับสมาชิก) */}
      {isRequestManagerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-950/80 border border-amber-800/80 text-amber-400 flex items-center justify-center mx-auto shadow-inner">
              <Crown className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white tracking-tight">
                ยืนยันการขอสิทธิ์เป็นผู้จัดการวง?
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                ระบบจะส่งการแจ้งเตือนไปยังผู้จัดการของวง{' '}
                <span className="text-amber-300 font-semibold">&quot;{bandName}&quot;</span>{' '}
                เพื่อพิจารณาอนุมัติสิทธิ์ผู้จัดการให้กับคุณ
              </p>
            </div>

            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={requestingManager}
                onClick={() => setIsRequestManagerModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={requestingManager}
                onClick={handleRequestManagerRole}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:bg-slate-800 text-white text-xs font-bold transition flex items-center justify-center space-x-1.5 shadow-sm"
              >
                {requestingManager ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังส่งคำขอ...</span>
                  </>
                ) : (
                  <span>ยืนยันส่งคำขอ</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างเปลี่ยนตำแหน่งเครื่องดนตรีในวง (พร้อมขั้นตอนยืนยัน) */}
      {instrumentTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-sky-400" />
                <span>
                  {confirmInstrumentStep ? 'ยืนยันการเปลี่ยนตำแหน่ง' : 'เปลี่ยนตำแหน่งในวง'}
                </span>
              </h3>
              <button
                type="button"
                disabled={savingInstrument}
                onClick={() => {
                  setInstrumentTarget(null);
                  setConfirmInstrumentStep(false);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!confirmInstrumentStep ? (
              <>
                <div className="space-y-2">
                  <p className="text-xs text-slate-300">
                    เลือกตำแหน่งสำหรับ{' '}
                    <span className="text-sky-300 font-bold">{instrumentTarget.full_name}</span>
                  </p>
                  <select
                    value={selectedNewInstrument}
                    onChange={(e) => setSelectedNewInstrument(e.target.value)}
                    className="w-full bg-[#161b2a] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-sky-500"
                  >
                    {INSTRUMENT_OPTIONS.map((opt) => (
                      <option key={opt} value={opt} className="bg-[#101422]">
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center space-x-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setInstrumentTarget(null)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmInstrumentStep(true)}
                    className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition shadow-sm"
                  >
                    ถัดไป
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 text-center space-y-1.5">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    คุณต้องการยืนยันเปลี่ยนตำแหน่งของ{' '}
                    <span className="text-white font-bold">{instrumentTarget.full_name}</span>{' '}
                    เป็น{' '}
                    <span className="text-sky-400 font-bold">{selectedNewInstrument}</span>{' '}
                    ใช่หรือไม่?
                  </p>
                </div>

                <div className="flex items-center space-x-2.5 pt-1">
                  <button
                    type="button"
                    disabled={savingInstrument}
                    onClick={() => setConfirmInstrumentStep(false)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
                  >
                    ย้อนกลับ
                  </button>
                  <button
                    type="button"
                    disabled={savingInstrument}
                    onClick={handleUpdateMemberInstrument}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 text-white text-xs font-bold transition flex items-center justify-center space-x-1.5 shadow-sm"
                  >
                    {savingInstrument ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>ยืนยันเปลี่ยนตำแหน่ง</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* หน้าต่างแต่งตั้งผู้จัดการวง (พร้อมขั้นตอนยืนยัน) */}
      {promoteTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Crown className="w-4 h-4 text-amber-400" />
                <span>
                  {confirmPromoteStep ? 'ยืนยันการแต่งตั้งผู้จัดการวง' : 'แต่งตั้งเป็นผู้จัดการวง'}
                </span>
              </h3>
              <button
                type="button"
                disabled={sendingInvite}
                onClick={() => {
                  setPromoteTarget(null);
                  setConfirmPromoteStep(false);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inviteStatusMessage && (
              <div
                className={`p-3 rounded-xl text-xs flex items-start space-x-2 border ${
                  inviteStatusMessage.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300'
                    : 'bg-red-950/60 border-red-800 text-red-300'
                }`}
              >
                {inviteStatusMessage.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                )}
                <span>{inviteStatusMessage.text}</span>
              </div>
            )}

            {!confirmPromoteStep ? (
              <>
                <p className="text-xs text-slate-300 leading-relaxed">
                  เลือกรูปแบบสิทธิ์ผู้จัดการวงสำหรับ{' '}
                  <span className="text-amber-300 font-bold">{promoteTarget.full_name}</span>{' '}
                  (ระบบจะส่งแจ้งเตือนให้สมาชิกกดยืนยันก่อนเปลี่ยนสถานะ)
                </p>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setPromoteMode('co')}
                    className={`w-full p-3.5 rounded-2xl border text-left transition ${
                      promoteMode === 'co'
                        ? 'bg-[#1a2133] border-rose-500 ring-1 ring-rose-500 text-white'
                        : 'bg-[#131724] border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">
                        1. แต่งตั้งเป็นผู้จัดการร่วม
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800">
                        มีผู้จัดการหลายคนได้
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                      ทั้งคุณและ {promoteTarget.full_name} จะเป็นผู้จัดการวงพร้อมกัน
                    </p>
                  </button>

                  {!isCreator && (
                    <button
                      type="button"
                      onClick={() => setPromoteMode('transfer')}
                      className={`w-full p-3.5 rounded-2xl border text-left transition ${
                        promoteMode === 'transfer'
                          ? 'bg-[#1a2133] border-amber-500 ring-1 ring-amber-500 text-white'
                          : 'bg-[#131724] border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white">
                          2. โอนสิทธิ์ผู้จัดการวง
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-800">
                          ส่งต่อตำแหน่ง
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                        เมื่อ {promoteTarget.full_name} กดยืนยัน สถานะของคุณจะเปลี่ยนกลับเป็นสมาชิกวง
                      </p>
                    </button>
                  )}
                </div>

                <div className="flex items-center space-x-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setPromoteTarget(null)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPromoteStep(true)}
                    className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition shadow-sm"
                  >
                    ถัดไป
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 text-center space-y-1.5">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    ยืนยันส่งคำเชิญแต่งตั้ง{' '}
                    <span className="text-amber-300 font-bold">{promoteTarget.full_name}</span>{' '}
                    เป็น{' '}
                    <span className="text-white font-bold">
                      {promoteMode === 'co' ? 'ผู้จัดการร่วม' : 'ผู้จัดการวง (โอนสิทธิ์)'}
                    </span>{' '}
                    ใช่หรือไม่?
                  </p>
                </div>

                <div className="flex items-center space-x-2.5 pt-1">
                  <button
                    type="button"
                    disabled={sendingInvite}
                    onClick={() => setConfirmPromoteStep(false)}
                    className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
                  >
                    ย้อนกลับ
                  </button>
                  <button
                    type="button"
                    disabled={sendingInvite}
                    onClick={handleSendManagerInvite}
                    className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 text-white text-xs font-bold transition flex items-center justify-center space-x-1.5 shadow-sm"
                  >
                    {sendingInvite ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>กำลังส่งคำเชิญ...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>ยืนยันส่งคำเชิญ</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันยกเลิกการเป็นผู้จัดการวง */}
      {demoteTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-950/80 border border-amber-800/80 text-amber-400 flex items-center justify-center mx-auto shadow-inner">
              <ShieldOff className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white tracking-tight">
                ยกเลิกการเป็นผู้จัดการวง?
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {demoteTarget.id === currentUserId ? (
                  <>
                    คุณต้องการยกเลิกตำแหน่งผู้จัดการวงของตนเองในวง{' '}
                    <span className="text-white font-semibold">&quot;{bandName}&quot;</span>{' '}
                    และกลับเป็นสมาชิกวงหรือไม่?
                  </>
                ) : (
                  <>
                    คุณต้องการยกเลิกตำแหน่งผู้จัดการวงของ{' '}
                    <span className="text-amber-300 font-semibold">{demoteTarget.full_name}</span>{' '}
                    ให้กลับเป็นสมาชิกวงหรือไม่?
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={demotingManager}
                onClick={() => setDemoteTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={demotingManager}
                onClick={handleDemoteManager}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:bg-slate-800 text-white text-xs font-bold transition flex items-center justify-center space-x-1.5 shadow-sm"
              >
                {demotingManager ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังดำเนินการ...</span>
                  </>
                ) : (
                  <span>ยืนยันยกเลิกตำแหน่ง</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างเข้าร่วมวงอื่นเพิ่มเติม */}
      {isJoinModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <LogIn className="w-4 h-4 text-sky-400" />
                <span>เข้าร่วมวงดนตรีอื่นเพิ่มเติม</span>
              </h3>
              <button
                onClick={() => setIsJoinModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {joinError && (
              <div className="mb-3 p-3 bg-red-950/60 border border-red-800 rounded-xl text-xs text-red-300 flex items-start space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{joinError}</span>
              </div>
            )}
            {joinSuccess && (
              <div className="mb-3 p-3 bg-emerald-950/60 border border-emerald-800 rounded-xl text-xs text-emerald-300 flex items-start space-x-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                <span>{joinSuccess}</span>
              </div>
            )}

            <form onSubmit={handleJoinBand} className="space-y-4">
              <div>
                <label className="text-xs text-slate-400 block mb-1">
                  รหัสเชิญของวงที่ต้องการเข้าร่วม *
                </label>
                <input
                  type="text"
                  required
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                  placeholder="เช่น AXON-5678"
                  className="w-full uppercase font-mono tracking-widest bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-sky-500"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                คุณยังอยู่ในวงเดิมได้ตามปกติ และสามารถกดสลับระหว่างวงได้ตลอดเวลา
              </p>
              <button
                type="submit"
                disabled={joinLoading}
                className="w-full py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-xl text-xs shadow-sm transition flex items-center justify-center space-x-1.5"
              >
                {joinLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>ยืนยันเข้าร่วมวง</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* หน้าต่างสร้างวงดนตรีใหม่ */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Crown className="w-4 h-4 text-rose-400" />
                <span>สร้างวงดนตรีใหม่</span>
              </h3>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBand} className="space-y-4">
              <div>
                <label className="text-xs text-slate-400 block mb-1">ชื่อวงดนตรีใหม่ *</label>
                <input
                  type="text"
                  required
                  value={newBandNameInput}
                  onChange={(e) => setNewBandNameInput(e.target.value)}
                  placeholder="เช่น วงบอดี้สแลม, สล็อตแมชชีน"
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-rose-500"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                วงใหม่จะถูกเพิ่มเข้าไปในบัญชีของคุณ และคุณสามารถสลับกลับไปวงเดิมได้ตลอดเวลา
              </p>
              <button
                type="submit"
                disabled={creatingBand}
                className="w-full py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs shadow-sm transition flex items-center justify-center space-x-1.5"
              >
                {creatingBand ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Crown className="w-4 h-4" />
                )}
                <span>ยืนยันสร้างวงและเป็นผู้จัดการวง</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันการออกจากวงสำหรับสมาชิก */}
      {isLeaveModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-red-950/80 border border-red-800/80 text-red-400 flex items-center justify-center mx-auto shadow-inner">
              <LogOut className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white tracking-tight">
                ยืนยันการออกจากวงดนตรี?
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                คุณต้องการออกจากสังกัดวง{' '}
                <span className="text-rose-300 font-semibold">&quot;{bandName}&quot;</span>{' '}
                หรือไม่?
              </p>
              <p className="text-[11px] text-slate-500">
                *ระบบจะแจ้งเตือนไปยังผู้จัดการวง และประวัติคลิปซ้อมในวงนี้จะถูกเก็บไว้หากคุณกลับเข้าร่วมอีกครั้ง
              </p>
            </div>

            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={leavingBand}
                onClick={() => setIsLeaveModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={leavingBand}
                onClick={handleLeaveBand}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-slate-800 text-white text-xs font-semibold transition flex items-center justify-center space-x-1.5 shadow-sm"
              >
                {leavingBand ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังออก...</span>
                  </>
                ) : (
                  <span>ยืนยันออกจากวง</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันยกเลิกการเป็นสมาชิกวง */}
      {kickTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-red-950/80 border border-red-800/80 text-red-400 flex items-center justify-center mx-auto shadow-inner">
              <UserMinus className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white tracking-tight">
                ยกเลิกการเป็นสมาชิกวง?
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                คุณต้องการนำ{' '}
                <span className="text-rose-300 font-semibold">{kickTarget.full_name}</span> ออกจากวง{' '}
                <span className="text-white font-semibold">&quot;{bandName}&quot;</span> หรือไม่?
              </p>
            </div>

            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={kickingMember}
                onClick={() => setKickTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={kickingMember}
                onClick={handleKickMember}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-slate-800 text-white text-xs font-semibold transition flex items-center justify-center space-x-1.5 shadow-sm"
              >
                {kickingMember ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังดำเนินการ...</span>
                  </>
                ) : (
                  <span>ยืนยันนำออกจากวง</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันยุบวงดนตรี */}
      {isDisbandModalOpen && isCreator && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#101422] border border-red-900/70 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-12 h-12 rounded-2xl bg-red-950 border border-red-800 text-red-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">ยืนยันการยุบวงดนตรี</h3>
                <p className="text-xs text-slate-400">
                  การยุบวง <span className="text-rose-300 font-semibold">{bandName}</span>{' '}
                  ไม่สามารถย้อนกลับได้ และจะแจ้งเตือนสมาชิกทุกคนในวง
                </p>
              </div>
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1.5">
                พิมพ์ชื่อวง <strong className="text-white">{bandName}</strong> เพื่อยืนยัน
              </label>
              <input
                type="text"
                value={disbandConfirmText}
                onChange={(e) => setDisbandConfirmText(e.target.value)}
                placeholder={bandName || ''}
                className="w-full bg-[#161b2a] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-red-500"
              />
            </div>

            <div className="flex items-center space-x-2.5 pt-1">
              <button
                type="button"
                disabled={disbandingBand}
                onClick={() => setIsDisbandModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={disbandingBand || disbandConfirmText.trim() !== (bandName || '').trim()}
                onClick={handleDisbandBand}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-bold transition flex items-center justify-center space-x-1.5"
              >
                {disbandingBand ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังยุบวง...</span>
                  </>
                ) : (
                  <span>ยืนยันยุบวงถาวร</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  );
}