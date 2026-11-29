'use client';

import React, { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cx } from './styles';

/** Lock drag movement to the vertical axis (lists are always vertical). */
const restrictToVertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export interface SortableHandleProps {
  ref: (el: HTMLElement | null) => void;
  [key: string]: unknown;
}

export interface SortableItemState {
  /** Spread onto a <DragHandle>; it becomes the only place a drag can start. */
  handleProps: SortableHandleProps;
  isDragging: boolean;
  index: number;
}

export interface SortableListProps<T> {
  items: T[];
  /** Stable, unique id for each item (positional ids like `row-${index}` are fine). */
  getId: (item: T, index: number) => string;
  onReorder: (next: T[]) => void;
  renderItem: (item: T, state: SortableItemState) => React.ReactNode;
  /**
   * Compact preview that follows the pointer while dragging. When omitted the
   * row itself moves (best for short rows).
   */
  renderOverlay?: (item: T) => React.ReactNode;
  /** Human name for an item, used in screen-reader announcements. */
  getItemLabel?: (item: T, index: number) => string;
  /** Singular noun for announcements, e.g. "event". */
  noun?: string;
  onDragStart?: (item: T, index: number) => void;
  className?: string;
  ariaLabel?: string;
}

function SortableRow({
  id,
  index,
  hasOverlay,
  children,
}: {
  id: string;
  index: number;
  hasOverlay: boolean;
  children: (state: SortableItemState) => React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform ? { ...transform, x: 0 } : null),
    transition,
    position: 'relative',
    zIndex: isDragging ? 20 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      role="listitem"
      className={cx(
        'transition-shadow',
        isDragging && hasOverlay && 'opacity-40',
        isDragging && !hasOverlay && 'shadow-lg ring-2 ring-red-600/30 rounded-lg',
      )}
    >
      {children({
        handleProps: { ref: setActivatorNodeRef, ...attributes, ...listeners },
        isDragging,
        index,
      })}
    </div>
  );
}

/**
 * Vertical drag-and-drop list used throughout the admin editor.
 * Mouse, touch (short press on the handle) and keyboard are all supported.
 * Each list owns its own DndContext, so lists can be nested safely.
 */
export function SortableList<T>({
  items,
  getId,
  onReorder,
  renderItem,
  renderOverlay,
  getItemLabel,
  noun = 'item',
  onDragStart,
  className,
  ariaLabel,
}: SortableListProps<T>) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const ids = items.map((item, i) => getId(item, i));
  const indexOf = (id: string | number) => ids.indexOf(String(id));
  const labelAt = (idx: number) => {
    if (idx < 0 || idx >= items.length) return noun;
    return getItemLabel?.(items[idx], idx) || `${noun} ${idx + 1}`;
  };

  const handleDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    const idx = indexOf(e.active.id);
    if (idx >= 0) onDragStart?.(items[idx], idx);
  };

  const handleDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = indexOf(active.id);
    const to = indexOf(over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(items, from, to));
  };

  const activeIndex = activeId ? indexOf(activeId) : -1;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVertical]}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
      accessibility={{
        announcements: {
          onDragStart: ({ active }) =>
            `Picked up ${labelAt(indexOf(active.id))}. Use the arrow keys to move it, Space to drop, Escape to cancel.`,
          onDragOver: ({ active, over }) =>
            over
              ? `${labelAt(indexOf(active.id))} is over position ${indexOf(over.id) + 1} of ${items.length}.`
              : `${labelAt(indexOf(active.id))} is not over a drop position.`,
          onDragEnd: ({ active, over }) =>
            over
              ? `Dropped ${labelAt(indexOf(active.id))} at position ${indexOf(over.id) + 1} of ${items.length}.`
              : `Dropped ${labelAt(indexOf(active.id))}. Position unchanged.`,
          onDragCancel: ({ active }) => `Cancelled. ${labelAt(indexOf(active.id))} returned to its original position.`,
        },
        screenReaderInstructions: {
          draggable: `To reorder, press Space to pick up the ${noun}, use the arrow keys to move it, then press Space again to drop it or Escape to cancel.`,
        },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div role="list" aria-label={ariaLabel} className={className}>
          {items.map((item, i) => (
            <SortableRow key={ids[i]} id={ids[i]} index={i} hasOverlay={!!renderOverlay}>
              {(state) => renderItem(item, state)}
            </SortableRow>
          ))}
        </div>
      </SortableContext>
      {renderOverlay && (
        <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
          {activeIndex >= 0 ? (
            <div className="cursor-grabbing rounded-lg shadow-2xl ring-2 ring-red-600/40 scale-[1.02]">
              {renderOverlay(items[activeIndex])}
            </div>
          ) : null}
        </DragOverlay>
      )}
    </DndContext>
  );
}
