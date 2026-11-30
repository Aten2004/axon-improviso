'use client';

import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { X, Share2, Volume2, AlertCircle, RotateCcw, Check } from 'lucide-react';

interface SmartHighlight {
  id: string;
  session_id: string;
  timestamp_str: string;
  timestamp_seconds: number;
  error_type: string;
  description: string;
}

interface SmartHighlightsModalProps {
  session: {
    id: string;
    title: string;
    song_id?: string | null;
    bpm?: number;
    key_signature?: string;
    media_url: string | null;
    media_type: string;
  };
  highlights: SmartHighlight[];
  initialHighlightId: string | null;
  onClose: () => void;
}

const FILTER_TABS: { key: 'All' | 'Tempo' | 'Precision' | 'Key'; label: string }[] = [
  { key: 'All', label: 'ทั้งหมด' },
  { key: 'Tempo', label: 'จังหวะ' },
  { key: 'Precision', label: 'ความแม่นยำ' },
  { key: 'Key', label: 'คีย์เสียง' },
];

function cleanDescriptionText(raw: string): string {
  return (raw || '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/\s*\((?:Harmonic|Percussive|Vocal Mid|Backing Side|Kick Low|Hi-Hat High|Harmonic \/ Vocal Mid)\)/gi, '')
    .replace(/\s*\([^)]*%\s*[^)]*\)/g, '')
    .replace(/\b\d+(\.\d+)?%/g, '')
    .replace(/\bMajor\b/g, 'เมเจอร์')
    .replace(/\bMinor\b/g, 'ไมเนอร์')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export default function SmartHighlightsModal({
  session,
  highlights,
  initialHighlightId,
  onClose,
}: SmartHighlightsModalProps) {
  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState<'All' | 'Tempo' | 'Precision' | 'Key'>('All');
  const [selectedId, setSelectedId] = useState<string>(
    initialHighlightId || (highlights[0]?.id ?? '')
  );
  const [copied, setCopied] = useState(false);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  const isVideo =
    session.media_type === 'video' ||
    /\.(mp4|mov|webm|mkv|avi)(\?|$)/i.test(session.media_url || '');

  const seekMedia = (seconds: number, id: string) => {
    setSelectedId(id);
    if (mediaRef.current) {
      mediaRef.current.currentTime = Math.max(0, seconds - 1);
      mediaRef.current.play().catch(() => {});
    }
  };

  const formatErrorLabel = (errType: string) => {
    if (errType === 'Key') return 'คีย์ / ระดับเสียง';
    if (errType === 'Tempo') return 'จังหวะเร่ง-ช้า';
    return 'ความแม่นยำการเข้าท่อน';
  };

  const filteredHighlights = highlights.filter((h) => {
    if (activeFilter === 'All') return true;
    if (activeFilter === 'Tempo')
      return (
        h.error_type.includes('จังหวะ') ||
        h.error_type.includes('Tempo') ||
        h.error_type.includes('คร่อม')
      );
    if (activeFilter === 'Precision')
      return (
        h.error_type.includes('คลาดเคลื่อน') ||
        h.error_type.includes('Precision') ||
        h.error_type.includes('Onset')
      );
    if (activeFilter === 'Key')
      return (
        h.error_type.includes('คีย์') ||
        h.error_type.includes('Key') ||
        h.error_type.includes('ระดับเสียง')
      );
    return true;
  });

  const handleShareTimestamps = async () => {
    const lines = [
      `จุดแก้ไขการซ้อม: ${session.title} (${filteredHighlights.length} จุด)`,
      ...filteredHighlights.map(
        (h, i) =>
          `${i + 1}. [${h.timestamp_str}] ${formatErrorLabel(h.error_type)} - ${cleanDescriptionText(h.description)}`
      ),
    ];
    const shareText = lines.join('\n');

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: session.title, text: shareText });
        return;
      } catch {
        // ข้ามไปคัดลอกข้อความแทน
      }
    }

    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ไม่รองรับคลิปบอร์ด
    }
  };

  const handlePracticeAgain = () => {
    onClose();
    const params = new URLSearchParams();
    if (session.song_id) params.set('songId', session.song_id);
    if (session.title) params.set('song', session.title);
    if (session.bpm) params.set('bpm', String(session.bpm));
    if (session.key_signature) params.set('key', session.key_signature);
    router.push(`/practice?${params.toString()}`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-lg bg-[#0e1626] border border-slate-800 rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col max-h-[90vh] overflow-y-auto">
        {/* แถบหัวข้อ */}
        <div className="flex justify-between items-center mb-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white">ไฮไลต์จุดสำคัญการซ้อม</h3>
            <span className="text-[11px] text-slate-400 font-mono">รอบซ้อม: {session.title}</span>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* กล่องเล่นสื่อ */}
        <div className="relative w-full aspect-video bg-black rounded-xl overflow-hidden border border-slate-800 flex items-center justify-center">
          {session.media_url ? (
            isVideo ? (
              <video
                ref={mediaRef as React.RefObject<HTMLVideoElement>}
                src={session.media_url}
                className="w-full h-full object-contain"
                controls
                playsInline
              />
            ) : (
              <div className="flex flex-col items-center justify-center space-y-3 p-4 w-full">
                <Volume2 className="w-8 h-8 text-rose-400" />
                <audio
                  ref={mediaRef as React.RefObject<HTMLAudioElement>}
                  src={session.media_url}
                  className="w-full"
                  controls
                />
              </div>
            )
          ) : (
            <div className="flex flex-col items-center text-slate-500 text-xs">
              <AlertCircle className="w-6 h-6 mb-1 text-slate-600" />
              <span>ไม่พบไฟล์สื่อที่บันทึกไว้ในรอบซ้อมนี้</span>
            </div>
          )}
        </div>

        {/* แท็บกรองประเภทข้อผิดพลาด */}
        <div className="flex bg-slate-900/80 p-1 rounded-xl border border-slate-800 text-[11px] my-3">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveFilter(tab.key)}
              className={`flex-1 py-1 rounded-lg font-medium transition ${
                activeFilter === tab.key
                  ? 'bg-slate-800 text-white font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* รายการจุดบกพร่องจริงจากฐานข้อมูล */}
        <div className="space-y-2 mb-3">
          <span className="text-[11px] text-slate-400 font-medium block">
            จุดบกพร่องที่ตรวจพบ ({filteredHighlights.length} รายการ):
          </span>

          {filteredHighlights.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">ไม่มีข้อผิดพลาดในหมวดหมู่นี้</p>
          ) : (
            filteredHighlights.map((item) => (
              <div
                key={item.id}
                onClick={() => seekMedia(item.timestamp_seconds, item.id)}
                className={`p-2.5 rounded-xl border text-xs cursor-pointer transition flex items-start space-x-2.5 ${
                  selectedId === item.id
                    ? 'bg-rose-950/40 border-rose-500 text-slate-100 shadow-sm'
                    : 'bg-[#141f33] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span className="font-mono font-bold text-rose-400 bg-rose-950/80 border border-rose-900 px-1.5 py-0.5 rounded text-[11px]">
                  {item.timestamp_str}
                </span>
                <div className="flex-1">
                  <span className="font-semibold block text-slate-200">
                    {formatErrorLabel(item.error_type)}
                  </span>
                  <span className="text-slate-400 text-[11px] leading-snug">
                    {cleanDescriptionText(item.description)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* แถบปุ่มคำสั่ง */}
        <div className="flex space-x-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={handleShareTimestamps}
            className="flex-1 py-2.5 border border-slate-700 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800 flex items-center justify-center space-x-1.5 transition shadow-sm"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">คัดลอกจุดแก้แล้ว</span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5" />
                <span>แชร์ช่วงเวลาจุดแก้ไข</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePracticeAgain}
            className="flex-1 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-xl text-xs transition flex items-center justify-center space-x-1.5 shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>ซ้อมใหม่อีกรอบ</span>
          </button>
        </div>
      </div>
    </div>
  );
}