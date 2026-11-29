'use client';
import { useState, useEffect } from 'react';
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

export function useUserRole() {
  const [profile, setProfile] = useState<UserProfileState>({
    userId: null,
    role: 'Band Member',
    userName: '',
    userEmail: '',
    instrument: 'กลองชุด (Drums)',
    bandId: null,
    bandName: '',
    bandCode: '',
    isManager: false,
    avatarUrl: null,
    loading: true,
  });

  useEffect(() => {
    async function fetchUserProfile() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          setProfile((prev) => ({ ...prev, loading: false }));
          return;
        }

      // เปลี่ยนจาก .select('id, full_name, role, instrument, band_id, active_band_id, avatar_url')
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

        // กรณีผู้ใช้ใหม่เพิ่งล็อกอินครั้งแรก (รอ OnboardingModal) ไม่ต้องขึ้น Error
        if (!userProfile) {
          setProfile((prev) => ({
            ...prev,
            userId: user.id,
            userEmail: user.email || '',
            userName:
              (user.user_metadata as any)?.full_name ||
              (user.user_metadata as any)?.name ||
              'Musician',
            avatarUrl: (user.user_metadata as any)?.avatar_url || null,
            loading: false,
          }));
          return;
        }

        // 2. ใช้ active_band_id เป็นหลัก ถ้าไม่มีให้ใช้ band_id เดิม
        const effectiveBandId: string | null =
          userProfile.active_band_id || userProfile.band_id || null;

        let bandName = '';
        let bandCode = '-';
        let currentRole: 'Band Manager' | 'Band Member' =
          userProfile.role === 'Band Manager' ? 'Band Manager' : 'Band Member';

        if (effectiveBandId) {
          const [{ data: bandData }, { data: membership }] = await Promise.all([
            supabase
              .from('bands')
              .select('id, name, invite_code')
              .eq('id', effectiveBandId)
              .maybeSingle(),
            supabase
              .from('band_members')
              .select('role')
              .eq('band_id', effectiveBandId)
              .eq('user_id', user.id)
              .maybeSingle(),
          ]);

          if (bandData) {
            bandName = bandData.name || '';
            bandCode = bandData.invite_code || '-';
          }

          if (membership?.role) {
            currentRole = membership.role === 'manager' ? 'Band Manager' : 'Band Member';
          }
        }

        setProfile({
          userId: user.id,
          role: currentRole,
          userName: userProfile.full_name || 'Musician',
          userEmail: user.email || '',
          instrument: userProfile.instrument || 'กลองชุด (Drums)',
          bandId: effectiveBandId,
          bandName,
          bandCode,
          isManager: currentRole === 'Band Manager',
          avatarUrl:
            userProfile.avatar_url || (user.user_metadata as any)?.avatar_url || null,
          loading: false,
        });
      } catch (err) {
        console.error('Error fetching user role:', err);
        setProfile((prev) => ({ ...prev, loading: false }));
      }
    }

    fetchUserProfile();
  }, []);

  return profile;
}