'use client';

import React from 'react';
import { GripVertical } from 'lucide-react';
import { cx, focusRing } from './styles';

export interface DragHandleProps extends React.HTMLAttributes<HTMLButtonElement> {
  /** Accessible name, e.g. "Reorder Spring Concert". */
  label: string;
  isDragging?: boolean;
}

/**
 * Grip button that starts a drag. Spread dnd-kit's `attributes` and `listeners`
 * onto it (SortableList passes them as `handleProps`). Keyboard: Space to pick up,
 * arrow keys to move, Space to drop, Escape to cancel.
 */
export const DragHandle = React.forwardRef<HTMLButtonElement, DragHandleProps>(function DragHandle(
  { label, isDragging, className, onClick, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title="Drag to reorder"
      onClick={(e) => {
        // Never let a handle click toggle the row it sits in.
        e.stopPropagation();
        onClick?.(e);
      }}
      className={cx(
        'inline-flex items-center justify-center shrink-0 rounded-md text-slate-400 transition-colors touch-none',
        'h-7 w-6 pointer-coarse:h-9 pointer-coarse:w-8',
        'hover:text-slate-700 hover:bg-slate-100',
        isDragging ? 'cursor-grabbing text-slate-700 bg-slate-100' : 'cursor-grab',
        focusRing,
        className,
      )}
      {...rest}
    >
      <GripVertical size={16} aria-hidden />
    </button>
  );
});
