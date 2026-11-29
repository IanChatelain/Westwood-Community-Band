'use client';

import React from 'react';
import { cx, focusRing } from './styles';

export type IconButtonTone = 'neutral' | 'danger' | 'accent';

const TONES: Record<IconButtonTone, string> = {
  neutral: 'text-slate-500 hover:text-slate-900 hover:bg-slate-100',
  danger: 'text-slate-400 hover:text-red-700 hover:bg-red-50',
  accent: 'text-slate-500 hover:text-blue-700 hover:bg-blue-50',
};

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name; also shown as the hover tooltip. */
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone?: IconButtonTone;
  size?: 'sm' | 'md';
}

/**
 * Square icon-only button. Hit area grows on touch devices so it stays tappable.
 * Conventions: delete = Trash2 (danger), close = X, move = ArrowRightLeft (accent).
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon: Icon, tone = 'neutral', size = 'sm', className, type, title, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-label={label}
      title={title ?? label}
      className={cx(
        'inline-flex items-center justify-center shrink-0 rounded-md transition-colors',
        'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent',
        size === 'sm' ? 'h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9' : 'h-9 w-9 pointer-coarse:h-10 pointer-coarse:w-10',
        focusRing,
        TONES[tone],
        className,
      )}
      {...rest}
    >
      <Icon size={size === 'sm' ? 14 : 18} aria-hidden />
    </button>
  );
});
