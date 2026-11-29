'use client';

import React from 'react';
import { cx, hintClass, labelClass } from './styles';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'error' | 'info';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-amber-100 text-amber-800',
  error: 'bg-red-100 text-red-800',
  info: 'bg-blue-100 text-blue-800',
};

/** Small status chip ("Unsaved", "Saved", "Save failed", …). */
export function StatusBadge({ tone = 'neutral', children, className }: { tone?: BadgeTone; children: React.ReactNode; className?: string }) {
  return (
    <span
      role="status"
      className={cx('inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap', BADGE_TONES[tone], className)}
    >
      {children}
    </span>
  );
}

/** Label + control + optional hint, stacked. */
export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className={cx(hintClass, 'mt-1')}>{hint}</p>}
    </div>
  );
}

/** Label on the left, control on the right — for compact settings rows. */
export function InlineField({ label, htmlFor, children }: { label: React.ReactNode; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <label htmlFor={htmlFor} className="text-xs text-slate-700 w-28 shrink-0">
        {label}
      </label>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

/** Dashed placeholder shown when a list is empty, with an optional call to action. */
export function EmptyState({
  icon: Icon,
  children,
  action,
}: {
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center px-4 py-5 border border-dashed border-slate-300 rounded-lg bg-slate-50/60">
      {Icon && <Icon size={20} className="text-slate-400" />}
      <p className="text-xs text-slate-500 max-w-xs">{children}</p>
      {action}
    </div>
  );
}
