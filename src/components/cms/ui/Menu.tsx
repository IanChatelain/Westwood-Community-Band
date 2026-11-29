'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './styles';

export interface MenuItem {
  key: string;
  label: React.ReactNode;
  onSelect: () => void;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  tone?: 'default' | 'accent';
  /** Draw a divider above this item. */
  separatorBefore?: boolean;
}

export interface MenuTriggerProps {
  ref: React.Ref<HTMLButtonElement>;
  onClick: (e: React.MouseEvent) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls'?: string;
}

export interface MenuProps {
  renderTrigger: (props: MenuTriggerProps) => React.ReactNode;
  items: MenuItem[];
  heading?: string;
  emptyText?: string;
  width?: number;
  align?: 'left' | 'right';
}

const GAP = 4;
const MAX_HEIGHT = 320;

/**
 * Dropdown menu rendered in a portal, so it is never clipped by an
 * `overflow-hidden` card. Closes on Escape, outside click, scroll and resize.
 * Arrow keys move between items.
 */
export function Menu({ renderTrigger, items, heading, emptyText = 'Nothing to show.', width = 208, align = 'right' }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = React.useId();

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) { setPos(null); return; }
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - GAP;
    const spaceAbove = rect.top - GAP;
    const openDown = spaceBelow >= Math.min(MAX_HEIGHT, spaceAbove) || spaceBelow >= spaceAbove;
    const rawLeft = align === 'right' ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - width - 8));
    setPos(openDown ? { top: rect.bottom + GAP, left } : { bottom: window.innerHeight - rect.top + GAP, left });
  }, [open, align, width]);

  useEffect(() => {
    if (!open) return;
    const firstItem = panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    firstItem?.focus();
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close();
    };
    const onScroll = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onResize = () => close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close, pos]);

  const onPanelKeyDown = (e: React.KeyboardEvent) => {
    // Keep keys from reaching row headers / drag handles behind the portal.
    e.stopPropagation();
    const menuItems = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const idx = menuItems.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); menuItems[(idx + 1) % menuItems.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); menuItems[(idx - 1 + menuItems.length) % menuItems.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); menuItems[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); menuItems[menuItems.length - 1]?.focus(); }
    else if (e.key === 'Tab') { close(); }
  };

  const panel =
    open && pos
      ? createPortal(
          <div
            ref={panelRef}
            id={menuId}
            role="menu"
            aria-label={heading}
            onKeyDown={onPanelKeyDown}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed z-[60] max-h-80 overflow-y-auto bg-white rounded-lg shadow-xl ring-1 ring-slate-900/10 py-1 animate-in fade-in zoom-in-95 duration-100"
            style={{ width, left: pos.left, ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom }) }}
          >
            {heading && <p className="px-3 pt-1.5 pb-1 text-[10px] font-bold text-slate-500 uppercase tracking-wide">{heading}</p>}
            {items.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">{emptyText}</p>}
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.key}>
                  {item.separatorBefore && <div className="my-1 border-t border-slate-100" role="separator" />}
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      close();
                      item.onSelect();
                    }}
                    className={cx(
                      'w-full flex items-center gap-2 text-left px-3 py-2 pointer-coarse:py-2.5 text-sm transition-colors focus:outline-none',
                      item.tone === 'accent'
                        ? 'font-medium text-red-700 hover:bg-red-50 focus:bg-red-50'
                        : 'text-slate-700 hover:bg-slate-100 focus:bg-slate-100 hover:text-slate-900',
                    )}
                  >
                    {Icon && <Icon size={14} className="shrink-0 text-slate-400" />}
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {renderTrigger({
        ref: triggerRef,
        onClick: (e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? menuId : undefined,
      })}
      {panel}
    </>
  );
}
