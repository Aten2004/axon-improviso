import {
  authenticateStorageRequest,
  deleteS3Keys,
  extractS3KeyFromUrl,
  isS3Configured,
} from '@/lib/s3Server';

const ALLOWED_KEY_PREFIXES = ['song-references/', 'practice-recordings/'];

function isSafeMediaKey(key: string): boolean {
  const clean = key.trim().replace(/^\/+/, '');
  return (
    Boolean(clean) &&
    !clean.includes('..') &&
    ALLOWED_KEY_PREFIXES.some((prefix) => clean.startsWith(prefix))
  );
}

export async function POST(request: Request) {
  const authResult = await authenticateStorageRequest(request);
  if (authResult instanceof Response) {
    return authResult;
  }

  if (!isS3Configured()) {
    return Response.json({ deleted: 0, provider: 'supabase' });
  }

  let body: { urls?: unknown; keys?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const keysToDelete: string[] = [];

  if (Array.isArray(body.urls)) {
    for (const rawUrl of body.urls) {
      if (typeof rawUrl === 'string') {
        const extracted = extractS3KeyFromUrl(rawUrl);
        if (extracted && isSafeMediaKey(extracted)) {
          keysToDelete.push(extracted);
        }
      }
    }
  }

  if (Array.isArray(body.keys)) {
    for (const rawKey of body.keys) {
      if (typeof rawKey === 'string' && isSafeMediaKey(rawKey)) {
        keysToDelete.push(rawKey.trim().replace(/^\/+/, ''));
      }
    }
  }

  const deleted = await deleteS3Keys(keysToDelete);
  return Response.json({ deleted, provider: 's3' });
}
