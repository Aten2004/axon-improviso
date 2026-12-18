'use client';

import React, { useState, useEffect, useRef } from 'react';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
import KeySelector from '@/components/KeySelector';
import AxonLoader from '@/components/AxonLoader';
import { normalizeKeyId } from '@/lib/musicKeys';
import { triggerSongSeparation } from '@/lib/api';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Search,
  Music,
  Play,
  Pause,
  Trash2,
  X,
  Lock,
  Crown,
  Loader2,
  UploadCloud,
  Volume2,
  VolumeX,
  FileAudio,
  Headphones,
  Sparkles,
  Pencil,
  AlertTriangle,
  CheckCircle2,
  Sliders,
} from 'lucide-react';
import { useUserRole } from '@/lib/useUserRole';
import { supabase } from '@/lib/supabaseClient';
import { uploadMediaFile, deleteMediaFiles } from '@/lib/mediaStorage';
import { trackEvent } from '@/lib/analytics';

interface SeparatedTracks {
  '1_original'?: string;
  '2_harmonic'?: string;
  '3_percussive'?: string;
  '4_kick_low'?: string;
  '5_hihat_high'?: string;
  '6_vocal_mid'?: string;
  '6_vocal_center'?: string;
  '7_backing_side'?: string;
  [key: string]: string | undefined;
}

interface Song {
  id: string;
  band_id: string | null;
  title: string;
  artist: string;
  bpm: number;
  key_signature: string;
  duration: string;
  reference_audio_url?: string | null;
  original_filename?: string | null;
  reference_status?: string;
  separated_tracks?: SeparatedTracks | null;
  stems?: SeparatedTracks | null;
  created_at: string;
}

const STEM_META: { key: keyof SeparatedTracks; label: string; desc: string; color: string }[] = [
  { key: '1_original', label: '1. ต้นฉบับรวม', desc: 'เสียงรวมทั้งหมดของเพลง', color: 'text-slate-200' },
  { key: '2_harmonic', label: '2. คอร์ดและทำนอง', desc: 'กีตาร์ คีย์บอร์ด เบส เสียงประสาน', color: 'text-emerald-400' },
  { key: '3_percussive', label: '3. กลองและจังหวะรวม', desc: 'เสียงเครื่องกระทบและกลองชุดทั้งหมด', color: 'text-amber-400' },
  { key: '4_kick_low', label: '4. กระเดื่องและย่านความถี่ต่ำ', desc: 'เฉพาะเสียงกระเดื่องและเบสต่ำ (ต่ำกว่า 150 เฮิรตซ์)', color: 'text-orange-400' },
  { key: '5_hihat_high', label: '5. ไฮแฮทและฉาบย่านสูง', desc: 'เฉพาะเสียงฉาบและไฮแฮทย่านสูง (สูงกว่า 3 กิโลเฮิรตซ์)', color: 'text-cyan-400' },
  { key: '6_vocal_mid', label: '6. เสียงร้องและย่านกลาง', desc: 'สัญญาณเสียงตรงกลาง', color: 'text-rose-400' },
  { key: '7_backing_side', label: '7. ดนตรีประกอบด้านข้าง', desc: 'สัญญาณเสียงซ้ายและขวา', color: 'text-purple-400' },
];

const formatSecToMMSS = (sec: number) => {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const formatKeyThai = (rawKey: string) => {
  const norm = normalizeKeyId(rawKey);
  return norm.replace(' Major', ' เมเจอร์').replace(' Minor', ' ไมเนอร์');
};

// กู้คืนลิงก์แทร็ก 7 ไฟล์จาก Storage อัตโนมัติสำหรับเพลงที่สถานะ separated แล้วแต่คอลัมน์ใน DB ยังว่าง
const resolveSongTracks = (song: Song): SeparatedTracks | null => {
  const existing = song.separated_tracks || song.stems;
  if (existing && Object.keys(existing).length > 0) {
    return existing;
  }

  if (song.reference_status === 'separated' && song.reference_audio_url) {
    let safeName = (song.title || '')
      .replace(/[^a-zA-Z0-9_\-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!safeName) safeName = 'song';

    const songSlug = `${safeName.slice(0, 28)}_${song.id.slice(0, 8)}`;
    const bandFolder = song.band_id || 'common';
    const stemKeys = [
      '1_original',
      '2_harmonic',
      '3_percussive',
      '4_kick_low',
      '5_hihat_high',
      '6_vocal_mid',
      '7_backing_side',
    ];

    const reconstructed: SeparatedTracks = {};
    for (const key of stemKeys) {
      const storagePath = `separated/${bandFolder}/${songSlug}/${songSlug}_${key}.wav`;
      const { data } = supabase.storage.from('song-references').getPublicUrl(storagePath);
      if (data?.publicUrl) {
        reconstructed[key] = data.publicUrl;
      }
    }
    return Object.keys(reconstructed).length > 0 ? reconstructed : null;
  }

  return null;
};

const MAX_SONG_FILE_MB = 50;
const MAX_SONG_FILE_BYTES = MAX_SONG_FILE_MB * 1024 * 1024;

export default function SongsPage() {
  const router = useRouter();
  const { isManager, bandId, bandName, loading: roleLoading } = useUserRole();

  const [songs, setSongs] = useState<Song[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');

  // ฟอร์มเพิ่มเพลงใหม่
  const [newTitle, setNewTitle] = useState('');
  const [newArtist, setNewArtist] = useState('');
  const [newBpm, setNewBpm] = useState<string>('');
  const [newKey, setNewKey] = useState('C Major');
  const [newDuration, setNewDuration] = useState('00:00');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  // ฟอร์มแก้ไขข้อมูลเพลงเดิม
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingSongId, setEditingSongId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editBpm, setEditBpm] = useState<string>('');
  const [editKey, setEditKey] = useState('C Major');
  const [updating, setUpdating] = useState(false);

  // สถานะการลบเพลง
  const [deletingSong, setDeletingSong] = useState<Song | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // สถานะแจ้งเตือนในระบบ
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // พรีวิวเสียงต้นฉบับแบบเร็ว
  const [playingSongId, setPlayingSongId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // หน้าต่างเครื่องเล่นแยก 7 แทร็ก
  const [stemModalSong, setStemModalSong] = useState<Song | null>(null);
  const [stemPlaying, setStemPlaying] = useState(false);
  const [stemCurrentTime, setStemCurrentTime] = useState(0);
  const [stemDuration, setStemDuration] = useState(0);
  const [activeStems, setActiveStems] = useState<Record<string, boolean>>({ '1_original': true });
  const stemAudioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  // ตัวอย่างเสียงเครื่องให้จังหวะ
  const [isPlayingBpmPreview, setIsPlayingBpmPreview] = useState(false);
  const bpmPreviewTimersRef = useRef<NodeJS.Timeout[]>([]);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message });
    setTimeout(() => {
      setToast(null);
    }, 3000);
  };

  const roleTheme = isManager
    ? {
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        accentText: 'text-rose-400',
        badge: 'bg-rose-950/80 border-rose-800 text-rose-300',
        borderFocus: 'focus:border-rose-500',
        cardIcon: 'text-rose-400',
        audioPlaying: 'bg-rose-950/80 border-rose-600 text-rose-300',
        hpssBtn: 'bg-rose-950/60 hover:bg-rose-900/80 border-rose-800 text-rose-300',
        spinner: 'text-rose-500',
      }
    : {
        primaryBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        accentText: 'text-sky-400',
        badge: 'bg-sky-950/80 border-sky-800 text-sky-300',
        borderFocus: 'focus:border-sky-500',
        cardIcon: 'text-sky-400',
        audioPlaying: 'bg-sky-950/80 border-sky-600 text-sky-300',
        hpssBtn: 'bg-sky-950/60 hover:bg-sky-900/80 border-sky-800 text-sky-300',
        spinner: 'text-sky-400',
      };

  useEffect(() => {
    return () => {
      bpmPreviewTimersRef.current.forEach(clearTimeout);
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      Object.values(stemAudioRefs.current).forEach((el) => {
        if (el) el.pause();
      });
    };
  }, []);

  const fetchSongs = async () => {
    setLoading(true);
    try {
      let query = supabase.from('songs').select('*').order('created_at', { ascending: false });

      if (bandId) {
        query = query.eq('band_id', bandId);
      } else {
        query = query.is('band_id', null);
      }

      const { data, error } = await query;
      if (error) throw error;
      setSongs(data || []);
    } catch (err: any) {
      console.error('Fetch songs error:', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!roleLoading) {
      fetchSongs();
    }
  }, [bandId, roleLoading]);

  // อัปเดตอัตโนมัติระหว่างรอระบบแยกเสียง 7 แทร็ก
  useEffect(() => {
    const hasPending = songs.some(
      (s) =>
        s.reference_status === 'pending_separation' ||
        s.reference_status === 'processing'
    );
    let timer: NodeJS.Timeout;
    if (hasPending) {
      timer = setInterval(() => {
        fetchSongs();
      }, 3000);
    }
    return () => clearInterval(timer);
  }, [songs]);

  const handleTriggerSeparation = async (songId: string) => {
    try {
      const { error } = await supabase
        .from('songs')
        .update({ reference_status: 'pending_separation' })
        .eq('id', songId);

      if (error) throw error;

      setSongs((prev) =>
        prev.map((s) =>
          s.id === songId ? { ...s, reference_status: 'pending_separation' } : s
        )
      );
      triggerSongSeparation(songId);
      showToast('ส่งคำสั่งแยกเสียง 7 แทร็กเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ไม่สามารถส่งคำสั่งแยกเสียงได้: ${err.message}`, 'error');
    }
  };

  const playBpmPreview = async (targetBpm?: number) => {
    bpmPreviewTimersRef.current.forEach(clearTimeout);
    bpmPreviewTimersRef.current = [];

    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;

    const audioCtx = new AudioContextClass();
    if (audioCtx.state === 'suspended') {
      try {
        await audioCtx.resume();
      } catch (e) {
        console.error('AudioContext resume error:', e);
      }
    }

    const safeBpm = targetBpm && targetBpm > 0 ? targetBpm : 120;
    const intervalMs = (60 / safeBpm) * 1000;
    const totalClicks = 4;

    setIsPlayingBpmPreview(true);

    for (let i = 0; i < totalClicks; i++) {
      const timer = setTimeout(() => {
        try {
          if (audioCtx.state === 'running') {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);

            osc.frequency.setValueAtTime(i === 0 ? 1000 : 800, audioCtx.currentTime);
            gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.05);

            osc.start();
            osc.stop(audioCtx.currentTime + 0.06);
          }
        } catch (err) {
          console.error('Web Audio error:', err);
        }

        if (i === totalClicks - 1) {
          setTimeout(() => {
            setIsPlayingBpmPreview(false);
            audioCtx.close().catch(() => {});
          }, 200);
        }
      }, i * intervalMs);

      bpmPreviewTimersRef.current.push(timer);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setFileError(null);

    if (file && file.size > MAX_SONG_FILE_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      const msg = `ไฟล์ "${file.name}" มีขนาด ${sizeMb} MB เกินขีดจำกัด ${MAX_SONG_FILE_MB} MB กรุณาตัดไฟล์ให้สั้นลงหรือแปลงเป็น .mp3`;
      setFileError(msg);
      showToast(msg, 'error');
      setAudioFile(null);
      setNewDuration('00:00');
      e.target.value = '';
      return;
    }

    setAudioFile(file);

    if (file) {
      const tempAudioUrl = URL.createObjectURL(file);
      const tempAudio = new Audio(tempAudioUrl);

      tempAudio.onloadedmetadata = () => {
        const totalSeconds = Math.round(tempAudio.duration);
        if (!isNaN(totalSeconds) && totalSeconds > 0) {
          const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
          const ss = String(totalSeconds % 60).padStart(2, '0');
          setNewDuration(`${mm}:${ss}`);
        }
        URL.revokeObjectURL(tempAudioUrl);
      };

      tempAudio.onerror = () => {
        URL.revokeObjectURL(tempAudioUrl);
      };
    } else {
      setNewDuration('00:00');
    }
  };

  const handleAddSong = async (e: React.FormEvent) => {
    e.preventDefault();

    const parsedBpm = parseInt(newBpm, 10);
    if (isNaN(parsedBpm) || parsedBpm < 1) {
      showToast('กรุณากรอกค่าความเร็วเพลงเป้าหมายให้ถูกต้อง', 'error');
      return;
    }

    setSubmitting(true);
    setUploadStatusText('กำลังเตรียมข้อมูลเพลง...');

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('กรุณาเข้าสู่ระบบก่อนเพิ่มเพลง');
      }

      let finalTitle = newTitle.trim();
      if (!finalTitle) {
        if (audioFile && audioFile.name) {
          finalTitle = audioFile.name.replace(/\.[^/.]+$/, '');
        } else {
          const now = new Date();
          const dateStr = now.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit' });
          const timeStr = now.toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          finalTitle = `เพลงที่ ${songs.length + 1} (${dateStr} ${timeStr})`;
        }
      }

      let uploadedAudioUrl: string | null = null;
      let originalName: string | null = null;

      if (audioFile) {
        if (audioFile.size > MAX_SONG_FILE_BYTES) {
          throw new Error(`ขนาดไฟล์เกิน ${MAX_SONG_FILE_MB} เมกะไบต์ กรุณาตัดไฟล์ให้สั้นลง`);
        }

        setUploadStatusText('กำลังอัปโหลดเพลงต้นฉบับเข้าคลังอ้างอิง...');
        const fileExt = audioFile.name.split('.').pop() || 'mp3';
        const filePath = `references/${bandId || 'common'}/${Date.now()}_song.${fileExt}`;

        uploadedAudioUrl = await uploadMediaFile({
          bucket: 'song-references',
          path: filePath,
          file: audioFile,
          contentType: audioFile.type || 'audio/mpeg',
        });
        originalName = audioFile.name;
      }

      setUploadStatusText('กำลังบันทึกข้อมูลเพลงและสั่งแยกเสียง 7 แทร็ก...');

      const normalizedKey = normalizeKeyId(newKey);
      const keyRootOnly = normalizedKey.split(' ')[0];

      const { data: insertedSong, error: insertError } = await supabase
        .from('songs')
        .insert({
          band_id: bandId || null,
          title: finalTitle,
          artist: newArtist.trim() || 'ไม่ระบุศิลปิน',
          bpm: parsedBpm,
          key_root: keyRootOnly,
          key_signature: normalizedKey,
          duration: newDuration || '04:00',
          reference_audio_url: uploadedAudioUrl,
          original_filename: originalName,
          created_by: user.id,
          reference_status: uploadedAudioUrl ? 'pending_separation' : 'no_audio',
        })
        .select('id')
        .single();

      if (insertError) throw new Error(`[ข้อผิดพลาดฐานข้อมูล] ${insertError.message}`);

      if (uploadedAudioUrl && insertedSong?.id) {
        triggerSongSeparation(insertedSong.id);
      }

      trackEvent('upload_song', {
        bandId,
        metadata: { has_audio: Boolean(uploadedAudioUrl) },
      });

      setNewTitle('');
      setNewArtist('');
      setNewBpm('');
      setNewKey('C Major');
      setNewDuration('00:00');
      setAudioFile(null);
      setFileError(null);
      setIsAddModalOpen(false);
      showToast(
        uploadedAudioUrl
          ? 'บันทึกเพลงสำเร็จ กำลังแยกเสียง 7 แทร็กอัตโนมัติ...'
          : 'บันทึกเพลงใหม่เข้าคลังเรียบร้อยแล้ว',
        'success'
      );
      fetchSongs();
    } catch (err: any) {
      showToast(`บันทึกเพลงไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setSubmitting(false);
      setUploadStatusText('');
    }
  };

  const openEditModal = (song: Song) => {
    setEditingSongId(song.id);
    setEditTitle(song.title);
    setEditArtist(song.artist);
    setEditBpm(String(song.bpm || ''));
    setEditKey(normalizeKeyId(song.key_signature));
    setIsEditModalOpen(true);
  };

  const handleUpdateSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSongId || !editTitle.trim()) return;

    const parsedBpm = parseInt(editBpm, 10);
    if (isNaN(parsedBpm) || parsedBpm < 1) {
      showToast('กรุณากรอกค่าความเร็วเพลงให้ถูกต้อง', 'error');
      return;
    }

    setUpdating(true);
    try {
      const normalizedKey = normalizeKeyId(editKey);
      const keyRootOnly = normalizedKey.split(' ')[0];

      const { error } = await supabase
        .from('songs')
        .update({
          title: editTitle.trim(),
          artist: editArtist.trim() || 'ไม่ระบุศิลปิน',
          bpm: parsedBpm,
          key_root: keyRootOnly,
          key_signature: normalizedKey,
        })
        .eq('id', editingSongId);

      if (error) throw error;

      setSongs((prev) =>
        prev.map((s) =>
          s.id === editingSongId
            ? {
                ...s,
                title: editTitle.trim(),
                artist: editArtist.trim() || 'ไม่ระบุศิลปิน',
                bpm: parsedBpm,
                key_signature: normalizedKey,
              }
            : s
        )
      );

      setIsEditModalOpen(false);
      setEditingSongId(null);
      showToast('อัปเดตข้อมูลเพลงเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ไม่สามารถแก้ไขข้อมูลเพลงได้: ${err.message}`, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const togglePlayAudio = (song: Song) => {
    if (!song.reference_audio_url) {
      showToast('เพลงนี้ยังไม่มีไฟล์เสียงต้นฉบับที่อัปโหลดไว้', 'error');
      return;
    }

    if (playingSongId === song.id) {
      if (previewAudioRef.current) previewAudioRef.current.pause();
      setPlayingSongId(null);
    } else {
      if (previewAudioRef.current) {
        previewAudioRef.current.src = song.reference_audio_url;
        previewAudioRef.current.play().catch(() => {});
      }
      setPlayingSongId(song.id);
    }
  };

  // --- ควบคุมหน้าต่างฟังแยก 7 แทร็ก ---
  const openStemModal = (song: Song) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      setPlayingSongId(null);
    }
    stemAudioRefs.current = {};
    setStemPlaying(false);
    setStemCurrentTime(0);
    setStemDuration(0);
    setActiveStems({ '1_original': true });
    setStemModalSong(song);
    trackEvent('open_stem_player', {
      bandId: song.band_id,
      metadata: { song_id: song.id },
    });
  };

  const closeStemModal = () => {
    Object.values(stemAudioRefs.current).forEach((el) => {
      if (el) {
        el.pause();
        el.currentTime = 0;
      }
    });
    setStemPlaying(false);
    setStemModalSong(null);
  };

  useEffect(() => {
    if (!stemModalSong) return;
    Object.entries(stemAudioRefs.current).forEach(([key, audioEl]) => {
      if (audioEl) {
        audioEl.muted = !activeStems[key];
      }
    });
  }, [activeStems, stemModalSong]);

  const toggleStemPlayback = async () => {
    const audioList = Object.values(stemAudioRefs.current).filter(Boolean) as HTMLAudioElement[];
    if (audioList.length === 0) return;

    if (stemPlaying) {
      audioList.forEach((el) => el.pause());
      setStemPlaying(false);
    } else {
      const targetTime = stemCurrentTime;
      audioList.forEach((el) => {
        if (Math.abs(el.currentTime - targetTime) > 0.15) {
          el.currentTime = targetTime;
        }
      });
      await Promise.all(audioList.map((el) => el.play().catch(() => {})));
      setStemPlaying(true);
    }
  };

  const handleStemSeek = (newTime: number) => {
    setStemCurrentTime(newTime);
    Object.values(stemAudioRefs.current).forEach((el) => {
      if (el) el.currentTime = newTime;
    });
  };

  const toggleSingleStem = (stemKey: string) => {
    setActiveStems((prev) => ({
      ...prev,
      [stemKey]: !prev[stemKey],
    }));
  };

  const soloStem = (stemKey: string) => {
    setActiveStems({ [stemKey]: true });
  };

  // ดำเนินการลบเพลง + ลบไฟล์จากพื้นที่จัดเก็บ + แจ้งเตือนสมาชิกในวง
  const handleConfirmDelete = async () => {
    if (!deletingSong) return;
    setIsDeleting(true);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      try {
        const stemMap = deletingSong.stems || deletingSong.separated_tracks;
        const allUrls: Array<string | null | undefined> = [
          deletingSong.reference_audio_url,
          ...(stemMap ? Object.values(stemMap) : []),
        ];

        await deleteMediaFiles({
          supabaseBucket: 'song-references',
          urls: allUrls,
          extraS3Keys: [`song-references/feature-cache/${deletingSong.id}.npz`],
          extraSupabasePaths: [`feature-cache/${deletingSong.id}.npz`],
        });

        let safeTitle = (deletingSong.title || 'song')
          .replace(/[^a-zA-Z0-9_\-]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_+|_+$/g, '');
        if (!safeTitle) safeTitle = 'song';
        const folderName = `${safeTitle.slice(0, 28)}_${deletingSong.id.slice(0, 8)}`;
        const folderPrefix = `separated/${deletingSong.band_id || 'common'}/${folderName}`;

        const { data: fileList } = await supabase.storage
          .from('song-references')
          .list(folderPrefix);

        if (fileList && fileList.length > 0) {
          const filesToRemove = fileList.map((file) => `${folderPrefix}/${file.name}`);
          await supabase.storage.from('song-references').remove(filesToRemove);
        }
      } catch (sepErr) {
        console.warn('ลบโฟลเดอร์แทร็กแยกไม่สำเร็จ:', sepErr);
      }

      const { error } = await supabase.from('songs').delete().eq('id', deletingSong.id);
      if (error) throw error;

      if (isManager && bandId && user) {
        const { data: bmRows } = await supabase
          .from('band_members')
          .select('user_id')
          .eq('band_id', bandId);

        const recipientIds = new Set<string>(
          (bmRows || []).map((r: any) => r.user_id).filter((id: string) => id !== user.id)
        );

        if (recipientIds.size === 0) {
          const { data: legacyMembers } = await supabase
            .from('profiles')
            .select('id')
            .eq('band_id', bandId);
          (legacyMembers || []).forEach((m: any) => {
            if (m.id !== user.id) recipientIds.add(m.id);
          });
        }

        if (recipientIds.size > 0) {
          const notifRows = Array.from(recipientIds).map((uid) => ({
            band_id: bandId,
            recipient_user_id: uid,
            target_role: 'all',
            type: 'song_deleted',
            title: 'มีการลบเพลงออกจากคลัง',
            message: `ผู้จัดการวงได้ลบเพลง "${deletingSong.title}" ออกจากคลังเพลงของวง "${bandName || ''}" แล้ว`,
          }));
          await supabase.from('notifications').insert(notifRows);
        }
      }

      setSongs((prev) => prev.filter((s) => s.id !== deletingSong.id));
      if (playingSongId === deletingSong.id && previewAudioRef.current) {
        previewAudioRef.current.pause();
        setPlayingSongId(null);
      }

      setDeletingSong(null);
      showToast('ลบเพลงและไฟล์เสียงออกจากระบบเรียบร้อยแล้ว', 'success');
    } catch (err: any) {
      showToast(`ลบเพลงไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredSongs = songs.filter(
    (s) =>
      s.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.artist.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const modalTracks = stemModalSong ? resolveSongTracks(stemModalSong) : null;

  return (
    <div className="min-h-screen w-full bg-[#080d1a] text-white flex flex-col pb-24 md:pb-10">
      <TopHeader />

      <audio
        ref={previewAudioRef}
        onEnded={() => setPlayingSongId(null)}
        className="hidden"
      />

      {/* แจ้งเตือนมุมขวาบน */}
      {toast && (
        <div
          className="fixed top-5 right-5 z-[70] flex items-center space-x-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md text-xs font-semibold max-w-md"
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
          <button
            onClick={() => setToast(null)}
            className="ml-2 text-slate-400 hover:text-white p-0.5 rounded-lg transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {/* แถบหัวข้อ */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">คลังเพลงของวง</h1>
              {isManager ? (
                <span className="text-[10px] bg-rose-950 border border-rose-800 text-rose-300 px-2 py-0.5 rounded-md font-semibold flex items-center gap-1">
                  <Crown className="w-3 h-3 text-rose-400" />
                  <span>จัดการคลังเพลงของวง</span>
                </span>
              ) : (
                <span className="text-xs text-slate-400 font-mono">
                  ({bandName || 'คลังส่วนตัว'})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {isManager
                ? 'ผู้จัดการวง: กำหนดเพลงต้นฉบับ คีย์เพลง ความเร็วเพลง และอัปโหลดไฟล์เสียง ระบบจะแยกเสียง 7 แทร็กให้อัตโนมัติ'
                : 'สมาชิก: กดฟังแยกเครื่องดนตรี หรือเลือกเพลงเพื่อเข้าห้องซ้อมและเปรียบเทียบจังหวะ'}
            </p>
          </div>

          {isManager ? (
            <button
              data-tour="songs-add" 
              onClick={() => {
                setNewBpm('');
                setNewKey('C Major');
                setAudioFile(null);
                setNewDuration('00:00');
                setFileError(null);
                setIsAddModalOpen(true);
              }}
              className={`flex items-center justify-center space-x-1.5 px-4 py-2 ${roleTheme.primaryBtn} rounded-xl text-xs font-semibold transition w-fit`}
            >
              <Plus className="w-4 h-4" />
              <span>เพิ่มเพลงต้นฉบับเข้าคลัง</span>
            </button>
          ) : (
            <div
              data-tour="songs-add" 
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-400 w-fit"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>จัดการคลังได้เฉพาะผู้จัดการวง</span>
            </div>
          )}
        </div>

        {/* ช่องค้นหาเพลง */}
        <div className="mt-4 relative">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="ค้นหาชื่อเพลง หรือศิลปิน..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full bg-[#0f1422] border border-slate-800 rounded-xl pl-9 pr-4 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none ${roleTheme.borderFocus} transition`}
          />
        </div>

        {/* รายการเพลง */}
        {loading ? (
          <div className="py-12 flex justify-center">
            <AxonLoader
              size="md"
              accent={isManager ? 'rose' : 'sky'}
              label="กำลังดึงข้อมูลคลังเพลง..."
            />
          </div>
        ) : filteredSongs.length === 0 ? (
          <div 
          data-tour="songs-list"
          className="mt-8 p-10 bg-[#0f1422] border border-dashed border-slate-800 rounded-2xl text-center flex flex-col items-center">
            <Music className="w-10 h-10 text-slate-600 mb-2" />
            <h3 className="text-sm font-semibold text-slate-300">ยังไม่มีเพลงในคลัง</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {isManager
                ? 'กดปุ่ม "เพิ่มเพลงต้นฉบับเข้าคลัง" เพื่ออัปโหลดไฟล์เสียงอ้างอิงและระบุความเร็วเพลง'
                : 'ผู้จัดการวงยังไม่ได้เพิ่มเพลงลงในคลังเพลง'}
            </p>
          </div>
        ) : (
          <div 
          data-tour="songs-list"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 mt-5">
            {filteredSongs.map((song) => {
              const tracksObj = resolveSongTracks(song);
              const hasSeparatedTracks =
                song.reference_status === 'separated' &&
                tracksObj &&
                Object.keys(tracksObj).length > 0;

              return (
                <div
                  key={song.id}
                  className="bg-[#0f1422] border border-slate-800 hover:border-slate-700 rounded-2xl p-4.5 flex flex-col justify-between transition"
                >
                  <div>
                    <div className="flex justify-between items-start">
                      <div className="flex items-center space-x-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700/80 flex items-center justify-center ${roleTheme.cardIcon} shrink-0`}
                        >
                          <Music className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-slate-100 truncate">
                            {song.title}
                          </h3>
                          <p className="text-xs text-slate-400 truncate">{song.artist}</p>
                        </div>
                      </div>

                      <div className="flex items-center space-x-1">
                        {song.reference_audio_url && (
                          <button
                            onClick={() => togglePlayAudio(song)}
                            className={`p-1.5 rounded-lg border text-xs transition ${
                              playingSongId === song.id
                                ? roleTheme.audioPlaying
                                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                            title={playingSongId === song.id ? 'หยุดเล่น' : 'ฟังเพลงต้นฉบับ'}
                          >
                            {playingSongId === song.id ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}

                        {isManager && (
                          <>
                            <button
                              onClick={() => openEditModal(song)}
                              className="text-slate-500 hover:text-amber-400 p-1.5 rounded-lg hover:bg-slate-800 transition"
                              title="แก้ไขข้อมูลเพลง (คีย์, ความเร็วเพลง, ชื่อเพลง)"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setDeletingSong(song)}
                              className="text-slate-500 hover:text-rose-400 p-1.5 rounded-lg hover:bg-slate-800 transition"
                              title="ลบเพลง"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 mt-3.5 pt-3 border-t border-slate-800/80 text-center">
                      <div className="bg-slate-900/90 rounded-lg p-1.5">
                        <span className="text-[10px] text-slate-400 block">ความเร็วเป้าหมาย</span>
                        <span className="text-xs font-bold text-white font-mono">
                          {song.bpm} <span className="text-[9px] font-sans text-slate-400">จังหวะ/นาที</span>
                        </span>
                      </div>
                      <div className="bg-slate-900/90 rounded-lg p-1.5">
                        <span className="text-[10px] text-slate-400 block">คีย์เพลง</span>
                        <span className="text-xs font-bold text-emerald-400">
                          {formatKeyThai(song.key_signature)}
                        </span>
                      </div>
                      <div className="bg-slate-900/90 rounded-lg p-1.5">
                        <span className="text-[10px] text-slate-400 block">ความยาว</span>
                        <span className="text-xs font-bold text-slate-300 font-mono">
                          {song.duration}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-800/60 flex items-center justify-between text-[11px] gap-2">
                      <div className="flex items-center text-slate-400 truncate max-w-[140px]">
                        <FileAudio className="w-3 h-3 mr-1 text-slate-500 shrink-0" />
                        <span className="truncate">
                          {song.original_filename || 'ไม่มีไฟล์เสียงอ้างอิง'}
                        </span>
                      </div>

                      {song.reference_audio_url ? (
                        <div className="flex items-center space-x-1.5 shrink-0">
                          {song.reference_status === 'pending_separation' ||
                          song.reference_status === 'processing' ? (
                            <span className="text-[10px] px-2 py-0.5 bg-amber-950/80 text-amber-300 border border-amber-800 rounded font-medium flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                              <span>กำลังแยก 7 แทร็ก...</span>
                            </span>
                          ) : hasSeparatedTracks ? (
                            <button
                              type="button"
                              onClick={() => openStemModal(song)}
                              className="text-[10px] px-2.5 py-1 bg-purple-950/80 hover:bg-purple-900 text-purple-200 border border-purple-700 rounded-lg font-semibold flex items-center gap-1 transition"
                            >
                              <Sliders className="w-3 h-3 text-purple-300" />
                              <span>ฟังแยก 7 แทร็ก</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleTriggerSeparation(song.id)}
                              className={`px-2 py-0.5 rounded font-medium flex items-center gap-1 transition ${roleTheme.hpssBtn}`}
                              title="สั่งแยกเสียง 7 แทร็ก"
                            >
                              <Sparkles className={`w-2.5 h-2.5 ${roleTheme.accentText}`} />
                              <span>แยกเสียง 7 แทร็ก</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[9px] px-1.5 py-0.5 bg-slate-900 text-slate-500 border border-slate-800 rounded">
                          ไม่มีต้นฉบับ
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-800/60 flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-mono">
                      {new Date(song.created_at).toLocaleDateString('th-TH')}
                    </span>

                    <button
                      onClick={() =>
                        router.push(
                          `/practice?songId=${song.id}&song=${encodeURIComponent(
                            song.title
                          )}&bpm=${song.bpm}&key=${encodeURIComponent(
                            normalizeKeyId(song.key_signature)
                          )}`
                        )
                      }
                      className={`px-3.5 py-1.5 ${roleTheme.primaryBtn} rounded-lg text-xs font-medium flex items-center space-x-1.5 transition`}
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>เริ่มซ้อมเพลงนี้</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* หน้าต่างเครื่องเล่นแยก 7 แทร็ก */}
      {stemModalSong && modalTracks && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#0f1422] border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-start pb-3 border-b border-slate-800">
              <div>
                <div className="flex items-center space-x-2">
                  <Sliders className="w-4 h-4 text-purple-400" />
                  <h3 className="text-base font-bold text-white">{stemModalSong.title}</h3>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  ฟังแยกเครื่องดนตรีและย่านเสียง 7 แทร็ก (กดปุ่ม ฟังเดี่ยว เพื่อฟังเฉพาะแทร็กนั้น หรือเปิดผสมหลายแทร็กได้)
                </p>
              </div>
              <button
                onClick={closeStemModal}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* แถบควบคุมเล่น/หยุด และแถบเลื่อนเวลา */}
            <div className="bg-[#080d1a] border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center space-x-3">
                <button
                  type="button"
                  onClick={toggleStemPlayback}
                  className="w-10 h-10 rounded-full bg-purple-600 hover:bg-purple-500 text-white flex items-center justify-center shrink-0 transition"
                >
                  {stemPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>
                <div className="flex-1">
                  <input
                    type="range"
                    min={0}
                    max={stemDuration || 100}
                    step={0.1}
                    value={stemCurrentTime}
                    onChange={(e) => handleStemSeek(parseFloat(e.target.value))}
                    className="w-full accent-purple-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-0.5">
                    <span>{formatSecToMMSS(stemCurrentTime)}</span>
                    <span>{formatSecToMMSS(stemDuration)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* รายการทั้ง 7 แทร็ก */}
            <div className="space-y-2">
              {STEM_META.map((stem, idx) => {
                const url = modalTracks[stem.key];
                if (!url) return null;
                const isActive = Boolean(activeStems[stem.key]);

                return (
                  <div
                    key={stem.key}
                    className={`flex items-center justify-between p-3 rounded-xl border transition ${
                      isActive
                        ? 'bg-purple-950/30 border-purple-700/70'
                        : 'bg-slate-900/70 border-slate-800/80 opacity-70'
                    }`}
                  >
                    <audio
                      ref={(el) => {
                        stemAudioRefs.current[stem.key] = el;
                        if (el) el.muted = !isActive;
                      }}
                      src={url}
                      preload="auto"
                      onLoadedMetadata={(e) => {
                        if (idx === 0 || stemDuration === 0) {
                          setStemDuration(e.currentTarget.duration || 0);
                        }
                      }}
                      onTimeUpdate={(e) => {
                        if (idx === 0) {
                          setStemCurrentTime(e.currentTarget.currentTime);
                        }
                      }}
                      onEnded={() => {
                        if (idx === 0) {
                          setStemPlaying(false);
                          setStemCurrentTime(0);
                        }
                      }}
                      className="hidden"
                    />

                    <div className="min-w-0 pr-2">
                      <p className={`text-xs font-bold truncate ${stem.color}`}>{stem.label}</p>
                      <p className="text-[10px] text-slate-400 truncate">{stem.desc}</p>
                    </div>

                    <div className="flex items-center space-x-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => soloStem(String(stem.key))}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-purple-600 text-[10px] font-bold text-slate-200 hover:text-white transition"
                        title="ฟังเฉพาะแทร็กนี้แทร็กเดียว"
                      >
                        ฟังเดี่ยว
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSingleStem(String(stem.key))}
                        className={`p-1.5 rounded-lg border transition ${
                          isActive
                            ? 'bg-purple-600 border-purple-500 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-500 hover:text-slate-200'
                        }`}
                        title={isActive ? 'ปิดเสียงแทร็กนี้' : 'เปิดเสียงแทร็กนี้'}
                      >
                        {isActive ? (
                          <Volume2 className="w-3.5 h-3.5" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างยืนยันการลบเพลง */}
      {deletingSong && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0f1422] border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-rose-950/80 border border-rose-800 text-rose-400 flex items-center justify-center mx-auto shadow-inner">
              <Trash2 className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white tracking-tight">ยืนยันการลบเพลง</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                คุณต้องการลบเพลง{' '}
                <span className="text-rose-300 font-semibold">&quot;{deletingSong.title}&quot;</span>{' '}
                และไฟล์เสียงทั้งหมดออกจากคลังใช่หรือไม่?
              </p>
              <p className="text-[11px] text-slate-500">
                ระบบจะแจ้งเตือนสมาชิกในวงและลบไฟล์เสียงออกจากพื้นที่จัดเก็บทันที
              </p>
            </div>

            <div className="flex items-center space-x-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingSong(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 text-white text-xs font-semibold transition flex items-center justify-center space-x-1.5 shadow-sm"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังลบ...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>ยืนยันลบเพลง</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* หน้าต่างเพิ่มเพลงต้นฉบับเข้าคลัง */}
      {isAddModalOpen && isManager && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0f1422] border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-1.5">
                <Crown className="w-4 h-4 text-rose-400" />
                <span>กำหนดเพลงต้นฉบับของวง</span>
              </h3>
              <button
                onClick={() => {
                  bpmPreviewTimersRef.current.forEach(clearTimeout);
                  setIsPlayingBpmPreview(false);
                  setFileError(null);
                  setIsAddModalOpen(false);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSong} className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-400">ชื่อเพลง</label>
                  <span className="text-[10px] text-slate-500">เว้นว่างเพื่อรันชื่ออัตโนมัติ</span>
                </div>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="เช่น แสงสุดท้าย (หรือเว้นว่างเพื่อรันวัน-เวลา)"
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-rose-500"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">ศิลปิน</label>
                <input
                  type="text"
                  value={newArtist}
                  onChange={(e) => setNewArtist(e.target.value)}
                  placeholder="เช่น วงบอดี้สแลม"
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-rose-500"
                />
              </div>

              {/* ความเร็วเพลงเป้าหมาย */}
              <div className="bg-[#131826] border border-slate-800 rounded-xl p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs text-slate-300 font-medium">ความเร็วเพลงเป้าหมาย *</label>
                  <button
                    type="button"
                    onClick={() => playBpmPreview(parseInt(newBpm, 10) || 120)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded-md border transition flex items-center space-x-1 ${
                      isPlayingBpmPreview
                        ? 'bg-rose-600 border-rose-500 text-white animate-pulse'
                        : 'bg-slate-800 border-slate-700 text-rose-300 hover:bg-slate-700'
                    }`}
                    title="ฟังเสียงจังหวะ 4 เคาะ"
                  >
                    <Headphones className="w-3 h-3 text-rose-400" />
                    <span>{isPlayingBpmPreview ? 'เคาะ...' : 'ฟังจังหวะ'}</span>
                  </button>
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    type="number"
                    min={1}
                    required
                    value={newBpm}
                    onChange={(e) => setNewBpm(e.target.value)}
                    placeholder="กรอกความเร็วเพลง เช่น 120"
                    className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3 py-2 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-rose-500"
                  />
                  <span className="text-xs text-slate-400 shrink-0">จังหวะ/นาที</span>
                </div>
              </div>

              {/* ตัวเลือกคีย์เพลงแบบ Inline ครบ 24 คีย์ */}
              <div className="bg-[#131826] border border-slate-800 rounded-xl p-3">
                <KeySelector
                  label="คีย์เพลงอ้างอิง"
                  value={newKey}
                  onChange={(k) => setNewKey(k)}
                  layout="inline"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300 font-medium">
                    ไฟล์เสียงต้นฉบับ (รองรับไฟล์ .mp3, .wav, .m4a)
                  </label>
                  {newDuration !== '00:00' && (
                    <span className="text-[10px] text-emerald-400 font-mono bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-800">
                      ความยาวจริง: {newDuration} นาที
                    </span>
                  )}
                </div>
                <div
                  className={`border border-dashed rounded-xl p-3.5 text-center transition ${
                    fileError
                      ? 'border-rose-500/80 bg-rose-950/20'
                      : 'border-slate-700 bg-[#161b2a]'
                  }`}
                >
                  <input
                    type="file"
                    id="ref-audio-upload"
                    accept="audio/*,video/mp4"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <label htmlFor="ref-audio-upload" className="cursor-pointer block">
                    <UploadCloud
                      className={`w-7 h-7 mx-auto mb-1 ${
                        fileError ? 'text-rose-400' : 'text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-medium text-slate-200 block truncate">
                      {audioFile
                        ? `${audioFile.name} (${(audioFile.size / (1024 * 1024)).toFixed(1)} MB)`
                        : 'คลิกเพื่อเลือกไฟล์เพลงต้นฉบับ'}
                    </span>
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      อัปโหลดแล้วระบบจะแยกเสียง 7 แทร็กให้อัตโนมัติ (ขนาดไม่เกิน {MAX_SONG_FILE_MB} เมกะไบต์)
                    </span>
                  </label>
                </div>
                {fileError && (
                  <div className="mt-2 flex items-start gap-2 rounded-xl border border-rose-800/80 bg-rose-950/60 px-3 py-2 text-[11px] text-rose-300 leading-relaxed">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                    <span>{fileError}</span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-3 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 text-white font-semibold rounded-xl text-xs transition shadow-sm flex items-center justify-center space-x-1.5"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{uploadStatusText || 'กำลังบันทึก...'}</span>
                  </>
                ) : (
                  <span>บันทึกเพลงเข้าคลังวง</span>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* หน้าต่างแก้ไขข้อมูลเพลงเดิม */}
      {isEditModalOpen && isManager && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0f1422] border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-1.5">
                <Pencil className="w-4 h-4 text-amber-400" />
                <span>แก้ไขข้อมูลเพลง</span>
              </h3>
              <button
                onClick={() => {
                  bpmPreviewTimersRef.current.forEach(clearTimeout);
                  setIsPlayingBpmPreview(false);
                  setIsEditModalOpen(false);
                  setEditingSongId(null);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateSong} className="space-y-3.5">
              <div>
                <label className="text-xs text-slate-400 block mb-1">ชื่อเพลง *</label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">ศิลปิน</label>
                <input
                  type="text"
                  value={editArtist}
                  onChange={(e) => setEditArtist(e.target.value)}
                  className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="bg-[#131826] border border-slate-800 rounded-xl p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs text-slate-300 font-medium">ความเร็วเพลงเป้าหมาย *</label>
                  <button
                    type="button"
                    onClick={() => playBpmPreview(parseInt(editBpm, 10) || 120)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded-md border transition flex items-center space-x-1 ${
                      isPlayingBpmPreview
                        ? 'bg-amber-600 border-amber-500 text-white animate-pulse'
                        : 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                    }`}
                    title="ฟังเสียงจังหวะ 4 เคาะ"
                  >
                    <Headphones className="w-3 h-3 text-amber-400" />
                    <span>{isPlayingBpmPreview ? 'เคาะ...' : 'ฟังจังหวะ'}</span>
                  </button>
                </div>

                <div className="flex items-center space-x-2">
                  <input
                    type="number"
                    min={1}
                    required
                    value={editBpm}
                    onChange={(e) => setEditBpm(e.target.value)}
                    className="w-full bg-[#161b2a] border border-slate-700/80 rounded-xl px-3 py-2 text-xs sm:text-sm text-white font-mono focus:outline-none focus:border-amber-500"
                  />
                  <span className="text-xs text-slate-400 shrink-0">จังหวะ/นาที</span>
                </div>
              </div>

              <div className="bg-[#131826] border border-slate-800 rounded-xl p-3">
                <KeySelector
                  label="คีย์เพลงอ้างอิง"
                  value={editKey}
                  onChange={(k) => setEditKey(k)}
                  layout="inline"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={updating}
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-500 disabled:bg-slate-800 text-white font-semibold rounded-xl text-xs transition shadow-sm flex items-center justify-center space-x-1.5"
                >
                  {updating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>กำลังอัปเดตข้อมูล...</span>
                    </>
                  ) : (
                    <span>บันทึกการแก้ไข</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  );
}