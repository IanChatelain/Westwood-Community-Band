'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { cx, focusRing } from './styles';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-red-700 text-white hover:bg-red-800 shadow-sm border border-transparent',
  secondary: 'bg-white text-slate-700 border border-slate-300 hover:border-slate-400 hover:bg-slate-50',
  ghost: 'bg-transparent text-slate-600 border border-transparent hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm border border-transparent',
};

const SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-[11px] gap-1 rounded-md',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-lg',
};

const ICON_SIZES: Record<ButtonSize, number> = { xs: 12, sm: 14, md: 16 };

/** Class string for a button-styled element (for links or legacy markup that can't use <Button>). */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'sm', extra?: string): string {
  return cx(
    'inline-flex items-center justify-center font-semibold whitespace-nowrap transition-colors select-none',
    'disabled:opacity-50 disabled:cursor-not-allowed',
    focusRing,
    VARIANTS[variant],
    SIZES[size],
    extra,
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** A lucide icon component rendered before the label. */
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  /** Shows a spinner and disables the button. */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'sm', icon: Icon, loading, disabled, className, children, type, ...rest },
  ref,
) {
  const iconSize = ICON_SIZES[size];
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? (
        <Loader2 size={iconSize} className="animate-spin shrink-0" aria-hidden />
      ) : Icon ? (
        <Icon size={iconSize} className="shrink-0" aria-hidden />
      ) : null}
      {children}
    </button>
  );
});
