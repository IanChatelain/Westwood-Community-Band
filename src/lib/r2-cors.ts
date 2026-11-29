import type { CORSRule } from '@aws-sdk/client-s3';

/** Methods and headers the admin upload flow needs (mirrors r2-cors.json). */
export const UPLOAD_CORS_RULE: Omit<CORSRule, 'AllowedOrigins'> = {
  AllowedMethods: ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'],
  AllowedHeaders: ['*'],
  ExposeHeaders: ['ETag'],
  MaxAgeSeconds: 3600,
};

function originMatches(pattern: string, origin: string): boolean {
  if (pattern === '*' || pattern === origin) return true;
  if (!pattern.includes('*')) return false;
  const escaped = pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${escaped}$`).test(origin);
}

/** True when some rule lets `origin` send a PUT with a Content-Type header. */
export function corsAllowsUpload(rules: CORSRule[], origin: string): boolean {
  return rules.some(
    (rule) =>
      (rule.AllowedOrigins ?? []).some((o) => originMatches(o, origin)) &&
      (rule.AllowedMethods ?? []).some((m) => m.toUpperCase() === 'PUT') &&
      (rule.AllowedHeaders ?? []).some((h) => h === '*' || h.toLowerCase() === 'content-type'),
  );
}

/** Existing rules plus a rule that allows uploads from `origin`. */
export function withUploadOrigin(rules: CORSRule[], origin: string): CORSRule[] {
  return [...rules, { ...UPLOAD_CORS_RULE, AllowedOrigins: [origin] }];
}

/**
 * The origin of the page that called a server action, if it is the site's own
 * origin (Origin header's host equals the request's host). Anything else is
 * rejected so a caller can't get arbitrary origins added to the bucket.
 */
export function sameSiteOrigin(originHeader: string | null, hostHeader: string | null): string | null {
  if (!originHeader || !hostHeader) return null;
  let url: URL;
  try {
    url = new URL(originHeader);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = hostHeader.split(',')[0].trim().toLowerCase();
  if (url.host.toLowerCase() !== host) return null;
  return url.origin;
}
