'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  Video,
  BarChart2,
  Music,
  Users,
  Settings,
  LogOut,
  Radio,
  Bell,
  CheckCheck,
  UserMinus,
  Trash2,
  AlertTriangle,
  Info,
  Crown,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';

interface NotificationItem {
  id: string;
  band_id: string | null;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

const normalizeInstrumentDisplay = (instrument?: string | null) => {
  const clean = (instrument || '').trim();
  if (!clean) return '';
  if (
    clean.includes('กีตาร์โซโล่') ||
    clean.includes('กีตาร์คอร์ด') ||
    clean === 'Lead Guitar' ||
    clean === 'Rhythm Guitar'
  ) {
    return 'กีตาร์ (Guitar)';
  }
  if (
    clean.includes('ร้องนำ') ||
    clean === 'Lead Vocal' ||
    clean === 'ร้องนำ (Lead Vocal)'
  ) {
    return 'นักร้อง (Vocal)';
  }
  return clean;
};

const formatCompactRole = (isManager: boolean, instrument?: string | null) => {
  const normalized = normalizeInstrumentDisplay(instrument);
  const shortInst = normalized.split(' (')[0];
  const hasRealInst =
    normalized !== '' &&
    normalized !== 'Band Manager' &&
    normalized !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)';

  if (isManager) {
    return hasRealInst ? `ผู้จัดการ / ${shortInst}` : 'ผู้จัดการวง';
  }
  return hasRealInst ? shortInst : 'นักดนตรี';
};

export default function TopHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { userName, bandName, isManager, instrument, avatarUrl } = useUserRole();

  const [showConfirmLogout, setShowConfirmLogout] = useState(false);

  // ระบบแจ้งเตือน (Notifications)
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [respondingNotifId, setRespondingNotifId] = useState<string | null>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  useEffect(() => {
    let isMounted = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const loadNotifications = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !isMounted) return;
      setCurrentUserId(user.id);

      const { data } = await supabase
        .from('notifications')
        .select('id, band_id, type, title, message, is_read, created_at')
        .eq('recipient_user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(25);

      if (!isMounted) return;
      if (data) setNotifications(data);

      channel = supabase
        .channel(`realtime:notifications:${user.id}:${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_user_id=eq.${user.id}`,
          },
          (payload: any) => {
            if (payload.new && isMounted) {
              setNotifications((prev) => [payload.new, ...prev].slice(0, 25));
            }
          }
        )
        .subscribe();
    };

    loadNotifications();

    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, []);

  // ปิดกล่องแจ้งเตือนเมื่อคลิกข้างนอก (สำหรับหน้าจอ Desktop)
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const markAsRead = async (notifId: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, is_read: true } : n))
    );
    await supabase.from('notifications').update({ is_read: true }).eq('id', notifId);
  };

  const markAllAsRead = async () => {
    if (!currentUserId || unreadCount === 0) return;
    // ข้ามแจ้งเตือนคำเชิญเป็นผู้จัดการที่ยังไม่ได้กดยืนยันหรือปฏิเสธ
    const normalUnreadIds = notifications
      .filter(
        (n) =>
          !n.is_read &&
          n.type !== 'manager_invite_co' &&
          n.type !== 'manager_invite_transfer'
      )
      .map((n) => n.id);

    if (normalUnreadIds.length === 0) return;

    setNotifications((prev) =>
      prev.map((n) => (normalUnreadIds.includes(n.id) ? { ...n, is_read: true } : n))
    );
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .in('id', normalUnreadIds);
  };

  // ตอบรับหรือปฏิเสธคำเชิญเป็นผู้จัดการวงในหน้าต่างแจ้งเตือนทันที
  const handleRespondManagerInvite = async (
    notif: NotificationItem,
    decision: 'accept' | 'decline'
  ) => {
    if (!currentUserId || !notif.band_id) return;
    setRespondingNotifId(notif.id);

    try {
      const { data: bandInfo } = await supabase
        .from('bands')
        .select('name')
        .eq('id', notif.band_id)
        .maybeSingle();
      const targetBandName = bandInfo?.name || 'วงดนตรี';

      // ค้นหาผู้จัดการวงปัจจุบันทั้งหมดในวงนั้น
      const { data: currentManagers } = await supabase
        .from('band_members')
        .select('user_id')
        .eq('band_id', notif.band_id)
        .eq('role', 'manager');

      const managerIds = (currentManagers || [])
        .map((m: any) => m.user_id)
        .filter((id: string) => id !== currentUserId);

      if (decision === 'accept') {
        // 1. แต่งตั้งผู้ใช้ปัจจุบันเป็นผู้จัดการในตาราง band_members
        await supabase
          .from('band_members')
          .update({ role: 'manager' })
          .eq('band_id', notif.band_id)
          .eq('user_id', currentUserId);

        // 2. อัปเดต profiles ของผู้ใช้ปัจจุบันหากกำลังใช้งานวงนี้อยู่
        await supabase
          .from('profiles')
          .update({ role: 'Band Manager' })
          .eq('id', currentUserId)
          .eq('band_id', notif.band_id);

        // 3. หากเป็นการโอนสิทธิ์ผู้จัดการ (Transfer) ให้ลดสถานะผู้จัดการคนเดิมกลับเป็นสมาชิกทั่วไป
        if (notif.type === 'manager_invite_transfer' && managerIds.length > 0) {
          await supabase
            .from('band_members')
            .update({ role: 'member' })
            .eq('band_id', notif.band_id)
            .in('user_id', managerIds);

          await supabase
            .from('profiles')
            .update({ role: 'Band Member' })
            .in('id', managerIds)
            .eq('band_id', notif.band_id);
        }

        // 4. อัปเดตสถานะแจ้งเตือนนี้ว่ายืนยันแล้ว
        await supabase
          .from('notifications')
          .update({
            is_read: true,
            type: 'manager_invite_accepted',
          })
          .eq('id', notif.id);

        // 5. แจ้งเตือนกลับไปยังผู้จัดการเดิม
        if (managerIds.length > 0) {
          await supabase.from('notifications').insert(
            managerIds.map((mgrId: string) => ({
              band_id: notif.band_id,
              recipient_user_id: mgrId,
              target_role: 'manager',
              type: 'info',
              title: 'ตอบรับตำแหน่งผู้จัดการวง',
              message:
                notif.type === 'manager_invite_transfer'
                  ? `${userName || 'สมาชิก'} ยืนยันรับโอนสิทธิ์เป็นผู้จัดการวง "${targetBandName}" เรียบร้อยแล้ว`
                  : `${userName || 'สมาชิก'} ยืนยันรับตำแหน่งผู้จัดการร่วมของวง "${targetBandName}" แล้ว`,
            }))
          );
        }

        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notif.id
              ? { ...n, is_read: true, type: 'manager_invite_accepted' }
              : n
          )
        );
        window.location.reload();
      } else {
        // กรณีปฏิเสธตำแหน่ง
        await supabase
          .from('notifications')
          .update({
            is_read: true,
            type: 'manager_invite_declined',
          })
          .eq('id', notif.id);

        if (managerIds.length > 0) {
          await supabase.from('notifications').insert(
            managerIds.map((mgrId: string) => ({
              band_id: notif.band_id,
              recipient_user_id: mgrId,
              target_role: 'manager',
              type: 'info',
              title: 'ปฏิเสธตำแหน่งผู้จัดการวง',
              message: `${userName || 'สมาชิก'} ได้ปฏิเสธคำเชิญเป็นผู้จัดการวง "${targetBandName}"`,
            }))
          );
        }

        setNotifications((prev) =>
          prev.map((n) =>
            n.id === notif.id
              ? { ...n, is_read: true, type: 'manager_invite_declined' }
              : n
          )
        );
      }
    } catch (err: any) {
      alert(`ดำเนินการไม่สำเร็จ: ${err.message}`);
    } finally {
      setRespondingNotifId(null);
    }
  };

  const getNotifIcon = (type: string) => {
    if (
      type === 'manager_invite_co' ||
      type === 'manager_invite_transfer' ||
      type === 'manager_invite_accepted'
    ) {
      return <Crown className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />;
    }
    if (type === 'member_left' || type === 'member_kicked' || type === 'manager_invite_declined') {
      return <UserMinus className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />;
    }
    if (type === 'song_deleted' || type === 'practice_deleted') {
      return <Trash2 className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />;
    }
    if (type === 'band_disbanded') {
      return <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />;
    }
    return <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />;
  };

  const handleLogout = async () => {
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/');
  };

  const navItems = [
    { label: 'ห้องซ้อม', href: '/practice', icon: Video },
    { label: 'สถิติการซ้อม', href: '/stack', icon: BarChart2 },
    { label: 'คลังเพลง', href: '/songs', icon: Music },
    { label: 'วงดนตรี', href: '/band', icon: Users },
    { label: 'ตั้งค่า', href: '/profile', icon: Settings },
  ];

  const roleStyles = isManager
    ? {
        accentText: 'text-rose-500',
        glowRing: 'ring-rose-500/30',
        activeNav: 'bg-rose-600 text-white shadow-rose-900/40',
        headerBorderGlow: 'from-rose-500/40 via-rose-500/10 to-transparent',
      }
    : {
        accentText: 'text-sky-400',
        glowRing: 'ring-sky-400/30',
        activeNav: 'bg-sky-500 text-slate-950 font-bold shadow-sky-900/40',
        headerBorderGlow: 'from-sky-400/40 via-sky-400/10 to-transparent',
      };

  return (
    <>
      <header className="w-full bg-[#080c18]/90 backdrop-blur-2xl border-b border-slate-800/80 sticky top-0 z-30 transition-all">
        <div className={`h-[1.5px] w-full bg-gradient-to-r ${roleStyles.headerBorderGlow}`} />

        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between">
          {/* ฝั่งซ้าย: โลโก้ */}
          <div className="flex items-center space-x-2.5">
            <Link href="/practice" className="flex items-center space-x-2.5 group">
              <div className="relative w-8 h-8 rounded-xl bg-gradient-to-br from-slate-800 to-[#101422] p-1 border border-slate-700/70 shadow-inner group-hover:border-slate-500 transition">
                <Image
                  src="/Logo.png"
                  alt="โลโก้ AXON"
                  fill
                  priority
                  className="object-contain p-0.5"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
              <div className="flex flex-col">
                <div className="flex items-center space-x-1.5">
                  <span
                    className={`text-base font-black tracking-wider font-sans leading-none ${roleStyles.accentText}`}
                  >
                    AXON
                  </span>
                  <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-300 border border-slate-700 hidden xs:inline-block">
                    โปร
                  </span>
                </div>
                <span className="text-[9px] uppercase tracking-widest text-slate-400 font-medium leading-tight mt-0.5">
                  Improviso
                </span>
              </div>
            </Link>
          </div>

          {/* กึ่งกลาง: เมนูนำทาง (สำหรับคอมพิวเตอร์และแท็บเล็ตแนวนอน) */}
          <nav className="hidden md:flex items-center space-x-1 bg-slate-900/90 p-1 rounded-2xl border border-slate-800 shadow-inner">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all ${
                    isActive
                      ? `${roleStyles.activeNav} shadow-sm`
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* ฝั่งขวา: ชื่อวง, กระดิ่งแจ้งเตือน, แคปซูลผู้ใช้, ปุ่มออก */}
          <div className="flex items-center space-x-2">
            {bandName && (
              <div className="hidden md:flex items-center space-x-1.5 bg-[#101524] border border-slate-800/90 px-3 py-1 rounded-xl text-xs">
                <Radio className={`w-3 h-3 ${roleStyles.accentText}`} />
                <span className="text-slate-400">วง:</span>
                <span className="text-slate-200 font-semibold max-w-[130px] truncate">
                  {bandName}
                </span>
              </div>
            )}

            {/* ปุ่มกระดิ่งแจ้งเตือน */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setIsNotifOpen((prev) => !prev)}
                className="relative p-2 text-slate-300 hover:text-white hover:bg-slate-800/70 rounded-full border border-slate-800/80 transition"
                title="การแจ้งเตือน"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center shadow">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {isNotifOpen && (
                <>
                  {/* ฉากหลังมืดสำหรับหน้าจอมือถือ */}
                  <div
                    onClick={() => setIsNotifOpen(false)}
                    className="sm:hidden fixed inset-0 bg-black/75 backdrop-blur-sm z-40"
                  />

                  {/* หน้าต่างแจ้งเตือน: Pop-up กึ่งกลางจอบนมือถือ / Dropdown ชิดขวาบนคอมพิวเตอร์ */}
                  <div className="fixed inset-x-3 top-16 sm:inset-auto sm:right-0 sm:top-auto sm:mt-2 w-auto sm:w-96 rounded-3xl sm:rounded-2xl bg-[#0f1422] border border-slate-700/80 shadow-2xl overflow-hidden z-50">
                    <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800 bg-[#0b101d]">
                      <div className="flex items-center space-x-2">
                        <Bell className={`w-4 h-4 ${roleStyles.accentText}`} />
                        <span className="text-xs sm:text-sm font-bold text-white">การแจ้งเตือน</span>
                        {unreadCount > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-rose-950 text-rose-300 border border-rose-800 font-semibold">
                            ใหม่ {unreadCount}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center space-x-2">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={markAllAsRead}
                            className="text-[11px] text-slate-400 hover:text-white flex items-center space-x-1 transition"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>อ่านทั้งหมด</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setIsNotifOpen(false)}
                          className="sm:hidden p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                          title="ปิดหน้าต่างแจ้งเตือน"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="max-h-[70vh] sm:max-h-96 overflow-y-auto divide-y divide-slate-800/70">
                      {notifications.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-500">
                          ยังไม่มีการแจ้งเตือนในขณะนี้
                        </div>
                      ) : (
                        notifications.map((n) => {
                          const isPendingManagerInvite =
                            !n.is_read &&
                            (n.type === 'manager_invite_co' ||
                              n.type === 'manager_invite_transfer');

                          return (
                            <div
                              key={n.id}
                              onClick={() => {
                                if (!isPendingManagerInvite && !n.is_read) {
                                  markAsRead(n.id);
                                }
                              }}
                              className={`w-full text-left px-4 py-3.5 flex items-start space-x-3 transition ${
                                isPendingManagerInvite ? '' : 'cursor-pointer hover:bg-slate-800/40'
                              } ${!n.is_read ? 'bg-slate-900/70' : 'opacity-75'}`}
                            >
                              {getNotifIcon(n.type)}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-white truncate">
                                    {n.title}
                                  </span>
                                  {!n.is_read && (
                                    <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed break-words">
                                  {n.message}
                                </p>

                                {/* ปุ่มยืนยัน / ปฏิเสธ ตำแหน่งผู้จัดการวง */}
                                {isPendingManagerInvite && (
                                  <div className="flex items-center space-x-2 mt-2.5">
                                    <button
                                      type="button"
                                      disabled={respondingNotifId === n.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleRespondManagerInvite(n, 'accept');
                                      }}
                                      className="flex-1 py-1.5 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 text-white text-[11px] font-bold flex items-center justify-center space-x-1 transition shadow-sm"
                                    >
                                      {respondingNotifId === n.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5" />
                                      )}
                                      <span>ยืนยัน</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={respondingNotifId === n.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleRespondManagerInvite(n, 'decline');
                                      }}
                                      className="flex-1 py-1.5 px-2.5 rounded-xl bg-slate-800 hover:bg-red-950/80 border border-slate-700 hover:border-red-800 text-slate-200 hover:text-red-300 text-[11px] font-semibold flex items-center justify-center space-x-1 transition"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      <span>ปฏิเสธ</span>
                                    </button>
                                  </div>
                                )}

                                {n.type === 'manager_invite_accepted' && (
                                  <span className="inline-block mt-1.5 text-[10px] px-2 py-0.5 rounded-md bg-emerald-950/80 border border-emerald-800 text-emerald-300 font-semibold">
                                    ยืนยันรับตำแหน่งผู้จัดการวงแล้ว
                                  </span>
                                )}

                                {n.type === 'manager_invite_declined' && (
                                  <span className="inline-block mt-1.5 text-[10px] px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-slate-400">
                                    ปฏิเสธคำเชิญแล้ว
                                  </span>
                                )}

                                <span className="text-[10px] text-slate-500 font-mono mt-1.5 block">
                                  {new Date(n.created_at).toLocaleString('th-TH', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* แคปซูลผู้ใช้ (ลิงก์ไปหน้าตั้งค่า) */}
            <Link
              href="/profile"
              className="flex items-center space-x-2 p-1 pl-1.5 pr-2.5 rounded-full bg-[#101524]/90 border border-slate-800 hover:border-slate-700 transition active:scale-95 shadow-sm"
            >
              <div
                className={`w-7 h-7 rounded-full bg-slate-800 border flex items-center justify-center font-bold text-xs text-white overflow-hidden shrink-0 ring-2 ${roleStyles.glowRing} ${
                  isManager ? 'border-rose-500' : 'border-sky-400'
                }`}
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt={userName} className="w-full h-full object-cover" />
                ) : (
                  <span>{userName ? userName.charAt(0).toUpperCase() : 'U'}</span>
                )}
              </div>

              <div className="flex flex-col text-left leading-none max-w-[95px] sm:max-w-[130px]">
                <span className="text-xs font-semibold text-slate-200 truncate">
                  {userName || 'ผู้ใช้งาน'}
                </span>
                <span className={`text-[9px] mt-0.5 truncate font-medium ${roleStyles.accentText}`}>
                  {formatCompactRole(isManager, instrument)}
                </span>
              </div>
            </Link>

            {/* ปุ่มออกจากระบบ */}
            <button
              type="button"
              onClick={() => setShowConfirmLogout(true)}
              className="p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800/70 rounded-full border border-slate-800/80 transition"
              title="ออกจากระบบ"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* หน้าต่างยืนยันออกจากระบบ */}
      {showConfirmLogout && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-[#0f1422] border border-slate-800 rounded-3xl p-5 shadow-2xl text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-950/80 border border-rose-800 text-rose-400 flex items-center justify-center mx-auto">
              <LogOut className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white">ออกจากระบบ A.X.O.N. ?</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                ต้องการสิ้นสุดเซสชันการใช้งานในเครื่องนี้หรือไม่
              </p>
            </div>
            <div className="flex items-center space-x-2 pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmLogout(false)}
                className="flex-1 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition shadow-sm"
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}