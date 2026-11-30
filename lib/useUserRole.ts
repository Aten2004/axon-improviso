'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabaseClient';

export interface UserProfileState {
  userId: string | null;
  role: 'Band Manager' | 'Band Member';
  userName: string;
  userEmail: string;
  instrument: string;
  bandId: string | null;
  bandName: string;
  bandCode: string;
  isManager: boolean;
  avatarUrl: string | null;
  loading: boolean;
}

export function normalizeInstrumentRole(rawValue?: string | null): string {
  const clean = (rawValue || '').trim();
  if (
    !clean ||
    clean === 'Band Manager' ||
    clean === 'ไม่ระบุ (ผู้จัดการอย่างเดียว)'
  ) {
    return '';
  }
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
}

export function useUserRole() {
  const [profile, setProfile] = useState<UserProfileState>({
    userId: null,
    role: 'Band Member',
    userName: '',
    userEmail: '',
    instrument: '',
    bandId: null,
    bandName: '',
    bandCode: '',
    isManager: false,
    avatarUrl: null,
    loading: true,
  });

  const fetchUserProfile = useCallback(async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setProfile((prev) => ({ ...prev, loading: false }));
        return;
      }

      const { data: userProfile, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      if (error) {
        console.warn('Fetch profile warning:', error.code, error.message);
        setProfile((prev) => ({ ...prev, loading: false }));
        return;
      }

      // กรณีผู้ใช้ใหม่เพิ่งเข้าสู่ระบบครั้งแรก (รอหน้าต่างตั้งค่าเริ่มต้น)
      if (!userProfile) {
        setProfile((prev) => ({
          ...prev,
          userId: user.id,
          userEmail: user.email || '',
          userName:
            (user.user_metadata as any)?.full_name ||
            (user.user_metadata as any)?.name ||
            'นักดนตรี',
          avatarUrl: (user.user_metadata as any)?.avatar_url || null,
          loading: false,
        }));
        return;
      }

      let effectiveBandId: string | null =
        userProfile.active_band_id || userProfile.band_id || null;

      let bandName = '';
      let bandCode = '-';
      let currentRole: 'Band Manager' | 'Band Member' =
        userProfile.role === 'Band Manager' || userProfile.role === 'manager'
          ? 'Band Manager'
          : 'Band Member';
      let rawInstrument: string | null = userProfile.instrument || null;

      if (effectiveBandId) {
        const [{ data: bandData }, { data: membership }] = await Promise.all([
          supabase
            .from('bands')
            .select('id, name, invite_code, created_by')
            .eq('id', effectiveBandId)
            .maybeSingle(),
          supabase
            .from('band_members')
            .select('role, instrument')
            .eq('band_id', effectiveBandId)
            .eq('user_id', user.id)
            .maybeSingle(),
        ]);

        const isLegacyCreator = Boolean(bandData && bandData.created_by === user.id);

        if (bandData && (membership || isLegacyCreator)) {
          bandName = bandData.name || '';
          bandCode = bandData.invite_code || '-';

          if (membership?.role) {
            currentRole =
              membership.role === 'manager' ? 'Band Manager' : 'Band Member';
          } else if (isLegacyCreator) {
            currentRole = 'Band Manager';
          }

          if (membership?.instrument) {
            rawInstrument = membership.instrument;
          }
        } else {
          // กรณีถูกลบออกจากวง หรือวงถูกยุบไปแล้ว ให้ค้นหาวงอื่นที่ยังสังกัดอยู่
          const { data: fallbackMembership } = await supabase
            .from('band_members')
            .select('band_id, role, instrument')
            .eq('user_id', user.id)
            .limit(1)
            .maybeSingle();

          if (fallbackMembership?.band_id) {
            const { data: fallbackBand } = await supabase
              .from('bands')
              .select('id, name, invite_code')
              .eq('id', fallbackMembership.band_id)
              .maybeSingle();

            effectiveBandId = fallbackBand ? fallbackMembership.band_id : null;
            bandName = fallbackBand?.name || '';
            bandCode = fallbackBand?.invite_code || '-';
            currentRole =
              fallbackMembership.role === 'manager'
                ? 'Band Manager'
                : 'Band Member';
            if (fallbackMembership.instrument) {
              rawInstrument = fallbackMembership.instrument;
            }
          } else {
            effectiveBandId = null;
            bandName = '';
            bandCode = '-';
            currentRole = 'Band Member';
          }

          // ปรับข้อมูลใน profiles ให้ตรงกับสถานะจริงล่าสุด
          await supabase
            .from('profiles')
            .update({
              band_id: effectiveBandId,
              active_band_id: effectiveBandId,
              role: currentRole,
            })
            .eq('id', user.id);
        }
      }

      setProfile({
        userId: user.id,
        role: currentRole,
        userName: userProfile.full_name || 'นักดนตรี',
        userEmail: user.email || '',
        instrument: normalizeInstrumentRole(rawInstrument),
        bandId: effectiveBandId,
        bandName,
        bandCode,
        isManager: currentRole === 'Band Manager',
        avatarUrl:
          userProfile.avatar_url ||
          (user.user_metadata as any)?.avatar_url ||
          null,
        loading: false,
      });
    } catch (err) {
      console.error('Error fetching user role:', err);
      setProfile((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const init = async () => {
      await fetchUserProfile();

      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !isMounted) return;

      channel = supabase
        .channel(`realtime:user_role:${user.id}:${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'band_members',
            filter: `user_id=eq.${user.id}`,
          },
          () => {
            if (isMounted) fetchUserProfile();
          }
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'profiles',
            filter: `id=eq.${user.id}`,
          },
          () => {
            if (isMounted) fetchUserProfile();
          }
        )
        .subscribe();
    };

    init();

    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [fetchUserProfile]);

  return profile;
}