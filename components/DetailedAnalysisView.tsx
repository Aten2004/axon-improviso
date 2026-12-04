'use client';

import React, { useState, useMemo } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Crosshair,
  HelpCircle,
  MoveHorizontal,
  Music2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { SessionTelemetry } from '@/lib/api';

interface HighlightItem {
  id: string;
  timestamp_str: string;
  timestamp_seconds: number;
  error_type: string;
  description: string;
}

interface DetailedAnalysisViewProps {
  bpm: number;
  telemetry: SessionTelemetry | null;
  highlights: HighlightItem[];
  currentTime: number;
  duration: number;
  accentColor: string;
  onSeek: (sec: number) => void;
  onReanalyze: () => void;
  reanalyzing: boolean;
}

type ChartGuideKey = 'onset' | 'drift' | 'density' | 'chroma';

const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function DetailedAnalysisView({
  bpm,
  telemetry,
  highlights,
  currentTime,
  duration,
  accentColor,
  onSeek,
  onReanalyze,
  reanalyzing,
}: DetailedAnalysisViewProps) {
  const charts = telemetry?.charts;

  const [showMissedOnly, setShowMissedOnly] = useState(false);
  const [showHarmonicOverlay, setShowHarmonicOverlay] = useState(true);
  const [hoverOnsetIdx, setHoverOnsetIdx] = useState<number | null>(null);
  const [hoverDriftIdx, setHoverDriftIdx] = useState<number | null>(null);
  const [hoverWinIdx, setHoverWinIdx] = useState<number | null>(null);
  const [hoverChromaIdx, setHoverChromaIdx] = useState<number | null>(null);
  const [openGuides, setOpenGuides] = useState<Record<ChartGuideKey, boolean>>({
    onset: false,
    drift: false,
    density: false,
    chroma: false,
  });

  const toggleGuide = (key: ChartGuideKey) => {
    setOpenGuides((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const totalDur = useMemo(() => {
    if (charts?.clip_duration && charts.clip_duration > 0) return charts.clip_duration;
    if (duration > 0) return duration;
    return 1;
  }, [charts?.clip_duration, duration]);

  const timeToX = (t: number, width: number, padL = 42, padR = 14) => {
    const ratio = Math.max(0, Math.min(1, t / totalDur));
    return padL + ratio * (width - padL - padR);
  };

  const xToTime = (clientX: number, rect: DOMRect, width: number, padL = 42, padR = 14) => {
    const svgX = ((clientX - rect.left) / rect.width) * width;
    const usable = width - padL - padR;
    const ratio = Math.max(0, Math.min(1, (svgX - padL) / usable));
    return ratio * totalDur;
  };

  const highlightRegions = useMemo(() => {
    const details = telemetry?.highlight_details || [];
    if (details.length > 0) {
      return details
        .filter((d) => d.error_type !== 'Key')
        .map((d, i) => ({
          id: `reg-${i}`,
          t0: Number(d.time_seconds ?? 0),
          t1: Number(d.end_seconds ?? Number(d.time_seconds ?? 0) + 4),
          type: d.error_type || 'Precision',
        }));
    }
    return highlights
      .filter((h) => h.error_type !== 'Key')
      .map((h) => ({
        id: h.id,
        t0: h.timestamp_seconds,
        t1: h.timestamp_seconds + 4,
        type: h.error_type,
      }));
  }, [telemetry?.highlight_details, highlights]);

  const timeTicks = useMemo(() => {
    const count = 6;
    return Array.from({ length: count + 1 }, (_, i) => (totalDur / count) * i);
  }, [totalDur]);

  const playheadX = (width: number) => timeToX(currentTime, width);

  const f1Delta =
    telemetry?.f1_dtw != null && telemetry?.f1_linear != null
      ? telemetry.f1_dtw - telemetry.f1_linear
      : null;

  return (
    <div className="space-y-4">
      {/* 1. แถบตัวชี้วัดเชิงวิชาการ */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">F1-Score (DTW)</span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-base font-black font-mono text-sky-400">
              {telemetry?.f1_dtw != null ? telemetry.f1_dtw.toFixed(3) : '-'}
            </span>
            {f1Delta !== null && f1Delta !== 0 && (
              <span
                className={`text-[10px] font-mono ${
                  f1Delta > 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {f1Delta > 0 ? `+${f1Delta.toFixed(3)}` : f1Delta.toFixed(3)}
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-500 block">
            Linear: {telemetry?.f1_linear != null ? telemetry.f1_linear.toFixed(3) : '-'}
          </span>
        </div>

        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">Precision / Recall</span>
          <span className="text-sm font-black font-mono text-emerald-400 mt-0.5 block">
            {telemetry?.precision != null ? `${(telemetry.precision * 100).toFixed(0)}%` : '-'} /{' '}
            {telemetry?.recall != null ? `${(telemetry.recall * 100).toFixed(0)}%` : '-'}
          </span>
          <span className="text-[10px] text-slate-500 block">
            {charts?.total_ref_onsets
              ? `ตรง ${charts.matched_count}/${charts.total_ref_onsets} โน้ต`
              : 'อัตราการจับคู่โน้ต'}
          </span>
        </div>

        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">Mean Deviation</span>
          <span className="text-base font-black font-mono text-amber-400 mt-0.5 block">
            {telemetry?.mean_dev_ms != null ? `${telemetry.mean_dev_ms.toFixed(1)} ms` : '-'}
          </span>
          <span className="text-[10px] text-slate-500 block">
            เกณฑ์ ±{charts?.tolerance_ms ?? 100} ms
          </span>
        </div>

        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">Global Offset</span>
          <span className="text-base font-black font-mono text-purple-300 mt-0.5 block">
            {telemetry?.global_offset_sec != null
              ? `${telemetry.global_offset_sec >= 0 ? '+' : ''}${telemetry.global_offset_sec.toFixed(2)}s`
              : '-'}
          </span>
          <span className="text-[10px] text-slate-500 block">ซิงค์ FFT (±55s)</span>
        </div>

        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">Time Saved</span>
          <span className="text-base font-black font-mono text-emerald-300 mt-0.5 block">
            {telemetry?.time_saved_pct != null ? `${telemetry.time_saved_pct.toFixed(1)}%` : '-'}
          </span>
          <span className="text-[10px] text-slate-500 block">ลดเวลาทบทวนคลิป</span>
        </div>

        <div className="bg-[#12192b] border border-slate-800 rounded-xl p-3">
          <span className="text-[10px] text-slate-400 block">Key Confidence</span>
          <span className="text-base font-black font-mono text-cyan-300 mt-0.5 block">
            {telemetry?.key_confidence != null
              ? `${(telemetry.key_confidence * 100).toFixed(0)}%`
              : '-'}
          </span>
          <span className="text-[10px] text-slate-500 truncate block" title={telemetry?.key_algorithm}>
            {telemetry?.key_algorithm ? telemetry.key_algorithm.split('(')[0].trim() : 'HPCP + Tonnetz'}
          </span>
        </div>
      </div>

      {/* กรณีคลิปเก่าที่ยังไม่มีข้อมูลกราฟละเอียด */}
      {!charts ? (
        <div className="p-6 bg-[#12192b] border border-dashed border-slate-700 rounded-2xl text-center space-y-3">
          <BarChart3 className="w-8 h-8 text-slate-500 mx-auto" />
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-200">
              รอบซ้อมนี้ถูกวิเคราะห์ก่อนระบบกราฟละเอียด
            </h4>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              กดปุ่มด้านล่างเพื่อให้ระบบประมวลผลสัญญาณเสียงใหม่และสร้างกราฟ Onset Alignment,
              Bounded DTW, Error Density และ 12-Note Chroma แบบโต้ตอบได้
            </p>
          </div>
          <button
            type="button"
            onClick={onReanalyze}
            disabled={reanalyzing}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:bg-slate-800 text-slate-950 font-bold text-xs transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
            <span>{reanalyzing ? 'กำลังส่งคำสั่ง...' : 'วิเคราะห์ใหม่เพื่อสร้างกราฟละเอียด'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-[11px] text-slate-400 bg-slate-900/70 border border-slate-800/80 px-3.5 py-2 rounded-xl">
            <span className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                แตะตรงจุดใดก็ได้บนกราฟเพื่อข้ามไปเล่นคลิปตรงวินาทีนั้นทันที • กดปุ่ม &quot;วิธีดูกราฟ&quot; บนแต่ละกราฟเพื่อดูคำอธิบายแบบย่อ
              </span>
            </span>
            <span className="font-mono text-slate-300 hidden sm:inline shrink-0 ml-2">
              {bpm} BPM | {charts.mode === 'reference' ? 'เทียบต้นฉบับ' : 'โหมดซ้อมอิสระ'}
            </span>
          </div>

          {/* แถบแนะนำการเลื่อนแนวนอนสำหรับหน้าจอมือถือ */}
          <div className="flex sm:hidden items-center justify-center gap-1.5 text-[11px] text-cyan-300/90 bg-cyan-950/35 border border-cyan-800/50 rounded-xl px-3 py-1.5">
            <MoveHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>ปัดซ้าย-ขวาบนกราฟเพื่อเลื่อนดูรายละเอียดตลอดทั้งเพลง</span>
          </div>

          {/* กราฟ 1: Onset Alignment & Hit/Miss Map */}
          {charts.onset_timeline.length > 1 && (
            <div
              data-tour="stack-chart-onset"
              className="bg-[#101728] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>1. การจับคู่จังหวะหัวโน้ต (Onset Alignment &amp; Hit/Miss Map)</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    เปรียบเทียบคลื่นจังหวะต้นฉบับ (เทาฟ้า) กับที่ซ้อมจริง (เส้นสีหลัก) • จุดเขียว = ตรงจังหวะ, กากบาทแดง = พลาดเกิน ±{charts.tolerance_ms}ms
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleGuide('onset')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition flex items-center gap-1 ${
                      openGuides.onset
                        ? 'bg-cyan-950/80 border-cyan-700 text-cyan-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>วิธีดูกราฟ</span>
                  </button>

                  {charts.onset_markers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowMissedOnly((v) => !v)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] border transition flex items-center gap-1 ${
                        showMissedOnly
                          ? 'bg-rose-950/80 border-rose-700 text-rose-300'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{showMissedOnly ? 'แสดงเฉพาะจุดพลาด' : 'แสดงทุกโน้ต'}</span>
                    </button>
                  )}
                </div>
              </div>

              {openGuides.onset && (
                <div className="bg-slate-950/90 border border-cyan-800/60 rounded-xl p-3 text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300">วิธีอ่านกราฟจังหวะหัวโน้ต</span>
                    <button
                      type="button"
                      onClick={() => toggleGuide('onset')}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ul className="space-y-1 text-[11px] leading-relaxed list-disc pl-4">
                    <li>
                      <strong className="text-slate-100">คลื่นสีเทา vs สีสด:</strong> ยอดแหลมคือจังหวะหัวโน้ต (เช่น ตีกลองหรือดีดคอร์ด) ถ้ายอดทั้ง 2 เส้นขึ้นตรงกันแปลว่าเข้าจังหวะเป๊ะ
                    </li>
                    <li>
                      <strong className="text-emerald-400">จุดสีเขียวด้านบน:</strong> โน้ตที่ตีตรงจังหวะ (คลาดเคลื่อนไม่เกิน ±{charts.tolerance_ms}ms)
                    </li>
                    <li>
                      <strong className="text-rose-400">กากบาทสีแดง:</strong> โน้ตที่ตีหลุดจังหวะหรือตกหล่น กดปุ่ม &quot;แสดงเฉพาะจุดพลาด&quot; เพื่อโฟกัสเฉพาะโน้ตที่หลุดได้
                    </li>
                    <li>
                      <strong className="text-amber-300">แถบสีพื้นหลัง:</strong> ช่วงเวลาที่พลาดติดกันจนระบบคัดเป็น Smart Highlight (แตะบนกราฟเพื่อข้ามไปฟังได้ทันที)
                    </li>
                  </ul>
                </div>
              )}

              <div className="relative w-full">
                {hoverOnsetIdx !== null && charts.onset_timeline[hoverOnsetIdx] && (
                  <div className="absolute right-2 top-1 z-10 bg-slate-950/95 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] font-mono text-slate-200 pointer-events-none shadow-lg">
                    {formatSec(charts.onset_timeline[hoverOnsetIdx].t)} • ต้นฉบับ{' '}
                    {charts.onset_timeline[hoverOnsetIdx].ref.toFixed(0)}% • ซ้อม{' '}
                    {charts.onset_timeline[hoverOnsetIdx].prac.toFixed(0)}%
                  </div>
                )}

                <div className="w-full overflow-x-auto pb-1.5">
                  <div className="min-w-[680px] sm:min-w-0 w-full">
                    <svg
                      viewBox="0 0 800 200"
                      className="w-full h-auto block cursor-crosshair select-none"
                      onMouseLeave={() => setHoverOnsetIdx(null)}
                      onMouseMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const t = xToTime(e.clientX, rect, 800);
                        let bestIdx = 0;
                        let bestDiff = Infinity;
                        charts.onset_timeline.forEach((pt, idx) => {
                          const d = Math.abs(pt.t - t);
                          if (d < bestDiff) {
                            bestDiff = d;
                            bestIdx = idx;
                          }
                        });
                        setHoverOnsetIdx(bestIdx);
                      }}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        onSeek(xToTime(e.clientX, rect, 800));
                      }}
                    >
                      {/* พื้นหลังแถบ Smart Highlights */}
                      {highlightRegions.map((reg) => {
                        const x0 = timeToX(reg.t0, 800);
                        const x1 = Math.max(x0 + 3, timeToX(reg.t1, 800));
                        return (
                          <rect
                            key={reg.id}
                            x={x0}
                            y={18}
                            width={x1 - x0}
                            height={150}
                            fill={reg.type === 'Tempo' ? 'rgba(245,158,11,0.12)' : 'rgba(244,63,94,0.12)'}
                          />
                        );
                      })}

                      {/* เส้นกริดแนวนอน */}
                      {[0, 50, 100].map((v) => {
                        const y = 168 - (v / 100) * 144;
                        return (
                          <g key={v}>
                            <line x1={42} y1={y} x2={786} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                            <text x={36} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b" fontFamily="monospace">
                              {v}%
                            </text>
                          </g>
                        );
                      })}

                      {/* เส้นต้นฉบับ */}
                      {charts.mode === 'reference' && (
                        <polyline
                          fill="none"
                          stroke="#64748b"
                          strokeOpacity="0.65"
                          strokeWidth="1.5"
                          points={charts.onset_timeline
                            .map((p) => `${timeToX(p.t, 800)},${168 - (p.ref / 100) * 144}`)
                            .join(' ')}
                        />
                      )}

                      {/* เส้นซ้อมจริง */}
                      <polyline
                        fill="none"
                        stroke={accentColor}
                        strokeWidth="2"
                        points={charts.onset_timeline
                          .map((p) => `${timeToX(p.t, 800)},${168 - (p.prac / 100) * 144}`)
                          .join(' ')}
                      />

                      {/* จุด Hit / Miss บนเส้นแกนบน */}
                      {charts.onset_markers.map((m, idx) => {
                        if (showMissedOnly && m.ok) return null;
                        const cx = timeToX(m.t, 800);
                        return m.ok ? (
                          <circle key={idx} cx={cx} cy={22} r={2.4} fill="#10b981" fillOpacity="0.85" />
                        ) : (
                          <g key={idx} stroke="#fb7185" strokeWidth="1.5">
                            <line x1={cx - 2.5} y1={29} x2={cx + 2.5} y2={34} />
                            <line x1={cx + 2.5} y1={29} x2={cx - 2.5} y2={34} />
                          </g>
                        );
                      })}

                      {/* เส้น Playhead */}
                      <line
                        x1={playheadX(800)}
                        y1={14}
                        x2={playheadX(800)}
                        y2={170}
                        stroke="#ffffff"
                        strokeWidth="1.6"
                        strokeOpacity="0.9"
                      />

                      {/* แกนเวลา */}
                      {timeTicks.map((t, idx) => (
                        <text
                          key={idx}
                          x={timeToX(t, 800)}
                          y={190}
                          textAnchor="middle"
                          fontSize="11"
                          fill="#94a3b8"
                          fontFamily="monospace"
                        >
                          {formatSec(t)}
                        </text>
                      ))}
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* กราฟ 2: Bounded DTW Tempo Drift */}
          {charts.dtw_drift.length > 1 && (
            <div
              data-tour="stack-chart-drift"
              className="bg-[#101728] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>2. แนวโน้มจังหวะเร่ง-หน่วง (Bounded DTW Tempo Drift ±350ms)</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    ค่าบวก (+ms) = เล่นหน่วง/ช้ากว่าต้นฉบับ (Drag) • ค่าลบ (-ms) = เล่นเร่ง/เร็วกว่าต้นฉบับ (Rush) • แถบสีเขียวคือโซนปลอดภัย ±{charts.tolerance_ms}ms
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => toggleGuide('drift')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border transition flex items-center gap-1 ${
                    openGuides.drift
                      ? 'bg-cyan-950/80 border-cyan-700 text-cyan-300'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>วิธีดูกราฟ</span>
                </button>
              </div>

              {openGuides.drift && (
                <div className="bg-slate-950/90 border border-cyan-800/60 rounded-xl p-3 text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300">วิธีอ่านกราฟจังหวะเร่ง-หน่วง (Tempo Drift)</span>
                    <button
                      type="button"
                      onClick={() => toggleGuide('drift')}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ul className="space-y-1 text-[11px] leading-relaxed list-disc pl-4">
                    <li>
                      <strong className="text-emerald-400">แถบสีเขียวตรงกลาง (±{charts.tolerance_ms}ms):</strong> โซนปลอดภัย เส้นสีเหลืองยิ่งวิ่งใกล้เส้นประ 0 แปลว่าคุมความเร็วได้นิ่งมาก
                    </li>
                    <li>
                      <strong className="text-amber-300">เส้นพุ่งขึ้นด้านบน (+ms):</strong> จังหวะเริ่มช้าหรือหน่วงกว่าต้นฉบับ (Drag)
                    </li>
                    <li>
                      <strong className="text-amber-300">เส้นดิ่งลงด้านล่าง (-ms):</strong> จังหวะเริ่มเร็วหรือเร่งกว่าต้นฉบับ (Rush)
                    </li>
                    <li>
                      <strong className="text-slate-100">ข้อสังเกต:</strong> ระบบล็อกเพดานไว้ที่ ±350ms หากเห็นเส้นพุ่งชนขอบสั้น ๆ อาจเป็นช่วงส่งกลองหรือท่อนพักเสียง
                    </li>
                  </ul>
                </div>
              )}

              <div className="relative w-full">
                {hoverDriftIdx !== null && charts.dtw_drift[hoverDriftIdx] && (
                  <div className="absolute right-2 top-1 z-10 bg-slate-950/95 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] font-mono text-slate-200 pointer-events-none shadow-lg">
                    {formatSec(charts.dtw_drift[hoverDriftIdx].t)} •{' '}
                    <span
                      className={
                        Math.abs(charts.dtw_drift[hoverDriftIdx].drift_ms) <= charts.tolerance_ms
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                      }
                    >
                      {charts.dtw_drift[hoverDriftIdx].drift_ms > 0
                        ? `หน่วง +${charts.dtw_drift[hoverDriftIdx].drift_ms} ms`
                        : charts.dtw_drift[hoverDriftIdx].drift_ms < 0
                          ? `เร่ง ${charts.dtw_drift[hoverDriftIdx].drift_ms} ms`
                          : 'ตรงจังหวะ 0 ms'}
                    </span>
                  </div>
                )}

                <div className="w-full overflow-x-auto pb-1.5">
                  <div className="min-w-[680px] sm:min-w-0 w-full">
                    <svg
                      viewBox="0 0 800 190"
                      className="w-full h-auto block cursor-crosshair select-none"
                      onMouseLeave={() => setHoverDriftIdx(null)}
                      onMouseMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const t = xToTime(e.clientX, rect, 800);
                        let bestIdx = 0;
                        let bestDiff = Infinity;
                        charts.dtw_drift.forEach((pt, idx) => {
                          const d = Math.abs(pt.t - t);
                          if (d < bestDiff) {
                            bestDiff = d;
                            bestIdx = idx;
                          }
                        });
                        setHoverDriftIdx(bestIdx);
                      }}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        onSeek(xToTime(e.clientX, rect, 800));
                      }}
                    >
                      {(() => {
                        const maxMs = 350;
                        const msToY = (ms: number) => 90 - (Math.max(-maxMs, Math.min(maxMs, ms)) / maxMs) * 72;
                        const tolTop = msToY(charts.tolerance_ms);
                        const tolBot = msToY(-charts.tolerance_ms);
                        return (
                          <>
                            {/* โซนปลอดภัย ±tolerance */}
                            <rect
                              x={42}
                              y={tolTop}
                              width={744}
                              height={tolBot - tolTop}
                              fill="rgba(16,185,129,0.10)"
                            />

                            {[-350, -100, 0, 100, 350].map((ms) => {
                              const y = msToY(ms);
                              return (
                                <g key={ms}>
                                  <line
                                    x1={42}
                                    y1={y}
                                    x2={786}
                                    y2={y}
                                    stroke={ms === 0 ? '#94a3b8' : '#1e293b'}
                                    strokeDasharray={ms === 0 ? '4 4' : '2 3'}
                                    strokeWidth={ms === 0 ? 1.2 : 0.9}
                                  />
                                  <text
                                    x={36}
                                    y={y + 4}
                                    textAnchor="end"
                                    fontSize="11"
                                    fill={ms === 0 ? '#cbd5e1' : '#64748b'}
                                    fontFamily="monospace"
                                  >
                                    {ms > 0 ? `+${ms}` : ms}
                                  </text>
                                </g>
                              );
                            })}

                            {/* เส้น DTW Drift */}
                            <polyline
                              fill="none"
                              stroke="#f59e0b"
                              strokeWidth="2.4"
                              strokeLinejoin="round"
                              points={charts.dtw_drift
                                .map((p) => `${timeToX(p.t, 800)},${msToY(p.drift_ms)}`)
                                .join(' ')}
                            />

                            {hoverDriftIdx !== null && charts.dtw_drift[hoverDriftIdx] && (
                              <circle
                                cx={timeToX(charts.dtw_drift[hoverDriftIdx].t, 800)}
                                cy={msToY(charts.dtw_drift[hoverDriftIdx].drift_ms)}
                                r={4.5}
                                fill="#fbbf24"
                                stroke="#0f172a"
                                strokeWidth="2"
                              />
                            )}
                          </>
                        );
                      })()}

                      <line
                        x1={playheadX(800)}
                        y1={14}
                        x2={playheadX(800)}
                        y2={164}
                        stroke="#ffffff"
                        strokeWidth="1.6"
                        strokeOpacity="0.9"
                      />

                      {timeTicks.map((t, idx) => (
                        <text
                          key={idx}
                          x={timeToX(t, 800)}
                          y={182}
                          textAnchor="middle"
                          fontSize="11"
                          fill="#94a3b8"
                          fontFamily="monospace"
                        >
                          {formatSec(t)}
                        </text>
                      ))}
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* กราฟ 3: Error Density (%) & Harmonic Similarity */}
          {charts.window_stats.length > 0 && (
            <div
              data-tour="stack-chart-density"
              className="bg-[#101728] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                    <Crosshair className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>3. ความหนาแน่นจุดพลาดรายช่วงเวลา (Error Density &amp; Harmonic Match)</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    แท่งสีแดง = ช่วงที่พลาดเกินเกณฑ์ {charts.error_threshold_pct}% (ถูกตัดเป็น Smart Highlight) • เส้นสีม่วง = ความตรงของคอร์ดและทำนอง (%)
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleGuide('density')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition flex items-center gap-1 ${
                      openGuides.density
                        ? 'bg-cyan-950/80 border-cyan-700 text-cyan-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>วิธีดูกราฟ</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowHarmonicOverlay((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                      showHarmonicOverlay
                        ? 'bg-purple-950/80 border-purple-700 text-purple-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                    }`}
                  >
                    {showHarmonicOverlay ? 'ซ่อนเส้นคอร์ด (Harmonic)' : 'แสดงเส้นคอร์ด (Harmonic)'}
                  </button>
                </div>
              </div>

              {openGuides.density && (
                <div className="bg-slate-950/90 border border-cyan-800/60 rounded-xl p-3 text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300">วิธีอ่านกราฟความหนาแน่นจุดพลาด &amp; คอร์ด</span>
                    <button
                      type="button"
                      onClick={() => toggleGuide('density')}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ul className="space-y-1 text-[11px] leading-relaxed list-disc pl-4">
                    <li>
                      <strong className="text-rose-400">แท่งสีแดง (ทะลุเส้นประ {charts.error_threshold_pct}%):</strong> ช่วงที่พลาดติดกันเยอะจนระบบตัดเป็นการ์ดแจ้งเตือนในหน้าปกติ
                    </li>
                    <li>
                      <strong className="text-amber-300">แท่งสีส้ม / เทา (ต่ำกว่าเส้นประ):</strong> มีหลุดเล็กน้อยแต่ยังอยู่ในเกณฑ์ที่ยอมรับได้ จึงไม่ขึ้นเป็นการ์ดเตือน
                    </li>
                    <li>
                      <strong className="text-pink-400">แท่งสีชมพู:</strong> ช่วงที่สัญญาณขาดหาย (เช่น หยุดเล่นกลางท่อนหรือเข้าท่อนไม่ทัน)
                    </li>
                    <li>
                      <strong className="text-purple-300">เส้นสีม่วงด้านบน:</strong> ความตรงของคอร์ดและทำนอง ยิ่งอยู่ใกล้ 100% ยิ่งเล่นโน้ตและคอร์ดตรงกับต้นฉบับ
                    </li>
                  </ul>
                </div>
              )}

              <div className="relative w-full">
                {hoverWinIdx !== null && charts.window_stats[hoverWinIdx] && (
                  <div className="absolute right-2 top-1 z-10 bg-slate-950/95 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] font-mono text-slate-200 pointer-events-none shadow-lg">
                    {formatSec(charts.window_stats[hoverWinIdx].t0)}–
                    {formatSec(charts.window_stats[hoverWinIdx].t1)} • พลาด{' '}
                    <span className="text-rose-400">
                      {charts.window_stats[hoverWinIdx].err_pct.toFixed(0)}%
                    </span>{' '}
                    • คอร์ดตรง{' '}
                    <span className="text-purple-300">
                      {charts.window_stats[hoverWinIdx].harm_pct.toFixed(0)}%
                    </span>
                    {charts.window_stats[hoverWinIdx].dropout ? ' • สัญญาณขาดหาย' : ''}
                  </div>
                )}

                <div className="w-full overflow-x-auto pb-1.5">
                  <div className="min-w-[680px] sm:min-w-0 w-full">
                    <svg
                      viewBox="0 0 800 195"
                      className="w-full h-auto block cursor-pointer select-none"
                      onMouseLeave={() => setHoverWinIdx(null)}
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        onSeek(xToTime(e.clientX, rect, 800));
                      }}
                    >
                      {[0, 25, 50, 75, 100].map((v) => {
                        const y = 164 - (v / 100) * 144;
                        return (
                          <g key={v}>
                            <line x1={42} y1={y} x2={786} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                            <text x={36} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b" fontFamily="monospace">
                              {v}%
                            </text>
                          </g>
                        );
                      })}

                      {/* แท่ง Error Density */}
                      {charts.window_stats.map((w, idx) => {
                        const x0 = timeToX(w.t0, 800);
                        const x1 = timeToX(w.t1, 800);
                        const barW = Math.max(4, (x1 - x0) * 0.72);
                        const barH = (w.err_pct / 100) * 144;
                        const isOver = w.err_pct >= charts.error_threshold_pct || w.dropout;
                        return (
                          <rect
                            key={idx}
                            x={x0}
                            y={164 - barH}
                            width={barW}
                            height={barH}
                            rx={1.5}
                            fill={
                              w.dropout
                                ? '#ec4899'
                                : isOver
                                  ? '#f43f5e'
                                  : w.err_pct >= 40
                                    ? '#f59e0b'
                                    : '#334155'
                            }
                            fillOpacity={hoverWinIdx === idx ? 1 : 0.78}
                            onMouseEnter={() => setHoverWinIdx(idx)}
                          />
                        );
                      })}

                      {/* เส้นเกณฑ์ Threshold */}
                      {(() => {
                        const thY = 164 - (charts.error_threshold_pct / 100) * 144;
                        return (
                          <line
                            x1={42}
                            y1={thY}
                            x2={786}
                            y2={thY}
                            stroke="#fb7185"
                            strokeDasharray="5 4"
                            strokeWidth="1.5"
                          />
                        );
                      })()}

                      {/* เส้น Harmonic Similarity */}
                      {showHarmonicOverlay && (
                        <polyline
                          fill="none"
                          stroke="#c084fc"
                          strokeWidth="2"
                          strokeOpacity="0.9"
                          points={charts.window_stats
                            .map(
                              (w) =>
                                `${timeToX((w.t0 + w.t1) / 2, 800)},${164 - (w.harm_pct / 100) * 144}`
                            )
                            .join(' ')}
                        />
                      )}

                      <line
                        x1={playheadX(800)}
                        y1={14}
                        x2={playheadX(800)}
                        y2={166}
                        stroke="#ffffff"
                        strokeWidth="1.6"
                        strokeOpacity="0.9"
                      />

                      {timeTicks.map((t, idx) => (
                        <text
                          key={idx}
                          x={timeToX(t, 800)}
                          y={186}
                          textAnchor="middle"
                          fontSize="11"
                          fill="#94a3b8"
                          fontFamily="monospace"
                        >
                          {formatSec(t)}
                        </text>
                      ))}
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* กราฟ 4: 12-Note Chroma Pitch Profile */}
          {charts.chroma_prac && charts.chroma_prac.length === 12 && (
            <div
              data-tour="stack-chart-chroma"
              className="bg-[#101728] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                    <Music2 className="w-4 h-4 text-purple-400 shrink-0" />
                    <span>4. การกระจายพลังงานตัวโน้ต 12 เสียง (Chroma CQT Profile)</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    แสดงสัดส่วนโน้ตหลักที่ระบบสกัดได้ตลอดทั้งเพลงเพื่อใช้คำนวณคีย์ (แท่งสีม่วง = ซ้อมจริง{charts.chroma_ref ? ', แท่งสีเทา = ต้นฉบับ' : ''})
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {hoverChromaIdx !== null && (
                    <span className="text-[11px] font-mono bg-slate-900 border border-slate-700 px-2.5 py-1 rounded-lg text-purple-300">
                      โน้ต {NOTE_LABELS[hoverChromaIdx]}: ซ้อม {charts.chroma_prac[hoverChromaIdx]}%
                      {charts.chroma_ref ? ` | ต้นฉบับ ${charts.chroma_ref[hoverChromaIdx]}%` : ''}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleGuide('chroma')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition flex items-center gap-1 ${
                      openGuides.chroma
                        ? 'bg-cyan-950/80 border-cyan-700 text-cyan-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>วิธีดูกราฟ</span>
                  </button>
                </div>
              </div>

              {openGuides.chroma && (
                <div className="bg-slate-950/90 border border-cyan-800/60 rounded-xl p-3 text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-cyan-300">วิธีอ่านกราฟพลังงาน 12 ตัวโน้ต (Chroma Profile)</span>
                    <button
                      type="button"
                      onClick={() => toggleGuide('chroma')}
                      className="text-slate-400 hover:text-white p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <ul className="space-y-1 text-[11px] leading-relaxed list-disc pl-4">
                    <li>
                      <strong className="text-slate-100">แกนแนวนอน (C ถึง B):</strong> ตัวโน้ตทั้ง 12 เสียงในระบบดนตรี ยิ่งแท่งสูงแปลว่าโน้ตนั้นถูกเล่นบ่อยและเด่นที่สุดในเพลง
                    </li>
                    <li>
                      <strong className="text-purple-300">แท่งสีม่วง vs แท่งสีเทา:</strong> สีม่วงคือโน้ตจากคลิปซ้อมของเรา สีเทาคือโน้ตจากเพลงต้นฉบับ
                    </li>
                    <li>
                      <strong className="text-emerald-400">วิธีเช็กคีย์:</strong> ถ้าแท่งสีม่วงสูงตรงตำแหน่งเดียวกับแท่งสีเทาแปลว่าเล่นตรงคีย์ แต่ถ้าแท่งสีม่วงย้ายไปโด่งคนละตัวโน้ต แปลว่าคีย์เพี้ยนหรือเล่นคนละคีย์กับต้นฉบับ
                    </li>
                  </ul>
                </div>
              )}

              <div className="w-full overflow-x-auto pb-1">
                <div className="min-w-[380px] sm:min-w-0 grid grid-cols-12 gap-1.5 sm:gap-2 items-end h-40 pt-4 px-1">
                  {NOTE_LABELS.map((note, idx) => {
                    const pracVal = charts.chroma_prac[idx] ?? 0;
                    const refVal = charts.chroma_ref ? charts.chroma_ref[idx] ?? 0 : null;
                    const isHovered = hoverChromaIdx === idx;
                    return (
                      <div
                        key={note}
                        onMouseEnter={() => setHoverChromaIdx(idx)}
                        onMouseLeave={() => setHoverChromaIdx(null)}
                        onClick={() => setHoverChromaIdx((prev) => (prev === idx ? null : idx))}
                        className="flex flex-col items-center h-full justify-end gap-1.5 cursor-pointer"
                      >
                        <div className="w-full flex items-end justify-center gap-0.5 h-28">
                          {refVal !== null && (
                            <div
                              className="w-1/2 rounded-t bg-slate-600/70 transition-all"
                              style={{ height: `${Math.max(4, refVal)}%` }}
                            />
                          )}
                          <div
                            className={`${refVal !== null ? 'w-1/2' : 'w-3/4'} rounded-t transition-all ${
                              isHovered ? 'bg-purple-400' : 'bg-purple-500/85'
                            }`}
                            style={{ height: `${Math.max(4, pracVal)}%` }}
                          />
                        </div>
                        <span
                          className={`text-[11px] font-mono font-bold ${
                            isHovered ? 'text-white' : 'text-slate-400'
                          }`}
                        >
                          {note}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ตารางสรุปค่าตัวเลขเชิงลึกของแต่ละจุดแก้ไข */}
          {telemetry?.highlight_details && telemetry.highlight_details.length > 0 && (
            <div className="bg-[#101728] border border-slate-800 rounded-2xl p-3 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-emerald-400" />
                  <span>ตารางตัวเลขเชิงลึกของจุดแก้ไข ({telemetry.highlight_details.length} จุด)</span>
                </h3>
                <span className="text-[10px] text-slate-400">คลิกแถวเพื่อกระโดดไปฟัง</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-3 font-semibold">ช่วงเวลา</th>
                      <th className="py-2 pr-3 font-semibold">หมวดหมู่</th>
                      <th className="py-2 pr-3 font-semibold">ย่านเสียง</th>
                      <th className="py-2 pr-3 font-semibold text-right">ความรุนแรง</th>
                      <th className="py-2 pr-3 font-semibold text-right">เหลื่อมเฉลี่ย</th>
                      <th className="py-2 font-semibold text-right">คอร์ดตรง</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {telemetry.highlight_details.map((d, idx) => (
                      <tr
                        key={idx}
                        onClick={() => onSeek(Number(d.time_seconds ?? 0))}
                        className="hover:bg-slate-800/50 cursor-pointer transition"
                      >
                        <td className="py-2 pr-3 font-mono text-sky-300 whitespace-nowrap flex items-center gap-1.5">
                          <Play className="w-3 h-3 fill-current shrink-0" />
                          <span>{d.timestamp_str || formatSec(Number(d.time_seconds ?? 0))}</span>
                        </td>
                        <td className="py-2 pr-3 text-slate-200 whitespace-nowrap">
                          {d.error_type || '-'}
                        </td>
                        <td className="py-2 pr-3 text-slate-400 max-w-[200px] truncate">
                          {d.frequency_band || '-'}
                        </td>
                        <td className="py-2 pr-3 font-mono text-right text-rose-300">
                          {d.severity_pct != null ? `${d.severity_pct.toFixed(0)}%` : '-'}
                        </td>
                        <td className="py-2 pr-3 font-mono text-right text-amber-300">
                          {d.avg_dev_ms != null ? `${d.avg_dev_ms.toFixed(0)} ms` : '-'}
                        </td>
                        <td className="py-2 font-mono text-right text-purple-300">
                          {d.harm_sim_pct != null ? `${d.harm_sim_pct.toFixed(0)}%` : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}