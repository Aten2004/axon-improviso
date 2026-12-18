import {
  S3Client,
  PutObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createClient } from '@supabase/supabase-js';

function getS3Config() {
  const bucket = (process.env.S3_BUCKET || '').trim();
  const region = (process.env.S3_REGION || 'ap-southeast-1').trim();
  const accessKeyId = (process.env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.S3_SECRET_ACCESS_KEY || '').trim();
  const endpoint = (process.env.S3_ENDPOINT || '').trim();
  const publicBaseUrl = (process.env.S3_PUBLIC_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');

  return {
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    endpoint,
    publicBaseUrl,
  };
}

export function isS3Configured(): boolean {
  const { bucket, accessKeyId, secretAccessKey } = getS3Config();
  return Boolean(bucket && accessKeyId && secretAccessKey);
}

function createS3Client(): S3Client {
  const { region, accessKeyId, secretAccessKey, endpoint } = getS3Config();
  return new S3Client({
    region,
    ...(endpoint ? { endpoint } : {}),
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export function getS3PublicUrl(key: string): string {
  const { bucket, region, publicBaseUrl } = getS3Config();
  const cleanKey = key.replace(/^\/+/, '');
  if (publicBaseUrl) {
    return `${publicBaseUrl}/${cleanKey}`;
  }
  return `https://${bucket}.s3.${region}.amazonaws.com/${cleanKey}`;
}

export function extractS3KeyFromUrl(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const { bucket, region, publicBaseUrl } = getS3Config();
  const cleanUrl = rawUrl.split('?')[0].split('#')[0];

  const prefixes: string[] = [];
  if (publicBaseUrl) {
    prefixes.push(`${publicBaseUrl}/`);
  }
  if (bucket) {
    prefixes.push(`https://${bucket}.s3.${region}.amazonaws.com/`);
    prefixes.push(`https://${bucket}.s3.amazonaws.com/`);
  }

  for (const prefix of prefixes) {
    if (cleanUrl.startsWith(prefix)) {
      const rawKey = cleanUrl.slice(prefix.length).replace(/^\/+/, '');
      try {
        return decodeURIComponent(rawKey);
      } catch {
        return rawKey;
      }
    }
  }
  return null;
}

export async function createPresignedUploadUrl(
  key: string,
  contentType: string,
  expiresIn = 300
): Promise<string> {
  const { bucket } = getS3Config();
  const client = createS3Client();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key.replace(/^\/+/, ''),
    ContentType: contentType || 'application/octet-stream',
  });
  return getSignedUrl(client, command, { expiresIn });
}

export async function deleteS3Keys(keys: string[]): Promise<number> {
  if (!isS3Configured()) return 0;
  const uniqueKeys = Array.from(
    new Set(keys.map((k) => k.trim().replace(/^\/+/, '')).filter(Boolean))
  );
  if (uniqueKeys.length === 0) return 0;

  const { bucket } = getS3Config();
  const client = createS3Client();
  let deletedCount = 0;

  for (let i = 0; i < uniqueKeys.length; i += 1000) {
    const chunk = uniqueKeys.slice(i, i + 1000);
    const res = await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: chunk.map((Key) => ({ Key })),
          Quiet: true,
        },
      })
    );
    const errCount = res.Errors?.length || 0;
    deletedCount += Math.max(0, chunk.length - errCount);
  }

  return deletedCount;
}

export async function authenticateStorageRequest(
  request: Request
): Promise<{ userId: string } | Response> {
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!token) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return Response.json({ error: 'Server auth configuration missing' }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(token);

  if (error || !user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return { userId: user.id };
}
