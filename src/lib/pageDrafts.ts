import type { PageConfig } from '@/types';

/**
 * Browser-local drafts for the admin page editor. Edits are written here as the
 * user types so nothing is lost if they leave the page, refresh, or the browser
 * crashes. Drafts are never published; only the editor's Save button does that.
 */

const PREFIX = 'westwood_page_draft:';

export interface PageDraft {
  v: 1;
  savedAt: number;
  /** JSON of the published page the draft was based on (to detect someone else publishing since). */
  base: string;
  page: PageConfig;
}

/**
 * Pages whose draft was explicitly discarded while the editor is closing. The editor
 * flushes its draft on unmount, which would otherwise re-create a just-discarded draft.
 * Cleared the next time the page is opened (loadPageDraft).
 */
const discarded = new Set<string>();

export function discardPageDraft(pageId: string): void {
  discarded.add(pageId);
  clearPageDraft(pageId);
}

export function loadPageDraft(pageId: string): PageDraft | null {
  discarded.delete(pageId);
  try {
    const raw = localStorage.getItem(PREFIX + pageId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PageDraft;
    if (parsed?.v !== 1 || !parsed.page || parsed.page.id !== pageId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePageDraft(pageId: string, page: PageConfig, base: string): boolean {
  if (discarded.has(pageId)) return false;
  try {
    const draft: PageDraft = { v: 1, savedAt: Date.now(), base, page };
    localStorage.setItem(PREFIX + pageId, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearPageDraft(pageId: string): void {
  try {
    localStorage.removeItem(PREFIX + pageId);
  } catch {
    // ignore
  }
}
