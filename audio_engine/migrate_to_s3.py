"""
One-time migration & cleanup tool:
1. Migrates ALL media files (from every band AND every solo/personal musician)
   from Supabase Storage (`song-references` & `practice-recordings`) to AWS S3.
2. Marks migrated songs as `pending_separation` so `worker.py` regenerates
   lightweight MP3 stems + `.npz` feature caches on S3.
3. Preserves `practice_sessions` scores, telemetry, and `smart_highlights` 100%.
4. With `--cleanup-supabase`, removes unreferenced / migrated files from Supabase
   Storage buckets (`song-references` & `practice-recordings`) to free quota.
"""

import argparse
import mimetypes
import os
import sys
from datetime import datetime, timezone
from urllib.parse import unquote, urlparse

import requests
from dotenv import find_dotenv, load_dotenv
from supabase import Client, create_client

try:
    import boto3
except ImportError:
    boto3 = None

SONG_BUCKET = "song-references"
PRACTICE_BUCKET = "practice-recordings"


def get_s3_public_url(
    key: str,
    bucket: str,
    region: str,
    public_base_url: str = "",
) -> str:
    clean_key = key.lstrip("/")
    clean_base = (public_base_url or "").strip().rstrip("/")
    if clean_base:
        return f"{clean_base}/{clean_key}"
    return f"https://{bucket}.s3.{region}.amazonaws.com/{clean_key}"


def is_supabase_url(raw_url: str | None, supabase_url: str = "") -> bool:
    if not raw_url or not isinstance(raw_url, str):
        return False
    lower = raw_url.strip().lower()
    if not lower.startswith(("http://", "https://")):
        return False
    if ".supabase.co/storage/v1/" in lower:
        return True
    if supabase_url:
        sb_host = urlparse(supabase_url).netloc.lower()
        if sb_host and urlparse(raw_url).netloc.lower() == sb_host:
            return True
    return False


def extract_supabase_storage_path(raw_url: str | None, bucket: str) -> str | None:
    if not raw_url or not isinstance(raw_url, str):
        return None
    clean_url = raw_url.split("?", 1)[0].split("#", 1)[0]

    for marker in (
        f"/storage/v1/object/public/{bucket}/",
        f"/storage/v1/object/sign/{bucket}/",
        f"/storage/v1/object/authenticated/{bucket}/",
        f"/{bucket}/",
    ):
        if marker in clean_url:
            if marker == f"/{bucket}/" and ".supabase." not in clean_url.lower():
                continue
            rel = clean_url.split(marker, 1)[1].lstrip("/")
            return unquote(rel) if rel else None
    return None


def fetch_all_rows(supabase: Client, table: str, page_size: int = 500) -> list[dict]:
    rows: list[dict] = []
    start = 0
    while True:
        res = (
            supabase.table(table)
            .select("*")
            .order("created_at", desc=False)
            .range(start, start + page_size - 1)
            .execute()
        )
        batch = res.data or []
        rows.extend(batch)
        if len(batch) < page_size:
            break
        start += page_size
    return rows


def download_from_supabase(
    supabase: Client,
    bucket: str,
    rel_path: str,
    raw_url: str,
) -> bytes:
    try:
        data = supabase.storage.from_(bucket).download(rel_path)
        if data:
            return data
    except Exception:
        pass

    resp = requests.get(raw_url, timeout=120)
    if resp.status_code != 200 or not resp.content:
        raise FileNotFoundError(
            f"Cannot download {bucket}/{rel_path} (HTTP {resp.status_code})"
        )
    return resp.content


def guess_content_type(rel_path: str, fallback: str) -> str:
    guessed, _ = mimetypes.guess_type(rel_path)
    return guessed or fallback


def update_row_with_optional_updated_at(
    supabase: Client,
    table: str,
    row_id: str,
    payload: dict,
) -> None:
    try:
        supabase.table(table).update(payload).eq("id", row_id).execute()
    except Exception:
        fallback = {k: v for k, v in payload.items() if k != "updated_at"}
        supabase.table(table).update(fallback).eq("id", row_id).execute()


def migrate_songs(
    supabase: Client,
    s3_client,
    supabase_url: str,
    s3_bucket: str,
    s3_region: str,
    s3_public_base_url: str,
    dry_run: bool = False,
) -> dict:
    songs = fetch_all_rows(supabase, "songs")
    stats = {"total": len(songs), "migrated": 0, "requeued_stems": 0, "skipped": 0, "errors": 0}
    now_iso = datetime.now(timezone.utc).isoformat()

    print(f"\n🎵 Checking {len(songs)} songs across all bands & solo libraries...")
    for song in songs:
        song_id = song["id"]
        title = song.get("title") or song_id[:8]
        ref_url = song.get("reference_audio_url")
        stems = song.get("stems")

        try:
            if ref_url and is_supabase_url(ref_url, supabase_url):
                rel_path = extract_supabase_storage_path(ref_url, SONG_BUCKET)
                if not rel_path:
                    print(f"  ⚠️ Skip song {title} ({song_id[:8]}): cannot parse path from {ref_url}")
                    stats["skipped"] += 1
                    continue

                s3_key = f"{SONG_BUCKET}/{rel_path}"
                new_url = get_s3_public_url(s3_key, s3_bucket, s3_region, s3_public_base_url)

                if dry_run:
                    print(f"  [DRY-RUN] Would migrate song '{title}' -> s3://{s3_bucket}/{s3_key}")
                    stats["migrated"] += 1
                    continue

                raw_bytes = download_from_supabase(supabase, SONG_BUCKET, rel_path, ref_url)
                ctype = guess_content_type(rel_path, "audio/mpeg")
                s3_client.put_object(
                    Bucket=s3_bucket,
                    Key=s3_key,
                    Body=raw_bytes,
                    ContentType=ctype,
                )
                update_row_with_optional_updated_at(
                    supabase,
                    "songs",
                    song_id,
                    {
                        "reference_audio_url": new_url,
                        "stems": None,
                        "reference_status": "pending_separation",
                        "updated_at": now_iso,
                    },
                )
                print(f"  ✅ Migrated song '{title}' ({len(raw_bytes) / 1024:.0f} KB) -> S3 & queued MP3 separation")
                stats["migrated"] += 1

            elif ref_url and isinstance(stems, dict) and any(
                is_supabase_url(u, supabase_url) for u in stems.values() if isinstance(u, str)
            ):
                if dry_run:
                    print(f"  [DRY-RUN] Would requeue Supabase stems on S3 song '{title}'")
                    stats["requeued_stems"] += 1
                    continue

                update_row_with_optional_updated_at(
                    supabase,
                    "songs",
                    song_id,
                    {
                        "stems": None,
                        "reference_status": "pending_separation",
                        "updated_at": now_iso,
                    },
                )
                print(f"  🔄 Requeued stems for S3 song '{title}' to regenerate MP3 stems on S3")
                stats["requeued_stems"] += 1
            else:
                stats["skipped"] += 1

        except Exception as err:
            print(f"  ❌ Error migrating song '{title}' ({song_id[:8]}): {err}")
            stats["errors"] += 1

    return stats


def migrate_practice_sessions(
    supabase: Client,
    s3_client,
    supabase_url: str,
    s3_bucket: str,
    s3_region: str,
    s3_public_base_url: str,
    dry_run: bool = False,
) -> dict:
    sessions = fetch_all_rows(supabase, "practice_sessions")
    stats = {"total": len(sessions), "migrated": 0, "skipped": 0, "errors": 0}
    now_iso = datetime.now(timezone.utc).isoformat()

    print(f"\n🎸 Checking {len(sessions)} practice_sessions across all bands & solo musicians...")
    for sess in sessions:
        sess_id = sess["id"]
        title = sess.get("title") or sess.get("session_title") or sess_id[:8]
        media_url = sess.get("media_url")

        try:
            if not media_url or not is_supabase_url(media_url, supabase_url):
                stats["skipped"] += 1
                continue

            rel_path = extract_supabase_storage_path(media_url, PRACTICE_BUCKET)
            if not rel_path:
                print(f"  ⚠️ Skip session '{title}' ({sess_id[:8]}): cannot parse path from {media_url}")
                stats["skipped"] += 1
                continue

            s3_key = f"{PRACTICE_BUCKET}/{rel_path}"
            new_url = get_s3_public_url(s3_key, s3_bucket, s3_region, s3_public_base_url)

            if dry_run:
                print(f"  [DRY-RUN] Would migrate session '{title}' -> s3://{s3_bucket}/{s3_key}")
                stats["migrated"] += 1
                continue

            raw_bytes = download_from_supabase(supabase, PRACTICE_BUCKET, rel_path, media_url)
            fallback_ct = "video/webm" if sess.get("media_type") == "video" else "audio/webm"
            ctype = guess_content_type(rel_path, fallback_ct)
            s3_client.put_object(
                Bucket=s3_bucket,
                Key=s3_key,
                Body=raw_bytes,
                ContentType=ctype,
            )
            update_row_with_optional_updated_at(
                supabase,
                "practice_sessions",
                sess_id,
                {
                    "media_url": new_url,
                    "updated_at": now_iso,
                },
            )
            print(f"  ✅ Migrated session '{title}' ({len(raw_bytes) / 1024:.0f} KB) -> S3 (scores kept)")
            stats["migrated"] += 1

        except Exception as err:
            print(f"  ❌ Error migrating session '{title}' ({sess_id[:8]}): {err}")
            stats["errors"] += 1

    return stats


def collect_referenced_supabase_paths(supabase: Client, supabase_url: str) -> dict[str, set[str]]:
    referenced = {SONG_BUCKET: set(), PRACTICE_BUCKET: set()}

    for song in fetch_all_rows(supabase, "songs"):
        ref_url = song.get("reference_audio_url")
        if is_supabase_url(ref_url, supabase_url):
            p = extract_supabase_storage_path(ref_url, SONG_BUCKET)
            if p:
                referenced[SONG_BUCKET].add(p)
        stems = song.get("stems")
        if isinstance(stems, dict):
            for u in stems.values():
                if isinstance(u, str) and is_supabase_url(u, supabase_url):
                    p = extract_supabase_storage_path(u, SONG_BUCKET)
                    if p:
                        referenced[SONG_BUCKET].add(p)

    for sess in fetch_all_rows(supabase, "practice_sessions"):
        media_url = sess.get("media_url")
        if is_supabase_url(media_url, supabase_url):
            p = extract_supabase_storage_path(media_url, PRACTICE_BUCKET)
            if p:
                referenced[PRACTICE_BUCKET].add(p)

    return referenced


def list_bucket_files_recursive(supabase: Client, bucket: str, prefix: str = "") -> list[tuple[str, int]]:
    files: list[tuple[str, int]] = []
    offset = 0
    limit = 100

    while True:
        items = supabase.storage.from_(bucket).list(
            prefix,
            {"limit": limit, "offset": offset, "sortBy": {"column": "name", "order": "asc"}},
        ) or []
        if not items:
            break

        for item in items:
            name = item.get("name")
            if not name or name == ".emptyFolderPlaceholder":
                continue
            full_path = f"{prefix}/{name}".lstrip("/") if prefix else name
            if item.get("id") is None:
                files.extend(list_bucket_files_recursive(supabase, bucket, full_path))
            else:
                meta = item.get("metadata") or {}
                size = int(meta.get("size") or 0)
                files.append((full_path, size))

        if len(items) < limit:
            break
        offset += limit

    return files


def cleanup_supabase_storage(
    supabase: Client,
    supabase_url: str,
    dry_run: bool = False,
) -> dict:
    referenced = collect_referenced_supabase_paths(supabase, supabase_url)
    summary = {"deleted_files": 0, "freed_bytes": 0, "kept_referenced": 0}

    print("\n🧹 Scanning Supabase Storage buckets (song-references, practice-recordings)...")
    for bucket in (SONG_BUCKET, PRACTICE_BUCKET):
        all_files = list_bucket_files_recursive(supabase, bucket)
        to_delete: list[str] = []
        bucket_freed = 0

        for path, size in all_files:
            if path in referenced[bucket]:
                summary["kept_referenced"] += 1
                continue
            to_delete.append(path)
            bucket_freed += size

        if not to_delete:
            print(f"  • {bucket}: 0 unreferenced files to remove")
            continue

        if dry_run:
            print(
                f"  [DRY-RUN] {bucket}: would delete {len(to_delete)} files "
                f"({bucket_freed / (1024 * 1024):.2f} MB)"
            )
            summary["deleted_files"] += len(to_delete)
            summary["freed_bytes"] += bucket_freed
            continue

        for i in range(0, len(to_delete), 100):
            batch = to_delete[i : i + 100]
            supabase.storage.from_(bucket).remove(batch)

        print(
            f"  ✅ {bucket}: deleted {len(to_delete)} files "
            f"(freed {bucket_freed / (1024 * 1024):.2f} MB)"
        )
        summary["deleted_files"] += len(to_delete)
        summary["freed_bytes"] += bucket_freed

    return summary


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Migrate all A.X.O.N. Improviso media from Supabase Storage to AWS S3."
    )
    parser.add_argument(
        "--cleanup-supabase",
        action="store_true",
        help="Also delete migrated/unreferenced files from Supabase Storage buckets.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview changes without modifying database, S3, or Supabase Storage.",
    )
    args = parser.parse_args()

    base_dir = os.path.dirname(os.path.abspath(__file__))
    load_dotenv(os.path.join(base_dir, "..", ".env.local"))
    load_dotenv(os.path.join(base_dir, "..", ".env"))
    load_dotenv(os.path.join(base_dir, ".env"))
    load_dotenv(find_dotenv(usecwd=True))

    supabase_url = (
        os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL") or ""
    ).strip()
    supabase_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    s3_bucket = (os.environ.get("S3_BUCKET") or "").strip()
    s3_region = (os.environ.get("S3_REGION") or "ap-southeast-1").strip()
    s3_access_key = (os.environ.get("S3_ACCESS_KEY_ID") or "").strip()
    s3_secret_key = (os.environ.get("S3_SECRET_ACCESS_KEY") or "").strip()
    s3_endpoint = (os.environ.get("S3_ENDPOINT") or "").strip()
    s3_public_base_url = (os.environ.get("S3_PUBLIC_BASE_URL") or "").strip().rstrip("/")

    if not supabase_url or not supabase_key:
        print("❌ Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY", file=sys.stderr)
        return 1
    if not s3_bucket:
        print("❌ Missing S3_BUCKET", file=sys.stderr)
        return 1
    if boto3 is None:
        print("❌ Missing boto3 package (install with: pip install boto3)", file=sys.stderr)
        return 1

    supabase = create_client(supabase_url, supabase_key)
    s3_kwargs = {"region_name": s3_region}
    if s3_access_key and s3_secret_key:
        s3_kwargs["aws_access_key_id"] = s3_access_key
        s3_kwargs["aws_secret_access_key"] = s3_secret_key
    if s3_endpoint:
        s3_kwargs["endpoint_url"] = s3_endpoint
    s3_client = boto3.client("s3", **s3_kwargs)

    song_stats = migrate_songs(
        supabase, s3_client, supabase_url, s3_bucket, s3_region, s3_public_base_url, dry_run=args.dry_run
    )
    sess_stats = migrate_practice_sessions(
        supabase, s3_client, supabase_url, s3_bucket, s3_region, s3_public_base_url, dry_run=args.dry_run
    )

    print("\n📊 Migration Summary:")
    print(f"   • Songs    : {song_stats}")
    print(f"   • Sessions : {sess_stats}")

    if args.cleanup_supabase:
        if song_stats["errors"] > 0 or sess_stats["errors"] > 0:
            print(
                "\n⚠️ Some migration errors occurred — skipping automatic cleanup for safety.\n"
                "   Fix or inspect the errors above before cleaning up Supabase Storage."
            )
            return 1
        clean_stats = cleanup_supabase_storage(supabase, supabase_url, dry_run=args.dry_run)
        print(
            f"\n🧼 Cleanup Summary: deleted={clean_stats['deleted_files']} files, "
            f"freed={clean_stats['freed_bytes'] / (1024 * 1024):.2f} MB, "
            f"kept_referenced={clean_stats['kept_referenced']}"
        )

    return 0 if (song_stats["errors"] == 0 and sess_stats["errors"] == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
