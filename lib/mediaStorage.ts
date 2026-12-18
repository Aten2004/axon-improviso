import { supabase } from '@/lib/supabaseClient';

export type MediaBucket = 'song-references' | 'practice-recordings';

interface UploadMediaOptions {
  bucket: MediaBucket;
  path: string;
  file: Blob;
  contentType: string;
}

interface DeleteMediaOptions {
  supabaseBucket: MediaBucket;
  urls?: Array<string | null | undefined>;
  extraS3Keys?: string[];
  extraSupabasePaths?: string[];
}

function extractSupabasePath(rawUrl: string, bucket: MediaBucket): string | null {
  const cleanUrl = rawUrl.split('?')[0].split('#')[0];
  const publicMarker = `/storage/v1/object/public/${bucket}/`;
  if (cleanUrl.includes(publicMarker)) {
    const idx = cleanUrl.indexOf(publicMarker);
    const rel = cleanUrl.slice(idx + publicMarker.length);
    try {
      return decodeURIComponent(rel);
    } catch {
      return rel;
    }
  }

  const bucketMarker = `/${bucket}/`;
  if (cleanUrl.includes('supabase.co') && cleanUrl.includes(bucketMarker)) {
    const parts = cleanUrl.split(bucketMarker);
    if (parts.length > 1) {
      try {
        return decodeURIComponent(parts[1]);
      } catch {
        return parts[1];
      }
    }
  }
  return null;
}

export async function uploadMediaFile({
  bucket,
  path,
  file,
  contentType,
}: UploadMediaOptions): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session?.access_token) {
    try {
      const presignRes = await fetch('/api/storage/presign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          bucket,
          path,
          contentType,
          fileSize: file.size,
        }),
      });

      if (presignRes.status === 413) {
        const errBody = await presignRes.json().catch(() => ({}));
        throw new Error(errBody.error || 'ขนาดไฟล์เกินขีดจำกัดที่ระบบรองรับ');
      }

      if (presignRes.ok) {
        const data = await presignRes.json();
        if (data.provider === 's3' && data.uploadUrl && data.publicUrl) {
          const putRes = await fetch(data.uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': contentType,
            },
            body: file,
          });

          if (!putRes.ok) {
            throw new Error(`อัปโหลดไฟล์ขึ้นพื้นที่จัดเก็บ S3 ไม่สำเร็จ (HTTP ${putRes.status})`);
          }
          return data.publicUrl;
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('S3') || err?.message?.includes('ขนาดไฟล์เกิน')) {
        throw err;
      }
    }
  }

  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(path, file, {
      contentType,
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`[ข้อผิดพลาดพื้นที่จัดเก็บ] ${uploadError.message}`);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(bucket).getPublicUrl(path);

  return publicUrl;
}

export async function deleteMediaFiles({
  supabaseBucket,
  urls = [],
  extraS3Keys = [],
  extraSupabasePaths = [],
}: DeleteMediaOptions): Promise<void> {
  const supabasePaths = new Set<string>(
    extraSupabasePaths.map((p) => p.trim()).filter(Boolean)
  );
  const s3Urls: string[] = [];

  for (const rawUrl of urls) {
    if (!rawUrl || typeof rawUrl !== 'string') continue;
    const sbPath = extractSupabasePath(rawUrl, supabaseBucket);
    if (sbPath) {
      supabasePaths.add(sbPath);
    } else {
      s3Urls.push(rawUrl);
    }
  }

  if (supabasePaths.size > 0) {
    try {
      await supabase.storage
        .from(supabaseBucket)
        .remove(Array.from(supabasePaths));
    } catch (err) {
      console.warn('ลบไฟล์จาก Supabase Storage ไม่สำเร็จ:', err);
    }
  }

  if (s3Urls.length > 0 || extraS3Keys.length > 0) {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session?.access_token) {
        await fetch('/api/storage/delete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            urls: s3Urls,
            keys: extraS3Keys,
          }),
        });
      }
    } catch (err) {
      console.warn('ลบไฟล์จาก S3 ไม่สำเร็จ:', err);
    }
  }
}
