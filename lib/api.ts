const AUDIO_ENGINE_BASE = process.env.NEXT_PUBLIC_COLAB_API_URL || '';

export interface SessionTelemetry {
  detected_key?: string;
  reference_key?: string;
  key_match?: boolean;
  key_confidence?: number;
  key_algorithm?: string;
  mean_dev_ms?: number;
  f1_linear?: number;
  f1_dtw?: number;
  global_offset_sec?: number;
  time_saved_pct?: number;
  error?: string;
}

function canCallDirectApi(): boolean {
  if (!AUDIO_ENGINE_BASE) return false;
  // ป้องกันเบราว์เซอร์บล็อกกรณีหน้าเว็บเป็น HTTPS (Vercel) แต่ URL ชี้ไปที่ HTTP localhost
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    AUDIO_ENGINE_BASE.startsWith('http://localhost')
  ) {
    return false;
  }
  return true;
}

export async function triggerSessionAnalysis(sessionId: string): Promise<void> {
  if (!canCallDirectApi()) return;
  try {
    await fetch(`${AUDIO_ENGINE_BASE}/api/process-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: sessionId }),
    });
  } catch {
    // ปล่อยให้ Background Queue Worker ของ Supabase รับช่วงต่ออัตโนมัติ
  }
}

export async function triggerSongSeparation(songId: string): Promise<void> {
  if (!canCallDirectApi()) return;
  try {
    await fetch(`${AUDIO_ENGINE_BASE}/api/process-song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: songId }),
    });
  } catch {
    // ปล่อยให้ Background Queue Worker ของ Supabase รับช่วงต่ออัตโนมัติ
  }
}