import os
import re
import io
import hmac
import time
import threading
import tempfile
from datetime import datetime, timezone, timedelta
from urllib.parse import urlparse, unquote
import requests
import numpy as np
import scipy.signal as signal
import scipy.ndimage as ndimage
import soundfile as sf
import librosa
import subprocess
import imageio_ffmpeg
from supabase import create_client, Client

try:
    import boto3
    from botocore.exceptions import ClientError
except ImportError:
    boto3 = None
    ClientError = Exception

# รองรับ Essentia อัตโนมัติหากติดตั้งในเครื่อง (Linux/WSL/Conda) และมี HPCP Fallback สำหรับ Windows 11
try:
    import essentia.standard as es
    HAS_ESSENTIA = True
except ImportError:
    HAS_ESSENTIA = False

# ==============================================================================
# 1. การตั้งค่าระบบ และการเชื่อมต่อ Supabase
# ==============================================================================
from dotenv import load_dotenv, find_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, "..", ".env.local"))
load_dotenv(os.path.join(BASE_DIR, "..", ".env"))
load_dotenv(find_dotenv(usecwd=True))

SUPABASE_URL = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
SUPABASE_KEY = (
    os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    or os.environ.get("SUPABASE_ANON_KEY")
)

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("❌ ไม่พบค่า Supabase URL หรือ Key กรุณาตรวจสอบไฟล์ .env.local")

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

TARGET_SR = 22050
HOP_LENGTH = 512
STORAGE_BUCKET = "song-references"
STEM_AUDIO_FORMAT = os.environ.get("STEM_AUDIO_FORMAT", "mp3").strip().lower()
STEM_MP3_BITRATE = os.environ.get("STEM_MP3_BITRATE", "192k").strip()
MAX_MEDIA_BYTES = int(os.environ.get("MAX_MEDIA_BYTES", str(100 * 1024 * 1024)))
MAX_AUDIO_DURATION_SEC = float(os.environ.get("MAX_AUDIO_DURATION_SEC", "600"))
AUDIO_ENGINE_SECRET = os.environ.get("AUDIO_ENGINE_SECRET", "").strip()
CORS_ALLOW_ORIGINS = [
    o.strip() for o in os.environ.get("CORS_ALLOW_ORIGINS", "*").split(",") if o.strip()
] or ["*"]
ENGINE_PORT = int(os.environ.get("PORT", "8000"))
FEATURE_CACHE_DIR = os.path.join(tempfile.gettempdir(), "axon_feature_cache")

S3_BUCKET = os.environ.get("S3_BUCKET", "").strip()
S3_REGION = os.environ.get("S3_REGION", "ap-southeast-1").strip()
S3_ACCESS_KEY_ID = os.environ.get("S3_ACCESS_KEY_ID", "").strip()
S3_SECRET_ACCESS_KEY = os.environ.get("S3_SECRET_ACCESS_KEY", "").strip()
S3_ENDPOINT = os.environ.get("S3_ENDPOINT", "").strip()
S3_PUBLIC_BASE_URL = os.environ.get("S3_PUBLIC_BASE_URL", "").strip().rstrip("/")

POLL_ACTIVE_SEC = float(os.environ.get("POLL_ACTIVE_SEC", "2.5"))
POLL_IDLE_MAX_SEC = float(os.environ.get("POLL_IDLE_MAX_SEC", "15.0"))
POLL_ACTIVE_HOLD_SEC = float(os.environ.get("POLL_ACTIVE_HOLD_SEC", "60.0"))

s3_client = None
if S3_BUCKET and boto3 is not None:
    _s3_kwargs = {"region_name": S3_REGION}
    if S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY:
        _s3_kwargs["aws_access_key_id"] = S3_ACCESS_KEY_ID
        _s3_kwargs["aws_secret_access_key"] = S3_SECRET_ACCESS_KEY
    if S3_ENDPOINT:
        _s3_kwargs["endpoint_url"] = S3_ENDPOINT
    s3_client = boto3.client("s3", **_s3_kwargs)

FAILED_SONG_IDS = set()
FAILED_SESSION_IDS = set()
PROCESSING_LOCK = threading.Lock()
LAST_JOB_MONO = time.monotonic()
POLL_WAKE_EVENT = threading.Event()

NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
ENHARMONIC_TO_SHARP = {
    'C': 'C', 'B#': 'C',
    'C#': 'C#', 'DB': 'C#',
    'D': 'D',
    'D#': 'D#', 'EB': 'D#',
    'E': 'E', 'FB': 'E',
    'F': 'F', 'E#': 'F',
    'F#': 'F#', 'GB': 'F#',
    'G': 'G',
    'G#': 'G#', 'AB': 'G#',
    'A': 'A',
    'A#': 'A#', 'BB': 'A#',
    'B': 'B', 'CB': 'B',
}

# Key Profiles จากงานวิจัย (Krumhansl-Schmuckler & Temperley)
KS_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KS_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 2.69, 3.34, 3.17, 3.42])
TEMP_MAJOR = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0])
TEMP_MINOR = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0])

# Precompute Tonnetz Reference Basis (24 คีย์)
TONNETZ_BASIS = []
KEY_NAMES_24 = []
for _i in range(12):
    _maj_c = np.roll(TEMP_MAJOR, _i).reshape(12, 1)
    _min_c = np.roll(TEMP_MINOR, _i).reshape(12, 1)
    TONNETZ_BASIS.append(librosa.feature.tonnetz(chroma=_maj_c).flatten())
    KEY_NAMES_24.append(f"{NOTES[_i]} Major")
    TONNETZ_BASIS.append(librosa.feature.tonnetz(chroma=_min_c).flatten())
    KEY_NAMES_24.append(f"{NOTES[_i]} Minor")
TONNETZ_BASIS = np.array(TONNETZ_BASIS)


# ==============================================================================
# 2. ฟังก์ชันจัดการชื่อไฟล์ โหลดเสียง และแยกสัญญาณ 7 แทร็ก (Separation-First)
# ==============================================================================
def make_safe_song_slug(raw_name: str, song_id: str) -> str:
    """สร้างชื่อโฟลเดอร์และคำนำหน้าไฟล์ให้ระบุชัดเจนว่าเป็นของเพลงไหนและไม่ซ้ำกัน"""
    safe_name = re.sub(r'[^a-zA-Z0-9_\-]', '_', raw_name or '')
    safe_name = re.sub(r'_+', '_', safe_name).strip('_')
    if not safe_name:
        safe_name = "song"
    return f"{safe_name[:28]}_{song_id[:8]}"


def format_timestamp(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    mins = int(seconds // 60)
    secs = seconds % 60
    return f"{mins:02d}:{secs:05.2f}"


def format_mmss(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    mins = int(seconds // 60)
    secs = int(seconds % 60)
    return f"{mins:02d}:{secs:02d}"


def convert_to_standard_wav(input_path: str, sample_rate: int = TARGET_SR) -> str:
    """
    แปลงไฟล์เสียง/วิดีโอทุกนามสกุล (.mp4, .m4a, .mov, .webm, .3gp, .mp3, .ogg, .wav ที่ไม่ใช่ PCM)
    ให้เป็น Standard Stereo PCM WAV 16-bit ด้วย imageio-ffmpeg พร้อมบังคับ UTF-8 ป้องกัน UnicodeDecodeError บน Windows
    """
    fd, out_wav_path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i", input_path,
        "-vn",                   # ตัดภาพวิดีโอออก เอาเฉพาะเสียง
        "-acodec", "pcm_s16le",  # มาตรฐาน 16-bit PCM WAV ที่ soundfile/librosa อ่านได้ 100%
        "-ar", str(sample_rate),
        "-ac", "2",              # คง Stereo 2 ch สำหรับ Mid-Side Separation
        out_wav_path,
    ]

    result = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode != 0:
        if os.path.exists(out_wav_path):
            try:
                os.remove(out_wav_path)
            except Exception:
                pass
        err_tail = (result.stderr or "").strip().splitlines()[-3:]
        raise RuntimeError(f"FFmpeg conversion failed: {' | '.join(err_tail)}")

    try:
        info = sf.info(out_wav_path)
        if info.duration > MAX_AUDIO_DURATION_SEC:
            raise ValueError(
                f"ความยาวไฟล์เกินขีดจำกัด ({int(MAX_AUDIO_DURATION_SEC // 60)} นาที)"
            )
    except ValueError:
        if os.path.exists(out_wav_path):
            try:
                os.remove(out_wav_path)
            except Exception:
                pass
        raise
    except Exception:
        pass

    return out_wav_path


def get_s3_public_url(key: str) -> str:
    clean_key = key.lstrip("/")
    if S3_PUBLIC_BASE_URL:
        return f"{S3_PUBLIC_BASE_URL}/{clean_key}"
    return f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/{clean_key}"


def extract_s3_key_from_url(url: str) -> str | None:
    if not url or not isinstance(url, str) or not S3_BUCKET:
        return None
    clean_url = url.split("?")[0].split("#")[0]
    prefixes = []
    if S3_PUBLIC_BASE_URL:
        prefixes.append(f"{S3_PUBLIC_BASE_URL}/")
    prefixes.append(f"https://{S3_BUCKET}.s3.{S3_REGION}.amazonaws.com/")
    prefixes.append(f"https://{S3_BUCKET}.s3.amazonaws.com/")
    for prefix in prefixes:
        if clean_url.startswith(prefix):
            return unquote(clean_url[len(prefix):].lstrip("/"))

    if S3_ENDPOINT:
        parsed_ep = urlparse(S3_ENDPOINT)
        ep_prefix = f"{parsed_ep.scheme}://{parsed_ep.netloc}/{S3_BUCKET}/"
        if clean_url.startswith(ep_prefix):
            return unquote(clean_url[len(ep_prefix):].lstrip("/"))
    return None


def storage_upload_bytes(
    storage_path: str,
    data: bytes,
    content_type: str,
    bucket_name: str = STORAGE_BUCKET,
) -> str:
    clean_path = storage_path.lstrip("/")
    if s3_client is not None:
        key = f"{bucket_name}/{clean_path}"
        s3_client.put_object(
            Bucket=S3_BUCKET,
            Key=key,
            Body=data,
            ContentType=content_type,
        )
        return get_s3_public_url(key)

    supabase.storage.from_(bucket_name).upload(
        clean_path,
        data,
        file_options={"content-type": content_type, "x-upsert": "true"},
    )
    return supabase.storage.from_(bucket_name).get_public_url(clean_path)


def storage_download_bytes(
    storage_path: str,
    bucket_name: str = STORAGE_BUCKET,
) -> bytes | None:
    clean_path = storage_path.lstrip("/")
    if s3_client is not None:
        key = f"{bucket_name}/{clean_path}"
        try:
            obj = s3_client.get_object(Bucket=S3_BUCKET, Key=key)
            return obj["Body"].read()
        except Exception:
            pass

    try:
        return supabase.storage.from_(bucket_name).download(clean_path)
    except Exception:
        return None


def download_audio_to_temp_file(url: str) -> str:
    """ดาวน์โหลดไฟล์จาก S3 โดยตรงหรือจาก URL แบบ stream พร้อมจำกัดขนาดและแปลงเป็น Standard PCM WAV"""
    headers = {"User-Agent": "AXON-Audio-Engine/4.1"}
    tmp_raw = tempfile.NamedTemporaryFile(suffix=".raw_media", delete=False)
    raw_path = tmp_raw.name
    try:
        total_bytes = 0
        s3_key = extract_s3_key_from_url(url) if s3_client is not None else None
        if s3_client is not None and s3_key:
            try:
                obj = s3_client.get_object(Bucket=S3_BUCKET, Key=s3_key)
                content_len = obj.get("ContentLength")
                if content_len and int(content_len) > MAX_MEDIA_BYTES:
                    raise ValueError("ขนาดไฟล์เกินขีดจำกัดที่ระบบรองรับ")
                body = obj["Body"]
                try:
                    for chunk in body.iter_chunks(chunk_size=65536):
                        if not chunk:
                            continue
                        total_bytes += len(chunk)
                        if total_bytes > MAX_MEDIA_BYTES:
                            raise ValueError("ขนาดไฟล์เกินขีดจำกัดที่ระบบรองรับ")
                        tmp_raw.write(chunk)
                finally:
                    body.close()
            except ValueError:
                raise
            except ClientError as err:
                raise FileNotFoundError(f"ดาวน์โหลดไฟล์จาก S3 ไม่สำเร็จ: {err}")
        else:
            with requests.get(url, headers=headers, timeout=(15, 120), stream=True) as resp:
                if resp.status_code != 200:
                    raise FileNotFoundError(f"ดาวน์โหลดไฟล์ไม่สำเร็จ (HTTP {resp.status_code})")

                content_len = resp.headers.get("Content-Length")
                if content_len and content_len.isdigit() and int(content_len) > MAX_MEDIA_BYTES:
                    raise ValueError("ขนาดไฟล์เกินขีดจำกัดที่ระบบรองรับ")

                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    total_bytes += len(chunk)
                    if total_bytes > MAX_MEDIA_BYTES:
                        raise ValueError("ขนาดไฟล์เกินขีดจำกัดที่ระบบรองรับ")
                    tmp_raw.write(chunk)

        if total_bytes < 256:
            raise ValueError("ไฟล์ที่ดาวน์โหลดว่างเปล่าหรือเสียหาย")

        tmp_raw.flush()
        tmp_raw.close()
        return convert_to_standard_wav(raw_path, sample_rate=TARGET_SR)
    finally:
        try:
            if not tmp_raw.closed:
                tmp_raw.close()
        except Exception:
            pass
        if os.path.exists(raw_path):
            try:
                os.remove(raw_path)
            except Exception:
                pass


def encode_audio_stem(audio_data: np.ndarray, sr: int = TARGET_SR) -> tuple[bytes, str, str]:
    """เข้ารหัสแทร็กเสียงแยกเครื่องดนตรีเป็น MP3 (หรือ WAV fallback) ก่อนอัปโหลด"""
    if STEM_AUDIO_FORMAT == "mp3":
        fd_wav, tmp_wav = tempfile.mkstemp(suffix=".wav")
        os.close(fd_wav)
        fd_mp3, tmp_mp3 = tempfile.mkstemp(suffix=".mp3")
        os.close(fd_mp3)
        try:
            sf.write(tmp_wav, audio_data, sr, format="WAV")
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
            cmd = [
                ffmpeg_exe,
                "-y",
                "-i",
                tmp_wav,
                "-codec:a",
                "libmp3lame",
                "-b:a",
                STEM_MP3_BITRATE,
                "-ar",
                str(sr),
                "-ac",
                "1",
                tmp_mp3,
            ]
            result = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                encoding="utf-8",
                errors="replace",
            )
            if result.returncode != 0:
                err_tail = (result.stderr or "").strip().splitlines()[-3:]
                raise RuntimeError(f"FFmpeg MP3 encode failed: {' | '.join(err_tail)}")
            with open(tmp_mp3, "rb") as f:
                return f.read(), "mp3", "audio/mpeg"
        finally:
            for p in (tmp_wav, tmp_mp3):
                if os.path.exists(p):
                    try:
                        os.remove(p)
                    except Exception:
                        pass

    track_buffer = io.BytesIO()
    sf.write(track_buffer, audio_data, sr, format="WAV")
    track_buffer.seek(0)
    data = track_buffer.read()
    track_buffer.close()
    return data, "wav", "audio/wav"


def butter_filter(data: np.ndarray, cutoff: float, sr: int, btype: str = 'low', order: int = 4) -> np.ndarray:
    nyq = 0.5 * sr
    normal_cutoff = max(0.001, min(0.999, cutoff / nyq))
    b, a = signal.butter(order, normal_cutoff, btype=btype, analog=False)
    return signal.filtfilt(b, a, data)


def separate_audio_7_stems(file_path: str, sr: int = TARGET_SR) -> dict:
    """
    ขั้นตอนบังคับแรกสุด (Separation-First):
    แยกเสียงออกเป็น 7 แทร็กย่อยเพื่อให้ทุกโมดูลวิเคราะห์บนสัญญาณที่สะอาดที่สุด
    """
    y_raw, _ = librosa.load(file_path, sr=sr, mono=False)

    if y_raw.ndim > 1 and y_raw.shape[0] >= 2:
        left_ch, right_ch = y_raw[0], y_raw[1]
        y_vocal_mid = 0.5 * (left_ch + right_ch)      # 6: Vocal/Lead Center
        y_backing_side = 0.5 * (left_ch - right_ch)   # 7: Backing Side
        y_mono = y_vocal_mid
        has_stereo = True
    else:
        y_mono = y_raw if y_raw.ndim == 1 else y_raw[0]
        y_vocal_mid = y_mono
        y_backing_side = np.zeros_like(y_mono)
        has_stereo = False

    if y_mono.size == 0 or float(np.max(np.abs(y_mono))) < 1e-6:
        raise ValueError("ไม่พบสัญญาณเสียงในไฟล์ที่อัปโหลด (ไฟล์อาจเงียบสนิทหรือเสียหาย)")

    # ตัดความเงียบหัว-ท้ายสำหรับงานวิเคราะห์ความแม่นยำสูง
    y_trim, trim_idx = librosa.effects.trim(y_mono, top_db=35)
    if len(y_trim) < sr * 1.0:
        y_trim = y_mono
        leading_trim_sec = 0.0
    else:
        leading_trim_sec = trim_idx[0] / sr

    # แยก Harmonic และ Percussive ด้วย HPSS
    y_harmonic, y_percussive = librosa.effects.hpss(y_mono, margin=(1.0, 5.0))
    y_harm_trim, y_perc_trim = librosa.effects.hpss(y_trim, margin=(1.0, 5.0))

    # สกัดย่านกระเดื่อง Kick (LPF 150Hz) และ ไฮแฮท/ฉาบ Hi-hat (HPF 3000Hz)
    y_kick_low = butter_filter(y_percussive, cutoff=150.0, sr=sr, btype='low')
    y_hihat_high = butter_filter(y_percussive, cutoff=3000.0, sr=sr, btype='high')
    y_kick_trim = butter_filter(y_perc_trim, cutoff=150.0, sr=sr, btype='low')
    y_hihat_trim = butter_filter(y_perc_trim, cutoff=3000.0, sr=sr, btype='high')

    return {
        "sr": sr,
        "has_stereo": has_stereo,
        "duration_sec": len(y_mono) / sr,
        "leading_trim_sec": leading_trim_sec,
        # แทร็กเต็มสำหรับบันทึกไฟล์
        "1_original": y_mono,
        "2_harmonic": y_harmonic,
        "3_percussive": y_percussive,
        "4_kick_low": y_kick_low,
        "5_hihat_high": y_hihat_high,
        "6_vocal_mid": y_vocal_mid,
        "7_backing_side": y_backing_side,
        # แทร็กตัดความเงียบหัว-ท้ายสำหรับวิเคราะห์
        "trim_original": y_trim,
        "trim_harmonic": y_harm_trim,
        "trim_percussive": y_perc_trim,
        "trim_kick": y_kick_trim,
        "trim_hihat": y_hihat_trim,
    }


# ==============================================================================
# 3. โมดูลวิเคราะห์คีย์หลายมิติ (Multi-Stem Adaptive Key Detection)
# ==============================================================================
def normalize_key_label(key_str: str) -> tuple[str, str]:
    """แปลงชื่อคีย์ให้เป็นมาตรฐานเดียวกัน เช่น 'Eb major' / 'D#' -> ('D#', 'Major')"""
    if not key_str or not isinstance(key_str, str):
        return ("C", "Major")
    clean = key_str.strip()
    mode = "Major"
    if "minor" in clean.lower() or (len(clean) >= 2 and clean.endswith("m") and not clean.lower().endswith("dim")):
        mode = "Minor"

    root_raw = re.split(r'[\s\-_/]', clean)[0]
    if root_raw.endswith("m") and len(root_raw) > 1:
        root_raw = root_raw[:-1]
    root_norm = ENHARMONIC_TO_SHARP.get(root_raw.upper(), "C")
    return (root_norm, mode)


def format_key_display(root_norm: str, mode: str) -> str:
    """จัดรูปแบบชื่อคีย์ให้ตรงกับมาตรฐาน 24 คีย์ใน Frontend (lib/musicKeys.ts)"""
    if mode == "Major":
        major_map = {"C#": "Db", "D#": "Eb", "F#": "Gb", "G#": "Ab", "A#": "Bb"}
        return f"{major_map.get(root_norm, root_norm)} Major"
    else:
        minor_map = {"D#": "Eb", "A#": "Bb"}
        return f"{minor_map.get(root_norm, root_norm)} Minor"


def semitone_distance(root_a: str, root_b: str) -> int:
    idx_a = NOTES.index(root_a) if root_a in NOTES else 0
    idx_b = NOTES.index(root_b) if root_b in NOTES else 0
    diff = (idx_b - idx_a) % 12
    return diff if diff <= 6 else diff - 12


def _score_tonnetz_24(chroma: np.ndarray) -> dict[str, float]:
    t_feat = librosa.feature.tonnetz(chroma=chroma)
    mean_t = np.mean(t_feat, axis=1)
    norm_a = np.linalg.norm(mean_t)
    scores = {k: 0.0 for k in KEY_NAMES_24}
    if norm_a == 0:
        return scores
    for idx, ref_t in enumerate(TONNETZ_BASIS):
        cos_sim = float(np.dot(mean_t, ref_t) / (norm_a * np.linalg.norm(ref_t) + 1e-8))
        scores[KEY_NAMES_24[idx]] = max(0.0, cos_sim)
    return scores


def _score_hpcp_temperley_24(y: np.ndarray, sr: int) -> dict[str, float]:
    tuning = librosa.estimate_tuning(y=y, sr=sr)
    chroma = librosa.feature.chroma_cqt(
        y=y, sr=sr, tuning=tuning, bins_per_octave=36, n_octaves=6
    )
    chroma = np.where(chroma < np.percentile(chroma, 35), 0.0, chroma)
    chroma_vals = np.sum(chroma, axis=1)
    scores = {}
    for i in range(12):
        r_maj = float(np.corrcoef(np.roll(chroma_vals, -i), TEMP_MAJOR)[0, 1])
        r_min = float(np.corrcoef(np.roll(chroma_vals, -i), TEMP_MINOR)[0, 1])
        scores[f"{NOTES[i]} Major"] = max(0.0, 0.0 if np.isnan(r_maj) else r_maj)
        scores[f"{NOTES[i]} Minor"] = max(0.0, 0.0 if np.isnan(r_min) else r_min)
    return scores


def detect_key_multi_stem(stems: dict, source_type: str = "rehearsal", temp_file_path: str | None = None) -> dict:
    sr = stems["sr"]
    y_harm = stems["trim_harmonic"]
    y_mid = stems["6_vocal_mid"]
    y_orig = stems["trim_original"]

    chroma_harm = librosa.feature.chroma_cqt(y=y_harm, sr=sr)
    chroma_mid = librosa.feature.chroma_cqt(y=y_mid, sr=sr)
    chroma_orig = librosa.feature.chroma_cqt(y=y_orig, sr=sr)

    tonnetz_harm = _score_tonnetz_24(chroma_harm)
    tonnetz_mid = _score_tonnetz_24(chroma_mid)
    tonnetz_orig = _score_tonnetz_24(chroma_orig)

    hpcp_harm = _score_hpcp_temperley_24(y_harm, sr)
    hpcp_orig = _score_hpcp_temperley_24(y_orig, sr)

    essentia_vote = None
    essentia_strength = 0.0
    if HAS_ESSENTIA and temp_file_path and os.path.exists(temp_file_path):
        try:
            loader = es.MonoLoader(filename=temp_file_path, sampleRate=44100)
            audio_44k = loader()
            k_name, k_scale, k_str = es.KeyExtractor()(audio_44k)
            r_norm, m_norm = normalize_key_label(f"{k_name} {k_scale}")
            essentia_vote = f"{r_norm} {m_norm}"
            essentia_strength = float(k_str)
        except Exception:
            essentia_vote = None

    combined_scores = {k: 0.0 for k in KEY_NAMES_24}

    if source_type == "studio":
        algo_used = "Tonnetz Multi-Stem (Studio Optimized)"
        for k in KEY_NAMES_24:
            combined_scores[k] = (
                0.55 * tonnetz_harm[k]
                + 0.25 * tonnetz_mid[k]
                + 0.20 * tonnetz_orig[k]
            )
    else:
        algo_used = "Essentia/HPCP + Tonnetz Multi-Stem (Rehearsal Optimized)"
        for k in KEY_NAMES_24:
            base_score = (
                0.45 * hpcp_harm[k]
                + 0.25 * hpcp_orig[k]
                + 0.20 * tonnetz_harm[k]
                + 0.10 * tonnetz_orig[k]
            )
            if essentia_vote == k:
                base_score += 0.35 * essentia_strength
            combined_scores[k] = base_score

    best_key_24 = max(combined_scores, key=lambda x: combined_scores[x])
    best_score = combined_scores[best_key_24]
    root_norm, mode_norm = normalize_key_label(best_key_24)

    chroma_mean_12 = np.mean(chroma_harm, axis=1)
    max_c = float(np.max(chroma_mean_12)) if chroma_mean_12.size > 0 else 0.0
    chroma_profile_12 = [
        round(float(v / max_c * 100.0), 1) if max_c > 1e-8 else 0.0
        for v in chroma_mean_12
    ]

    return {
        "key_24": best_key_24,
        "root": root_norm,
        "mode": mode_norm,
        "display_key": format_key_display(root_norm, mode_norm),
        "confidence": round(min(1.0, best_score), 3),
        "algorithm": algo_used,
        "chroma_profile": chroma_profile_12,
    }


# ==============================================================================
# 4. ระบบส่งแจ้งเตือนเข้าตาราง notifications
# ==============================================================================
def send_notification(
    recipient_user_id: str | None,
    title: str,
    message: str,
    notif_type: str = "info",
    band_id: str | None = None,
    target_role: str = "all",
):
    if not recipient_user_id:
        return
    try:
        supabase.table("notifications").insert({
            "band_id": band_id,
            "recipient_user_id": recipient_user_id,
            "target_role": target_role,
            "type": notif_type,
            "title": title,
            "message": message,
            "is_read": False,
        }).execute()
    except Exception as err:
        print(f"⚠️ ส่งแจ้งเตือนไม่สำเร็จ: {err}")


def notify_band_or_creator(
    band_id: str | None,
    creator_id: str | None,
    title: str,
    message: str,
    notif_type: str,
):
    recipients = set()
    if creator_id:
        recipients.add(creator_id)

    if band_id:
        try:
            res = supabase.table("band_members").select("user_id").eq("band_id", band_id).execute()
            for row in (res.data or []):
                if row.get("user_id"):
                    recipients.add(row["user_id"])
        except Exception as err:
            print(f"⚠️ ดึงรายชื่อสมาชิกวงสำหรับแจ้งเตือนไม่สำเร็จ: {err}")

    for uid in recipients:
        send_notification(
            recipient_user_id=uid,
            title=title,
            message=message,
            notif_type=notif_type,
            band_id=band_id,
            target_role="all",
        )


def _feature_cache_paths(song_id: str) -> tuple[str, str]:
    os.makedirs(FEATURE_CACHE_DIR, exist_ok=True)
    local_path = os.path.join(FEATURE_CACHE_DIR, f"{song_id}.npz")
    remote_path = f"feature-cache/{song_id}.npz"
    return local_path, remote_path


def save_reference_features_cache(song_id: str, feat: dict) -> None:
    """บันทึก alignment features ของเพลงต้นฉบับไว้ใน local cache และ Supabase Storage"""
    if not song_id or not feat:
        return
    local_path, remote_path = _feature_cache_paths(song_id)
    try:
        np.savez_compressed(
            local_path,
            onset_env=np.asarray(feat["onset_env"], dtype=np.float32),
            chroma=np.asarray(feat["chroma"], dtype=np.float32),
            rms_perc=np.asarray(feat["rms_perc"], dtype=np.float32),
            rms_harm=np.asarray(feat["rms_harm"], dtype=np.float32),
            rms_kick=np.asarray(feat["rms_kick"], dtype=np.float32),
            rms_hihat=np.asarray(feat["rms_hihat"], dtype=np.float32),
            leading_trim_sec=np.float64(feat["leading_trim_sec"]),
            raw_duration_sec=np.float64(feat["raw_duration_sec"]),
        )
        with open(local_path, "rb") as f:
            storage_upload_bytes(
                remote_path,
                f.read(),
                content_type="application/octet-stream",
                bucket_name=STORAGE_BUCKET,
            )
    except Exception as err:
        print(f"⚠️ บันทึก feature cache ไม่สำเร็จ ({song_id[:8]}): {err}")


def load_reference_features_cache(song_id: str) -> dict | None:
    """โหลด alignment features ของเพลงต้นฉบับจาก local cache หรือ Storage (S3/Supabase)"""
    if not song_id:
        return None
    local_path, remote_path = _feature_cache_paths(song_id)
    try:
        if not os.path.exists(local_path):
            blob = storage_download_bytes(remote_path, bucket_name=STORAGE_BUCKET)
            if not blob:
                return None
            with open(local_path, "wb") as f:
                f.write(blob)

        with np.load(local_path, allow_pickle=False) as data:
            return {
                "onset_env": data["onset_env"],
                "chroma": data["chroma"],
                "rms_perc": data["rms_perc"],
                "rms_harm": data["rms_harm"],
                "rms_kick": data["rms_kick"],
                "rms_hihat": data["rms_hihat"],
                "leading_trim_sec": float(data["leading_trim_sec"]),
                "raw_duration_sec": float(data["raw_duration_sec"]),
            }
    except Exception:
        return None


def claim_song_for_separation(song_id: str) -> bool:
    """จองงานแยกเสียงเพลงแบบ atomic เพื่อป้องกันหลาย Worker ทำซ้ำ"""
    FAILED_SONG_IDS.discard(song_id)
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        res = (
            supabase.table("songs")
            .update({"reference_status": "processing", "updated_at": now_iso})
            .eq("id", song_id)
            .eq("reference_status", "pending_separation")
            .execute()
        )
        return bool(res.data)
    except Exception:
        try:
            res = (
                supabase.table("songs")
                .update({"reference_status": "processing"})
                .eq("id", song_id)
                .eq("reference_status", "pending_separation")
                .execute()
            )
            return bool(res.data)
        except Exception:
            return False


def claim_session_for_analysis(session_id: str) -> bool:
    """จองงานวิเคราะห์รอบซ้อมแบบ atomic เพื่อป้องกันหลาย Worker ทำซ้ำ"""
    FAILED_SESSION_IDS.discard(session_id)
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        res = (
            supabase.table("practice_sessions")
            .update({"status": "processing", "updated_at": now_iso})
            .eq("id", session_id)
            .eq("status", "pending_analysis")
            .execute()
        )
        return bool(res.data)
    except Exception:
        try:
            res = (
                supabase.table("practice_sessions")
                .update({"status": "processing"})
                .eq("id", session_id)
                .eq("status", "pending_analysis")
                .execute()
            )
            return bool(res.data)
        except Exception:
            return False


def recover_stale_jobs(stale_minutes: int = 15) -> None:
    """กู้คืนงานที่ค้างสถานะ processing เกินเวลาที่กำหนดให้กลับเข้าคิว"""
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(minutes=stale_minutes)).isoformat()
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        supabase.table("songs").update(
            {"reference_status": "pending_separation", "updated_at": now_iso}
        ).eq("reference_status", "processing").lt("updated_at", cutoff_iso).execute()
    except Exception:
        pass
    try:
        supabase.table("practice_sessions").update(
            {"status": "pending_analysis", "updated_at": now_iso}
        ).eq("status", "processing").lt("updated_at", cutoff_iso).execute()
    except Exception:
        pass


# ==============================================================================
# 5. กระบวนการแยกเสียงเพลงต้นฉบับ (Songs Reference Separation + Key Detection)
# ==============================================================================
def process_song_separation(song: dict):
    song_id = song["id"]
    ref_url = song.get("reference_audio_url")
    raw_title = song.get("title") or "เพลงต้นฉบับ"
    band_id = song.get("band_id") or "common"

    if song.get("reference_status") == "separated" and (song.get("stems") or song.get("separated_tracks")):
        print(f"⏭️ เพลง \"{raw_title}\" ({song_id[:8]}) แยกเสียงไว้เรียบร้อยแล้ว ข้ามการแยกซ้ำ")
        return

    song_slug = make_safe_song_slug(raw_title, song_id)

    print(f"\n=======================================================")
    print(f"🎵 [Separation-First + Tonnetz Key] เพลง: \"{raw_title}\"")
    print(f"📂 โฟลเดอร์ปลายทาง: separated/{band_id}/{song_slug}/")

    if not ref_url:
        mark_song_failed(song_id, song)
        return

    temp_path = None
    try:
        temp_path = download_audio_to_temp_file(ref_url)
        stems = separate_audio_7_stems(temp_path, sr=TARGET_SR)

        key_info = detect_key_multi_stem(stems, source_type="studio", temp_file_path=temp_path)
        print(f"🎹 ตรวจพบคีย์เพลงต้นฉบับ: {key_info['display_key']} (Confidence: {key_info['confidence']})")

        ref_feat = extract_alignment_features(stems, HOP_LENGTH)
        save_reference_features_cache(song_id, ref_feat)

        tracks = {
            "1_original": stems["1_original"],
            "2_harmonic": stems["2_harmonic"],
            "3_percussive": stems["3_percussive"],
            "4_kick_low": stems["4_kick_low"],
            "5_hihat_high": stems["5_hihat_high"],
            "6_vocal_mid": stems["6_vocal_mid"],
            "7_backing_side": stems["7_backing_side"],
        }

        uploaded_urls = {}
        for short_key, audio_data in tracks.items():
            encoded_bytes, ext, content_type = encode_audio_stem(audio_data, TARGET_SR)
            filename = f"{song_slug}_{short_key}.{ext}"
            storage_path = f"separated/{band_id}/{song_slug}/{filename}"
            public_url = storage_upload_bytes(
                storage_path,
                encoded_bytes,
                content_type=content_type,
                bucket_name=STORAGE_BUCKET,
            )
            uploaded_urls[short_key] = public_url

        existing_key = (song.get("key_signature") or "").strip()
        user_already_set_key = bool(existing_key) and existing_key.lower() not in ("auto", "unknown", "รอวิเคราะห์", "-")

        update_payload = {
            "reference_status": "separated",
            "stems": uploaded_urls,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if not user_already_set_key:
            update_payload["key_root"] = key_info["root"]
            update_payload["key_signature"] = key_info["display_key"]
        else:
            print(f"🔒 คงคีย์ที่ผู้ใช้เลือกไว้: {existing_key} (ไม่เขียนทับด้วย {key_info['display_key']})")

        try:
            supabase.table("songs").update(update_payload).eq("id", song_id).execute()
        except Exception as db_err:
            print(f"⚠️ อัปเดตคอลัมน์ updated_at ใน songs ไม่สำเร็จ ({db_err}) กำลังลองอัปเดตเฉพาะข้อมูลหลัก...")
            fallback_payload = {k: v for k, v in update_payload.items() if k != "updated_at"}
            supabase.table("songs").update(fallback_payload).eq("id", song_id).execute()

        print(f"🎉 แยกเสียง 7 แทร็กเพลง \"{raw_title}\" สำเร็จ!")

        # ส่งแจ้งเตือนให้สมาชิกในวงและผู้เพิ่มเพลง
        real_band_id = song.get("band_id")
        creator_id = song.get("created_by")
        notify_band_or_creator(
            band_id=real_band_id,
            creator_id=creator_id,
            title="แยกเสียงเพลง 7 แทร็กเสร็จแล้ว",
            message=f"เพลง \"{raw_title}\" แยกแทร็กเครื่องดนตรีครบ 7 แทร็กเรียบร้อยแล้ว สามารถกดฟังแยกแทร็กในคลังเพลงได้ทันที",
            notif_type="song_separated",
        )

    except Exception as e:
        print(f"❌ แยกเสียงเพลง \"{raw_title}\" ล้มเหลว: {e}")
        mark_song_failed(song_id, song)
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except Exception:
                pass


def mark_song_failed(song_id: str, song: dict | None = None):
    FAILED_SONG_IDS.add(song_id)
    try:
        supabase.table("songs").update({"reference_status": "failed"}).eq("id", song_id).execute()
        if song and song.get("created_by"):
            raw_title = song.get("title") or "เพลงต้นฉบับ"
            send_notification(
                recipient_user_id=song.get("created_by"),
                title="แยกเสียงเพลงไม่สำเร็จ",
                message=f"ไม่สามารถแยกเสียง 7 แทร็กของเพลง \"{raw_title}\" ได้ กรุณาตรวจสอบไฟล์เสียงและลองใหม่อีกครั้ง",
                notif_type="analysis_failed",
                band_id=song.get("band_id"),
                target_role="manager",
            )
    except Exception:
        pass


# ==============================================================================
# 6. โมดูลวิเคราะห์ความแม่นยำและ Smart Highlights (V4.1 Production Pipeline)
# ==============================================================================
def extract_alignment_features(stems: dict, hop_length: int = HOP_LENGTH) -> dict:
    sr = stems["sr"]
    y_harm = stems["trim_harmonic"]
    y_perc = stems["trim_percussive"]
    y_kick = stems["trim_kick"]
    y_hihat = stems["trim_hihat"]

    onset_perc = librosa.onset.onset_strength(y=y_perc, sr=sr, hop_length=hop_length)
    onset_kick = librosa.onset.onset_strength(y=y_kick, sr=sr, hop_length=hop_length)
    min_o = min(len(onset_perc), len(onset_kick))
    onset_env = 0.70 * onset_perc[:min_o] + 0.30 * onset_kick[:min_o]

    chroma = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop_length)
    rms_perc = librosa.feature.rms(y=y_perc, hop_length=hop_length)[0]
    rms_harm = librosa.feature.rms(y=y_harm, hop_length=hop_length)[0]
    rms_kick = librosa.feature.rms(y=y_kick, hop_length=hop_length)[0]
    rms_hihat = librosa.feature.rms(y=y_hihat, hop_length=hop_length)[0]

    min_frames = min(len(onset_env), chroma.shape[1], len(rms_perc), len(rms_harm), len(rms_kick), len(rms_hihat))
    return {
        "onset_env": onset_env[:min_frames],
        "chroma": chroma[:, :min_frames],
        "rms_perc": rms_perc[:min_frames],
        "rms_harm": rms_harm[:min_frames],
        "rms_kick": rms_kick[:min_frames],
        "rms_hihat": rms_hihat[:min_frames],
        "leading_trim_sec": stems["leading_trim_sec"],
        "raw_duration_sec": stems["duration_sec"],
    }


def identify_dominant_frequency_band(
    error_type: str,
    reason: str,
    kick_diff: float,
    hihat_diff: float,
    perc_diff: float,
    harm_diff: float,
) -> str:
    """ระบุย่านเสียงที่ระบบกำลังคอมเมนต์เพื่อให้สมาชิกวงแก้ได้ตรงจุด"""
    if error_type == "Key" or reason == "pitch_drift":
        return "ย่านเสียงกลาง/คอร์ด-ทำนอง (Harmonic / Vocal Mid)"
    if reason == "dropout":
        if harm_diff > perc_diff:
            return "ย่านเสียงกลาง/คอร์ด-ทำนอง (Harmonic)"
        return "ย่านเสียงกลอง/จังหวะรวม (Percussive)"

    if kick_diff >= hihat_diff * 1.15 and kick_diff >= 0.25:
        return "ย่านเสียงต่ำ/กระเดื่อง-เบส (<150Hz)"
    if hihat_diff >= kick_diff * 1.15 and hihat_diff >= 0.25:
        return "ย่านเสียงสูง/ไฮแฮท-ฉาบ (>3kHz)"
    return "ย่านเสียงกลอง/จังหวะรวม (Percussive 150Hz–3kHz)"


def find_fast_constrained_lag(env_ref, chr_ref, env_prac, chr_prac, frame_time, max_offset_sec=55.0) -> int:
    N, M = len(env_ref), len(env_prac)
    total_len = N + M - 1
    lags = np.arange(-M + 1, N)
    fft_len = 1 << total_len.bit_length()

    ref_start = np.maximum(0, lags)
    ref_end = np.minimum(N, M + lags)
    overlap_counts = np.maximum(1, ref_end - ref_start)
    norm_denom = np.maximum(overlap_counts, int(25.0 / frame_time))

    r_norm = (env_ref - np.mean(env_ref)) / (np.std(env_ref) + 1e-8)
    p_norm = (env_prac - np.mean(env_prac)) / (np.std(env_prac) + 1e-8)
    corr_onset = (
        np.fft.irfft(
            np.fft.rfft(r_norm, n=fft_len) * np.fft.rfft(p_norm[::-1], n=fft_len),
            n=fft_len,
        )[:total_len]
        / norm_denom
    )

    cr_z = (chr_ref - np.mean(chr_ref, axis=1, keepdims=True)) / (np.std(chr_ref, axis=1, keepdims=True) + 1e-8)
    cp_z = (chr_prac - np.mean(chr_prac, axis=1, keepdims=True)) / (np.std(chr_prac, axis=1, keepdims=True) + 1e-8)

    F_ref = np.fft.rfft(cr_z, n=fft_len, axis=1)
    F_prac_rev = np.fft.rfft(cp_z[:, ::-1], n=fft_len, axis=1)

    best_corr_chr = np.full(total_len, -np.inf)
    for shift in range(12):
        idx_prac = (np.arange(12) - shift) % 12
        c_avg = (
            np.fft.irfft(np.sum(F_ref * F_prac_rev[idx_prac], axis=0), n=fft_len)[:total_len]
            / 12.0
        ) / norm_denom
        best_corr_chr = np.maximum(best_corr_chr, c_avg)

    lag_secs = lags * frame_time
    early_bias = 1.0 - 0.12 * (np.abs(lag_secs) / max_offset_sec)
    combined_corr = ((0.65 * corr_onset) + (0.35 * best_corr_chr)) * early_bias

    valid_mask = np.abs(lag_secs) <= max_offset_sec
    valid_lags = lags[valid_mask]
    valid_scores = combined_corr[valid_mask]
    return int(valid_lags[np.argmax(valid_scores)])


def evaluate_onset_matching(ref_times, prac_times, tolerance_sec=0.100) -> dict:
    matched_ref = np.zeros(len(ref_times), dtype=bool)
    matched_prac = np.zeros(len(prac_times), dtype=bool)
    signed_devs_ms = np.full(len(ref_times), np.nan)

    if len(ref_times) > 0 and len(prac_times) > 0:
        dist_matrix = np.abs(ref_times[:, None] - prac_times[None, :])
        pairs = np.argwhere(dist_matrix <= tolerance_sec)
        pairs = pairs[np.argsort(dist_matrix[pairs[:, 0], pairs[:, 1]])]
        for r_idx, p_idx in pairs:
            if not matched_ref[r_idx] and not matched_prac[p_idx]:
                matched_ref[r_idx] = True
                matched_prac[p_idx] = True
                signed_devs_ms[r_idx] = (prac_times[p_idx] - ref_times[r_idx]) * 1000.0

    tp = int(np.sum(matched_ref))
    precision = tp / len(prac_times) if len(prac_times) > 0 else 0.0
    recall = tp / len(ref_times) if len(ref_times) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    mean_abs_dev = float(np.nanmean(np.abs(signed_devs_ms))) if tp > 0 else 0.0

    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1_score": round(f1, 4),
        "mean_dev_ms": round(mean_abs_dev, 2),
        "matched_ref_flags": matched_ref,
        "signed_devs_ms": signed_devs_ms,
    }


def analyze_practice_against_reference(
    ref_stems: dict | None,
    prac_stems: dict,
    bpm: float,
    ref_key_str: str,
    prac_key_info: dict,
    sr: int = TARGET_SR,
    hop_length: int = HOP_LENGTH,
    ref_feat: dict | None = None,
) -> dict:
    frame_time = hop_length / sr
    if ref_feat is None:
        if ref_stems is None:
            raise ValueError("ต้องระบุ ref_stems หรือ ref_feat อย่างน้อยหนึ่งค่า")
        ref_feat = extract_alignment_features(ref_stems, hop_length)
    prac_feat = extract_alignment_features(prac_stems, hop_length)

    env_ref, chr_ref = ref_feat["onset_env"], ref_feat["chroma"]
    env_prac, chr_prac = prac_feat["onset_env"], prac_feat["chroma"]

    best_lag = find_fast_constrained_lag(env_ref, chr_ref, env_prac, chr_prac, frame_time, max_offset_sec=55.0)
    global_offset_sec = best_lag * frame_time

    if best_lag >= 0:
        ref_start_frame, prac_start_frame = best_lag, 0
    else:
        ref_start_frame, prac_start_frame = 0, abs(best_lag)

    overlap_frames = min(len(env_ref) - ref_start_frame, len(env_prac) - prac_start_frame)
    overlap_sec = overlap_frames * frame_time

    env_ref_ov = env_ref[ref_start_frame : ref_start_frame + overlap_frames]
    env_prac_ov = env_prac[prac_start_frame : prac_start_frame + overlap_frames]
    chr_ref_ov = chr_ref[:, ref_start_frame : ref_start_frame + overlap_frames]
    chr_prac_ov = chr_prac[:, prac_start_frame : prac_start_frame + overlap_frames]

    rms_ref_p_ov = ref_feat["rms_perc"][ref_start_frame : ref_start_frame + overlap_frames]
    rms_prac_p_ov = prac_feat["rms_perc"][prac_start_frame : prac_start_frame + overlap_frames]
    rms_ref_h_ov = ref_feat["rms_harm"][ref_start_frame : ref_start_frame + overlap_frames]
    rms_prac_h_ov = prac_feat["rms_harm"][prac_start_frame : prac_start_frame + overlap_frames]
    rms_ref_k_ov = ref_feat["rms_kick"][ref_start_frame : ref_start_frame + overlap_frames]
    rms_prac_k_ov = prac_feat["rms_kick"][prac_start_frame : prac_start_frame + overlap_frames]
    rms_ref_hh_ov = ref_feat["rms_hihat"][ref_start_frame : ref_start_frame + overlap_frames]
    rms_prac_hh_ov = prac_feat["rms_hihat"][prac_start_frame : prac_start_frame + overlap_frames]

    # Band-Constrained DTW
    feat_ref = np.vstack([librosa.util.normalize(env_ref_ov), chr_ref_ov])
    feat_prac = np.vstack([librosa.util.normalize(env_prac_ov), chr_prac_ov])

    _, wp = librosa.sequence.dtw(
        X=feat_ref[:, ::2],
        Y=feat_prac[:, ::2],
        metric="cosine",
        band_rad=0.06,
    )
    wp = wp[::-1] * 2
    dtw_time_ref = wp[:, 0] * frame_time
    dtw_time_prac = wp[:, 1] * frame_time

    unique_prac_t, inv_idx = np.unique(dtw_time_prac, return_inverse=True)
    mean_ref_t = np.bincount(inv_idx, weights=dtw_time_ref) / np.bincount(inv_idx)
    raw_drift = mean_ref_t - unique_prac_t
    smooth_win = max(5, int(6.0 / (frame_time * 2)))
    bounded_drift = np.clip(
        ndimage.uniform_filter1d(raw_drift, size=smooth_win, mode="nearest"),
        -0.35,
        0.35,
    )

    safe_bpm = max(40.0, float(bpm or 120.0))
    beat_sec = 60.0 / safe_bpm
    adaptive_tol_sec = max(0.100, min(0.125, beat_sec * 0.14))
    wait_frames = max(1, int((beat_sec * 0.25) / frame_time))

    ref_peaks = librosa.onset.onset_detect(
        onset_envelope=env_ref_ov, sr=sr, hop_length=hop_length, wait=wait_frames, backtrack=False
    )
    prac_peaks = librosa.onset.onset_detect(
        onset_envelope=env_prac_ov, sr=sr, hop_length=hop_length, wait=wait_frames, backtrack=False
    )

    ref_times = ref_peaks * frame_time
    raw_prac_times = prac_peaks * frame_time
    warped_prac_times = raw_prac_times + np.interp(raw_prac_times, unique_prac_t, bounded_drift)

    res_linear = evaluate_onset_matching(ref_times, raw_prac_times, tolerance_sec=adaptive_tol_sec)
    res_dtw = evaluate_onset_matching(ref_times, warped_prac_times, tolerance_sec=adaptive_tol_sec)
    best_res = res_dtw if res_dtw["f1_score"] >= res_linear["f1_score"] else res_linear

    ref_root, ref_mode = normalize_key_label(ref_key_str)
    ref_key_display = format_key_display(ref_root, ref_mode)
    prac_root, prac_mode = prac_key_info["root"], prac_key_info["mode"]
    semi_diff = semitone_distance(ref_root, prac_root)
    is_key_match = (ref_root == prac_root) and (ref_mode == prac_mode)
    # อนุโลมคีย์ข้างเคียง (Circle of Fifths: ±5 ครึ่งเสียง โหมดเดียวกัน) ไม่ให้ปักจุดผิดหลอกตอน 00:00
    is_key_acceptable = is_key_match or ((abs(semi_diff) in (5, 7)) and (ref_mode == prac_mode))

    highlights = []

    if not is_key_acceptable:
        if semi_diff == 0 and ref_mode != prac_mode:
            detail_msg = f"โหมดสเกลไม่ตรงกัน (เล่นเป็น {prac_key_info['display_key']} แต่ต้นฉบับคือ {ref_key_display})"
        elif semi_diff > 0:
            detail_msg = f"เล่นสูงกว่าคีย์ต้นฉบับ +{semi_diff} ครึ่งเสียง (ตรวจพบ {prac_key_info['display_key']} จากต้นฉบับ {ref_key_display})"
        else:
            detail_msg = f"เล่นต่ำกว่าคีย์ต้นฉบับ {semi_diff} ครึ่งเสียง (ตรวจพบ {prac_key_info['display_key']} จากต้นฉบับ {ref_key_display})"

        band_label = "ย่านเสียงกลาง/คอร์ด-ทำนอง (Harmonic / Vocal Mid)"
        highlights.append({
            "timestamp_str": "00:00",
            "time_seconds": 0.0,
            "end_seconds": min(8.0, prac_feat["raw_duration_sec"]),
            "error_type": "Key",
            "severity": 99.0,
            "avg_dev_ms": 0.0,
            "harm_sim_pct": 0.0,
            "frequency_band": band_label,
            "description": f"[{band_label}] คีย์รวมของรอบซ้อมไม่ตรงกับต้นฉบับ: {detail_msg}",
        })

    WIN_SEC, HOP_SEC = 4.0, 2.0
    error_thresh = 0.65 if safe_bpm < 80 else 0.60
    MAX_SEGMENT_SEC = 16.0

    clip_base_offset = (prac_start_frame * frame_time) + prac_feat["leading_trim_sec"]
    mean_ref_p = float(np.mean(rms_ref_p_ov)) + 1e-8
    mean_prac_p = float(np.mean(rms_prac_p_ov)) + 1e-8
    mean_ref_h = float(np.mean(rms_ref_h_ov)) + 1e-8
    mean_prac_h = float(np.mean(rms_prac_h_ov)) + 1e-8
    mean_ref_k = float(np.mean(rms_ref_k_ov)) + 1e-8
    mean_prac_k = float(np.mean(rms_prac_k_ov)) + 1e-8
    mean_ref_hh = float(np.mean(rms_ref_hh_ov)) + 1e-8
    mean_prac_hh = float(np.mean(rms_prac_hh_ov)) + 1e-8

    window_stats_chart = []
    raw_window_events = []
    for w_start in np.arange(0, max(0.1, overlap_sec - WIN_SEC + 0.1), HOP_SEC):
        w_end = min(overlap_sec, w_start + WIN_SEC)
        f0, f1 = int(w_start / frame_time), int(w_end / frame_time)
        if f1 <= f0:
            continue

        in_win = (ref_times >= w_start) & (ref_times < w_end)
        total_in_win = int(np.sum(in_win))

        missed_in_win = int(np.sum(~best_res["matched_ref_flags"][in_win])) if total_in_win > 0 else 0
        error_ratio = (missed_in_win / total_in_win) if total_in_win >= 2 else 0.0

        win_devs = best_res["signed_devs_ms"][in_win] if total_in_win > 0 else np.array([])
        valid_devs = win_devs[~np.isnan(win_devs)]
        avg_signed_ms = float(np.mean(valid_devs)) if len(valid_devs) > 0 else 0.0

        c1 = np.mean(chr_ref_ov[:, f0:f1], axis=1)
        c2 = np.mean(chr_prac_ov[:, f0:f1], axis=1)
        harm_sim = float(np.dot(c1, c2) / ((np.linalg.norm(c1) * np.linalg.norm(c2)) + 1e-8))

        ref_rel_p = float(np.mean(rms_ref_p_ov[f0:f1])) / mean_ref_p
        prac_rel_p = float(np.mean(rms_prac_p_ov[f0:f1])) / mean_prac_p
        ref_rel_h = float(np.mean(rms_ref_h_ov[f0:f1])) / mean_ref_h
        prac_rel_h = float(np.mean(rms_prac_h_ov[f0:f1])) / mean_prac_h
        ref_rel_k = float(np.mean(rms_ref_k_ov[f0:f1])) / mean_ref_k
        prac_rel_k = float(np.mean(rms_prac_k_ov[f0:f1])) / mean_prac_k
        ref_rel_hh = float(np.mean(rms_ref_hh_ov[f0:f1])) / mean_ref_hh
        prac_rel_hh = float(np.mean(rms_prac_hh_ov[f0:f1])) / mean_prac_hh

        kick_diff = abs(ref_rel_k - prac_rel_k)
        hihat_diff = abs(ref_rel_hh - prac_rel_hh)
        perc_diff = abs(ref_rel_p - prac_rel_p)
        harm_diff = abs(ref_rel_h - prac_rel_h)

        is_dropout = (ref_rel_p > 0.75) and (prac_rel_p < 0.22)

        abs_start = w_start + clip_base_offset
        abs_end = w_end + clip_base_offset

        window_stats_chart.append({
            "t0": round(float(abs_start), 2),
            "t1": round(float(abs_end), 2),
            "err_pct": round(float(error_ratio * 100.0), 1),
            "harm_pct": round(float(max(0.0, min(1.0, harm_sim)) * 100.0), 1),
            "dev_ms": round(float(avg_signed_ms), 1),
            "dropout": bool(is_dropout),
        })

        if is_dropout:
            band_label = identify_dominant_frequency_band("Precision", "dropout", kick_diff, hihat_diff, perc_diff, harm_diff)
            raw_window_events.append({
                "start_sec": abs_start,
                "end_sec": abs_end,
                "error_type": "Precision",
                "severity": 90.0,
                "avg_dev_ms": avg_signed_ms,
                "harm_sim": harm_sim,
                "reason": "dropout",
                "frequency_band": band_label,
            })
        elif error_ratio >= error_thresh:
            if abs(avg_signed_ms) >= 20.0:
                reason = "rush" if avg_signed_ms < 0 else "drag"
                band_label = identify_dominant_frequency_band("Tempo", reason, kick_diff, hihat_diff, perc_diff, harm_diff)
                raw_window_events.append({
                    "start_sec": abs_start,
                    "end_sec": abs_end,
                    "error_type": "Tempo",
                    "severity": error_ratio * 100.0,
                    "avg_dev_ms": avg_signed_ms,
                    "harm_sim": harm_sim,
                    "reason": reason,
                    "frequency_band": band_label,
                })
            else:
                band_label = identify_dominant_frequency_band("Precision", "missed_onsets", kick_diff, hihat_diff, perc_diff, harm_diff)
                raw_window_events.append({
                    "start_sec": abs_start,
                    "end_sec": abs_end,
                    "error_type": "Precision",
                    "severity": error_ratio * 100.0,
                    "avg_dev_ms": avg_signed_ms,
                    "harm_sim": harm_sim,
                    "reason": "missed_onsets",
                    "frequency_band": band_label,
                })
        elif is_key_match and harm_sim < 0.70 and float(np.linalg.norm(c2)) > 0.15:
            band_label = identify_dominant_frequency_band("Key", "pitch_drift", kick_diff, hihat_diff, perc_diff, harm_diff)
            raw_window_events.append({
                "start_sec": abs_start,
                "end_sec": abs_end,
                "error_type": "Key",
                "severity": (1.0 - harm_sim) * 100.0,
                "avg_dev_ms": avg_signed_ms,
                "harm_sim": harm_sim,
                "reason": "pitch_drift",
                "frequency_band": band_label,
            })

    # รวมช่วงเวลาที่ติดกันและเป็นหมวดเดียวกัน (Merge Adjacent Windows <= 16s)
    merged_events = []
    for ev in raw_window_events:
        if not merged_events:
            merged_events.append(ev.copy())
        else:
            prev = merged_events[-1]
            if (
                prev["error_type"] == ev["error_type"]
                and ev["start_sec"] <= prev["end_sec"] + 0.5
                and (ev["end_sec"] - prev["start_sec"]) <= MAX_SEGMENT_SEC
            ):
                prev["end_sec"] = max(prev["end_sec"], ev["end_sec"])
                if ev["severity"] > prev["severity"]:
                    prev["severity"] = ev["severity"]
                    prev["avg_dev_ms"] = ev["avg_dev_ms"]
                    prev["reason"] = ev["reason"]
                    prev["frequency_band"] = ev["frequency_band"]
                prev["harm_sim"] = min(prev["harm_sim"], ev["harm_sim"])
            else:
                merged_events.append(ev.copy())

    merged_events.sort(key=lambda x: x["severity"], reverse=True)
    top_events = sorted(merged_events[:8], key=lambda x: x["start_sec"])

    for ev in top_events:
        t_range = f"{format_mmss(ev['start_sec'])} - {format_mmss(ev['end_sec'])}"
        band_tag = ev["frequency_band"]
        if ev["reason"] == "dropout":
            desc = f"[{band_tag}] ช่วง {t_range}: สัญญาณเครื่องดนตรี/จังหวะขาดหายไปชั่วขณะ (อาจหยุดเล่นกลางท่อนหรือเข้าท่อนไม่ทัน)"
        elif ev["reason"] == "rush":
            desc = f"[{band_tag}] ช่วง {t_range}: เล่นเร็วกว่าจังหวะต้นฉบับเฉลี่ย ~{abs(ev['avg_dev_ms']):.0f}ms (Rush / จังหวะเร่ง)"
        elif ev["reason"] == "drag":
            desc = f"[{band_tag}] ช่วง {t_range}: เล่นช้ากว่าจังหวะต้นฉบับเฉลี่ย ~{abs(ev['avg_dev_ms']):.0f}ms (Drag / จังหวะหน่วง)"
        elif ev["reason"] == "pitch_drift":
            desc = f"[{band_tag}] ช่วง {t_range}: คอร์ดหรือระดับเสียงร้องเพี้ยนจากแนวทำนองต้นฉบับ"
        else:
            desc = f"[{band_tag}] ช่วง {t_range}: น้ำหนักการตีหรือจังหวะเข้าโน้ตไม่ตรงกับต้นฉบับ"

        highlights.append({
            "timestamp_str": format_mmss(ev["start_sec"]),
            "time_seconds": round(ev["start_sec"], 2),
            "end_seconds": round(ev["end_sec"], 2),
            "error_type": ev["error_type"],
            "severity": round(ev["severity"], 1),
            "avg_dev_ms": round(ev["avg_dev_ms"], 1),
            "harm_sim_pct": round(ev["harm_sim"] * 100.0, 1),
            "frequency_band": band_tag,
            "description": desc,
        })

    raw_acc = best_res["f1_score"] * 100.0
    scaled_acc = min(100.0, raw_acc * 1.35)
    if not is_key_acceptable:
        scaled_acc = max(0.0, scaled_acc - 15.0)

    bpm_stability = max(0.0, min(100.0, 100.0 - (best_res["mean_dev_ms"] * 0.65)))
    total_hl_sec = sum(max(2.0, h["end_seconds"] - h["time_seconds"]) for h in highlights)
    clip_dur = prac_feat["raw_duration_sec"]
    time_saved_pct = max(0.0, (1.0 - (total_hl_sec / clip_dur)) * 100.0) if clip_dur > 0 else 0.0

    # --- สร้างข้อมูลกราฟแบบ Interactive (Downsampled JSON) ---
    n_env_pts = min(180, max(1, overlap_frames))
    ref_norm_env = env_ref_ov / (float(np.max(env_ref_ov)) + 1e-8)
    prac_norm_env = env_prac_ov / (float(np.max(env_prac_ov)) + 1e-8)
    env_edges = np.linspace(0, overlap_frames, n_env_pts + 1, dtype=int)
    onset_timeline = []
    for bi in range(n_env_pts):
        s_i, e_i = int(env_edges[bi]), max(int(env_edges[bi]) + 1, int(env_edges[bi + 1]))
        t_mid = ((s_i + e_i) * 0.5 * frame_time) + clip_base_offset
        onset_timeline.append({
            "t": round(float(t_mid), 2),
            "ref": round(float(np.max(ref_norm_env[s_i:e_i]) * 100.0), 1),
            "prac": round(float(np.max(prac_norm_env[s_i:e_i]) * 100.0), 1),
        })

    onset_markers = []
    for idx_r, r_t in enumerate(ref_times):
        is_ok = bool(best_res["matched_ref_flags"][idx_r])
        dev_v = best_res["signed_devs_ms"][idx_r]
        onset_markers.append({
            "t": round(float(r_t + clip_base_offset), 2),
            "ok": is_ok,
            "dev_ms": round(float(dev_v), 1) if (is_ok and not np.isnan(dev_v)) else None,
        })

    n_dtw_pts = min(150, len(unique_prac_t))
    dtw_indices = np.linspace(0, max(0, len(unique_prac_t) - 1), n_dtw_pts, dtype=int) if n_dtw_pts > 0 else []
    dtw_drift_chart = [
        {
            "t": round(float(unique_prac_t[di] + clip_base_offset), 2),
            "drift_ms": round(float(bounded_drift[di] * 1000.0), 1),
        }
        for di in dtw_indices
    ]

    chr_ref_mean = np.mean(chr_ref_ov, axis=1)
    chr_prac_mean = np.mean(chr_prac_ov, axis=1)
    max_cr = float(np.max(chr_ref_mean)) + 1e-8
    max_cp = float(np.max(chr_prac_mean)) + 1e-8
    chroma_ref_12 = [round(float(v / max_cr * 100.0), 1) for v in chr_ref_mean]
    chroma_prac_12 = [round(float(v / max_cp * 100.0), 1) for v in chr_prac_mean]

    charts_payload = {
        "mode": "reference",
        "clip_duration": round(float(clip_dur), 2),
        "overlap_start_sec": round(float(clip_base_offset), 2),
        "overlap_end_sec": round(float(clip_base_offset + overlap_sec), 2),
        "tolerance_ms": round(float(adaptive_tol_sec * 1000.0), 1),
        "error_threshold_pct": round(float(error_thresh * 100.0), 1),
        "matched_count": int(np.sum(best_res["matched_ref_flags"])),
        "total_ref_onsets": int(len(ref_times)),
        "onset_timeline": onset_timeline,
        "onset_markers": onset_markers,
        "dtw_drift": dtw_drift_chart,
        "window_stats": window_stats_chart,
        "chroma_prac": chroma_prac_12,
        "chroma_ref": chroma_ref_12,
    }

    return {
        "accuracy_score": round(scaled_acc, 1),
        "bpm_stability": round(bpm_stability, 1),
        "tempo_deviation_score": round(bpm_stability, 1),
        "mean_dev_ms": best_res["mean_dev_ms"],
        "f1_linear": res_linear["f1_score"],
        "f1_dtw": best_res["f1_score"],
        "precision": best_res["precision"],
        "recall": best_res["recall"],
        "global_offset_sec": round(global_offset_sec, 3),
        "time_saved_pct": round(time_saved_pct, 1),
        "detected_key": prac_key_info["display_key"],
        "reference_key": ref_key_display,
        "key_match": is_key_acceptable,
        "key_confidence": prac_key_info["confidence"],
        "key_algorithm": prac_key_info["algorithm"],
        "highlights": highlights,
        "charts": charts_payload,
    }


def analyze_practice_solo(prac_stems: dict, bpm: float, ref_key_str: str, prac_key_info: dict) -> dict:
    sr = prac_stems["sr"]
    y_perc = prac_stems["trim_percussive"]
    safe_bpm = max(40.0, float(bpm or 120.0))

    onset_env = librosa.onset.onset_strength(y=y_perc, sr=sr, hop_length=HOP_LENGTH)
    _, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=HOP_LENGTH, bpm=safe_bpm)
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=HOP_LENGTH)

    if len(beat_times) >= 4:
        intervals = np.diff(beat_times)
        expected_interval = 60.0 / safe_bpm
        dev_ms = float(np.mean(np.abs(intervals - expected_interval)) * 1000.0)
    else:
        dev_ms = 35.0

    ref_root, ref_mode = normalize_key_label(ref_key_str)
    ref_key_display = format_key_display(ref_root, ref_mode)
    is_key_match = (ref_root == prac_key_info["root"]) and (ref_mode == prac_key_info["mode"])

    highlights = []
    if not is_key_match:
        band_label = "ย่านเสียงกลาง/คอร์ด-ทำนอง (Harmonic / Vocal Mid)"
        highlights.append({
            "timestamp_str": "00:00",
            "time_seconds": 0.0,
            "end_seconds": min(8.0, prac_stems["duration_sec"]),
            "error_type": "Key",
            "severity": 95.0,
            "avg_dev_ms": 0.0,
            "harm_sim_pct": 0.0,
            "frequency_band": band_label,
            "description": f"[{band_label}] คีย์ที่เล่นไม่ตรงกับคีย์อ้างอิงที่ตั้งไว้: ตรวจพบ {prac_key_info['display_key']} (คีย์เป้าหมายคือ {ref_key_display})",
        })

    if len(beat_times) >= 8:
        expected_step = 60.0 / safe_bpm
        band_label = "ย่านเสียงกลอง/จังหวะรวม (Percussive)"
        for idx in range(0, len(beat_times) - 4, 4):
            local_step = float(np.mean(np.diff(beat_times[idx : idx + 5])))
            diff_ms = (local_step - expected_step) * 1000.0
            if abs(diff_ms) > 45.0:
                t_sec = float(beat_times[idx])
                label = "ช้าลง (Drag)" if diff_ms > 0 else "เร็วขึ้น (Rush)"
                highlights.append({
                    "timestamp_str": format_mmss(t_sec),
                    "time_seconds": round(t_sec, 2),
                    "end_seconds": round(t_sec + 4.0, 2),
                    "error_type": "Tempo",
                    "severity": round(min(95.0, abs(diff_ms)), 1),
                    "avg_dev_ms": round(diff_ms, 1),
                    "harm_sim_pct": 100.0,
                    "frequency_band": band_label,
                    "description": f"[{band_label}] ช่วง {format_mmss(t_sec)}: จังหวะเริ่ม{label} จากค่า Metronome {int(safe_bpm)} BPM ประมาณ {abs(diff_ms):.0f}ms",
                })
                if len(highlights) >= 6:
                    break

    stability = max(0.0, min(100.0, 100.0 - dev_ms * 0.7))
    accuracy = stability if is_key_match else max(0.0, stability - 15.0)

    # --- สร้างข้อมูลกราฟแบบ Interactive สำหรับโหมดซ้อมอิสระ ---
    frame_time = HOP_LENGTH / sr
    n_pts = min(160, max(1, len(onset_env)))
    env_norm = onset_env / (float(np.max(onset_env)) + 1e-8)
    edges = np.linspace(0, len(onset_env), n_pts + 1, dtype=int)
    onset_timeline_solo = []
    for bi in range(n_pts):
        s_i, e_i = int(edges[bi]), max(int(edges[bi]) + 1, int(edges[bi + 1]))
        t_mid = ((s_i + e_i) * 0.5 * frame_time) + prac_stems["leading_trim_sec"]
        onset_timeline_solo.append({
            "t": round(float(t_mid), 2),
            "ref": 0.0,
            "prac": round(float(np.max(env_norm[s_i:e_i]) * 100.0), 1),
        })

    expected_step = 60.0 / safe_bpm
    dtw_drift_solo = []
    if len(beat_times) >= 2:
        for i in range(len(beat_times) - 1):
            local_diff_ms = ((beat_times[i + 1] - beat_times[i]) - expected_step) * 1000.0
            dtw_drift_solo.append({
                "t": round(float(beat_times[i] + prac_stems["leading_trim_sec"]), 2),
                "drift_ms": round(float(np.clip(local_diff_ms, -350.0, 350.0)), 1),
            })

    solo_charts = {
        "mode": "solo",
        "clip_duration": round(float(prac_stems["duration_sec"]), 2),
        "overlap_start_sec": round(float(prac_stems["leading_trim_sec"]), 2),
        "overlap_end_sec": round(float(prac_stems["duration_sec"]), 2),
        "tolerance_ms": 45.0,
        "error_threshold_pct": 60.0,
        "matched_count": len(beat_times),
        "total_ref_onsets": len(beat_times),
        "onset_timeline": onset_timeline_solo,
        "onset_markers": [],
        "dtw_drift": dtw_drift_solo,
        "window_stats": [],
        "chroma_prac": prac_key_info.get("chroma_profile", [0.0] * 12),
    }

    return {
        "accuracy_score": round(accuracy, 1),
        "bpm_stability": round(stability, 1),
        "tempo_deviation_score": round(stability, 1),
        "mean_dev_ms": round(dev_ms, 2),
        "f1_linear": 0.0,
        "f1_dtw": 0.0,
        "precision": 0.0,
        "recall": 0.0,
        "global_offset_sec": 0.0,
        "time_saved_pct": 80.0,
        "detected_key": prac_key_info["display_key"],
        "reference_key": ref_key_display,
        "key_match": is_key_match,
        "key_confidence": prac_key_info["confidence"],
        "key_algorithm": prac_key_info["algorithm"],
        "highlights": highlights,
        "charts": solo_charts,
    }


def process_practice_session(session: dict):
    session_id = session["id"]
    media_url = session.get("media_url")
    song_id = session.get("song_id")
    session_title = session.get("title") or session.get("session_title") or "รอบซ้อม"

    print(f"\n=======================================================")
    print(f"🎸 [Practice Analysis] กำลังวิเคราะห์รอบซ้อม: \"{session_title}\" ({session_id[:8]})")

    if not media_url:
        mark_session_failed(session_id, "ไม่พบไฟล์บันทึกการซ้อม", session)
        return

    prac_temp = None
    ref_temp = None
    try:
        print("⏳ ขั้นที่ 1: ดาวน์โหลดและแยกเสียงคลิปซ้อม 7 แทร็ก (HPSS + Mid-Side)...")
        prac_temp = download_audio_to_temp_file(media_url)
        prac_stems = separate_audio_7_stems(prac_temp, sr=TARGET_SR)

        print("⏳ ขั้นที่ 2: วิเคราะห์คีย์จริงของคลิปซ้อม (Essentia/HPCP Multi-Stem)...")
        prac_key_info = detect_key_multi_stem(prac_stems, source_type="rehearsal", temp_file_path=prac_temp)
        print(f"🎹 คีย์ที่ตรวจพบในรอบซ้อม: {prac_key_info['display_key']} (Confidence: {prac_key_info['confidence']})")

        song_data = None
        if song_id:
            res_song = supabase.table("songs").select("*").eq("id", song_id).maybe_single().execute()
            song_data = res_song.data

        bpm = float(session.get("bpm") or (song_data.get("bpm") if song_data else 120) or 120)
        ref_key_str = (song_data.get("key_signature") if song_data else None) or session.get("key_signature") or "C Major"

        if song_data and song_data.get("reference_audio_url"):
            if song_data.get("reference_status") != "separated":
                if song_data.get("reference_status") == "pending_separation":
                    if claim_song_for_separation(song_id):
                        process_song_separation(song_data)
                elif song_data.get("reference_status") != "processing":
                    process_song_separation(song_data)
                res_song = supabase.table("songs").select("*").eq("id", song_id).maybe_single().execute()
                song_data = res_song.data or song_data
                ref_key_str = song_data.get("key_signature") or ref_key_str

            cached_ref_feat = load_reference_features_cache(song_id)
            if cached_ref_feat is not None:
                print("⚡ ขั้นที่ 3: โหลด Feature Cache เพลงต้นฉบับและเปรียบเทียบจังหวะ/คีย์ (FFT + Bounded DTW)...")
                analysis = analyze_practice_against_reference(
                    ref_stems=None,
                    prac_stems=prac_stems,
                    bpm=bpm,
                    ref_key_str=ref_key_str,
                    prac_key_info=prac_key_info,
                    ref_feat=cached_ref_feat,
                )
            else:
                print("⏳ ขั้นที่ 3: โหลดแทร็กเพลงต้นฉบับและเปรียบเทียบจังหวะ/คีย์ (FFT + Bounded DTW)...")
                ref_temp = download_audio_to_temp_file(song_data["reference_audio_url"])
                ref_stems = separate_audio_7_stems(ref_temp, sr=TARGET_SR)
                ref_feat = extract_alignment_features(ref_stems, HOP_LENGTH)
                save_reference_features_cache(song_id, ref_feat)

                analysis = analyze_practice_against_reference(
                    ref_stems=None,
                    prac_stems=prac_stems,
                    bpm=bpm,
                    ref_key_str=ref_key_str,
                    prac_key_info=prac_key_info,
                    ref_feat=ref_feat,
                )
        else:
            print("⏳ ขั้นที่ 3: วิเคราะห์รอบซ้อมอิสระเทียบกับ BPM และคีย์เป้าหมาย...")
            analysis = analyze_practice_solo(
                prac_stems=prac_stems,
                bpm=bpm,
                ref_key_str=ref_key_str,
                prac_key_info=prac_key_info,
            )

        supabase.table("smart_highlights").delete().eq("session_id", session_id).execute()

        if analysis["highlights"]:
            rows_to_insert = [
                {
                    "session_id": session_id,
                    "timestamp_str": h["timestamp_str"],
                    "time_seconds": h["time_seconds"],
                    "error_type": h["error_type"],
                    "description": h["description"],
                }
                for h in analysis["highlights"]
            ]
            supabase.table("smart_highlights").insert(rows_to_insert).execute()

        telemetry_json = {
            "detected_key": analysis["detected_key"],
            "reference_key": analysis["reference_key"],
            "key_match": analysis["key_match"],
            "key_confidence": analysis["key_confidence"],
            "key_algorithm": analysis["key_algorithm"],
            "mean_dev_ms": analysis["mean_dev_ms"],
            "f1_linear": analysis["f1_linear"],
            "f1_dtw": analysis["f1_dtw"],
            "precision": analysis.get("precision", 0.0),
            "recall": analysis.get("recall", 0.0),
            "global_offset_sec": analysis["global_offset_sec"],
            "time_saved_pct": analysis["time_saved_pct"],
            "highlight_details": [
                {
                    "timestamp_str": h["timestamp_str"],
                    "time_seconds": h["time_seconds"],
                    "end_seconds": h["end_seconds"],
                    "error_type": h["error_type"],
                    "frequency_band": h.get("frequency_band", ""),
                    "severity_pct": h.get("severity", 0.0),
                    "avg_dev_ms": h.get("avg_dev_ms", 0.0),
                    "harm_sim_pct": h.get("harm_sim_pct", 0.0),
                    "description": h["description"],
                }
                for h in analysis["highlights"]
            ],
            "charts": analysis.get("charts"),
        }

        session_update = {
            "accuracy": analysis["accuracy_score"],
            "accuracy_score": analysis["accuracy_score"],
            "bpm_stability": analysis["bpm_stability"],
            "tempo_deviation_score": analysis["tempo_deviation_score"],
            "flagged_errors_count": len(analysis["highlights"]),
            "warping_path_json": telemetry_json,
            "status": "completed",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            supabase.table("practice_sessions").update(session_update).eq("id", session_id).execute()
        except Exception:
            session_update.pop("updated_at", None)
            supabase.table("practice_sessions").update(session_update).eq("id", session_id).execute()

        print(
            f"✅ วิเคราะห์เสร็จสมบูรณ์! Accuracy: {analysis['accuracy_score']}% | "
            f"Key: {analysis['detected_key']} (Match: {analysis['key_match']}) | "
            f"Highlights: {len(analysis['highlights'])} จุด"
        )

        # ส่งแจ้งเตือนผลการวิเคราะห์รอบซ้อม
        owner_id = session.get("user_id")
        sess_band_id = session.get("band_id")
        is_band_clip = (
            session.get("session_scope") == "band"
            or bool(session.get("is_band_rehearsal"))
        )
        hl_count = len(analysis["highlights"])
        summary_msg = (
            f"รอบซ้อม \"{session_title}\" วิเคราะห์เสร็จแล้ว • "
            f"ความแม่นยำ {analysis['accuracy_score']}% | คีย์ {analysis['detected_key']} "
            f"(พบจุดควรแก้ไข {hl_count} จุด)"
        )

        if is_band_clip and sess_band_id:
            notify_band_or_creator(
                band_id=sess_band_id,
                creator_id=owner_id,
                title="วิเคราะห์คลิปซ้อมรวมวงเสร็จแล้ว",
                message=summary_msg,
                notif_type="practice_analyzed",
            )
        else:
            send_notification(
                recipient_user_id=owner_id,
                title="วิเคราะห์ไฟล์ซ้อมเสร็จแล้ว",
                message=summary_msg,
                notif_type="practice_analyzed",
                band_id=sess_band_id,
                target_role="member",
            )

    except Exception as e:
        print(f"❌ เกิดข้อผิดพลาดในการวิเคราะห์รอบซ้อม: {e}")
        mark_session_failed(session_id, str(e), session)
    finally:
        for p in [prac_temp, ref_temp]:
            if p and os.path.exists(p):
                try:
                    os.remove(p)
                except Exception:
                    pass


def mark_session_failed(session_id: str, reason: str = "", session: dict | None = None):
    FAILED_SESSION_IDS.add(session_id)
    try:
        fail_payload = {
            "status": "failed",
            "warping_path_json": {"error": reason},
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            supabase.table("practice_sessions").update(fail_payload).eq("id", session_id).execute()
        except Exception:
            fail_payload.pop("updated_at", None)
            supabase.table("practice_sessions").update(fail_payload).eq("id", session_id).execute()

        if session and session.get("user_id"):
            session_title = session.get("title") or session.get("session_title") or "รอบซ้อม"
            send_notification(
                recipient_user_id=session.get("user_id"),
                title="วิเคราะห์ไฟล์ซ้อมไม่สำเร็จ",
                message=f"ไม่สามารถวิเคราะห์รอบซ้อม \"{session_title}\" ได้ ({reason or 'ไฟล์เสียงอาจมีปัญหา'})",
                notif_type="analysis_failed",
                band_id=session.get("band_id"),
                target_role="member",
            )
    except Exception:
        pass


# ==============================================================================
# 7. FastAPI Server & Background Queue Worker
# ==============================================================================
def _mark_job_activity() -> None:
    global LAST_JOB_MONO
    LAST_JOB_MONO = time.monotonic()
    POLL_WAKE_EVENT.set()


def background_queue_loop():
    print("🔄 [Background Queue Worker] เริ่มเฝ้าติดตามคิวเพลงและรอบซ้อมจาก Supabase...")
    last_stale_check = 0.0
    idle_sleep = POLL_ACTIVE_SEC
    while True:
        try:
            now_mono = time.monotonic()
            if now_mono - last_stale_check >= 300.0:
                recover_stale_jobs()
                last_stale_check = now_mono

            ran_job = False
            with PROCESSING_LOCK:
                # 1. ให้สิทธิ์คิววิเคราะห์คลิปซ้อมก่อนเสมอ เพราะผู้ใช้รอผลอยู่หน้า /stack
                sess_res = (
                    supabase.table("practice_sessions")
                    .select("*")
                    .eq("status", "pending_analysis")
                    .order("created_at", desc=False)
                    .limit(1)
                    .execute()
                )
                sessions = sess_res.data or []
                if sessions and claim_session_for_analysis(sessions[0]["id"]):
                    _mark_job_activity()
                    process_practice_session(sessions[0])
                    _mark_job_activity()
                    ran_job = True

                # 2. หากไม่มีคลิปซ้อมรอคิว ค่อยทำคิวแยกเสียงเพลงในคลังเบื้องหลัง
                if not ran_job:
                    song_res = (
                        supabase.table("songs")
                        .select("*")
                        .eq("reference_status", "pending_separation")
                        .order("created_at", desc=False)
                        .limit(1)
                        .execute()
                    )
                    songs = song_res.data or []
                    if songs and claim_song_for_separation(songs[0]["id"]):
                        _mark_job_activity()
                        process_song_separation(songs[0])
                        _mark_job_activity()
                        ran_job = True

            if ran_job:
                idle_sleep = POLL_ACTIVE_SEC
                continue

            if time.monotonic() - LAST_JOB_MONO <= POLL_ACTIVE_HOLD_SEC:
                idle_sleep = POLL_ACTIVE_SEC
            else:
                idle_sleep = min(POLL_IDLE_MAX_SEC, max(POLL_ACTIVE_SEC, idle_sleep * 1.5))

            POLL_WAKE_EVENT.wait(timeout=idle_sleep)
            POLL_WAKE_EVENT.clear()
        except Exception as err:
            print(f"⚠️ Queue Loop Warning: {err}")
            POLL_WAKE_EVENT.wait(timeout=min(POLL_IDLE_MAX_SEC, 5.0))
            POLL_WAKE_EVENT.clear()


def start_engine():
    print("\n🎧 ===========================================================")
    print("   A.X.O.N. Improviso — Smart Audio Analysis Engine V4.1")
    print(f"   • Key Engine (Live)   : {'Essentia HPCP + Tonnetz' if HAS_ESSENTIA else 'HPCP Tuning-Compensated + Tonnetz (Win11 Ready)'}")
    print("   • Key Engine (Studio) : Tonnetz Multi-Stem (100% Benchmark)")
    print(f"   • Stem Output Format  : {STEM_AUDIO_FORMAT.upper()} ({STEM_MP3_BITRATE if STEM_AUDIO_FORMAT == 'mp3' else 'PCM'})")
    print(f"   • Media Storage       : {'AWS S3 (' + S3_BUCKET + ')' if s3_client else 'Supabase Storage'}")
    print(f"   • Adaptive Polling    : {POLL_ACTIVE_SEC}s active -> {POLL_IDLE_MAX_SEC}s idle")
    print("   • Pipeline            : Mandatory FFmpeg PCM -> 7-Stem -> Sync -> Band-Tagged Highlights")
    if not AUDIO_ENGINE_SECRET:
        print("   ⚠️ Warning            : AUDIO_ENGINE_SECRET is NOT set — API trigger endpoints are unprotected")
    print("==============================================================\n")

    recover_stale_jobs()
    worker_thread = threading.Thread(target=background_queue_loop, daemon=True)
    worker_thread.start()

    try:
        import uvicorn
        from fastapi import FastAPI, BackgroundTasks, Header, HTTPException, Depends
        from fastapi.middleware.cors import CORSMiddleware
        from pydantic import BaseModel

        def verify_engine_secret(x_engine_secret: str | None = Header(default=None)):
            if AUDIO_ENGINE_SECRET:
                if not x_engine_secret or not hmac.compare_digest(x_engine_secret, AUDIO_ENGINE_SECRET):
                    raise HTTPException(status_code=401, detail="Unauthorized")

        app = FastAPI(title="A.X.O.N. Improviso Audio Engine")
        app.add_middleware(
            CORSMiddleware,
            allow_origins=CORS_ALLOW_ORIGINS,
            allow_credentials=False,
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Content-Type", "X-Engine-Secret"],
        )

        class TriggerPayload(BaseModel):
            id: str

        @app.get("/health")
        def health_check():
            return {
                "status": "online",
                "essentia": HAS_ESSENTIA,
                "stem_format": STEM_AUDIO_FORMAT,
                "auth_enabled": bool(AUDIO_ENGINE_SECRET),
                "storage": "s3" if s3_client else "supabase",
                "poll_idle_max_sec": POLL_IDLE_MAX_SEC,
            }

        @app.post("/api/process-session", dependencies=[Depends(verify_engine_secret)])
        def trigger_session(payload: TriggerPayload, bg: BackgroundTasks):
            def _run():
                _mark_job_activity()
                with PROCESSING_LOCK:
                    if claim_session_for_analysis(payload.id):
                        res = supabase.table("practice_sessions").select("*").eq("id", payload.id).maybe_single().execute()
                        if res.data:
                            process_practice_session(res.data)
                            _mark_job_activity()
            bg.add_task(_run)
            return {"queued": True, "session_id": payload.id}

        @app.post("/api/process-song", dependencies=[Depends(verify_engine_secret)])
        def trigger_song(payload: TriggerPayload, bg: BackgroundTasks):
            def _run():
                _mark_job_activity()
                with PROCESSING_LOCK:
                    if claim_song_for_separation(payload.id):
                        res = supabase.table("songs").select("*").eq("id", payload.id).maybe_single().execute()
                        if res.data:
                            process_song_separation(res.data)
                            _mark_job_activity()
            bg.add_task(_run)
            return {"queued": True, "song_id": payload.id}

        uvicorn.run(app, host="0.0.0.0", port=ENGINE_PORT, log_level="warning")
    except ImportError:
        while True:
            time.sleep(5)


if __name__ == "__main__":
    start_engine()