import { ensureUploadCors, requestUploadUrl } from '@/app/actions/r2-upload';

type UploadFolder = 'images' | 'recordings' | 'documents' | 'videos';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Some browsers (e.g. Windows, some Android) leave File.type empty for .mov etc.
const EXTENSION_TYPES: Record<string, string> = {
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  mp4: 'video/mp4',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

function resolveContentType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TYPES[ext] ?? 'application/octet-stream';
}

export async function uploadToR2(
  file: File,
  folder: UploadFolder,
  onProgress?: (fraction: number) => void,
): Promise<{ url: string; fileSize: string; error: null } | { url: null; fileSize: null; error: string }> {
  const ticket = await requestUploadUrl(file.name, resolveContentType(file), file.size, folder);

  if (ticket.error || !ticket.uploadUrl || !ticket.publicUrl) {
    return { url: null, fileSize: null, error: ticket.error ?? 'No upload URL returned' };
  }

  const put = () =>
    onProgress
      ? putWithProgress(ticket.uploadUrl, file, ticket.contentType, onProgress)
      : fetch(ticket.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': ticket.contentType },
        });

  let response: { ok: boolean; status: number };
  try {
    response = await put();
  } catch {
    // The browser refused the cross-origin PUT (or the network dropped). Ask the
    // server to make sure the bucket's CORS policy allows this site, then retry once.
    const blocked = await recoverFromBlockedUpload();
    if (blocked.retry) {
      try {
        response = await put();
      } catch {
        return { url: null, fileSize: null, error: blocked.messageIfRetryFails };
      }
    } else {
      return { url: null, fileSize: null, error: blocked.message };
    }
  }

  if (!response.ok) {
    return { url: null, fileSize: null, error: `Upload failed (HTTP ${response.status})` };
  }

  return {
    url: ticket.publicUrl,
    fileSize: formatFileSize(file.size),
    error: null,
  };
}

/** PUT with upload progress (fetch can't report it). Rejects on network/CORS failure, like fetch. */
function putWithProgress(
  url: string,
  file: File,
  contentType: string,
  onProgress: (fraction: number) => void,
): Promise<{ ok: boolean; status: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status });
    xhr.onerror = () => reject(new TypeError('Network request failed'));
    xhr.onabort = () => reject(new TypeError('Upload aborted'));
    xhr.send(file);
  });
}

type BlockedUploadOutcome =
  | { retry: true; messageIfRetryFails: string }
  | { retry: false; message: string };

async function recoverFromBlockedUpload(): Promise<BlockedUploadOutcome> {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'this website';
  let result: Awaited<ReturnType<typeof ensureUploadCors>>;
  try {
    result = await ensureUploadCors();
  } catch {
    return { retry: false, message: blockedMessage(origin) };
  }

  if (result.status === 'added') {
    // Give the storage server a moment to apply the new policy.
    await new Promise((r) => setTimeout(r, 2000));
    return {
      retry: true,
      messageIfRetryFails: `The storage server was just updated to allow uploads from ${result.origin}. Wait a minute and try again.`,
    };
  }
  if (result.status === 'already-allowed') {
    return {
      retry: true,
      messageIfRetryFails: 'The upload could not reach the storage server. Check your connection and try again.',
    };
  }
  return { retry: false, message: blockedMessage(result.origin ?? origin) };
}

function blockedMessage(origin: string): string {
  return `Upload was blocked: the storage bucket does not allow uploads from ${origin}, and the site could not add it automatically. An admin needs to add ${origin} to the R2 bucket's CORS policy (see docs/CLOUD_SETUP.md).`;
}
