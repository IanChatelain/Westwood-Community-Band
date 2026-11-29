/**
 * Shared design tokens for the admin / content editor.
 * Use these instead of hand-written class strings so every page and
 * component looks and behaves the same.
 */

/** Visible keyboard focus ring used by every interactive admin control. */
export const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-1';

/** Standard text input / select / textarea. */
export const inputClass =
  'w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 transition-colors hover:border-slate-400 focus:outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/20 disabled:bg-slate-50 disabled:text-slate-500';

/** Small uppercase field label used above inputs. */
export const labelClass = 'block text-[10px] font-bold text-slate-700 uppercase tracking-wide mb-1';

/** Section heading inside an editor panel (e.g. "Gallery events"). */
export const groupHeadingClass = 'text-[10px] font-bold text-slate-700 uppercase tracking-wide';

/** Muted helper text under a field or group. */
export const hintClass = 'text-[11px] text-slate-500';

/** Bordered card that holds one item in an editable list. */
export const cardClass = 'border border-slate-200 rounded-lg bg-white';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
