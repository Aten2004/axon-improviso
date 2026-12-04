const AUDIO_ENGINE_BASE = process.env.NEXT_PUBLIC_COLAB_API_URL || '';

export interface HighlightDetailTelemetry {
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

export interface OnsetTimelinePoint {
  t: number;
  ref: number;
  prac: number;
}

export interface OnsetMarkerPoint {
  t: number;
  ok: boolean;
  dev_ms: number | null;
}

export interface DtwDriftPoint {
  t: number;
  drift_ms: number;
}

export interface WindowStatPoint {
  t0: number;
  t1: number;
  err_pct: number;
  harm_pct: number;
  dev_ms: number;
  dropout?: boolean;
}

export interface DetailedChartsTelemetry {
  mode: 'reference' | 'solo';
  clip_duration: number;
  overlap_start_sec: number;
  overlap_end_sec: number;
  tolerance_ms: number;
  error_threshold_pct: number;
  matched_count: number;
  total_ref_onsets: number;
  onset_timeline: OnsetTimelinePoint[];
  onset_markers: OnsetMarkerPoint[];
  dtw_drift: DtwDriftPoint[];
  window_stats: WindowStatPoint[];
  chroma_prac: number[];
  chroma_ref?: number[];
}

export interface SessionTelemetry {
  detected_key?: string;
  reference_key?: string;
  key_match?: boolean;
  key_confidence?: number;
  key_algorithm?: string;
  mean_dev_ms?: number;
  f1_linear?: number;
  f1_dtw?: number;
  precision?: number;
  recall?: number;
  global_offset_sec?: number;
  time_saved_pct?: number;
  highlight_details?: HighlightDetailTelemetry[];
  charts?: DetailedChartsTelemetry;
  error?: string;
}

function canCallDirectApi(): boolean {
  if (!AUDIO_ENGINE_BASE) return false;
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