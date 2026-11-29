'use client';

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';
import { cx } from './styles';

export interface ModalProps {
  title: React.ReactNode;
  onClose: () => void;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  /** Blocks Escape / backdrop dismissal (e.g. while saving). */
  busy?: boolean;
  /** Element to focus when the modal opens; defaults to an element marked `data-autofocus`, else the dialog itself. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  role?: 'dialog' | 'alertdialog';
  /** Scroll the body area instead of the whole dialog. */
  scrollBody?: boolean;
}

const SIZES = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-2xl', '2xl': 'max-w-4xl' };

/** Open modals, innermost last — only the top one reacts to Escape / Tab. */
const modalStack: symbol[] = [];

/** Shared dialog shell: portal, backdrop, Escape to close, focus management. */
export function Modal({
  title,
  onClose,
  icon: Icon,
  description,
  children,
  footer,
  size = 'md',
  busy,
  initialFocusRef,
  role = 'dialog',
  scrollBody,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const descId = React.useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const token = Symbol('modal');
    modalStack.push(token);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const target =
      initialFocusRef?.current ??
      panelRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      panelRef.current;
    target?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === 'Escape' && !busyRef.current) {
        e.stopPropagation();
        onCloseRef.current();
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    // Capture phase: React handlers inside the dialog stop propagation at the root.
    document.addEventListener('keydown', onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-[2px] animate-in fade-in duration-150"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      // Portal events still bubble through the React tree; keep them inside the dialog.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cx(
          'w-full bg-white shadow-2xl ring-1 ring-slate-900/10 flex flex-col focus:outline-none',
          'rounded-t-2xl sm:rounded-xl max-h-[90vh]',
          SIZES[size],
        )}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <h2 id={titleId} className="font-bold text-slate-900 flex items-center gap-2">
              {Icon && <Icon size={18} className="shrink-0 text-slate-500" />}
              {title}
            </h2>
            {description && (
              <div id={descId} className="mt-1 text-sm text-slate-600">
                {description}
              </div>
            )}
          </div>
          <IconButton label="Close" icon={X} onClick={onClose} disabled={busy} className="-mr-1 -mt-1" />
        </div>
        {children != null && (
          <div className={cx('px-5 pb-4', scrollBody && 'flex-1 overflow-y-auto pt-1')}>{children}</div>
        )}
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t border-slate-100 bg-slate-50/60 rounded-b-xl">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
