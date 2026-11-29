'use server';

import { GetBucketCorsCommand, PutBucketCorsCommand, PutObjectCommand, type CORSRule } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { headers } from 'next/headers';
import { getR2Client, getR2BucketName, getR2PublicUrl } from '@/lib/r2';
import { requireAuth } from '@/lib/auth';
import { corsAllowsUpload, sameSiteOrigin, withUploadOrigin } from '@/lib/r2-cors';

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_RECORDING_SIZE = 50 * 1024 * 1024;
const MAX_DOCUMENT_SIZE = 20 * 1024 * 1024;
const MAX_VIDEO_SIZE = 250 * 1024 * 1024;

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const AUDIO_TYPES = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/mp4'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'];

// iPhone .mov/.m4v files are usually H.264/HEVC in an MP4-compatible container.
// Browsers often refuse to play `video/quicktime` but will play the same file
// when it is served as `video/mp4`, so store them with that content type.
const STORED_CONTENT_TYPE: Record<string, string> = {
  'video/quicktime': 'video/mp4',
  'video/x-m4v': 'video/mp4',
};
const DOCUMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'text/html',
  'text/plain',
  'text/csv',
];

type UploadFolder = 'images' | 'recordings' | 'documents' | 'videos';

const FOLDER_CONFIG: Record<UploadFolder, { allowedTypes: string[]; maxSize: number; sizeLabel: string }> = {
  images: { allowedTypes: IMAGE_TYPES, maxSize: MAX_IMAGE_SIZE, sizeLabel: '5MB' },
  recordings: { allowedTypes: AUDIO_TYPES, maxSize: MAX_RECORDING_SIZE, sizeLabel: '50MB' },
  documents: { allowedTypes: DOCUMENT_TYPES, maxSize: MAX_DOCUMENT_SIZE, sizeLabel: '20MB' },
  videos: { allowedTypes: VIDEO_TYPES, maxSize: MAX_VIDEO_SIZE, sizeLabel: '250MB' },
};

export async function requestUploadUrl(
  filename: string,
  contentType: string,
  fileSize: number,
  folder: UploadFolder,
): Promise<{ uploadUrl: string; publicUrl: string; key: string; contentType: string; error: null } | { uploadUrl: null; publicUrl: null; key: null; error: string }> {
  try {
    await requireAuth();
  } catch {
    return { uploadUrl: null, publicUrl: null, key: null, error: 'Not authenticated' };
  }

  const config = FOLDER_CONFIG[folder];
  if (!config) {
    return { uploadUrl: null, publicUrl: null, key: null, error: 'Invalid upload folder' };
  }

  if (!config.allowedTypes.includes(contentType)) {
    return { uploadUrl: null, publicUrl: null, key: null, error: `Invalid file type for ${folder}` };
  }

  if (fileSize > config.maxSize) {
    return { uploadUrl: null, publicUrl: null, key: null, error: `File too large (max ${config.sizeLabel})` };
  }

  const storedContentType = STORED_CONTENT_TYPE[contentType] ?? contentType;
  const ext = (filename.split('.').pop() || 'bin').toLowerCase();
  const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
  const key = `${folder}/${uniqueName}`;

  const client = getR2Client();
  const bucket = getR2BucketName();

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: storedContentType,
    ContentLength: fileSize,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn: 300 });
  const publicUrl = `${getR2PublicUrl()}/${key}`;

  return { uploadUrl, publicUrl, key, contentType: storedContentType, error: null };
}

export type EnsureCorsResult =
  | { status: 'added'; origin: string }
  | { status: 'already-allowed'; origin: string }
  | { status: 'failed'; origin: string | null; reason: string };

/**
 * Called by the browser after a direct upload to the bucket was blocked.
 * Makes sure the bucket's CORS policy allows the site's own origin (taken from
 * the request headers, never from the caller), adding a rule if it doesn't.
 * Needs an R2 token that may edit bucket settings; with an object-only token
 * this reports why it couldn't.
 */
export async function ensureUploadCors(): Promise<EnsureCorsResult> {
  try {
    await requireAuth();
  } catch {
    return { status: 'failed', origin: null, reason: 'Not authenticated' };
  }

  const h = await headers();
  const origin = sameSiteOrigin(h.get('origin'), h.get('x-forwarded-host') ?? h.get('host'));
  if (!origin) {
    return { status: 'failed', origin: null, reason: 'Could not determine this site\'s address' };
  }

  const client = getR2Client();
  const bucket = getR2BucketName();

  let rules: CORSRule[] = [];
  try {
    const current = await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
    rules = current.CORSRules ?? [];
  } catch (err) {
    const name = (err as { name?: string }).name;
    // No policy yet is fine; anything else (e.g. AccessDenied) means we can't manage CORS.
    if (name !== 'NoSuchCORSConfiguration') {
      console.error('[ensureUploadCors] GetBucketCors failed:', err);
      return { status: 'failed', origin, reason: name ?? 'GetBucketCors failed' };
    }
  }

  if (corsAllowsUpload(rules, origin)) {
    return { status: 'already-allowed', origin };
  }

  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: { CORSRules: withUploadOrigin(rules, origin) },
      }),
    );
    return { status: 'added', origin };
  } catch (err) {
    console.error('[ensureUploadCors] PutBucketCors failed:', err);
    return { status: 'failed', origin, reason: (err as { name?: string }).name ?? 'PutBucketCors failed' };
  }
}
