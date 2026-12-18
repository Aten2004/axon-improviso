'use client';

import React, { useState, useRef, useEffect, useCallback, Suspense } from 'react';
import TopHeader from '@/components/TopHeader';
import BottomNav from '@/components/BottomNav';
// import OnboardingModal from '@/components/OnboardingModal';
import KeySelector from '@/components/KeySelector';
import AxonLoader from '@/components/AxonLoader';
import { normalizeKeyId } from '@/lib/musicKeys';
import { triggerSessionAnalysis } from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Edit2,
  UploadCloud,
  Square,
  Loader2,
  Crown,
  Users,
  User,
  RotateCcw,
  CheckCircle2,
  Film,
  Headphones,
  AlertCircle,
  AlertTriangle,
  Disc3,
  SwitchCamera,
  CameraOff,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { useUserRole } from '@/lib/useUserRole';
import { uploadMediaFile } from '@/lib/mediaStorage';
import { trackEvent } from '@/lib/analytics';

const MAX_PRACTICE_FILE_MB = 50;
const MAX_PRACTICE_FILE_BYTES = MAX_PRACTICE_FILE_MB * 1024 * 1024;

const MODE_OPTIONS: { key: 'audio' | 'video' | 'upload'; label: string }[] = [
  { key: 'audio', label: 'บันทึกเสียง' },
  { key: 'video', label: 'เสียงและวิดีโอ' },
  { key: 'upload', label: 'อัปโหลดไฟล์' },
];

interface PendingMediaItem {
  blob: Blob;
  mediaType: 'audio' | 'video';
  previewUrl: string;
  durationSeconds: number;
  sourceMode: 'audio' | 'video' | 'upload';
  fileName?: string;
}

const formatKeyThai = (rawKey: string) => {
  const norm = normalizeKeyId(rawKey);
  return norm.replace(' Major', ' เมเจอร์').replace(' Minor', ' ไมเนอร์');
};

function PracticeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isManager, bandId, loading: roleLoading } = useUserRole();

  // รับค่าเพลงที่ส่งต่อมาจากหน้าคลังเพลง (/songs)
  const paramSongId = searchParams.get('songId');
  const paramSong = searchParams.get('song');
  const paramBpm = searchParams.get('bpm');
  const paramKey = searchParams.get('key');

  const [mode, setMode] = useState<'audio' | 'video' | 'upload'>('audio');

  // การตั้งค่ากล้อง (เริ่มต้นด้วยกล้องหลัง environment)
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [isCameraFullscreen, setIsCameraFullscreen] = useState(false);

  // ชื่อรอบซ้อม (บังคับตั้งชื่อก่อนกดตกลงเริ่มวิเคราะห์)
  const [sessionTitle, setSessionTitle] = useState(paramSong || '');
  const [isEditingTitle, setIsEditingTitle] = useState(false);

  // ขอบเขตการซ้อม: ซ้อมรวมวง (band) กับ ซ้อมเดี่ยว (personal)
  const [rehearsalScope, setRehearsalScope] = useState<'band' | 'personal'>('personal');

  // ชุดสีตามบทบาท: ผู้จัดการวง (แดงกุหลาบ) vs สมาชิกวง (ฟ้าสดใส)
  const roleTheme = isManager
    ? {
        primaryBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        recordBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm',
        recordRing: 'bg-rose-700 ring-4 ring-rose-500/50 shadow-sm',
        waveActive: 'bg-rose-500',
        accentText: 'text-rose-400',
        accentBg: 'bg-rose-500',
        borderFocus: 'border-rose-500',
        scopeBorder: 'border-rose-900/60',
        scopeBtnActive: 'bg-rose-600 text-white shadow-sm',
        spinner: 'text-rose-500',
      }
    : {
        primaryBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        recordBtn: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold shadow-sm',
        recordRing: 'bg-sky-600 ring-4 ring-sky-400/50 shadow-sm',
        waveActive: 'bg-sky-400',
        accentText: 'text-sky-400',
        accentBg: 'bg-sky-400',
        borderFocus: 'border-sky-500',
        scopeBorder: 'border-sky-900/60',
        scopeBtnActive: 'bg-sky-500 text-slate-950 font-bold shadow-sm',
        spinner: 'text-sky-400',
      };

  useEffect(() => {
    if (isManager && bandId) {
      setRehearsalScope('band');
    } else {
      setRehearsalScope('personal');
    }
  }, [isManager, bandId]);

  // การควบคุมเครื่องให้จังหวะและคีย์เพลง
  const [bpm, setBpm] = useState(paramBpm ? Number(paramBpm) : 120);
  const [isMetronomeOn, setIsMetronomeOn] = useState(false);
  const [keyRoot, setKeyRoot] = useState<string>(
    paramKey ? normalizeKeyId(paramKey) : 'C Major'
  );

  // รายการเพลงจากคลังเพลงของวงปัจจุบัน (ไม่บังคับเลือกก่อนเริ่มวิเคราะห์)
  const [selectedSongId, setSelectedSongId] = useState<string | null>(paramSongId);
  const [availableSongs, setAvailableSongs] = useState<
    { id: string; title: string; bpm: number; key_signature: string }[]
  >([]);

  const selectedSongObj = availableSongs.find((s) => s.id === selectedSongId) || null;

  useEffect(() => {
    const loadBandSongs = async () => {
      let query = supabase
        .from('songs')
        .select('id, title, bpm, key_signature')
        .order('created_at', { ascending: false });

      if (bandId) {
        query = query.eq('band_id', bandId);
      } else {
        query = query.is('band_id', null);
      }

      const { data } = await query;
      if (data) setAvailableSongs(data);
    };
    if (!roleLoading) loadBandSongs();
  }, [bandId, roleLoading]);

  useEffect(() => {
    if (paramSongId) setSelectedSongId(paramSongId);
  }, [paramSongId]);

  // สถานะการบันทึก พรีวิว และอัปโหลด
  const [isRecording, setIsRecording] = useState(false);
  const [timer, setTimer] = useState(0);
  const [pendingMedia, setPendingMedia] = useState<PendingMediaItem | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const alertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showAlertBanner = useCallback((msg: string) => {
    setAlertBanner(msg);
    if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
    alertTimerRef.current = setTimeout(() => setAlertBanner(null), 5000);
  }, []);

  const cameraContainerRef = useRef<HTMLDivElement | null>(null);
  const nativeFullscreenRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasAnimRef = useRef<number | null>(null);
  const facingModeRef = useRef<'environment' | 'user'>('environment');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStartTimeRef = useRef<number>(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  // เข้าสู่โหมดกล้องเต็มจอ (ซ่อนแถบ URL เบราว์เซอร์ผ่าน Fullscreen API พร้อม Fallback สำหรับ iOS)
  const enterCameraFullscreen = useCallback(async () => {
    const container = cameraContainerRef.current;
    if (!container) return;

    try {
      if (container.requestFullscreen) {
        await container.requestFullscreen();
        nativeFullscreenRef.current = true;
      } else if ((container as any).webkitRequestFullscreen) {
        await (container as any).webkitRequestFullscreen();
        nativeFullscreenRef.current = true;
      }
    } catch {
      nativeFullscreenRef.current = false;
    }

    setIsCameraFullscreen(true);
  }, []);

  // ออกจากโหมดกล้องเต็มจอกลับสู่หน้าเว็บปกติ
  const exitCameraFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if ((document as any).webkitFullscreenElement) {
        await (document as any).webkitExitFullscreen();
      }
    } catch {
      // ข้ามหากเบราว์เซอร์ปิดเต็มจอไปแล้ว
    }

    nativeFullscreenRef.current = false;
    setIsCameraFullscreen(false);
  }, []);

  // ซิงก์สถานะหากผู้ใช้กดปุ่ม ESC หรือปัดย้อนกลับเพื่อออกจาก Fullscreen
  useEffect(() => {
    const handleFullscreenChange = () => {
      const fsEl =
        document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (fsEl) {
        nativeFullscreenRef.current = true;
        setIsCameraFullscreen(true);
      } else if (nativeFullscreenRef.current) {
        nativeFullscreenRef.current = false;
        setIsCameraFullscreen(false);
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  // ล็อกการเลื่อนหน้าเว็บพื้นหลังขณะขยายกล้องเต็มจอ
  useEffect(() => {
    if (isCameraFullscreen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isCameraFullscreen]);

  // หยุดการวาดเฟรมลง Canvas
  const stopCanvasLoop = useCallback(() => {
    if (canvasAnimRef.current !== null) {
      cancelAnimationFrame(canvasAnimRef.current);
      canvasAnimRef.current = null;
    }
  }, []);

  // ปิดกล้องและไมโครโฟนทั้งหมด
  const stopAllMediaStreams = useCallback(() => {
    stopCanvasLoop();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, [stopCanvasLoop]);

  // เปิดสตรีมกล้องตามทิศทางที่เลือก (หน้า/หลัง) โดยไม่ตัดการอัดหากกำลังบันทึกอยู่
  const startCameraPreview = useCallback(
    async (targetFacing: 'environment' | 'user') => {
      setCameraError(null);
      setSwitchingCamera(true);

      try {
        let newVideoStream: MediaStream;
        try {
          newVideoStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          // กรณีอุปกรณ์มีกล้องเดียวหรือไม่รองรับ facingMode ให้เปิดกล้องเริ่มต้นแทน
          newVideoStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        // หยุดแทร็กวิดีโอเก่าหลังได้แทร็กวิดีโอใหม่แล้ว (เพื่อให้สลับได้ลื่นไหลระหว่างอัด)
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
        }

        streamRef.current = newVideoStream;

        if (videoRef.current) {
          videoRef.current.srcObject = newVideoStream;
          await videoRef.current.play().catch(() => {});
        }

        setCameraReady(true);
      } catch {
        setCameraReady(false);
        setCameraError('ไม่สามารถเปิดกล้องได้ กรุณาอนุญาตการเข้าถึงกล้องบนเบราว์เซอร์');
      } finally {
        setSwitchingCamera(false);
      }
    },
    []
  );

  // เปิดกล้องอัตโนมัติทันทีเมื่อเข้าโหมด "เสียงและวิดีโอ" และปิดเมื่อออกจากโหมดนี้หรือเข้าหน้าพรีวิว
  useEffect(() => {
    if (mode === 'video' && !pendingMedia) {
      startCameraPreview(facingMode);
    } else if (!isRecording) {
      stopAllMediaStreams();
      if (isCameraFullscreen) {
        exitCameraFullscreen();
      }
    }
  }, [
    mode,
    pendingMedia,
    facingMode,
    isRecording,
    isCameraFullscreen,
    startCameraPreview,
    stopAllMediaStreams,
    exitCameraFullscreen,
  ]);

  // สลับกล้องหน้า-หลัง (ใช้ได้ทั้งก่อนอัดและขณะกำลังอัดวิดีโออยู่)
  const handleToggleCamera = () => {
    if (switchingCamera) return;
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  // คืนทรัพยากรกล้อง ไมโครโฟน และ URL พรีวิวเมื่อออกจากหน้าเว็บ
  useEffect(() => {
    return () => {
      stopAllMediaStreams();
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, [stopAllMediaStreams]);

  useEffect(() => {
    return () => {
      if (pendingMedia?.previewUrl) {
        URL.revokeObjectURL(pendingMedia.previewUrl);
      }
    };
  }, [pendingMedia?.previewUrl]);

  // อัปเดตข้อมูลเมื่อเปลี่ยนค่าพารามิเตอร์จากลิงก์
  useEffect(() => {
    if (paramSong) setSessionTitle(paramSong);
    if (paramBpm) setBpm(Number(paramBpm));
    if (paramKey) setKeyRoot(normalizeKeyId(paramKey));
  }, [paramSong, paramBpm, paramKey]);

  // ระบบเสียงเครื่องให้จังหวะ (Metronome)
  useEffect(() => {
    let intervalId: any;
    if (isMetronomeOn) {
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext ||
          (window as any).webkitAudioContext)();
      }
      const safeBpm = bpm > 0 ? bpm : 120;
      const intervalMs = (60 / safeBpm) * 1000;
      intervalId = setInterval(() => {
        if (audioContextRef.current && audioContextRef.current.state === 'running') {
          try {
            const osc = audioContextRef.current.createOscillator();
            const gain = audioContextRef.current.createGain();
            osc.connect(gain);
            gain.connect(audioContextRef.current.destination);
            osc.frequency.setValueAtTime(880, audioContextRef.current.currentTime);
            gain.gain.setValueAtTime(0.25, audioContextRef.current.currentTime);
            gain.gain.exponentialRampToValueAtTime(
              0.001,
              audioContextRef.current.currentTime + 0.05
            );
            osc.start();
            osc.stop(audioContextRef.current.currentTime + 0.06);
          } catch (e) {
            console.error('Metronome error:', e);
          }
        }
      }, intervalMs);
    }
    return () => clearInterval(intervalId);
  }, [isMetronomeOn, bpm]);

  // ตัวจับเวลาการบันทึก
  useEffect(() => {
    let interval: any;
    if (isRecording) {
      interval = setInterval(() => setTimer((prev) => prev + 1), 10);
    } else {
      setTimer(0);
    }
    return () => clearInterval(interval);
  }, [isRecording]);

  const formatTimer = (cents: number) => {
    const totalSeconds = Math.floor(cents / 100);
    const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
    const ss = String(totalSeconds % 60).padStart(2, '0');
    const ms = String(cents % 100).padStart(2, '0');
    return `${mm}:${ss}.${ms}`;
  };

  // ยกเลิกไฟล์พรีวิวปัจจุบันเพื่ออัดใหม่หรือเลือกไฟล์ใหม่
  const handleDiscardPreview = () => {
    if (pendingMedia?.previewUrl) {
      URL.revokeObjectURL(pendingMedia.previewUrl);
    }
    setPendingMedia(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // บันทึกไฟล์ อัปโหลดขึ้นระบบจัดเก็บ และส่งเข้าคิววิเคราะห์เมื่อผู้ใช้กด "ตกลง (เริ่มวิเคราะห์)"
  const handleConfirmAndAnalyze = async () => {
    if (!pendingMedia) return;

    const cleanTitle = sessionTitle.trim();
    if (!cleanTitle) {
      alert('กรุณาตั้งชื่อคลิปซ้อมก่อนกดตกลง');
      return;
    }

    setIsUploading(true);
    setUploadProgressText('กำลังเชื่อมต่อระบบจัดเก็บข้อมูล...');

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('ไม่พบข้อมูลการเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
      }

      const { blob: mediaBlob, mediaType, durationSeconds: recordedDur } = pendingMedia;

      if (mediaBlob.size > MAX_PRACTICE_FILE_BYTES) {
        const sizeMb = (mediaBlob.size / (1024 * 1024)).toFixed(1);
        showAlertBanner(
          `ไฟล์บันทึกมีขนาด ${sizeMb} MB เกินขีดจำกัด ${MAX_PRACTICE_FILE_MB} MB กรุณาบันทึกให้สั้นลง`
        );
        setIsUploading(false);
        return;
      }

      let fileExtension = mediaType === 'video' ? 'webm' : 'wav';
      if (mediaBlob instanceof File && mediaBlob.name) {
        const ext = mediaBlob.name.split('.').pop()?.toLowerCase();
        if (ext) fileExtension = ext;
      } else if (mediaBlob.type) {
        if (mediaBlob.type.includes('mp4')) fileExtension = 'mp4';
        else if (mediaBlob.type.includes('m4a') || mediaBlob.type.includes('aac'))
          fileExtension = 'm4a';
        else if (mediaBlob.type.includes('ogg')) fileExtension = 'ogg';
        else if (mediaBlob.type.includes('mp3') || mediaBlob.type.includes('mpeg'))
          fileExtension = 'mp3';
        else if (mediaBlob.type.includes('wav')) fileExtension = 'wav';
        else if (mediaBlob.type.includes('webm')) fileExtension = 'webm';
      }

      const isBandSession = rehearsalScope === 'band' && Boolean(bandId);
      const storagePath = isBandSession
        ? `band/${bandId}/${Date.now()}_band_rehearsal.${fileExtension}`
        : `members/${user.id}/${Date.now()}_practice.${fileExtension}`;

      setUploadProgressText('กำลังอัปโหลดไฟล์บันทึกการซ้อม...');

      const publicUrl = await uploadMediaFile({
        bucket: 'practice-recordings',
        path: storagePath,
        file: mediaBlob,
        contentType:
          mediaBlob.type ||
          (mediaType === 'video' ? `video/${fileExtension}` : `audio/${fileExtension}`),
      });

      setUploadProgressText('กำลังบันทึกข้อมูลและส่งเข้าคิววิเคราะห์...');

      const finalDuration = Math.max(1, Math.round(recordedDur || 1));

      const { data: sessionData, error: sessionError } = await supabase
        .from('practice_sessions')
        .insert({
          user_id: user.id,
          band_id: bandId || null,
          song_id: selectedSongId || null,
          title: cleanTitle,
          session_title: cleanTitle,
          bpm: Number(bpm) || 120,
          key_signature: normalizeKeyId(keyRoot),
          media_url: publicUrl,
          media_type: mediaType,
          practice_duration: finalDuration,
          duration_seconds: finalDuration,
          session_scope: isBandSession ? 'band' : 'personal',
          is_band_rehearsal: isBandSession,
          status: 'pending_analysis',
        })
        .select('id')
        .single();

      if (sessionError) {
        throw new Error(`[ข้อผิดพลาดฐานข้อมูล] ${sessionError.message}`);
      }

      // สั่งกระตุ้นระบบวิเคราะห์เสียงทันที
      triggerSessionAnalysis(sessionData.id);

      trackEvent('upload_practice', {
        bandId,
        metadata: {
          media_type: mediaType,
          scope: isBandSession ? 'band' : 'personal',
          has_ref_song: Boolean(selectedSongId),
          source_mode: pendingMedia.sourceMode,
        },
      });

      router.push(`/stack?sessionId=${sessionData.id}`);
    } catch (err: any) {
      alert(`เกิดข้อผิดพลาดในการบันทึก: ${err.message}`);
    } finally {
      setIsUploading(false);
      setUploadProgressText('');
    }
  };

  const handleStartStopRecord = async () => {
    if (!isRecording) {
      try {
        const currentRecordMode = mode === 'video' ? 'video' : 'audio';

        if (currentRecordMode === 'video') {
          // ตรวจสอบว่ากล้องเปิดอยู่แล้วหรือยัง ถ้ายังให้เปิดก่อน
          if (!streamRef.current || !cameraReady) {
            await startCameraPreview(facingModeRef.current);
          }

          const audioOnlyStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          audioStreamRef.current = audioOnlyStream;

          // ใช้ Canvas เป็นตัวกลางรวมเฟรมภาพจาก <video> เพื่อสลับกล้องหน้า-หลังระหว่างอัดได้ต่อเนื่องโดยไม่ตัดคลิป
          const videoEl = videoRef.current;
          if (!videoEl) throw new Error('ไม่พบหน้าจอแสดงผลกล้อง');

          const canvas = document.createElement('canvas');
          canvas.width = videoEl.videoWidth || 1280;
          canvas.height = videoEl.videoHeight || 720;
          canvasRef.current = canvas;
          const ctx = canvas.getContext('2d');

          const drawFrame = () => {
            if (videoRef.current && ctx && videoRef.current.readyState >= 2) {
              const vw = videoRef.current.videoWidth || canvas.width;
              const vh = videoRef.current.videoHeight || canvas.height;
              if (canvas.width !== vw || canvas.height !== vh) {
                canvas.width = vw;
                canvas.height = vh;
              }

              ctx.save();
              if (facingModeRef.current === 'user') {
                ctx.translate(canvas.width, 0);
                ctx.scale(-1, 1);
              }
              ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
              ctx.restore();
            }
            canvasAnimRef.current = requestAnimationFrame(drawFrame);
          };
          drawFrame();

          const canvasVideoStream = canvas.captureStream(30);
          const combinedStream = new MediaStream([
            ...canvasVideoStream.getVideoTracks(),
            ...audioOnlyStream.getAudioTracks(),
          ]);

          const mimeType = 'video/webm;codecs=vp8,opus';
          const mediaRecorder = new MediaRecorder(combinedStream, {
            mimeType: MediaRecorder.isTypeSupported(mimeType) ? mimeType : undefined,
          });

          mediaRecorderRef.current = mediaRecorder;
          recordedChunksRef.current = [];
          recordingStartTimeRef.current = Date.now();

          mediaRecorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
              recordedChunksRef.current.push(event.data);
            }
          };

          mediaRecorder.onstop = async () => {
            canvasVideoStream.getTracks().forEach((t) => t.stop());
            stopAllMediaStreams();
            await exitCameraFullscreen();

            const elapsedSec = Math.max(
              1,
              Math.round((Date.now() - recordingStartTimeRef.current) / 1000)
            );
            const recordedType = mediaRecorder.mimeType || 'video/webm';
            const blob = new Blob(recordedChunksRef.current, {
              type: recordedType,
            });
            const previewUrl = URL.createObjectURL(blob);

            setPendingMedia({
              blob,
              mediaType: 'video',
              previewUrl,
              durationSeconds: elapsedSec,
              sourceMode: 'video',
            });
          };

          mediaRecorder.start(1000);
          setIsRecording(true);
        } else {
          // โหมดบันทึกเสียงอย่างเดียว
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
          audioStreamRef.current = audioStream;

          const mimeType = 'audio/webm;codecs=opus';
          const mediaRecorder = new MediaRecorder(audioStream, {
            mimeType: MediaRecorder.isTypeSupported(mimeType) ? mimeType : undefined,
          });

          mediaRecorderRef.current = mediaRecorder;
          recordedChunksRef.current = [];
          recordingStartTimeRef.current = Date.now();

          mediaRecorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
              recordedChunksRef.current.push(event.data);
            }
          };

          mediaRecorder.onstop = () => {
            stopAllMediaStreams();

            const elapsedSec = Math.max(
              1,
              Math.round((Date.now() - recordingStartTimeRef.current) / 1000)
            );
            const recordedType = mediaRecorder.mimeType || 'audio/webm';
            const blob = new Blob(recordedChunksRef.current, {
              type: recordedType,
            });
            const previewUrl = URL.createObjectURL(blob);

            setPendingMedia({
              blob,
              mediaType: 'audio',
              previewUrl,
              durationSeconds: elapsedSec,
              sourceMode: 'audio',
            });
          };

          mediaRecorder.start(1000);
          setIsRecording(true);
        }
      } catch {
        alert('กรุณาอนุญาตการเข้าถึงกล้องและไมโครโฟนบนเบราว์เซอร์เพื่อเริ่มการบันทึก');
      }
    } else {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
    }
  };

  const handleFileSelect = (file: File) => {
    if (file.size > MAX_PRACTICE_FILE_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      showAlertBanner(
        `ไฟล์ "${file.name}" มีขนาด ${sizeMb} MB เกินขีดจำกัด ${MAX_PRACTICE_FILE_MB} MB กรุณาตัดหรือบีบอัดไฟล์ให้เล็กลง`
      );
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    const isVideo = file.type.startsWith('video');
    const previewUrl = URL.createObjectURL(file);
    const mediaEl = document.createElement(isVideo ? 'video' : 'audio');
    mediaEl.preload = 'metadata';
    mediaEl.src = previewUrl;

    mediaEl.onloadedmetadata = () => {
      const actualDuration = Math.max(1, Math.round(mediaEl.duration || 0));
      setPendingMedia({
        blob: file,
        mediaType: isVideo ? 'video' : 'audio',
        previewUrl,
        durationSeconds: actualDuration,
        sourceMode: 'upload',
        fileName: file.name,
      });
    };

    mediaEl.onerror = () => {
      setPendingMedia({
        blob: file,
        mediaType: isVideo ? 'video' : 'audio',
        previewUrl,
        durationSeconds: 1,
        sourceMode: 'upload',
        fileName: file.name,
      });
    };
  };

  const isTitleValid = sessionTitle.trim().length > 0;

  return (
    <div className="min-h-screen w-full bg-[#080b14] text-white flex flex-col pb-24 md:pb-10">
      {alertBanner && (
        <div
          className="fixed top-5 right-5 z-[70] flex items-center space-x-2.5 px-4 py-3 rounded-2xl border shadow-2xl backdrop-blur-md text-xs font-semibold max-w-md"
          style={{
            backgroundColor: '#2a0b12ee',
            borderColor: '#f43f5e88',
            color: '#fda4af',
          }}
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{alertBanner}</span>
          <button
            type="button"
            onClick={() => setAlertBanner(null)}
            className="ml-2 text-slate-400 hover:text-white p-0.5 rounded-lg transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <TopHeader />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {/* แถบหัวข้อรอบซ้อม และสลับโหมด */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80 mb-5">
          <div className="flex items-center space-x-2">
            {isEditingTitle ? (
              <input
                type="text"
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                onBlur={() => setIsEditingTitle(false)}
                autoFocus
                placeholder="ตั้งชื่อคลิปซ้อม..."
                className={`bg-slate-800 text-base sm:text-lg font-bold px-2.5 py-1 rounded-lg border ${roleTheme.borderFocus} outline-none w-72 sm:w-80`}
              />
            ) : (
              <div className="flex items-center space-x-2">
                <span className="text-xs text-slate-400">ชื่อคลิป:</span>
                <h1
                  className={`text-base sm:text-lg font-bold ${
                    sessionTitle.trim() ? 'text-white' : 'text-slate-400'
                  }`}
                >
                  {sessionTitle.trim() || 'ยังไม่ตั้งชื่อคลิปซ้อม'}
                </h1>
                <button
                  onClick={() => setIsEditingTitle(true)}
                  className="text-slate-500 hover:text-slate-300 p-1"
                  title="แก้ไขชื่อคลิปซ้อม"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div
            data-tour="practice-mode"
            className="bg-slate-900 p-1 rounded-xl flex border border-slate-800 text-xs"
          >
            {MODE_OPTIONS.map((m) => (
              <button
                key={m.key}
                type="button"
                disabled={isRecording || Boolean(pendingMedia)}
                onClick={() => !isRecording && !pendingMedia && setMode(m.key)}
                className={`flex-1 sm:flex-initial px-3 py-1.5 font-medium rounded-lg transition disabled:opacity-50 ${
                  mode === m.key ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* โครงสร้างหลัก: หน้าจอมอนิเตอร์ / พรีวิว + แผงควบคุม */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* ฝั่งซ้าย: จอมอนิเตอร์การซ้อม หรือหน้าพรีวิวคลิปก่อนกดตกลง */}
          <div className="lg:col-span-8 flex flex-col items-center">
            {pendingMedia ? (
              /* โหมดพรีวิวตรวจสอบไฟล์ก่อนกดตกลงเริ่มวิเคราะห์ */
              <div className="w-full bg-[#0d1220] rounded-2xl border border-slate-700/90 p-5 sm:p-6 space-y-5 shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center space-x-2">
                    {pendingMedia.mediaType === 'video' ? (
                      <Film className={`w-4 h-4 ${roleTheme.accentText}`} />
                    ) : (
                      <Headphones className={`w-4 h-4 ${roleTheme.accentText}`} />
                    )}
                    <div>
                      <h2 className="text-sm sm:text-base font-bold text-white">
                        ตรวจสอบตัวอย่างคลิปก่อนเริ่มวิเคราะห์
                      </h2>
                      <p className="text-[11px] text-slate-400">
                        ลองเล่นเพื่อตรวจสอบภาพและเสียง ตั้งชื่อคลิป และกดตกลงเมื่อพร้อม
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                    {pendingMedia.mediaType === 'video' ? 'วิดีโอ' : 'เสียง'}
                  </span>
                </div>

                {/* ตัวเล่นพรีวิว */}
                {pendingMedia.mediaType === 'video' ? (
                  <div className="w-full bg-black rounded-xl overflow-hidden border border-slate-800">
                    <video
                      src={pendingMedia.previewUrl}
                      controls
                      playsInline
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setPendingMedia((prev) =>
                            prev ? { ...prev, durationSeconds: Math.round(dur) } : null
                          );
                        }
                      }}
                      className="w-full max-h-[380px] object-contain"
                    />
                  </div>
                ) : (
                  <div className="p-4 sm:p-5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
                    <div className="flex items-center space-x-2.5">
                      <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                        <Headphones className={`w-5 h-5 ${roleTheme.accentText}`} />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-semibold text-white block truncate">
                          {pendingMedia.fileName || 'ไฟล์เสียงที่บันทึกใหม่'}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          กดปุ่มเล่นด้านล่างเพื่อลองฟังเสียงก่อนวิเคราะห์
                        </span>
                      </div>
                    </div>
                    <audio
                      src={pendingMedia.previewUrl}
                      controls
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setPendingMedia((prev) =>
                            prev ? { ...prev, durationSeconds: Math.round(dur) } : null
                          );
                        }
                      }}
                      className="w-full"
                    />
                  </div>
                )}

                {/* ฟอร์มบังคับตั้งชื่อคลิป + เลือกเพลงอ้างอิง (ไม่บังคับ) */}
                <div className="space-y-4 pt-1">
                  <div>
                    <label className="text-xs font-bold text-slate-200 flex items-center justify-between mb-1.5">
                      <span>
                        ตั้งชื่อคลิปซ้อม <span className="text-rose-400">* (บังคับ)</span>
                      </span>
                      {!isTitleValid && (
                        <span className="text-[11px] text-amber-400 flex items-center gap-1 font-normal">
                          <AlertCircle className="w-3 h-3" />
                          <span>กรุณาระบุชื่อคลิปก่อนกดตกลง</span>
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={sessionTitle}
                      onChange={(e) => setSessionTitle(e.target.value)}
                      placeholder="เช่น ซ้อมเพลงโปรด รอบที่ 1, ท่อนโซโล่..."
                      className={`w-full bg-[#141b2e] border rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none transition ${
                        !isTitleValid
                          ? 'border-amber-500/80 focus:border-amber-400'
                          : `border-slate-700 ${roleTheme.borderFocus}`
                      }`}
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-1.5">
                      <Disc3 className={`w-3.5 h-3.5 ${roleTheme.accentText}`} />
                      <span>เลือกเพลงต้นฉบับที่ใช้เทียบ (ไม่บังคับ)</span>
                    </label>
                    <select
                      value={selectedSongId || ''}
                      onChange={(e) => {
                        const id = e.target.value || null;
                        setSelectedSongId(id);
                        const found = availableSongs.find((s) => s.id === id);
                        if (found) {
                          if (!sessionTitle.trim()) {
                            setSessionTitle(found.title);
                          }
                          setBpm(Number(found.bpm) || 120);
                          setKeyRoot(normalizeKeyId(found.key_signature));
                        }
                      }}
                      className="w-full bg-[#141b2e] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-slate-500 cursor-pointer"
                    >
                      <option value="">
                        -- ยังไม่เลือกเพลงเทียบ (ไปเลือกหรือสลับเพลงทีหลังในหน้าสถิติการซ้อมได้) --
                      </option>
                      {availableSongs.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} ({s.bpm} จังหวะ/นาที | คีย์ {formatKeyThai(s.key_signature)})
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">
                      หากยังไม่ได้อัปโหลดเพลงต้นฉบับ สามารถกดตกลงเพื่อเก็บคลิปไว้ในหน้าสถิติก่อน แล้วค่อยเลือกเพลงเทียบภายหลังได้
                    </p>
                  </div>
                </div>

                {/* ปุ่มอัดใหม่/เปลี่ยนไฟล์ และ ปุ่มตกลง (เริ่มวิเคราะห์) */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={handleDiscardPreview}
                    className="flex-1 py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs sm:text-sm font-semibold flex items-center justify-center space-x-2 transition"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>
                      {pendingMedia.sourceMode === 'upload' ? 'เปลี่ยนไฟล์ใหม่' : 'อัดใหม่'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!isTitleValid || isUploading}
                    onClick={handleConfirmAndAnalyze}
                    className={`flex-[1.5] py-3 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-2 transition disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed ${roleTheme.primaryBtn}`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>ตกลง (เริ่มวิเคราะห์)</span>
                  </button>
                </div>
              </div>
            ) : (
              /* โหมดบันทึกเสียง / วิดีโอ / อัปโหลดไฟล์ปกติ */
              <div
                data-tour="practice-upload"
                className="w-full bg-[#0d1220] rounded-2xl border border-slate-800 p-6 flex flex-col items-center justify-between min-h-[320px] sm:min-h-[380px]"
              >
                {/* โหมดบันทึกเสียง */}
                <div className="w-full flex-1 flex flex-col items-center justify-center">
                  {mode === 'audio' && (
                    <div className="flex flex-col items-center justify-center space-y-4 py-8">
                      <div className="flex items-center space-x-1.5 h-16 sm:h-20">
                        {[30, 55, 25, 75, 45, 90, 30, 65, 40, 85, 30, 50, 70, 40, 80].map(
                          (h, i) => (
                            <div
                              key={i}
                              className={`w-1.5 rounded-full transition-all duration-200 ${
                                isRecording ? roleTheme.waveActive : 'bg-slate-700'
                              }`}
                              style={{ height: isRecording ? `${h}%` : '25%' }}
                            />
                          )
                        )}
                      </div>
                      <div className="text-3xl sm:text-4xl font-mono font-bold text-slate-100 tracking-wider">
                        {formatTimer(timer)}
                      </div>
                    </div>
                  )}

                  {/* โหมดเสียงและวิดีโอ (รองรับขยายเต็มจอซ่อนแถบ URL + ปุ่มอัด/จับเวลาลอยซ้อน) */}
                  {mode === 'video' && (
                    <div
                      ref={cameraContainerRef}
                      className={
                        isCameraFullscreen
                          ? 'fixed inset-0 z-[100] w-screen h-[100dvh] bg-black overflow-hidden flex items-center justify-center'
                          : 'relative w-full aspect-video bg-black rounded-xl overflow-hidden border border-slate-800'
                      }
                    >
                      <video
                        ref={videoRef}
                        className={`w-full h-full object-cover transition-transform ${
                          facingMode === 'user' ? '-scale-x-100' : ''
                        }`}
                        muted
                        playsInline
                        autoPlay
                      />

                      {/* ตัวจับเวลาและสถานะมุมซ้ายบน */}
                      <div
                        className={`absolute ${
                          isCameraFullscreen
                            ? 'top-5 left-5 text-sm sm:text-base px-3.5 py-1.5'
                            : 'top-3 left-3 text-xs px-2.5 py-1'
                        } font-mono bg-black/75 backdrop-blur-md rounded-xl ${
                          roleTheme.accentText
                        } font-semibold flex items-center space-x-2 border border-white/15 shadow-lg`}
                      >
                        <span
                          className={`w-2.5 h-2.5 ${roleTheme.accentBg} rounded-full ${
                            isRecording ? 'animate-ping' : ''
                          }`}
                        />
                        <span>{formatTimer(timer)}</span>
                        {!isRecording && cameraReady && (
                          <span className="text-[11px] font-sans text-slate-300 ml-1 hidden sm:inline">
                            • พร้อมอัด ({facingMode === 'environment' ? 'กล้องหลัง' : 'กล้องหน้า'})
                          </span>
                        )}
                      </div>

                      {/* ชุดปุ่มมุมขวาบน: สลับกล้องหน้า-หลัง + ย่อกลับหน้าเว็บ (เมื่อขยายเต็มจอ) */}
                      <div
                        className={`absolute ${
                          isCameraFullscreen ? 'top-5 right-5' : 'top-3 right-3'
                        } flex items-center space-x-2`}
                      >
                        <button
                          type="button"
                          onClick={handleToggleCamera}
                          disabled={switchingCamera}
                          title={
                            facingMode === 'environment'
                              ? 'สลับเป็นกล้องหน้า'
                              : 'สลับเป็นกล้องหลัง'
                          }
                          className="px-3 py-1.5 rounded-xl bg-black/75 hover:bg-black/90 active:scale-95 backdrop-blur-md border border-white/20 text-xs font-semibold text-white flex items-center space-x-1.5 transition shadow-lg disabled:opacity-60"
                        >
                          <SwitchCamera
                            className={`w-4 h-4 ${roleTheme.accentText} ${
                              switchingCamera ? 'animate-spin' : ''
                            }`}
                          />
                          <span>{facingMode === 'environment' ? 'กล้องหลัง' : 'กล้องหน้า'}</span>
                        </button>

                        {isCameraFullscreen && (
                          <button
                            type="button"
                            onClick={exitCameraFullscreen}
                            title="ปิดโหมดเต็มจอและกลับหน้าเว็บ"
                            className="px-3.5 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 active:scale-95 backdrop-blur-md border border-white/25 text-xs font-bold text-white flex items-center space-x-1.5 transition shadow-lg"
                          >
                            <Minimize2 className="w-4 h-4 text-rose-400" />
                            <span>ย่อกลับหน้าเว็บ</span>
                          </button>
                        )}
                      </div>

                      {/* ปุ่มขยายเต็มจอมุมขวาล่าง (แสดงตอนอยู่ในกรอบปกติ) */}
                      {!isCameraFullscreen && (
                        <button
                          type="button"
                          onClick={enterCameraFullscreen}
                          title="ขยายกล้องเต็มจอ"
                          className="absolute bottom-3 right-3 px-3 py-1.5 rounded-xl bg-black/75 hover:bg-black/90 active:scale-95 backdrop-blur-md border border-white/20 text-xs font-semibold text-white flex items-center space-x-1.5 transition shadow-lg"
                        >
                          <Maximize2 className={`w-4 h-4 ${roleTheme.accentText}`} />
                          <span>ขยายเต็มจอ</span>
                        </button>
                      )}

                      {/* ปุ่มเริ่ม/หยุดอัดลอยซ้อนด้านล่าง (แสดงเฉพาะตอนขยายเต็มจอ) */}
                      {isCameraFullscreen && (
                        <div className="absolute inset-x-0 bottom-0 pb-8 pt-10 px-4 bg-gradient-to-t from-black/90 via-black/45 to-transparent flex flex-col items-center justify-end pointer-events-none">
                          <button
                            type="button"
                            onClick={handleStartStopRecord}
                            disabled={isUploading}
                            aria-label={isRecording ? 'หยุดบันทึก' : 'เริ่มบันทึก'}
                            className={`pointer-events-auto w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shadow-2xl ${
                              isRecording ? roleTheme.recordRing : roleTheme.recordBtn
                            }`}
                          >
                            {isRecording ? (
                              <Square className="w-6 h-6 fill-white text-white" />
                            ) : (
                              <div className="w-6 h-6 rounded-full bg-white" />
                            )}
                          </button>
                          <span className="text-xs text-white/90 mt-2.5 font-medium drop-shadow">
                            {isRecording
                              ? 'กำลังบันทึก • แตะเพื่อหยุดและดูตัวอย่าง'
                              : rehearsalScope === 'band' && bandId
                                ? 'แตะเพื่อเริ่มบันทึก (ซ้อมรวมวง)'
                                : 'แตะเพื่อเริ่มบันทึก (ซ้อมเดี่ยว)'}
                          </span>
                        </div>
                      )}

                      {/* แจ้งเตือนกรณีเปิดกล้องไม่ได้ */}
                      {cameraError && (
                        <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center p-4 text-center space-y-2.5 z-10">
                          <CameraOff className="w-8 h-8 text-rose-400" />
                          <p className="text-xs text-slate-300 max-w-xs leading-relaxed">
                            {cameraError}
                          </p>
                          <div className="flex items-center space-x-2">
                            <button
                              type="button"
                              onClick={() => startCameraPreview(facingMode)}
                              className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white border border-slate-700 transition"
                            >
                              ลองเปิดกล้องอีกครั้ง
                            </button>
                            {isCameraFullscreen && (
                              <button
                                type="button"
                                onClick={exitCameraFullscreen}
                                className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition"
                              >
                                ย่อกลับหน้าเว็บ
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* โหมดอัปโหลดไฟล์ */}
                  {mode === 'upload' && (
                    <label className="flex flex-col items-center justify-center w-full py-12 border-2 border-dashed border-slate-800 rounded-xl cursor-pointer hover:bg-slate-800/20 transition text-center px-4">
                      <UploadCloud className="w-10 h-10 text-slate-400 mb-2" />
                      <p className="text-sm font-semibold text-slate-200">
                        แตะเพื่อเลือกไฟล์เสียงหรือวิดีโอ
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        รองรับไฟล์ MP4, MOV, M4A, MP3, WAV (ขนาดไม่เกิน 50 เมกะไบต์)
                      </p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            handleFileSelect(file);
                          }
                        }}
                      />
                    </label>
                  )}
                </div>

                {/* ปุ่มควบคุมการบันทึก (โหมดหน้าจอปกติ) */}
                {mode !== 'upload' && (
                  <div className="w-full pt-4 flex flex-col items-center border-t border-slate-800/80">
                    <button
                      onClick={handleStartStopRecord}
                      disabled={isUploading}
                      className={`w-14 h-14 rounded-full flex items-center justify-center transition-all ${
                        isRecording ? roleTheme.recordRing : roleTheme.recordBtn
                      }`}
                    >
                      {isRecording ? (
                        <Square className="w-5 h-5 fill-white text-white" />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-white" />
                      )}
                    </button>
                    <span className="text-[11px] text-slate-400 mt-2 font-medium">
                      {isRecording
                        ? 'กดเพื่อหยุดบันทึกและดูตัวอย่างก่อนวิเคราะห์'
                        : rehearsalScope === 'band' && bandId
                          ? 'กดปุ่มเพื่อเริ่มบันทึก (ซ้อมรวมวง)'
                          : 'กดปุ่มเพื่อเริ่มบันทึก (ซ้อมเดี่ยว)'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ฝั่งขวา: แผงควบคุมจังหวะ รูปแบบการซ้อม และคีย์เพลง */}
          <div className="lg:col-span-4 w-full space-y-4">
            {/* สวิตช์สลับโหมด ซ้อมรวมวง / ซ้อมเดี่ยว (แสดงเมื่อมีสังกัดวง) */}
            {bandId && (
              <div
                className={`bg-[#0d1220] border ${roleTheme.scopeBorder} rounded-2xl p-4 space-y-2.5`}
              >
                <div className="flex items-center space-x-2">
                  {isManager ? (
                    <Crown className={`w-4 h-4 ${roleTheme.accentText}`} />
                  ) : (
                    <Users className={`w-4 h-4 ${roleTheme.accentText}`} />
                  )}
                  <div>
                    <span className="text-xs font-bold text-white block">รูปแบบการซ้อม</span>
                    <span className="text-[10px] text-slate-400">
                      {rehearsalScope === 'band'
                        ? 'ซ้อมรวมวง: คลิปและสถิติจะไปแสดงในหน้าของสมาชิกทุกคนในวง'
                        : 'ซ้อมเดี่ยว: บันทึกเฉพาะโปรไฟล์ของคุณในวงนี้'}
                    </span>
                  </div>
                </div>

                <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setRehearsalScope('band')}
                    className={`flex-1 py-1.5 rounded-lg font-semibold transition flex items-center justify-center space-x-1 ${
                      rehearsalScope === 'band'
                        ? roleTheme.scopeBtnActive
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>ซ้อมรวมวง</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRehearsalScope('personal')}
                    className={`flex-1 py-1.5 rounded-lg font-semibold transition flex items-center justify-center space-x-1 ${
                      rehearsalScope === 'personal'
                        ? 'bg-slate-800 text-white shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>ซ้อมเดี่ยว</span>
                  </button>
                </div>
              </div>
            )}

            {/* แผงควบคุมจังหวะและคีย์ */}
            <div
              data-tour="practice-bpm-key"
              className="bg-[#0d1220] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <h2 className="text-xs font-semibold text-slate-400 tracking-wider">
                การตั้งค่าจังหวะและคีย์
              </h2>

              <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
                <label className="text-[11px] text-slate-400 font-medium block mb-1.5">
                  เพลงต้นฉบับอ้างอิง (ไม่บังคับ)
                </label>
                <select
                  value={selectedSongId || ''}
                  onChange={(e) => {
                    const id = e.target.value || null;
                    setSelectedSongId(id);
                    const found = availableSongs.find((s) => s.id === id);
                    if (found) {
                      if (!sessionTitle.trim()) {
                        setSessionTitle(found.title);
                      }
                      setBpm(Number(found.bpm) || 120);
                      setKeyRoot(normalizeKeyId(found.key_signature));
                    }
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="">-- ยังไม่เลือกเพลงเทียบ (ไปเลือกทีหลังในหน้าสถิติได้) --</option>
                  {availableSongs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.bpm} จังหวะ/นาที | คีย์ {formatKeyThai(s.key_signature)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {/* ตัวควบคุมความเร็วเพลง */}
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 flex flex-col items-center">
                  <span className="text-[11px] text-slate-400 font-medium mb-1">
                    ความเร็วเพลง (จังหวะต่อนาที)
                  </span>

                  <div className="flex items-center space-x-3 my-1.5">
                    <input
                      type="number"
                      min={1}
                      value={bpm === 0 ? '' : bpm}
                      onChange={(e) => {
                        const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                        if (!isNaN(val)) setBpm(val);
                      }}
                      onBlur={() => {
                        if (!bpm || bpm < 1) setBpm(120);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      className="w-20 bg-transparent text-3xl font-black text-white font-mono text-center p-0 m-0 border-none outline-none focus:outline-none focus:ring-0 cursor-text select-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <div className="flex flex-col space-y-1">
                      <button
                        type="button"
                        onClick={() => setBpm((b) => (b || 0) + 1)}
                        className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 active:bg-slate-600 rounded text-xs text-slate-300 transition"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => setBpm((b) => Math.max(1, (b || 1) - 1))}
                        className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 active:bg-slate-600 rounded text-xs text-slate-300 transition"
                      >
                        -
                      </button>
                    </div>
                  </div>

                  {/* สลับเปิด/ปิดเครื่องให้จังหวะ */}
                  <div className="flex bg-slate-950 rounded-lg p-1 w-full max-w-[120px] mt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!audioContextRef.current) {
                          audioContextRef.current = new (window.AudioContext ||
                            (window as any).webkitAudioContext)();
                        }
                        if (audioContextRef.current.state === 'suspended') {
                          await audioContextRef.current.resume();
                        }
                        setIsMetronomeOn(true);
                        trackEvent('use_metronome', { bandId, metadata: { bpm } });
                      }}
                      className={`flex-1 py-1 text-[11px] font-semibold rounded transition ${
                        isMetronomeOn
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      เปิด
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsMetronomeOn(false)}
                      className={`flex-1 py-1 text-[11px] font-semibold rounded transition ${
                        !isMetronomeOn
                          ? 'bg-slate-800 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      ปิด
                    </button>
                  </div>
                </div>

                {/* ตัวเลือกคีย์เพลงแบบ Drop-up */}
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3">
                  <KeySelector
                    label="คีย์อ้างอิง (ตั้งค่าสเกลหลัก)"
                    value={keyRoot}
                    onChange={(newKey) => setKeyRoot(newKey)}
                    originalKey={
                      selectedSongObj?.key_signature
                        ? normalizeKeyId(selectedSongObj.key_signature)
                        : undefined
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* <OnboardingModal /> */}

      {/* หน้าต่างกำลังอัปโหลด */}
      {isUploading && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6">
          <AxonLoader
            size="md"
            accent={isManager ? 'rose' : 'sky'}
            label={uploadProgressText || 'กำลังอัปโหลดไฟล์...'}
            sublabel="กรุณาอย่าเพิ่งปิดหน้าต่างเว็บ"
          />
        </div>
      )}

      <BottomNav />
    </div>
  );
}

export default function PracticePage() {
  return (
    <Suspense
      fallback={
        <AxonLoader
          fullScreen
          size="lg"
          label="กำลังเตรียมห้องซ้อม..."
        />
      }
    >
      <PracticeContent />
    </Suspense>
  );
}