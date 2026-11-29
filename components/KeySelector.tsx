'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ChevronDown, Music2 } from 'lucide-react';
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
  originalKey?: string; // ถ้าส่งมา จะแสดง (Ori) และค่า +/- semitone แบบในภาพตัวอย่าง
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
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const keysToShow = mode === 'Major' ? MAJOR_KEYS : MINOR_KEYS;

  const getSemitoneDiffLabel = (semitone: number, keyMode: KeyMode) => {
    if (!origInfo || origInfo.mode !== keyMode) return null;
    let diff = (semitone - origInfo.semitone + 12) % 12;
    if (diff === 0) return '(Ori)';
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

      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-red-500/60 text-white transition"
      >
        <div className="flex items-center gap-2">
          <Music2 className="w-4 h-4 text-red-500" />
          <span className="font-semibold">
            Key: {selectedInfo.label}
            {selectedInfo.enharmonic ? ` / ${selectedInfo.enharmonic}` : ''}
          </span>
          <span className="text-xs px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300">
            {selectedInfo.mode}
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-zinc-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <div className="absolute z-50 mt-2 w-full min-w-[300px] sm:min-w-[340px] rounded-2xl bg-zinc-950 border border-zinc-700 shadow-2xl p-3.5">
          {/* Major / Minor Toggle */}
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
                {m}
              </button>
            ))}
          </div>

          {/* 4x3 Grid of 12 Keys */}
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
                    setIsOpen(false);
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

          {/* Chords Preview in Selected Key */}
          <div className="mt-3 pt-3 border-t border-zinc-800">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-2">
              <span>คอร์ดในคีย์ <strong className="text-white">{selectedInfo.id}</strong></span>
              <span>Relative: <strong className="text-zinc-200">{selectedInfo.relative}</strong></span>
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
    </div>
  );
}