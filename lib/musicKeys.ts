export type KeyMode = 'Major' | 'Minor';

export interface MusicKeyInfo {
  id: string;           // เช่น "G Major", "E Minor"
  label: string;        // เช่น "G", "Em"
  enharmonic?: string;  // เช่น "F# / Gb"
  semitone: number;     // 0 - 11 (C = 0)
  mode: KeyMode;
  relative: string;     // คีย์คู่ขนาน เช่น "Em" สำหรับ G Major
  chords: {
    degree: string;     // I, ii, iii, IV, V, vi, vii°
    name: string;       // เช่น G, Am, Bm, C, D, Em, F#dim
  }[];
}

export const MAJOR_KEYS: MusicKeyInfo[] = [
  {
    id: 'C Major', label: 'C', semitone: 0, mode: 'Major', relative: 'Am',
    chords: [
      { degree: 'I', name: 'C' }, { degree: 'ii', name: 'Dm' }, { degree: 'iii', name: 'Em' },
      { degree: 'IV', name: 'F' }, { degree: 'V', name: 'G' }, { degree: 'vi', name: 'Am' }, { degree: 'vii°', name: 'Bdim' }
    ]
  },
  {
    id: 'Db Major', label: 'Db', enharmonic: 'C#', semitone: 1, mode: 'Major', relative: 'Bbm',
    chords: [
      { degree: 'I', name: 'Db' }, { degree: 'ii', name: 'Ebm' }, { degree: 'iii', name: 'Fm' },
      { degree: 'IV', name: 'Gb' }, { degree: 'V', name: 'Ab' }, { degree: 'vi', name: 'Bbm' }, { degree: 'vii°', name: 'Cdim' }
    ]
  },
  {
    id: 'D Major', label: 'D', semitone: 2, mode: 'Major', relative: 'Bm',
    chords: [
      { degree: 'I', name: 'D' }, { degree: 'ii', name: 'Em' }, { degree: 'iii', name: 'F#m' },
      { degree: 'IV', name: 'G' }, { degree: 'V', name: 'A' }, { degree: 'vi', name: 'Bm' }, { degree: 'vii°', name: 'C#dim' }
    ]
  },
  {
    id: 'Eb Major', label: 'Eb', enharmonic: 'D#', semitone: 3, mode: 'Major', relative: 'Cm',
    chords: [
      { degree: 'I', name: 'Eb' }, { degree: 'ii', name: 'Fm' }, { degree: 'iii', name: 'Gm' },
      { degree: 'IV', name: 'Ab' }, { degree: 'V', name: 'Bb' }, { degree: 'vi', name: 'Cm' }, { degree: 'vii°', name: 'Ddim' }
    ]
  },
  {
    id: 'E Major', label: 'E', semitone: 4, mode: 'Major', relative: 'C#m',
    chords: [
      { degree: 'I', name: 'E' }, { degree: 'ii', name: 'F#m' }, { degree: 'iii', name: 'G#m' },
      { degree: 'IV', name: 'A' }, { degree: 'V', name: 'B' }, { degree: 'vi', name: 'C#m' }, { degree: 'vii°', name: 'D#dim' }
    ]
  },
  {
    id: 'F Major', label: 'F', semitone: 5, mode: 'Major', relative: 'Dm',
    chords: [
      { degree: 'I', name: 'F' }, { degree: 'ii', name: 'Gm' }, { degree: 'iii', name: 'Am' },
      { degree: 'IV', name: 'Bb' }, { degree: 'V', name: 'C' }, { degree: 'vi', name: 'Dm' }, { degree: 'vii°', name: 'Edim' }
    ]
  },
  {
    id: 'Gb Major', label: 'Gb', enharmonic: 'F#', semitone: 6, mode: 'Major', relative: 'Ebm',
    chords: [
      { degree: 'I', name: 'Gb' }, { degree: 'ii', name: 'Abm' }, { degree: 'iii', name: 'Bbm' },
      { degree: 'IV', name: 'Cb' }, { degree: 'V', name: 'Db' }, { degree: 'vi', name: 'Ebm' }, { degree: 'vii°', name: 'Fdim' }
    ]
  },
  {
    id: 'G Major', label: 'G', semitone: 7, mode: 'Major', relative: 'Em',
    chords: [
      { degree: 'I', name: 'G' }, { degree: 'ii', name: 'Am' }, { degree: 'iii', name: 'Bm' },
      { degree: 'IV', name: 'C' }, { degree: 'V', name: 'D' }, { degree: 'vi', name: 'Em' }, { degree: 'vii°', name: 'F#dim' }
    ]
  },
  {
    id: 'Ab Major', label: 'Ab', enharmonic: 'G#', semitone: 8, mode: 'Major', relative: 'Fm',
    chords: [
      { degree: 'I', name: 'Ab' }, { degree: 'ii', name: 'Bbm' }, { degree: 'iii', name: 'Cm' },
      { degree: 'IV', name: 'Db' }, { degree: 'V', name: 'Eb' }, { degree: 'vi', name: 'Fm' }, { degree: 'vii°', name: 'Gdim' }
    ]
  },
  {
    id: 'A Major', label: 'A', semitone: 9, mode: 'Major', relative: 'F#m',
    chords: [
      { degree: 'I', name: 'A' }, { degree: 'ii', name: 'Bm' }, { degree: 'iii', name: 'C#m' },
      { degree: 'IV', name: 'D' }, { degree: 'V', name: 'E' }, { degree: 'vi', name: 'F#m' }, { degree: 'vii°', name: 'G#dim' }
    ]
  },
  {
    id: 'Bb Major', label: 'Bb', enharmonic: 'A#', semitone: 10, mode: 'Major', relative: 'Gm',
    chords: [
      { degree: 'I', name: 'Bb' }, { degree: 'ii', name: 'Cm' }, { degree: 'iii', name: 'Dm' },
      { degree: 'IV', name: 'Eb' }, { degree: 'V', name: 'F' }, { degree: 'vi', name: 'Gm' }, { degree: 'vii°', name: 'Adim' }
    ]
  },
  {
    id: 'B Major', label: 'B', semitone: 11, mode: 'Major', relative: 'G#m',
    chords: [
      { degree: 'I', name: 'B' }, { degree: 'ii', name: 'C#m' }, { degree: 'iii', name: 'D#m' },
      { degree: 'IV', name: 'E' }, { degree: 'V', name: 'F#' }, { degree: 'vi', name: 'G#m' }, { degree: 'vii°', name: 'A#dim' }
    ]
  },
];

export const MINOR_KEYS: MusicKeyInfo[] = [
  {
    id: 'C Minor', label: 'Cm', semitone: 0, mode: 'Minor', relative: 'Eb',
    chords: [
      { degree: 'i', name: 'Cm' }, { degree: 'ii°', name: 'Ddim' }, { degree: 'III', name: 'Eb' },
      { degree: 'iv', name: 'Fm' }, { degree: 'v', name: 'Gm' }, { degree: 'VI', name: 'Ab' }, { degree: 'VII', name: 'Bb' }
    ]
  },
  {
    id: 'C# Minor', label: 'C#m', enharmonic: 'Dbm', semitone: 1, mode: 'Minor', relative: 'E',
    chords: [
      { degree: 'i', name: 'C#m' }, { degree: 'ii°', name: 'D#dim' }, { degree: 'III', name: 'E' },
      { degree: 'iv', name: 'F#m' }, { degree: 'v', name: 'G#m' }, { degree: 'VI', name: 'A' }, { degree: 'VII', name: 'B' }
    ]
  },
  {
    id: 'D Minor', label: 'Dm', semitone: 2, mode: 'Minor', relative: 'F',
    chords: [
      { degree: 'i', name: 'Dm' }, { degree: 'ii°', name: 'Edim' }, { degree: 'III', name: 'F' },
      { degree: 'iv', name: 'Gm' }, { degree: 'v', name: 'Am' }, { degree: 'VI', name: 'Bb' }, { degree: 'VII', name: 'C' }
    ]
  },
  {
    id: 'Eb Minor', label: 'Ebm', enharmonic: 'D#m', semitone: 3, mode: 'Minor', relative: 'Gb',
    chords: [
      { degree: 'i', name: 'Ebm' }, { degree: 'ii°', name: 'Fdim' }, { degree: 'III', name: 'Gb' },
      { degree: 'iv', name: 'Abm' }, { degree: 'v', name: 'Bbm' }, { degree: 'VI', name: 'Cb' }, { degree: 'VII', name: 'Db' }
    ]
  },
  {
    id: 'E Minor', label: 'Em', semitone: 4, mode: 'Minor', relative: 'G',
    chords: [
      { degree: 'i', name: 'Em' }, { degree: 'ii°', name: 'F#dim' }, { degree: 'III', name: 'G' },
      { degree: 'iv', name: 'Am' }, { degree: 'v', name: 'Bm' }, { degree: 'VI', name: 'C' }, { degree: 'VII', name: 'D' }
    ]
  },
  {
    id: 'F Minor', label: 'Fm', semitone: 5, mode: 'Minor', relative: 'Ab',
    chords: [
      { degree: 'i', name: 'Fm' }, { degree: 'ii°', name: 'Gdim' }, { degree: 'III', name: 'Ab' },
      { degree: 'iv', name: 'Bbm' }, { degree: 'v', name: 'Cm' }, { degree: 'VI', name: 'Db' }, { degree: 'VII', name: 'Eb' }
    ]
  },
  {
    id: 'F# Minor', label: 'F#m', enharmonic: 'Gbm', semitone: 6, mode: 'Minor', relative: 'A',
    chords: [
      { degree: 'i', name: 'F#m' }, { degree: 'ii°', name: 'G#dim' }, { degree: 'III', name: 'A' },
      { degree: 'iv', name: 'Bm' }, { degree: 'v', name: 'C#m' }, { degree: 'VI', name: 'D' }, { degree: 'VII', name: 'E' }
    ]
  },
  {
    id: 'G Minor', label: 'Gm', semitone: 7, mode: 'Minor', relative: 'Bb',
    chords: [
      { degree: 'i', name: 'Gm' }, { degree: 'ii°', name: 'Adim' }, { degree: 'III', name: 'Bb' },
      { degree: 'iv', name: 'Cm' }, { degree: 'v', name: 'Dm' }, { degree: 'VI', name: 'Eb' }, { degree: 'VII', name: 'F' }
    ]
  },
  {
    id: 'G# Minor', label: 'G#m', enharmonic: 'Abm', semitone: 8, mode: 'Minor', relative: 'B',
    chords: [
      { degree: 'i', name: 'G#m' }, { degree: 'ii°', name: 'A#dim' }, { degree: 'III', name: 'B' },
      { degree: 'iv', name: 'C#m' }, { degree: 'v', name: 'D#m' }, { degree: 'VI', name: 'E' }, { degree: 'VII', name: 'F#' }
    ]
  },
  {
    id: 'A Minor', label: 'Am', semitone: 9, mode: 'Minor', relative: 'C',
    chords: [
      { degree: 'i', name: 'Am' }, { degree: 'ii°', name: 'Bdim' }, { degree: 'III', name: 'C' },
      { degree: 'iv', name: 'Dm' }, { degree: 'v', name: 'Em' }, { degree: 'VI', name: 'F' }, { degree: 'VII', name: 'G' }
    ]
  },
  {
    id: 'Bb Minor', label: 'Bbm', enharmonic: 'A#m', semitone: 10, mode: 'Minor', relative: 'Db',
    chords: [
      { degree: 'i', name: 'Bbm' }, { degree: 'ii°', name: 'Cdim' }, { degree: 'III', name: 'Db' },
      { degree: 'iv', name: 'Ebm' }, { degree: 'v', name: 'Fm' }, { degree: 'VI', name: 'Gb' }, { degree: 'VII', name: 'Ab' }
    ]
  },
  {
    id: 'B Minor', label: 'Bm', semitone: 11, mode: 'Minor', relative: 'D',
    chords: [
      { degree: 'i', name: 'Bm' }, { degree: 'ii°', name: 'C#dim' }, { degree: 'III', name: 'D' },
      { degree: 'iv', name: 'Em' }, { degree: 'v', name: 'F#m' }, { degree: 'VI', name: 'G' }, { degree: 'VII', name: 'A' }
    ]
  },
];

export const ALL_KEYS: MusicKeyInfo[] = [...MAJOR_KEYS, ...MINOR_KEYS];

/**
 * แปลงค่าคีย์ทุกรูปแบบจาก DB หรือ Python (เช่น "G", "G maj", "F#", "C#m", "A minor")
 * ให้ตรงกับ id มาตรฐานใน ALL_KEYS เพื่อแก้บัคเด้งกลับไป C
 */
export function normalizeKeyId(raw?: string | null): string {
  if (!raw) return 'C Major';
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const direct = ALL_KEYS.find(
    (k) =>
      k.id.toLowerCase() === cleaned.toLowerCase() ||
      k.label.toLowerCase() === cleaned.toLowerCase() ||
      (k.enharmonic && k.enharmonic.toLowerCase() === cleaned.toLowerCase())
  );
  if (direct) return direct.id;

  const isMinor = /m($|\s|in)/i.test(cleaned) && !/maj/i.test(cleaned);
  const rootMatch = cleaned.match(/^([A-G][#b]?)/i);
  if (!rootMatch) return 'C Major';

  const rootMap: Record<string, number> = {
    C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5,
    'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11,
  };
  const semi = rootMap[rootMatch[1].toUpperCase()];
  if (semi === undefined) return 'C Major';

  const pool = isMinor ? MINOR_KEYS : MAJOR_KEYS;
  return pool.find((k) => k.semitone === semi)?.id ?? 'C Major';
}

export function getKeyInfo(raw?: string | null): MusicKeyInfo {
  const id = normalizeKeyId(raw);
  return ALL_KEYS.find((k) => k.id === id) ?? MAJOR_KEYS[0];
}