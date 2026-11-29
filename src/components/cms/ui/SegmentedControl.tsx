'use client';

import React from 'react';
import { cx, focusRing } from './styles';

export interface SegmentOption<V extends string | number> {
  value: V;
  label: React.ReactNode;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  title?: string;
}

export interface SegmentedControlProps<V extends string | number> {
  options: SegmentOption<V>[];
  value: V;
  onChange: (value: V) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm';
  className?: string;
}

/** Pill-style single choice (replaces rows of red/outlined toggle buttons). Arrow keys move the selection. */
export function SegmentedControl<V extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  className,
}: SegmentedControlProps<V>) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % options.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + options.length) % options.length;
    if (next >= 0) {
      e.preventDefault();
      onChange(options[next].value);
      refs.current[next]?.focus();
    }
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cx('inline-flex flex-wrap p-0.5 bg-slate-100 rounded-lg ring-1 ring-inset ring-slate-200', className)}>
      {options.map((opt, idx) => {
        const selected = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={String(opt.value)}
            ref={(el) => { refs.current[idx] = el; }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => onKeyDown(e, idx)}
            className={cx(
              'inline-flex items-center gap-1 font-semibold rounded-md transition-all whitespace-nowrap',
              size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
              selected ? 'bg-white text-red-800 shadow-sm ring-1 ring-slate-900/5' : 'text-slate-600 hover:text-slate-900',
              focusRing,
            )}
          >
            {Icon && <Icon size={size === 'xs' ? 12 : 14} className="shrink-0" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
