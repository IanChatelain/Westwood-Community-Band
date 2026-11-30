import type { GalleryEvent, GalleryMediaItem } from '@/types';

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Extracts the 11-char YouTube video ID from any common YouTube URL form. */
export function getYouTubeId(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = u.pathname.split('/')[1] ?? null;
    } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') {
        id = u.searchParams.get('v');
      } else {
        const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
        id = m ? m[1] : null;
      }
    }
    return id && YT_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function parseVideoEmbedUrl(url: string): string | null {
  const id = getYouTubeId(url);
  return id ? `https://www.youtube.com/embed/${id}` : null;
}

export function isDirectVideoUrl(url: string): boolean {
  try {
    const ext = new URL(url).pathname.split('.').pop()?.toLowerCase();
    return ['mp4', 'webm', 'ogg', 'mov', 'm4v'].includes(ext || '');
  } catch { return false; }
}

/** Custom thumbnail if set, otherwise YouTube's auto-generated one. */
export function getVideoThumbnail(item: Pick<GalleryMediaItem, 'url' | 'thumbnailUrl'>): string | undefined {
  if (item.thumbnailUrl) return item.thumbnailUrl;
  const id = getYouTubeId(item.url);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined;
}

/** The image a single media item would contribute as an event cover (image URL or video thumbnail). */
export function getMediaCoverUrl(item: GalleryMediaItem): string | undefined {
  if (item.type === 'image') return item.url || undefined;
  if (item.type === 'video') return getVideoThumbnail(item);
  return undefined;
}

/**
 * Event cover: the explicitly chosen cover if set, otherwise derived from the
 * event's media (first image, then first video thumbnail).
 */
export function getEventCoverUrl(ev: Pick<GalleryEvent, 'coverImageUrl' | 'media'>): string | undefined {
  if (ev.coverImageUrl) return ev.coverImageUrl;
  const firstImage = ev.media.find((m) => m.type === 'image' && m.url);
  if (firstImage) return firstImage.url;
  for (const m of ev.media) {
    if (m.type === 'video') {
      const thumb = getVideoThumbnail(m);
      if (thumb) return thumb;
    }
  }
  return undefined;
}

/** True when the event's cover is an image uploaded separately rather than one of its media items. */
export function isStandaloneCover(ev: Pick<GalleryEvent, 'coverImageUrl' | 'media'>): boolean {
  if (!ev.coverImageUrl) return false;
  return !ev.media.some((m) => m.url === ev.coverImageUrl || m.thumbnailUrl === ev.coverImageUrl || getMediaCoverUrl(m) === ev.coverImageUrl);
}
