import {
  authenticateStorageRequest,
  createPresignedUploadUrl,
  getS3PublicUrl,
  isS3Configured,
} from '@/lib/s3Server';

const ALLOWED_BUCKETS = new Set(['song-references', 'practice-recordings']);
const ALLOWED_PATH_PREFIXES = ['references/', 'band/', 'members/'];
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export async function POST(request: Request) {
  const authResult = await authenticateStorageRequest(request);
  if (authResult instanceof Response) {
    return authResult;
  }

  if (!isS3Configured()) {
    return Response.json({ provider: 'supabase' });
  }

  let body: {
    bucket?: unknown;
    path?: unknown;
    contentType?: unknown;
    fileSize?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const bucket = typeof body.bucket === 'string' ? body.bucket.trim() : '';
  if (!ALLOWED_BUCKETS.has(bucket)) {
    return Response.json({ error: 'Invalid storage bucket' }, { status: 400 });
  }

  const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
  const cleanPath = rawPath.replace(/^\/+/, '');
  if (
    !cleanPath ||
    cleanPath.includes('..') ||
    !ALLOWED_PATH_PREFIXES.some((prefix) => cleanPath.startsWith(prefix))
  ) {
    return Response.json({ error: 'Invalid storage path' }, { status: 400 });
  }

  const fileSize = typeof body.fileSize === 'number' ? body.fileSize : Number(body.fileSize);
  if (Number.isFinite(fileSize) && fileSize > MAX_UPLOAD_BYTES) {
    return Response.json({ error: 'ขนาดไฟล์เกินขีดจำกัด 100 MB' }, { status: 413 });
  }

  const contentType =
    typeof body.contentType === 'string' && body.contentType.trim()
      ? body.contentType.trim()
      : 'application/octet-stream';

  const key = `${bucket}/${cleanPath}`;
  const uploadUrl = await createPresignedUploadUrl(key, contentType);
  const publicUrl = getS3PublicUrl(key);

  return Response.json({
    provider: 's3',
    uploadUrl,
    publicUrl,
    key,
  });
}
