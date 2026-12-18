'use client';

import React, { useState, useEffect } from 'react';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
import AxonLoader from '@/components/AxonLoader';
import { useRouter } from 'next/navigation';
import {
  User,
  LogOut,
  CheckCircle2,
  Music2,
  Crown,
  Copy,
  Check,
  Users,
  Camera,
  Loader2,
  PlusCircle,
  X,
  FileText,
  HelpCircle,
  AlertTriangle,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';
import { useTour } from '@/components/TourProvider';
import { generateBandInviteCode } from '@/lib/inviteCode';

const USER_ROLE_OPTIONS = [
  'กลองชุด (Drums)',
  'กีตาร์ (Guitar)',
  'เบส (Bass)',
  'นักร้อง (Vocal)',
  'คีย์บอร์ด (Keyboard)',
  'อื่น ๆ (Extra)',
];

const normalizeUserRoleOption = (rawValue?: string | null) => {
  const clean = (rawValue || '').trim();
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

const formatRoleAndInstrument = (role: string, instrument?: string | null) => {
  const isMgr = role === 'Band Manager' || role === 'manager';
  const cleanInst = normalizeUserRoleOption(instrument);
  const hasRealInstrument =
    cleanInst !== '' &&
    cleanInst !== 'Band Manager' &&
    cleanInst !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)';

  if (isMgr) {
    return hasRealInstrument ? `ผู้จัดการวง / ${cleanInst}` : 'ผู้จัดการวง';
  }
  return hasRealInstrument ? `นักดนตรี / ${cleanInst}` : 'นักดนตรี';
};

export default function SettingsPage() {
  const router = useRouter();
  const { startTour } = useTour();
  const {
    role,
    userName,
    userEmail,
    bandId,
    bandName,
    bandCode,
    instrument: defaultInst,
    isManager,
    loading,
  } = useUserRole();

  const [name, setName] = useState('');
  const [currentBandName, setCurrentBandName] = useState('');
  const [instrument, setInstrument] = useState('กลองชุด (Drums)');
  const [bio, setBio] = useState('');
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  // สถานะการอัปโหลดรูปประจำตัว
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [showConfirmLogout, setShowConfirmLogout] = useState(false);

  // หน้าต่างสร้างวงดนตรีใหม่
  const [isCreateBandModalOpen, setIsCreateBandModalOpen] = useState(false);
  const [newBandNameInput, setNewBandNameInput] = useState('');
  const [creatingBand, setCreatingBand] = useState(false);

  // หน้าต่างยืนยันการออกจากวงดนตรีสำหรับสมาชิก
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const [leavingBand, setLeavingBand] = useState(false);

  // สไตล์ธีมตามบทบาท (ผู้จัดการวง: สีแดงกุหลาบ / สมาชิกวง: สีฟ้าสดใส)
  const roleTheme = isManager
    ? {
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        accentText: 'text-rose-400',
        badge: 'bg-rose-950/60 border-rose-800 text-rose-300',
        avatarBorder: 'border-rose-800 text-rose-300',
        borderFocus: 'focus:border-rose-500',
        tagBg:
          'bg-slate-900 hover:bg-rose-950/30 border-slate-800 hover:border-rose-900/60 text-slate-300',
        logoutHover: 'hover:bg-rose-950/40 hover:text-rose-300',
      }
    : {
        primaryBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        accentText: 'text-sky-400',
        badge: 'bg-sky-950/60 border-sky-800 text-sky-300',
        avatarBorder: 'border-sky-800 text-sky-300',
        borderFocus: 'focus:border-sky-500',
        tagBg:
          'bg-slate-900 hover:bg-sky-950/30 border-slate-800 hover:border-sky-900/60 text-slate-300',
        logoutHover: 'hover:bg-sky-950/40 hover:text-sky-300',
      };

  useEffect(() => {
    setName(userName || '');
    setCurrentBandName(bandId ? bandName || '' : '');

    const normalizedDefault = normalizeUserRoleOption(defaultInst);
    const initialInst =
      normalizedDefault && normalizedDefault !== 'Band Manager'
        ? normalizedDefault
        : isManager
          ? 'ไม่ระบุ (ผู้จัดการอย่างเดียว)'
          : 'กลองชุด (Drums)';
    setInstrument(initialInst);

    // ดึงรูปประจำตัว รายละเอียด และบทบาทผู้ใช้งานจากฐานข้อมูล
    const fetchExtraProfile = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;

        const { data: profile } = await supabase
          .from('profiles')
          .select('avatar_url, bio, instrument')
          .eq('id', user.id)
          .maybeSingle();

        if (profile?.avatar_url) {
          setAvatarUrl(profile.avatar_url);
        } else if (user.user_metadata?.avatar_url) {
          setAvatarUrl(user.user_metadata.avatar_url);
        }

        if (profile?.bio !== undefined && profile?.bio !== null) {
          setBio(profile.bio);
        }

        if (profile?.instrument && profile.instrument !== 'Band Manager') {
          setInstrument(normalizeUserRoleOption(profile.instrument));
        }
      } catch (err) {
        console.error('Error fetching profile details:', err);
      }
    };

    fetchExtraProfile();
  }, [userName, bandName, bandId, defaultInst, isManager]);

  // ฟังก์ชันอัปโหลดรูปเข้าพื้นที่จัดเก็บ 'avatars'
  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setUploadError(`รูปภาพมีขนาด ${sizeMb} MB เกินขีดจำกัด 5 MB กรุณาเลือกรูปที่เล็กลง`);
      setTimeout(() => setUploadError(null), 5000);
      e.target.value = '';
      return;
    }
    setUploadError(null);

    setUploadingAvatar(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('ไม่พบข้อมูลผู้ใช้งาน');

      const fileExt = file.name.split('.').pop() || 'jpg';
      const filePath = `avatars/${user.id}/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, {
          contentType: file.type || 'image/jpeg',
          upsert: true,
        });

      if (uploadError) throw uploadError;

      const {
        data: { publicUrl },
      } = supabase.storage.from('avatars').getPublicUrl(filePath);

      setAvatarUrl(publicUrl);

      await supabase.auth.updateUser({
        data: { avatar_url: publicUrl },
      });

      await supabase
        .from('profiles')
        .update({ avatar_url: publicUrl } as any)
        .eq('id', user.id);

      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 2000);
    } catch (err: any) {
      alert(`อัปโหลดรูปไม่สำเร็จ: ${err.message}`);
    } finally {
      setUploadingAvatar(false);
    }
  };

  // ฟังก์ชันบันทึกการตั้งค่า
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const normalizedRoleValue = normalizeUserRoleOption(instrument);

      const { error: profileError } = await supabase
        .from('profiles')
        .update({
          full_name: name.trim(),
          instrument: normalizedRoleValue,
          bio: bio.trim(),
        })
        .eq('id', user.id);

      if (profileError) throw profileError;

      // อัปเดตบทบาทผู้ใช้งานในตารางสมาชิกวงปัจจุบันให้ตรงกัน
      if (bandId) {
        await supabase
          .from('band_members')
          .update({ instrument: normalizedRoleValue })
          .eq('band_id', bandId)
          .eq('user_id', user.id);
      }

      // กรณีผู้จัดการวงแก้ไขชื่อวง
      if (isManager && bandId && currentBandName.trim()) {
        const { error: bandError } = await supabase
          .from('bands')
          .update({ name: currentBandName.trim() })
          .eq('id', bandId);

        if (bandError) throw bandError;
      }

      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 2000);
    } catch (err: any) {
      alert(`บันทึกข้อมูลไม่สำเร็จ: ${err.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  // ฟังก์ชันสร้างวงใหม่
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
        instrument && instrument !== 'Band Manager'
          ? normalizeUserRoleOption(instrument)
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

      setIsCreateBandModalOpen(false);
      window.location.reload();
    } catch (err: any) {
      alert(`สร้างวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setCreatingBand(false);
    }
  };

  // ฟังก์ชันออกจากวงดนตรีสำหรับสมาชิก + แจ้งเตือนเฉพาะผู้จัดการวง
  const handleLeaveBand = async () => {
    if (!bandId) return;
    setLeavingBand(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('ไม่พบข้อมูลผู้ใช้งาน');

      const { data: mgrMembers } = await supabase
        .from('band_members')
        .select('user_id')
        .eq('band_id', bandId)
        .eq('role', 'manager');

      const managerIds = new Set<string>(
        (mgrMembers || []).map((m: any) => m.user_id).filter((id: string) => id !== user.id)
      );

      if (managerIds.size === 0) {
        const { data: legacyMgrs } = await supabase
          .from('profiles')
          .select('id')
          .eq('band_id', bandId)
          .eq('role', 'Band Manager');
        (legacyMgrs || []).forEach((m: any) => {
          if (m.id !== user.id) managerIds.add(m.id);
        });
      }

      if (managerIds.size > 0) {
        const notifRows = Array.from(managerIds).map((mgrId) => ({
          band_id: bandId,
          recipient_user_id: mgrId,
          target_role: 'manager',
          type: 'member_left',
          title: 'มีสมาชิกออกจากวง',
          message: `${name || 'สมาชิก'} ได้ออกจากวง "${bandName}" แล้ว`,
        }));
        await supabase.from('notifications').insert(notifRows);
      }

      await supabase
        .from('band_members')
        .delete()
        .eq('band_id', bandId)
        .eq('user_id', user.id);

      const { data: remainingBands } = await supabase
        .from('band_members')
        .select('band_id, role')
        .eq('user_id', user.id);

      const nextBand = remainingBands?.[0] || null;

      const { error } = await supabase
        .from('profiles')
        .update({
          band_id: nextBand ? nextBand.band_id : null,
          active_band_id: nextBand ? nextBand.band_id : null,
          role: nextBand
            ? nextBand.role === 'manager'
              ? 'Band Manager'
              : 'Band Member'
            : 'Band Member',
        })
        .eq('id', user.id);

      if (error) throw error;

      setIsLeaveModalOpen(false);
      window.location.reload();
    } catch (err: any) {
      alert(`ออกจากวงไม่สำเร็จ: ${err.message}`);
    } finally {
      setLeavingBand(false);
    }
  };

  const copyCode = () => {
    if (!bandCode || bandCode === '-') return;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(bandCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleLogout = async () => {
    setShowConfirmLogout(false);
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/');
  };

  if (loading) {
    return (
      <AxonLoader
        fullScreen
        size="lg"
        accent={isManager ? 'rose' : 'sky'}
        label="กำลังโหลดหน้าตั้งค่า..."
      />
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#080b14] text-white flex flex-col pb-24 md:pb-10">
      {uploadError && (
        <div
          className="fixed top-5 right-5 z-[70] flex items-center space-x-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md text-xs font-semibold max-w-md"
          style={{
            backgroundColor: '#2a0b12ee',
            borderColor: '#f43f5e88',
            color: '#fda4af',
          }}
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="ml-2 text-slate-400 hover:text-white p-0.5 rounded-lg transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <TopHeader />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* การ์ดสรุปข้อมูลบัญชี */}
        <div className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row items-center text-center sm:text-left gap-4 shadow-sm">
          <div className="relative group shrink-0">
            <div
              className={`w-20 h-20 rounded-full bg-slate-800 border-2 flex items-center justify-center text-2xl font-bold overflow-hidden relative ${roleTheme.avatarBorder}`}
            >
              {uploadingAvatar ? (
                <Loader2 className="w-6 h-6 animate-spin text-white" />
              ) : avatarUrl ? (
                <img src={avatarUrl} alt={name} className="w-full h-full object-cover" />
              ) : (
                <span>{name ? name.charAt(0).toUpperCase() : 'U'}</span>
              )}

              <label
                htmlFor="avatar-file-input"
                className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center cursor-pointer transition-opacity"
                title="เปลี่ยนรูปประจำตัว"
              >
                <Camera className="w-5 h-5 text-white" />
                <span className="text-[9px] text-slate-200 mt-0.5 font-medium">เปลี่ยนรูป</span>
              </label>
            </div>

            <label
              htmlFor="avatar-file-input"
              className="absolute -bottom-1 -right-1 p-1.5 rounded-full bg-[#161b2a] border border-slate-700 text-slate-300 hover:text-white cursor-pointer transition shadow-md"
              title="อัปโหลดรูปประจำตัว"
            >
              <Camera className="w-3.5 h-3.5" />
            </label>

            <input
              type="file"
              id="avatar-file-input"
              accept="image/png,image/jpeg,image/webp,image/jpg"
              onChange={handleAvatarChange}
              disabled={uploadingAvatar}
              className="hidden"
            />
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 flex-wrap">
              <h2 className="text-xl font-bold text-white truncate">{name || 'ผู้ใช้งาน'}</h2>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold w-fit mx-auto sm:mx-0 border ${roleTheme.badge}`}
              >
                {isManager ? (
                  <Crown className="w-3 h-3 mr-1 shrink-0" />
                ) : (
                  <User className="w-3 h-3 mr-1 shrink-0" />
                )}
                <span>{formatRoleAndInstrument(role, instrument)}</span>
              </span>
            </div>

            <p className="text-xs text-slate-400 font-mono">{userEmail}</p>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
              {instrument && instrument !== 'ไม่ระบุ (ผู้จัดการอย่างเดียว)' && (
                <span className="text-xs text-slate-300 bg-slate-900 border border-slate-800 px-2.5 py-1 rounded-md flex items-center gap-1">
                  <Music2 className={`w-3 h-3 ${roleTheme.accentText}`} />
                  <span>{instrument}</span>
                </span>
              )}

              {bandId && bandName && (
                <button
                  type="button"
                  onClick={copyCode}
                  className={`text-xs border px-2.5 py-1 rounded-md flex items-center gap-1 transition ${roleTheme.tagBg}`}
                  title="คลิกเพื่อคัดลอกรหัสวง"
                >
                  <Users className={`w-3.5 h-3.5 ${roleTheme.accentText}`} />
                  <span>
                    วง: {currentBandName || bandName}{' '}
                    {bandCode && bandCode !== '-' ? `(${bandCode})` : ''}
                  </span>
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3 opacity-60" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* แบบฟอร์มตั้งค่าข้อมูลส่วนตัว */}
        <div 
        data-tour="profile-info"
        className="bg-[#0f1422] border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
          <h2 className="text-sm font-bold text-slate-200 pb-3 border-b border-slate-800/80 mb-4">
            ตั้งค่าข้อมูลบัญชีและบทบาทผู้ใช้งาน
          </h2>

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="text-xs text-slate-400 block mb-1">
                ชื่อผู้ใช้งาน
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={`w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none ${roleTheme.borderFocus} transition`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-400">
                    {isManager ? 'ชื่อวงดนตรีของคุณ' : 'สังกัดวงดนตรี'}
                  </label>
                  {!isManager && (
                    <div className="flex items-center space-x-2">
                      {bandId && (
                        <button
                          type="button"
                          onClick={() => setIsLeaveModalOpen(true)}
                          className="text-[10px] text-red-400 hover:text-red-300 hover:underline flex items-center gap-0.5"
                        >
                          <LogOut className="w-3 h-3" />
                          <span>ออกจากวง</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsCreateBandModalOpen(true)}
                        className="text-[10px] text-rose-400 hover:underline flex items-center gap-0.5"
                      >
                        <PlusCircle className="w-3 h-3" />
                        <span>สร้างวงใหม่</span>
                      </button>
                    </div>
                  )}
                </div>

                {isManager && bandId ? (
                  <input
                    type="text"
                    required
                    value={currentBandName}
                    onChange={(e) => setCurrentBandName(e.target.value)}
                    className={`w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none ${roleTheme.borderFocus} transition`}
                  />
                ) : (
                  <input
                    type="text"
                    disabled
                    value={bandId ? currentBandName || bandName : 'ยังไม่มีสังกัด (ซ้อมเดี่ยว)'}
                    className="w-full bg-slate-900/60 border border-slate-800 text-slate-400 rounded-xl px-3.5 py-2 text-xs cursor-not-allowed"
                  />
                )}
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">สถานะในวงปัจจุบัน</label>
                <input
                  type="text"
                  disabled
                  value={formatRoleAndInstrument(role, instrument)}
                  className="w-full bg-slate-900/60 border border-slate-800 text-slate-400 rounded-xl px-3.5 py-2 text-xs cursor-not-allowed"
                />
              </div>
            </div>

            {/* บทบาทผู้ใช้งาน (เปิดให้เลือกได้ทั้งผู้จัดการวงและสมาชิกวง) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-400">บทบาทผู้ใช้งาน</label>
                {isManager && (
                  <span className="text-[10px] text-slate-500">
                    ผู้จัดการวงสามารถเลือกตำแหน่งที่เล่นร่วมในวงได้
                  </span>
                )}
              </div>
              <select
                value={instrument}
                onChange={(e) => setInstrument(e.target.value)}
                className={`w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none ${roleTheme.borderFocus} transition cursor-pointer`}
              >
                {isManager && (
                  <option value="ไม่ระบุ (ผู้จัดการอย่างเดียว)">
                    ไม่ระบุ (ผู้จัดการอย่างเดียว)
                  </option>
                )}
                {USER_ROLE_OPTIONS.map((inst) => (
                  <option key={inst} value={inst}>
                    {inst}
                  </option>
                ))}
              </select>
            </div>

            {/* ช่องกรอกรายละเอียดแสดงในหน้าสมาชิกของวงดนตรี */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-400 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  <span>รายละเอียดเพิ่มเติม (แสดงในหน้าวงดนตรี)</span>
                </label>
                <span className="text-[10px] text-slate-500">{bio.length}/200</span>
              </div>
              <textarea
                rows={3}
                maxLength={200}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="เช่น ถนัดแนวร็อก / ป็อป, ว่างซ้อมเสาร์-อาทิตย์, เล่นกีตาร์ไฟฟ้า..."
                className={`w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none ${roleTheme.borderFocus} transition resize-none`}
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              {isSaved ? (
                <span className="text-xs text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>บันทึกการเปลี่ยนแปลงเรียบร้อย</span>
                </span>
              ) : (
                <div />
              )}

              <button
                type="submit"
                disabled={isSaving}
                className={`px-5 py-2.5 rounded-xl text-xs transition flex items-center space-x-1.5 ${roleTheme.primaryBtn}`}
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>บันทึกการเปลี่ยนแปลง</span>
              </button>
            </div>
          </form>
        </div>

        {/* ปุ่มสอนใช้งานอีกครั้ง และ ปุ่มออกจากระบบ */}
        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            data-tour="replay-tour-btn"
            onClick={startTour}
            className="flex items-center space-x-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-slate-800 hover:border-cyan-500/50 rounded-xl text-xs font-medium transition"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>สอนใช้งานอีกครั้ง</span>
          </button>

          <button
            type="button"
            onClick={() => setShowConfirmLogout(true)}
            className={`flex items-center space-x-1.5 px-4 py-2 bg-slate-900 text-slate-400 border border-slate-800 rounded-xl text-xs transition ${roleTheme.logoutHover}`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </main>

      {/* หน้าต่างสร้างวงดนตรีใหม่ */}
      {isCreateBandModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#101422] border border-slate-800 rounded-3xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Crown className="w-4 h-4 text-rose-400" />
                <span>สร้างวงดนตรีใหม่</span>
              </h3>
              <button
                onClick={() => setIsCreateBandModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBand} className="space-y-4">
              <div>
                <label className="text-xs text-slate-400 block mb-1">ชื่อวงดนตรีของคุณ *</label>
                <input
                  type="text"
                  required
                  value={newBandNameInput}
                  onChange={(e) => setNewBandNameInput(e.target.value)}
                  placeholder="เช่น วงบอดี้สแลม, เดอะพาร์กินสัน"
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-rose-500"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                เมื่อสร้างวงเสร็จสิ้น ระบบจะสร้างรหัสวงอัตโนมัติและเพิ่มวงใหม่เข้าไปในบัญชีของคุณโดยไม่กระทบวงเดิม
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
                <span>สร้างวงใหม่และเป็นผู้จัดการวง</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันออกจากวง */}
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
                *ระบบจะแจ้งเตือนไปยังผู้จัดการวง และประวัติคลิปซ้อมเดิมในวงนี้จะถูกเก็บไว้หากคุณกลับเข้าร่วมอีกครั้ง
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

      <BottomNav />
    </div>
  );
}