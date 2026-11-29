'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ChevronUp, Music2, X } from 'lucide-react';
import {
  MAJOR_KEYS,
  MINOR_KEYS,
  KeyMode,
  getKeyInfo,
  normalizeKeyId,
} from '@/lib/musicKeys';

interface KeySelectorProps {
  value: string;
  onChange: (newKeyId: string) => void;
  originalKey?: string;
  label?: string;
}

export default function KeySelector({
  value,
  onChange,
  originalKey,
  label = 'คีย์เพลง',
}: KeySelectorProps) {
  const normalized = normalizeKeyId(value);
  const selectedInfo = getKeyInfo(normalized);
  const origInfo = originalKey ? getKeyInfo(originalKey) : null;

  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<KeyMode>(selectedInfo.mode);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMode(selectedInfo.mode);
  }, [selectedInfo.mode]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleTouchOutsideFallback(handleClickOutside));
    };
  }, []);

  const keysToShow = mode === 'Major' ? MAJOR_KEYS : MINOR_KEYS;

  const getModeThaiLabel = (m: KeyMode) => (m === 'Major' ? 'เมเจอร์' : 'ไมเนอร์');

  const getSemitoneDiffLabel = (semitone: number, keyMode: KeyMode) => {
    if (!origInfo || origInfo.mode !== keyMode) return null;
    let diff = (semitone - origInfo.semitone + 12) % 12;
    if (diff === 0) return '(ต้นฉบับ)';
    if (diff > 6) diff -= 12;
    return diff > 0 ? `(+${diff})` : `(${diff})`;
  };

  return (
    <div ref={containerRef} className="relative w-full">
      {label && (
        <label className="block text-xs font-medium text-zinc-400 mb-1.5">
          {label}
        </label>
      )}

      {/* Drop-up Panel */}
      {isOpen && (
        <div className="absolute bottom-full left-0 mb-2 z-50 w-full min-w-[290px] sm:min-w-[340px] rounded-2xl bg-zinc-950 border border-zinc-700 shadow-2xl p-3.5">
          {/* Header พร้อมปุ่มปิด (X) */}
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-bold text-zinc-200">เลือกคีย์เพลง</span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              title="ปิดหน้าต่างเลือกคีย์"
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* เมเจอร์ / ไมเนอร์ Toggle */}
          <div className="grid grid-cols-2 gap-1.5 p-1 mb-3 rounded-xl bg-zinc-900 border border-zinc-800">
            {(['Major', 'Minor'] as KeyMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`py-1.5 text-xs font-semibold rounded-lg transition ${
                  mode === m
                    ? 'bg-red-600 text-white shadow'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {getModeThaiLabel(m)}
              </button>
            ))}
          </div>

          {/* 4x3 Grid of 12 Keys (เลือกแล้วไม่ปิดหน้าต่าง) */}
          <div className="grid grid-cols-4 gap-2">
            {keysToShow.map((k) => {
              const isSelected = k.id === selectedInfo.id;
              const diffLabel = getSemitoneDiffLabel(k.semitone, k.mode);

              return (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => {
                    onChange(k.id);
                  }}
                  className={`flex flex-col items-center justify-center py-2.5 px-1 rounded-xl border text-center transition ${
                    isSelected
                      ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-600/20'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800'
                  }`}
                >
                  <span className="text-sm font-bold leading-tight">{k.label}</span>
                  {k.enharmonic && (
                    <span className={`text-[10px] ${isSelected ? 'text-red-100' : 'text-zinc-500'}`}>
                      {k.enharmonic}
                    </span>
                  )}
                  {diffLabel && (
                    <span className={`text-[10px] mt-0.5 ${isSelected ? 'text-white/90' : 'text-zinc-400'}`}>
                      {diffLabel}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* ตัวอย่างคอร์ดในคีย์ที่เลือก */}
          <div className="mt-3 pt-3 border-t border-zinc-800">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-2">
              <span>
                คอร์ดในคีย์ <strong className="text-white">{selectedInfo.id}</strong>
              </span>
              <span>
                คีย์สัมพันธ์: <strong className="text-zinc-200">{selectedInfo.relative}</strong>
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {selectedInfo.chords.map((c) => (
                <div
                  key={c.degree}
                  className="flex flex-col items-center py-1.5 rounded-lg bg-zinc-900 border border-zinc-800"
                >
                  <span className="text-[10px] text-zinc-500">{c.degree}</span>
                  <span className="text-xs font-semibold text-white">{c.name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-red-500/60 text-white transition"
      >
        <div className="flex items-center gap-2">
          <Music2 className="w-4 h-4 text-red-500" />
          <span className="font-semibold">
            คีย์: {selectedInfo.label}
            {selectedInfo.enharmonic ? ` / ${selectedInfo.enharmonic}` : ''}
          </span>
          <span className="text-xs px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300">
            {getModeThaiLabel(selectedInfo.mode)}
          </span>
        </div>
        <ChevronUp
          className={`w-4 h-4 text-zinc-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>
    </div>
  );
}

function handleTouchOutsideFallback(fn: (e: MouseEvent | TouchEvent) => void) {
  return fn;
}