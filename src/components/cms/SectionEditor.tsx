'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import type { PageSection, PageSectionType, PageConfig, GalleryEvent, GalleryMediaItem, DownloadItem, DownloadGroup, DownloadLink, PerformanceItem } from '@/types';
import { ChevronDown, Trash2, Plus, Upload, X, GripVertical, Image as ImageIcon, Video, Music, ArrowRightLeft, HelpCircle, Images, CalendarDays, FileText, Link as LinkIcon, LayoutList, Star } from 'lucide-react';
import { RichTextEditor } from '@/components/cms/RichTextEditor';
import { uploadToR2 } from '@/lib/upload';
import { deleteR2ObjectByUrl } from '@/app/actions/r2-delete';
import { getVideoThumbnail, getEventCoverUrl, getMediaCoverUrl, isStandaloneCover } from '@/lib/video';
import type { PreparedVideo } from '@/components/cms/VideoPrepDialog';
import {
  Button,
  IconButton,
  DragHandle,
  SortableList,
  ConfirmDialog,
  Menu,
  Toggle,
  SegmentedControl,
  EmptyState,
  InlineField,
  inputClass as sharedInputClass,
  labelClass,
  groupHeadingClass,
  hintClass,
  cx,
  focusRing,
  type MenuItem,
} from '@/components/cms/ui';

const SECTION_TYPE_OPTIONS: { value: PageSectionType; label: string }[] = [
  { value: 'hero', label: 'Hero Banner' },
  { value: 'text', label: 'Text' },
  { value: 'image-text', label: 'Image + Text' },
  { value: 'gallery', label: 'Gallery' },
  { value: 'contact', label: 'Contact Form' },
  { value: 'schedule', label: 'Schedule' },
  { value: 'performances', label: 'Performances' },
  { value: 'table', label: 'Table' },
  { value: 'separator', label: 'Divider' },
  { value: 'downloads', label: 'Downloads / Link List' },
  { value: 'audio-playlist', label: 'Audio Playlist' },
  { value: 'video-gallery', label: 'Video Gallery' },
];

const SECTION_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  SECTION_TYPE_OPTIONS.map(({ value, label }) => [value, label]),
);

const DEFAULT_HEIGHTS: Partial<Record<PageSectionType, number>> = {
  hero: 260,
  text: 220,
  'image-text': 240,
  gallery: 240,
  contact: 260,
  schedule: 260,
  performances: 260,
  table: 220,
  downloads: 220,
  'audio-playlist': 260,
  'video-gallery': 260,
};

const REVERT_HINT = 'You can undo this with Revert until you save the page.';

function ConfirmDeleteMediaModal({
  mediaLabel,
  onConfirm,
  onCancel,
  isDeleting,
}: {
  mediaLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  isDeleting: boolean;
}) {
  return (
    <ConfirmDialog
      title={`Delete this ${mediaLabel}?`}
      description="This will remove it from this section. If it was uploaded to this site, the file(s) will be permanently deleted from storage. This can't be undone."
      confirmLabel={`Delete ${mediaLabel}`}
      busy={isDeleting}
      busyLabel="Deleting…"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

const MAX_VIDEO_FILES_PER_BATCH = 20;

// Loaded only when someone picks a video: it bundles the in-browser video encoder.
const VideoPrepDialog = dynamic(() => import('@/components/cms/VideoPrepDialog'), { ssr: false });

/** The standard "move this somewhere else" control: an ArrowRightLeft icon that opens a menu. */
function MoveToMenu({
  label,
  heading,
  targets,
  onMove,
  extraItems,
  emptyText,
}: {
  label: string;
  heading: string;
  targets: { id: string; title: string }[];
  onMove: (targetId: string) => void;
  extraItems?: MenuItem[];
  emptyText?: string;
}) {
  if (targets.length === 0 && !extraItems?.length) return null;
  const items: MenuItem[] = [
    ...targets.map((t) => ({ key: t.id, label: t.title || 'Untitled', onSelect: () => onMove(t.id) })),
    ...(extraItems ?? []).map((it, i) => ({ ...it, separatorBefore: i === 0 && targets.length > 0 })),
  ];
  return (
    <Menu
      heading={heading}
      items={items}
      emptyText={emptyText}
      renderTrigger={(props) => <IconButton {...props} label={label} icon={ArrowRightLeft} tone="accent" />}
    />
  );
}

const SECTION_HELP_ID = 'section-help-tooltip';

function SectionHelpTooltip() {
  const [visible, setVisible] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const show = () => {
    if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
    setVisible(true);
  };
  const scheduleHide = () => {
    hideTimer.current = setTimeout(() => setVisible(false), 150);
  };

  useEffect(() => {
    if (!visible || !triggerRef.current) { setPos(null); return; }
    const rect = triggerRef.current.getBoundingClientRect();
    setPos({ top: rect.bottom + 6, left: rect.left });
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setVisible(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  const bubble = visible && pos ? createPortal(
    <div
      id={SECTION_HELP_ID}
      role="tooltip"
      className="fixed z-50 w-80 max-w-[calc(100vw-16px)] bg-white rounded-xl shadow-xl ring-1 ring-slate-900/10 p-4 space-y-3"
      style={{ top: pos.top, left: Math.max(8, Math.min(pos.left, window.innerWidth - 336)) }}
      onMouseEnter={show}
      onMouseLeave={scheduleHide}
    >
      <p className={groupHeadingClass}>Editor controls</p>

      {/* Mock row */}
      <div className="border border-slate-200 rounded-lg bg-white pointer-events-none">
        <div className="flex items-center gap-1.5 px-2 py-2">
          <span className="text-slate-400"><GripVertical size={16} /></span>
          <span className="text-sm font-medium text-slate-800 flex-1 truncate">Example Section</span>
          <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 rounded-full px-2 py-0.5">Text</span>
          <span className="p-1 text-slate-500"><ChevronDown size={14} /></span>
          <span className="p-1 text-slate-500"><ArrowRightLeft size={14} /></span>
          <span className="p-1 text-slate-400"><Trash2 size={14} /></span>
        </div>
      </div>

      {/* Legend */}
      <ul className="space-y-1.5 text-xs text-slate-700">
        <li className="flex items-start gap-2">
          <span className="shrink-0 mt-0.5 text-slate-500"><GripVertical size={13} /></span>
          <span>Drag the grip to reorder. Works the same for sections, gallery events, media, performances, downloads and sidebar blocks. Keyboard: focus the grip, press Space, use the arrow keys, then Space to drop.</span>
        </li>
        <li className="flex items-start gap-2">
          <span className="shrink-0 mt-0.5 text-slate-500"><ChevronDown size={13} /></span>
          <span>Click the row to expand or collapse its settings.</span>
        </li>
        <li className="flex items-start gap-2">
          <span className="shrink-0 mt-0.5 text-slate-500"><ArrowRightLeft size={13} /></span>
          <span>Move to a different page, section or event.</span>
        </li>
        <li className="flex items-start gap-2">
          <span className="shrink-0 mt-0.5 text-slate-500"><Trash2 size={13} /></span>
          <span>Delete (you&apos;ll be asked to confirm).</span>
        </li>
      </ul>
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cx('p-0.5 rounded-full text-slate-400 hover:text-slate-600', focusRing)}
        aria-label="Editor controls help"
        aria-describedby={visible ? SECTION_HELP_ID : undefined}
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
        onFocus={show}
        onBlur={scheduleHide}
        onClick={() => setVisible((v) => !v)}
      >
        <HelpCircle size={14} />
      </button>
      {bubble}
    </>
  );
}

/**
 * Header row shared by every collapsible list item (sections, gallery events):
 * grip · thumbnail · title · meta · chevron · actions. Clicking the row toggles it.
 */
function CollapsibleRowHeader({
  handle,
  isOpen,
  onToggle,
  controlsId,
  thumbnail,
  title,
  meta,
  actions,
  dense,
}: {
  handle?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  controlsId?: string;
  thumbnail?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  dense?: boolean;
}) {
  return (
    // The whole row is clickable for mouse users; the real <button> inside carries
    // the expanded state for keyboard and screen-reader users. Handle and actions
    // sit beside it (buttons can't be nested).
    <div
      onClick={onToggle}
      className={cx(
        'w-full flex items-center gap-1.5 cursor-pointer select-none transition-colors rounded-[inherit]',
        dense ? 'px-1.5 py-1.5' : 'px-1.5 py-2',
        isOpen ? 'bg-slate-50' : 'hover:bg-slate-50',
      )}
    >
      {handle}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={controlsId}
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        className={cx(
          'flex-1 min-w-0 flex items-center gap-2 text-left rounded-md py-0.5 -my-0.5',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600',
        )}
      >
        {thumbnail}
        <span className={cx('font-medium text-slate-800 truncate', dense ? 'text-xs' : 'text-sm')}>{title}</span>
        {meta}
        <span className={cx('ml-auto p-1 text-slate-400 transition-transform duration-200 shrink-0', isOpen && 'rotate-180')} aria-hidden="true">
          <ChevronDown size={14} />
        </span>
      </button>
      {actions && (
        <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {actions}
        </div>
      )}
    </div>
  );
}

function TypePill({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded-full px-2 py-0.5 whitespace-nowrap">
      {children}
    </span>
  );
}

/** Shared layout controls for `gallery` and `video-gallery` sections. */
function GalleryLayoutFields({ section, onUpdate }: { section: PageSection; onUpdate: (updates: Partial<PageSection>) => void }) {
  return (
    <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <p className={groupHeadingClass}>Gallery layout</p>
      <InlineField label="Cards per row">
        <SegmentedControl
          ariaLabel="Cards per row"
          size="xs"
          value={section.galleryColumns ?? 3}
          onChange={(v) => onUpdate({ galleryColumns: v })}
          options={[{ value: 2 as const, label: '2' }, { value: 3 as const, label: '3' }, { value: 4 as const, label: '4' }]}
        />
      </InlineField>
      <InlineField label="Card size">
        <SegmentedControl
          ariaLabel="Card size"
          size="xs"
          value={section.galleryCardSize ?? 'md'}
          onChange={(v) => onUpdate({ galleryCardSize: v })}
          options={[{ value: 'sm' as const, label: 'Small' }, { value: 'md' as const, label: 'Medium' }, { value: 'lg' as const, label: 'Large' }]}
        />
      </InlineField>
      <InlineField label="Thumbnail shape">
        <SegmentedControl
          ariaLabel="Thumbnail shape"
          size="xs"
          value={section.galleryThumbnailAspect ?? 'landscape'}
          onChange={(v) => onUpdate({ galleryThumbnailAspect: v })}
          options={[{ value: 'landscape' as const, label: 'Landscape 4:3' }, { value: 'square' as const, label: 'Square 1:1' }]}
        />
      </InlineField>
      <InlineField label="Show description">
        <Toggle
          label="Show description"
          hideLabel
          checked={section.galleryShowDescription ?? true}
          onChange={(checked) => onUpdate({ galleryShowDescription: checked })}
        />
      </InlineField>
    </div>
  );
}

interface SortableSectionItemProps {
  section: PageSection;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onUpdate: (updates: Partial<PageSection>) => void;
  onRemove: () => void;
  inputClass: string;
  otherPages?: { id: string; title: string }[];
  onMoveToPage?: (sectionId: string, targetPageId: string) => void;
  onMoveToNewPage?: (sectionId: string) => void;
  allSections?: PageSection[];
  onMoveSectionItem?: (fromSectionId: string, toSectionId: string, itemKey: string, itemIdentifier: string | number) => void;
  handle: React.ReactNode;
}

function SortableSectionItem({
  section,
  isExpanded,
  onToggleExpand,
  onUpdate,
  onRemove,
  inputClass,
  otherPages,
  onMoveToPage,
  onMoveToNewPage,
  allSections,
  onMoveSectionItem,
  handle,
}: SortableSectionItemProps) {
  const displayTitle = section.title || 'Untitled';
  const typeLabel = SECTION_TYPE_LABELS[section.type] ?? section.type;
  const defaultH = DEFAULT_HEIGHTS[section.type] ?? 0;
  const currentH = section.minHeight ?? defaultH;
  const panelId = `${section.id}-panel`;
  const typeId = `${section.id}-type`;
  const titleId = `${section.id}-title`;
  const sameTypeTargets = (type: PageSectionType) =>
    (allSections ?? [])
      .filter((s) => s.id !== section.id && s.type === type)
      .map((s) => ({ id: s.id, title: s.title || 'Untitled' }));

  const canMove = (otherPages && otherPages.length > 0 && onMoveToPage) || onMoveToNewPage;

  return (
    <div
      className={cx('border rounded-lg bg-white transition-colors', isExpanded ? 'border-slate-300 shadow-sm' : 'border-slate-200')}
      role="group"
      aria-label={`${displayTitle} (${typeLabel}) section`}
    >
      <CollapsibleRowHeader
        handle={handle}
        isOpen={isExpanded}
        onToggle={onToggleExpand}
        controlsId={panelId}
        title={displayTitle}
        meta={<TypePill>{typeLabel}</TypePill>}
        actions={
          <>
            {canMove && (
              <MoveToMenu
                label={`Move ${displayTitle} to another page`}
                heading="Move to page"
                targets={otherPages ?? []}
                onMove={(pageId) => onMoveToPage?.(section.id, pageId)}
                extraItems={onMoveToNewPage ? [{ key: '__new', label: '+ New page…', tone: 'accent', onSelect: () => onMoveToNewPage(section.id) }] : undefined}
              />
            )}
            <IconButton label={`Remove ${displayTitle} section`} icon={Trash2} tone="danger" onClick={onRemove} />
          </>
        }
      />
      {isExpanded && (
        <div
          id={panelId}
          role="region"
          aria-label={`${displayTitle} section settings`}
          className="px-3 pb-3 pt-3 space-y-3 border-t border-slate-200"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
            <div>
              <label htmlFor={typeId} className={labelClass}>Section type</label>
              <select
                id={typeId}
                className={inputClass}
                value={section.type}
                onChange={(e) => {
                  const newType = e.target.value as PageSectionType;
                  const oldDefault = DEFAULT_HEIGHTS[section.type];
                  const newDefault = DEFAULT_HEIGHTS[newType];
                  const heightMatchesOldDefault =
                    section.minHeight != null && oldDefault != null && section.minHeight === oldDefault;
                  const updates: Partial<PageSection> = { type: newType };
                  if (heightMatchesOldDefault && newDefault != null) {
                    updates.minHeight = newDefault;
                  } else if (heightMatchesOldDefault && newDefault == null) {
                    updates.minHeight = undefined;
                  }
                  onUpdate(updates);
                }}
              >
                {SECTION_TYPE_OPTIONS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={titleId} className={labelClass}>Title</label>
              <input
                id={titleId}
                type="text"
                className={inputClass}
                value={section.title}
                onChange={(e) => onUpdate({ title: e.target.value })}
                placeholder="Section title"
              />
            </div>
          </div>
          {section.type !== 'gallery' && section.type !== 'separator' && (
            <div>
              <span className={labelClass}>Content</span>
              <RichTextEditor
                value={section.content}
                onChange={(html) => onUpdate({ content: html })}
              />
            </div>
          )}
          {(section.type === 'hero' || section.type === 'image-text') && (
            <ImageUploadField
              value={section.imageUrl}
              onChange={(url) => onUpdate({ imageUrl: url })}
              onBeforeReplace={async (url) => { await deleteR2ObjectByUrl(url); }}
              onBeforeRemove={async (url) => { await deleteR2ObjectByUrl(url); }}
            />
          )}
          {section.type === 'gallery' && (
            <>
              <GalleryLayoutFields section={section} onUpdate={onUpdate} />
              <GalleryEventsEditor
                events={section.galleryEvents ?? []}
                onChange={(galleryEvents) => onUpdate({ galleryEvents })}
                inputClass={inputClass}
                targetSections={sameTypeTargets('gallery')}
                onMoveEventToSection={onMoveSectionItem
                  ? (eventId, targetSectionId) => onMoveSectionItem(section.id, targetSectionId, 'galleryEvents', eventId)
                  : undefined}
              />
            </>
          )}

          {section.type === 'performances' && (
            <PerformancesEditor
              items={section.performanceItems ?? []}
              onChange={(performanceItems) => onUpdate({ performanceItems })}
              inputClass={inputClass}
              targetSections={sameTypeTargets('performances')}
              onMoveToSection={onMoveSectionItem
                ? (itemId, targetSectionId) => onMoveSectionItem(section.id, targetSectionId, 'performanceItems', itemId)
                : undefined}
            />
          )}

          {section.type === 'downloads' && (
            <DownloadsEditor
              section={section}
              onUpdate={onUpdate}
              inputClass={inputClass}
              targetSections={sameTypeTargets('downloads')}
              onMoveItemToSection={onMoveSectionItem
                ? (itemIndex, targetSectionId) => onMoveSectionItem(section.id, targetSectionId, 'downloadItems', itemIndex)
                : undefined}
            />
          )}

          {section.type === 'audio-playlist' && (
            <MediaHubItemsEditor
              items={section.audioItems ?? []}
              onChange={(audioItems) => onUpdate({ audioItems })}
              inputClass={inputClass}
              mediaType="audio"
              targetSections={sameTypeTargets('audio-playlist')}
              onMoveToSection={onMoveSectionItem
                ? (itemId, targetSectionId) => onMoveSectionItem(section.id, targetSectionId, 'audioItems', itemId)
                : undefined}
            />
          )}

          {section.type === 'video-gallery' && (
            <>
              <GalleryLayoutFields section={section} onUpdate={onUpdate} />
              <GalleryEventsEditor
                events={section.galleryEvents ?? []}
                onChange={(galleryEvents) => onUpdate({ galleryEvents })}
                inputClass={inputClass}
                targetSections={sameTypeTargets('video-gallery')}
                onMoveEventToSection={onMoveSectionItem
                  ? (eventId, targetSectionId) => onMoveSectionItem(section.id, targetSectionId, 'galleryEvents', eventId)
                  : undefined}
              />
              {(section.videoItems ?? []).length > 0 && (
                <div className="pt-3 border-t border-slate-200">
                  <p className={cx(groupHeadingClass, 'mb-1')}>Standalone videos (not in events)</p>
                  <p className={cx(hintClass, 'mb-2')}>Removing or replacing a video deletes its file from storage.</p>
                  <MediaHubItemsEditor
                    items={section.videoItems ?? []}
                    onChange={(videoItems) => onUpdate({ videoItems })}
                    inputClass={inputClass}
                    mediaType="video"
                  />
                </div>
              )}
            </>
          )}

          {/* Size controls */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <p className={groupHeadingClass}>Size</p>
            <div className="flex items-center gap-3">
              <label htmlFor={`${section.id}-height`} className="text-xs text-slate-700 w-16 shrink-0">Height</label>
              <input
                id={`${section.id}-height`}
                type="range"
                min={section.type === 'hero' ? '80' : '0'}
                max="800"
                step="10"
                value={currentH}
                onChange={(e) =>
                  onUpdate({ minHeight: parseInt(e.target.value, 10) || 0 })
                }
                className="flex-1 h-1.5 bg-slate-200 rounded accent-red-700"
              />
              <span className="text-xs text-slate-700 w-14 text-right tabular-nums">
                {currentH === 0 ? 'Auto' : `${currentH}px`}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <label htmlFor={`${section.id}-width`} className="text-xs text-slate-700 w-16 shrink-0">Width</label>
              <input
                id={`${section.id}-width`}
                type="range"
                min="25"
                max="100"
                step="5"
                value={section.maxWidth ?? 100}
                onChange={(e) =>
                  onUpdate({ maxWidth: parseInt(e.target.value, 10) })
                }
                className="flex-1 h-1.5 bg-slate-200 rounded accent-red-700"
              />
              <span className="text-xs text-slate-700 w-14 text-right tabular-nums">
                {section.maxWidth ?? 100}%
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function EventThumb({ url, size = 'md' }: { url?: string; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={cx(dim, 'rounded object-cover shrink-0 ring-1 ring-slate-900/5')} />
  ) : (
    <span className={cx(dim, 'rounded bg-slate-100 flex items-center justify-center shrink-0 text-slate-400')}>
      <Images size={14} />
    </span>
  );
}

/**
 * Keeps an explicitly chosen cover in sync when the event's media changes:
 * follows an image whose file was replaced, and falls back to automatic when
 * the chosen item is removed. Standalone (separately uploaded) covers are kept.
 */
function reconcileCover(ev: GalleryEvent, media: GalleryMediaItem[]): string | undefined {
  const cover = ev.coverImageUrl;
  if (!cover || isStandaloneCover(ev)) return cover;
  if (media.some((m) => getMediaCoverUrl(m) === cover)) return cover;
  const prev = ev.media.find((m) => getMediaCoverUrl(m) === cover);
  const next = prev && media.find((m) => m.id === prev.id);
  return next ? getMediaCoverUrl(next) : undefined;
}

function EventCoverSummary({ event, onClearStandalone }: { event: GalleryEvent; onClearStandalone: () => void }) {
  const cover = getEventCoverUrl(event);
  const standalone = isStandaloneCover(event);
  return (
    <div>
      <p className={labelClass}>Cover image</p>
      <div className="flex items-center gap-2">
        <EventThumb url={cover} />
        <p className={cx(hintClass, 'flex-1')}>
          {standalone
            ? 'Using a separately uploaded cover. Click ★ on any photo or video below to use it instead.'
            : event.coverImageUrl
              ? 'Using the starred item below. Click its ★ again to go back to the first image.'
              : cover
                ? 'Uses the first image automatically. Click ★ on any photo or video below to choose a different one.'
                : 'Add a photo or video below and it will be used as the cover automatically.'}
        </p>
        {standalone && (
          <Button size="xs" onClick={onClearStandalone}>Use automatic cover</Button>
        )}
      </div>
    </div>
  );
}

function itemCountLabel(n: number) {
  return `${n} item${n === 1 ? '' : 's'}`;
}

function GalleryEventsEditor({
  events,
  onChange,
  inputClass,
  targetSections,
  onMoveEventToSection,
}: {
  events: GalleryEvent[];
  onChange: (events: GalleryEvent[]) => void;
  inputClass: string;
  targetSections?: { id: string; title: string }[];
  onMoveEventToSection?: (eventId: string, targetSectionId: string) => void;
}) {
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);

  const addEvent = () => {
    const id = Math.random().toString(36).substring(2, 11);
    const newEvent: GalleryEvent = { id, title: 'New Event', slug: 'new-event', media: [] };
    onChange([...events, newEvent]);
    setExpandedEventId(id);
  };

  const updateEvent = (id: string, updates: Partial<GalleryEvent>) => {
    onChange(events.map((ev) => (ev.id === id ? { ...ev, ...updates } : ev)));
  };

  const removeEvent = (id: string) => {
    onChange(events.filter((ev) => ev.id !== id));
    if (expandedEventId === id) setExpandedEventId(null);
  };

  const handleMoveMediaToEvent = (itemId: string, targetEventId: string) => {
    let movedItem: GalleryMediaItem | undefined;
    const updated = events.map((ev) => {
      const found = ev.media.find((m) => m.id === itemId);
      if (found) {
        movedItem = found;
        return { ...ev, media: ev.media.filter((m) => m.id !== itemId) };
      }
      return ev;
    });
    if (!movedItem) return;
    const moved = movedItem;
    const movedCoverUrls = [moved.url, moved.thumbnailUrl, getMediaCoverUrl(moved)].filter(Boolean);
    onChange(updated.map((ev) => {
      if (ev.id === targetEventId) return { ...ev, media: [...ev.media, moved] };
      // Source event: drop an explicit cover that pointed at the moved item.
      if (ev.coverImageUrl && movedCoverUrls.includes(ev.coverImageUrl) && events.find((e) => e.id === ev.id)?.media.some((m) => m.id === moved.id)) {
        return { ...ev, coverImageUrl: undefined };
      }
      return ev;
    }));
  };

  const pendingEvent = events.find((e) => e.id === pendingRemoveId);

  return (
    <div className="space-y-2">
      {pendingEvent && (
        <ConfirmDialog
          title={`Remove “${pendingEvent.title || 'Untitled'}”?`}
          description={
            <>
              This removes the event{pendingEvent.media.length > 0 ? ` and its ${itemCountLabel(pendingEvent.media.length)}` : ''} from this gallery. {REVERT_HINT}
            </>
          }
          confirmLabel="Remove event"
          onConfirm={() => { removeEvent(pendingEvent.id); setPendingRemoveId(null); }}
          onCancel={() => setPendingRemoveId(null)}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className={groupHeadingClass}>Gallery events</p>
          {events.length > 1 && <p className={hintClass}>Drag the grip to change the order visitors see.</p>}
        </div>
        <Button size="xs" variant="primary" icon={Plus} onClick={addEvent}>Add event</Button>
      </div>
      {events.length === 0 ? (
        <EmptyState icon={Images} action={<Button size="xs" icon={Plus} onClick={addEvent}>Add your first event</Button>}>
          No events yet. Add an event, then upload photos, videos and recordings into it.
        </EmptyState>
      ) : (
        <SortableList
          items={events}
          getId={(ev) => ev.id}
          onReorder={onChange}
          noun="event"
          ariaLabel="Gallery events"
          getItemLabel={(ev) => ev.title || 'Untitled event'}
          className="space-y-1.5"
          onDragStart={(ev) => { if (expandedEventId === ev.id) setExpandedEventId(null); }}
          renderOverlay={(ev) => (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500"><GripVertical size={16} /></span>
              <EventThumb url={getEventCoverUrl(ev)} />
              <span className="text-xs font-medium text-slate-800 truncate flex-1">{ev.title || 'Untitled'}</span>
              <span className="text-[10px] text-slate-500">{itemCountLabel(ev.media.length)}</span>
            </div>
          )}
          renderItem={(ev, { handleProps, isDragging }) => {
            const isOpen = expandedEventId === ev.id && !isDragging;
            const panelId = `event-${ev.id}-panel`;
            return (
              <div className={cx('border rounded-lg bg-white', isOpen ? 'border-slate-300 shadow-sm' : 'border-slate-200')}>
                <CollapsibleRowHeader
                  dense
                  handle={<DragHandle {...handleProps} label={`Reorder event ${ev.title || 'Untitled'}`} isDragging={isDragging} />}
                  isOpen={isOpen}
                  onToggle={() => setExpandedEventId(isOpen ? null : ev.id)}
                  controlsId={panelId}
                  thumbnail={<EventThumb url={getEventCoverUrl(ev)} />}
                  title={ev.title || 'Untitled'}
                  meta={<span className="text-[10px] text-slate-500 shrink-0">{itemCountLabel(ev.media.length)}</span>}
                  actions={
                    <>
                      {targetSections && targetSections.length > 0 && onMoveEventToSection && (
                        <MoveToMenu
                          label={`Move ${ev.title || 'event'} to another section`}
                          heading="Move to section"
                          targets={targetSections}
                          onMove={(targetSectionId) => onMoveEventToSection(ev.id, targetSectionId)}
                        />
                      )}
                      <IconButton label={`Remove event ${ev.title || 'Untitled'}`} icon={Trash2} tone="danger" onClick={() => setPendingRemoveId(ev.id)} />
                    </>
                  }
                />
                {isOpen && (
                  <div id={panelId} className="px-3 pb-3 pt-3 space-y-3 border-t border-slate-200">
                    <div>
                      <label htmlFor={`${panelId}-title`} className={labelClass}>Title</label>
                      <input
                        id={`${panelId}-title`}
                        type="text"
                        className={inputClass}
                        value={ev.title}
                        onChange={(e) => {
                          const title = e.target.value;
                          updateEvent(ev.id, { title, slug: slugify(title) || 'untitled' });
                        }}
                        placeholder="Event title"
                      />
                    </div>
                    <div>
                      <label htmlFor={`${panelId}-desc`} className={labelClass}>Description</label>
                      <textarea id={`${panelId}-desc`} rows={2} className={inputClass} value={ev.description ?? ''} onChange={(e) => updateEvent(ev.id, { description: e.target.value })} placeholder="Optional description" />
                    </div>
                    <EventCoverSummary
                      event={ev}
                      onClearStandalone={async () => {
                        const old = ev.coverImageUrl;
                        updateEvent(ev.id, { coverImageUrl: undefined });
                        if (old) { try { await deleteR2ObjectByUrl(old); } catch { /* best-effort */ } }
                      }}
                    />
                    <GalleryMediaEditor
                      items={ev.media}
                      onChange={(media) => updateEvent(ev.id, { media, coverImageUrl: reconcileCover(ev, media) })}
                      coverUrl={getEventCoverUrl(ev)}
                      explicitCoverUrl={ev.coverImageUrl}
                      onSetCover={async (url) => {
                        const old = ev.coverImageUrl;
                        const wasStandalone = isStandaloneCover(ev);
                        updateEvent(ev.id, { coverImageUrl: url });
                        if (old && wasStandalone && old !== url) { try { await deleteR2ObjectByUrl(old); } catch { /* best-effort */ } }
                      }}
                      inputClass={inputClass}
                      otherEvents={events.filter(e => e.id !== ev.id).map(e => ({ id: e.id, title: e.title }))}
                      onMoveToEvent={handleMoveMediaToEvent}
                    />
                  </div>
                )}
              </div>
            );
          }}
        />
      )}
    </div>
  );
}

function getMediaAudioDuration(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio(url);
    audio.addEventListener('loadedmetadata', () => {
      const secs = Math.round(audio.duration);
      const m = Math.floor(secs / 60);
      const s = secs % 60;
      URL.revokeObjectURL(url);
      resolve(`${m}:${s.toString().padStart(2, '0')}`);
    });
    audio.addEventListener('error', () => {
      URL.revokeObjectURL(url);
      resolve(null);
    });
  });
}

function generateVideoThumbnailFile(file: File, captureTimeSeconds = 1): Promise<File | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    const cleanup = () => URL.revokeObjectURL(url);

    video.addEventListener('loadedmetadata', () => {
      const seekTo = Math.min(captureTimeSeconds, Math.max(0, video.duration - 0.5));
      video.currentTime = seekTo;
    });

    video.addEventListener('seeked', () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) { cleanup(); resolve(null); return; }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            cleanup();
            if (!blob) { resolve(null); return; }
            const baseName = file.name.replace(/\.[^.]+$/, '');
            resolve(new File([blob], `${baseName}-thumb.jpg`, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.85,
        );
      } catch {
        cleanup();
        resolve(null);
      }
    });

    video.addEventListener('error', () => { cleanup(); resolve(null); });
  });
}

/** One message for a batch of failed video uploads that keeps the reason visible. */
/**
 * Upload / Replace button for a single media item's file (video, recording or
 * video thumbnail). Deletes the old file from storage after a successful upload.
 */
function MediaSlotUploadButton({
  kind,
  currentUrl,
  currentThumbnailUrl,
  onUploaded,
}: {
  kind: 'video' | 'audio' | 'thumbnail';
  currentUrl?: string;
  currentThumbnailUrl?: string;
  onUploaded: (updates: Partial<GalleryMediaItem>) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoToPrepare, setVideoToPrepare] = useState<File | null>(null);

  const accept =
    kind === 'video' ? 'video/mp4,video/webm,video/quicktime,.mov,.m4v'
      : kind === 'audio' ? 'audio/*'
        : 'image/jpeg,image/png,image/gif,image/webp';
  const noun = kind === 'video' ? 'Video' : kind === 'audio' ? 'Recording' : 'Thumbnail';

  /** Removes the files an upload replaced (best-effort; external links are ignored). */
  const deleteReplaced = async (updates: Partial<GalleryMediaItem>) => {
    try {
      if (kind === 'thumbnail') {
        if (currentThumbnailUrl) await deleteR2ObjectByUrl(currentThumbnailUrl);
      } else {
        if (currentUrl) await deleteR2ObjectByUrl(currentUrl);
        if (kind === 'video' && currentThumbnailUrl && updates.thumbnailUrl) await deleteR2ObjectByUrl(currentThumbnailUrl);
      }
    } catch {
      // ignore
    }
  };

  /** Called by the video window once the shrunk video is ready. */
  const uploadPreparedVideo = async (part: PreparedVideo, onProgress: (fraction: number) => void): Promise<string | null> => {
    const result = await uploadVideoWithThumbnail(part.file, onProgress);
    if (result.error || !result.url) return result.error ?? 'Upload failed';
    const updates: Partial<GalleryMediaItem> = {
      url: result.url,
      ...(result.fileSize ? { fileSize: result.fileSize } : {}),
      ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
    };
    await deleteReplaced(updates);
    onUploaded(updates);
    return null;
  };

  const handleFile = async (file: File) => {
    setError(null);
    if (kind === 'video') {
      setVideoToPrepare(file);
      return;
    }
    setUploading(true);
    try {
      let updates: Partial<GalleryMediaItem> | null = null;
      if (kind === 'audio') {
        const duration = await getMediaAudioDuration(file);
        const result = await uploadToR2(file, 'recordings');
        if (result.error || !result.url) { setError(result.error ?? 'Upload failed'); return; }
        updates = {
          url: result.url,
          ...(result.fileSize ? { fileSize: result.fileSize } : {}),
          ...(duration ? { duration } : {}),
        };
      } else {
        const result = await uploadToR2(file, 'images');
        if (result.error || !result.url) { setError(result.error ?? 'Upload failed'); return; }
        updates = { thumbnailUrl: result.url };
      }
      await deleteReplaced(updates);
      onUploaded(updates);
    } catch {
      setError('Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const hasFile = kind === 'thumbnail' ? Boolean(currentThumbnailUrl) : Boolean(currentUrl);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {videoToPrepare && (
        <VideoPrepDialog
          file={videoToPrepare}
          mode="single"
          uploadPart={uploadPreparedVideo}
          onClose={() => setVideoToPrepare(null)}
        />
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = '';
        }}
      />
      <Button size="xs" icon={Upload} loading={uploading} onClick={() => inputRef.current?.click()}>
        {uploading ? 'Uploading…' : `${hasFile ? 'Replace' : 'Upload'} ${noun.toLowerCase()}`}
      </Button>
      {error && <span role="alert" className="text-[11px] text-red-700">{error}</span>}
    </div>
  );
}

async function uploadVideoWithThumbnail(
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<{ url: string | null; thumbnailUrl?: string; fileSize?: string; error: string | null }> {
  const videoResult = await uploadToR2(file, 'videos', onProgress);
  if (videoResult.error || !videoResult.url) {
    return { url: null, error: videoResult.error ?? 'Upload failed' };
  }

  let thumbnailUrl: string | undefined;
  try {
    const thumbFile = await generateVideoThumbnailFile(file);
    if (thumbFile) {
      const thumbResult = await uploadToR2(thumbFile, 'images');
      if (!thumbResult.error && thumbResult.url) {
        thumbnailUrl = thumbResult.url;
      }
    }
  } catch {
    // Thumbnail generation is best-effort; continue without it
  }

  return {
    url: videoResult.url,
    fileSize: videoResult.fileSize ?? undefined,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    error: null,
  };
}

/**
 * Opens the "Get your video ready" window for each picked video in turn. Each finished
 * part is uploaded (with a thumbnail) and appended to `items` as its own video.
 */
function useVideoPrepQueue(
  items: GalleryMediaItem[],
  onChange: (items: GalleryMediaItem[]) => void,
  captionFor: (part: PreparedVideo, source: File) => string,
) {
  const [queue, setQueue] = useState<{ files: File[]; index: number } | null>(null);
  // Parts finish one after another, faster than the parent re-renders; keep the latest list here.
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);

  const file = queue ? queue.files[queue.index] : null;

  const uploadPart = async (part: PreparedVideo, onProgress: (fraction: number) => void): Promise<string | null> => {
    if (!file) return 'Upload failed';
    const result = await uploadVideoWithThumbnail(part.file, onProgress);
    if (result.error || !result.url) return result.error ?? 'Upload failed';
    const next: GalleryMediaItem[] = [
      ...itemsRef.current,
      {
        id: Math.random().toString(36).substring(2, 11),
        type: 'video',
        url: result.url,
        caption: captionFor(part, file),
        ...(result.fileSize ? { fileSize: result.fileSize } : {}),
        ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
      },
    ];
    itemsRef.current = next;
    onChange(next);
    return null;
  };

  const dialog =
    queue && file ? (
      <VideoPrepDialog
        key={`${queue.index}-${file.name}`}
        file={file}
        mode="split"
        titleSuffix={queue.files.length > 1 ? `video ${queue.index + 1} of ${queue.files.length}` : undefined}
        uploadPart={uploadPart}
        onClose={() => setQueue((q) => (q && q.index + 1 < q.files.length ? { ...q, index: q.index + 1 } : null))}
      />
    ) : null;

  return { start: (files: File[]) => setQueue({ files, index: 0 }), dialog, active: queue !== null };
}

function MoveMediaToEventDropdown({
  itemId,
  otherEvents,
  onMove,
}: {
  itemId: string;
  otherEvents: { id: string; title: string }[];
  onMove: (itemId: string, targetEventId: string) => void;
}) {
  return (
    <MoveToMenu
      label="Move to another event"
      heading="Move to event"
      targets={otherEvents}
      onMove={(targetEventId) => onMove(itemId, targetEventId)}
    />
  );
}

function MoveItemToSectionDropdown({
  targetSections,
  onMove,
}: {
  targetSections: { id: string; title: string }[];
  onMove: (targetSectionId: string) => void;
}) {
  return <MoveToMenu label="Move to another section" heading="Move to section" targets={targetSections} onMove={onMove} />;
}

function GalleryMediaEditor({
  items,
  onChange,
  inputClass,
  otherEvents,
  onMoveToEvent,
  coverUrl,
  explicitCoverUrl,
  onSetCover,
}: {
  items: GalleryMediaItem[];
  onChange: (items: GalleryMediaItem[]) => void;
  inputClass: string;
  otherEvents?: { id: string; title: string }[];
  onMoveToEvent?: (itemId: string, targetEventId: string) => void;
  /** Effective cover URL of the event (explicit or derived). */
  coverUrl?: string;
  /** The cover explicitly chosen by the editor, if any. */
  explicitCoverUrl?: string;
  onSetCover?: (url: string | undefined) => void;
}) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [addingImage, setAddingImage] = useState(false);
  const [addingAudio, setAddingAudio] = useState(false);
  const [addImageError, setAddImageError] = useState<string | null>(null);

  const handleAddImage = async (file: File) => {
    setAddImageError(null);
    setAddingImage(true);
    try {
      const result = await uploadToR2(file, 'images');
      if (result.error) {
        setAddImageError(result.error);
      } else if (result.url) {
        const id = Math.random().toString(36).substring(2, 11);
        onChange([...items, { id, type: 'image', url: result.url, caption: '' }]);
      }
    } catch {
      setAddImageError('Upload failed');
    } finally {
      setAddingImage(false);
    }
  };

  const videoPrep = useVideoPrepQueue(items, onChange, (part) => part.caption ?? '');

  const handleAddVideoFiles = (files: File[]) => {
    if (files.length > MAX_VIDEO_FILES_PER_BATCH) {
      setAddImageError(`You can upload up to ${MAX_VIDEO_FILES_PER_BATCH} videos at a time. You selected ${files.length}.`);
      return;
    }
    setAddImageError(null);
    videoPrep.start(files);
  };

  const handleAddAudioFile = async (file: File) => {
    setAddImageError(null);
    setAddingAudio(true);
    try {
      const duration = await getMediaAudioDuration(file);
      const result = await uploadToR2(file, 'recordings');
      if (result.error) {
        setAddImageError(result.error);
      } else if (result.url) {
        const id = Math.random().toString(36).substring(2, 11);
        onChange([...items, { id, type: 'audio', url: result.url, caption: file.name.replace(/\.[^.]+$/, ''), ...(duration ? { duration } : {}), ...(result.fileSize ? { fileSize: result.fileSize } : {}) }]);
      }
    } catch {
      setAddImageError('Upload failed');
    } finally {
      setAddingAudio(false);
    }
  };

  const addVideo = () => {
    const id = Math.random().toString(36).substring(2, 11);
    onChange([...items, { id, type: 'video', url: '', caption: '' }]);
  };

  const updateItem = (id: string, updates: Partial<GalleryMediaItem>) => {
    onChange(items.map((m) => (m.id === id ? { ...m, ...updates } : m)));
  };

  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const removeItem = (id: string) => {
    onChange(items.filter((m) => m.id !== id));
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemoveId) return;
    const item = items.find((m) => m.id === pendingRemoveId);
    if (!item) {
      setPendingRemoveId(null);
      return;
    }
    setIsDeleting(true);
    try {
      if (item.url) await deleteR2ObjectByUrl(item.url);
      if (item.type === 'video' && item.thumbnailUrl) await deleteR2ObjectByUrl(item.thumbnailUrl);
      removeItem(pendingRemoveId);
    } catch {
      removeItem(pendingRemoveId);
    } finally {
      setIsDeleting(false);
      setPendingRemoveId(null);
    }
  };

  const getMediaLabel = (item: GalleryMediaItem) => {
    if (item.type === 'image') return 'image';
    if (item.type === 'video') return 'video';
    return 'recording';
  };

  const mediaThumb = (item: GalleryMediaItem, size = 'w-12 h-12') => {
    if (item.type === 'image' && item.url) {
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={item.url} alt="" className={cx(size, 'rounded object-cover shrink-0 ring-1 ring-slate-900/5')} />;
    }
    if (item.type === 'video' && getVideoThumbnail(item)) {
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={getVideoThumbnail(item)} alt="" className={cx(size, 'rounded object-cover shrink-0 ring-1 ring-slate-900/5')} />;
    }
    if (item.type === 'audio') {
      return <div className={cx(size, 'rounded bg-red-50 flex items-center justify-center shrink-0')}><Music size={16} className="text-red-400" /></div>;
    }
    return (
      <div className={cx(size, 'rounded bg-slate-100 flex items-center justify-center shrink-0')}>
        {item.type === 'video' ? <Video size={16} className="text-slate-400" /> : <ImageIcon size={16} className="text-slate-400" />}
      </div>
    );
  };

  const describeItem = (item: GalleryMediaItem, idx: number) =>
    item.caption?.trim() || `${getMediaLabel(item)} ${idx + 1}`;

  return (
    <div className="space-y-2">
      {videoPrep.dialog}
      {pendingRemoveId && (
        <ConfirmDeleteMediaModal
          mediaLabel={getMediaLabel(items.find((m) => m.id === pendingRemoveId) ?? { type: 'image', id: '', url: '', caption: '' })}
          onConfirm={handleConfirmRemove}
          onCancel={() => setPendingRemoveId(null)}
          isDeleting={isDeleting}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={groupHeadingClass}>Media items{items.length > 0 ? ` (${items.length})` : ''}</p>
        <div className="flex gap-1 flex-wrap justify-end">
          <input
            ref={imageInputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAddImage(f);
              e.target.value = '';
            }}
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,.mov,.m4v"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) handleAddVideoFiles(files);
              e.target.value = '';
            }}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAddAudioFile(f);
              e.target.value = '';
            }}
          />
          <Button size="xs" icon={ImageIcon} loading={addingImage} onClick={() => imageInputRef.current?.click()}>
            {addingImage ? 'Uploading…' : 'Image'}
          </Button>
          <Button size="xs" icon={Music} loading={addingAudio} onClick={() => audioInputRef.current?.click()}>
            {addingAudio ? 'Uploading…' : 'Recording'}
          </Button>
          <Button size="xs" icon={Upload} onClick={() => videoInputRef.current?.click()}>
            Videos
          </Button>
          <Button size="xs" icon={LinkIcon} onClick={addVideo}>
            Video link
          </Button>
        </div>
      </div>
      {addImageError && <p role="alert" className="text-[11px] text-red-700">{addImageError}</p>}
      {items.length === 0 ? (
        <EmptyState icon={ImageIcon}>No media yet. Upload images, recordings or videos with the buttons above.</EmptyState>
      ) : (
        <SortableList
          items={items}
          getId={(item) => item.id}
          onReorder={onChange}
          noun="media item"
          ariaLabel="Media items"
          getItemLabel={describeItem}
          className="space-y-1.5"
          renderOverlay={(item) => (
            <div className="flex items-center gap-2 p-1.5 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500"><GripVertical size={16} /></span>
              {mediaThumb(item, 'w-8 h-8')}
              <span className="text-[10px] font-bold uppercase text-slate-500">{item.type}</span>
              <span className="text-xs text-slate-800 truncate">{item.caption}</span>
            </div>
          )}
          renderItem={(item, { handleProps, isDragging, index }) => (
            <div className="flex items-start gap-2 p-2 border border-slate-200 rounded-lg bg-white">
              <DragHandle {...handleProps} label={`Reorder ${describeItem(item, index)}`} isDragging={isDragging} className="mt-3" />
              {mediaThumb(item)}
              <div className="flex-1 space-y-1.5 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] font-bold uppercase text-slate-500">{item.type}</span>
                  {item.type === 'audio' && item.duration && (
                    <span className="text-[10px] text-slate-500">({item.duration})</span>
                  )}
                </div>
                {item.type === 'image' ? (
                  <ImageUploadField
                    value={item.url || undefined}
                    onChange={(url) => updateItem(item.id, { url: url ?? '' })}
                    label="Image"
                    compact
                    hideRemoveButton
                    onBeforeReplace={async (url) => { await deleteR2ObjectByUrl(url); }}
                  />
                ) : (
                  <>
                    <input
                      type="url"
                      className={inputClass}
                      value={item.url}
                      onChange={(e) => updateItem(item.id, { url: e.target.value })}
                      placeholder={item.type === 'audio' ? 'Audio file URL' : 'YouTube/Vimeo link or video file URL'}
                      aria-label={item.type === 'audio' ? 'Audio file URL' : 'Video URL'}
                    />
                    <MediaSlotUploadButton
                      kind={item.type === 'audio' ? 'audio' : 'video'}
                      currentUrl={item.url || undefined}
                      currentThumbnailUrl={item.thumbnailUrl}
                      onUploaded={(updates) => updateItem(item.id, updates)}
                    />
                  </>
                )}
                <input
                  type="text"
                  className={inputClass}
                  value={item.caption ?? ''}
                  onChange={(e) => updateItem(item.id, { caption: e.target.value })}
                  placeholder={item.type === 'audio' ? 'Recording title' : 'Caption (optional)'}
                  aria-label={item.type === 'audio' ? 'Recording title' : 'Caption'}
                />
                {item.type === 'video' && (
                  <>
                    <input
                      type="url"
                      className={inputClass}
                      value={item.thumbnailUrl ?? ''}
                      onChange={(e) => updateItem(item.id, { thumbnailUrl: e.target.value || undefined })}
                      placeholder="Thumbnail URL (optional, automatic for YouTube)"
                      aria-label="Thumbnail URL"
                    />
                    <MediaSlotUploadButton
                      kind="thumbnail"
                      currentThumbnailUrl={item.thumbnailUrl}
                      onUploaded={(updates) => updateItem(item.id, updates)}
                    />
                  </>
                )}
              </div>
              <div className="flex flex-col gap-0.5 shrink-0">
                {onSetCover && getMediaCoverUrl(item) && (() => {
                  const itemCover = getMediaCoverUrl(item)!;
                  const isCover = coverUrl === itemCover;
                  const isExplicit = explicitCoverUrl === itemCover;
                  const label = isExplicit
                    ? 'Cover image (click to use the first image automatically)'
                    : isCover
                      ? 'Cover image (automatic). Click to pin it as the cover'
                      : 'Use as cover image';
                  return (
                    <button
                      type="button"
                      aria-label={label}
                      aria-pressed={isCover}
                      title={label}
                      onClick={() => onSetCover(isExplicit ? undefined : itemCover)}
                      className={cx(
                        'inline-flex items-center justify-center shrink-0 rounded-md transition-colors h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9',
                        focusRing,
                        isCover ? 'text-amber-500 hover:bg-amber-50' : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100',
                      )}
                    >
                      <Star size={14} aria-hidden fill={isCover ? 'currentColor' : 'none'} />
                    </button>
                  );
                })()}
                {otherEvents && otherEvents.length > 0 && onMoveToEvent && (
                  <MoveMediaToEventDropdown itemId={item.id} otherEvents={otherEvents} onMove={onMoveToEvent} />
                )}
                <IconButton label={`Remove ${getMediaLabel(item)}`} icon={Trash2} tone="danger" onClick={() => setPendingRemoveId(item.id)} />
              </div>
            </div>
          )}
        />
      )}
    </div>
  );
}

function PerformancesEditor({
  items,
  onChange,
  inputClass,
  targetSections,
  onMoveToSection,
}: {
  items: PerformanceItem[];
  onChange: (items: PerformanceItem[]) => void;
  inputClass: string;
  targetSections?: { id: string; title: string }[];
  onMoveToSection?: (itemId: string, targetSectionId: string) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);

  const addItem = () => {
    const id = Math.random().toString(36).substring(2, 11);
    onChange([...items, { id, date: '', title: 'New Performance', venue: '', time: '', description: '', address: '', program: '', ticketUrl: '', ticketInfo: '' }]);
    setExpandedId(id);
  };
  const updateItem = (idx: number, updates: Partial<PerformanceItem>) => {
    onChange(items.map((it, i) => i === idx ? { ...it, ...updates } : it));
  };
  const removeItem = (id: string) => {
    onChange(items.filter((it) => it.id !== id));
    if (expandedId === id) setExpandedId(null);
  };

  const pending = items.find((it) => it.id === pendingRemoveId);
  const summary = (item: PerformanceItem) => [item.date, item.venue].filter(Boolean).join(' · ');

  return (
    <div className="space-y-2">
      {pending && (
        <ConfirmDialog
          title={`Remove “${pending.title || 'Untitled'}”?`}
          description={`This removes the performance from this section. ${REVERT_HINT}`}
          confirmLabel="Remove performance"
          onConfirm={() => { removeItem(pending.id); setPendingRemoveId(null); }}
          onCancel={() => setPendingRemoveId(null)}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <p className={groupHeadingClass}>Performances</p>
        <Button size="xs" variant="primary" icon={Plus} onClick={addItem}>Add performance</Button>
      </div>
      {items.length === 0 ? (
        <EmptyState icon={CalendarDays} action={<Button size="xs" icon={Plus} onClick={addItem}>Add a performance</Button>}>
          No performances yet.
        </EmptyState>
      ) : (
        <SortableList
          items={items}
          getId={(it) => it.id}
          onReorder={onChange}
          noun="performance"
          ariaLabel="Performances"
          getItemLabel={(it) => it.title || 'Untitled performance'}
          className="space-y-1.5"
          onDragStart={(it) => { if (expandedId === it.id) setExpandedId(null); }}
          renderOverlay={(it) => (
            <div className="flex items-center gap-2 px-2 py-1.5 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500"><GripVertical size={16} /></span>
              <span className="text-xs font-medium text-slate-800 truncate">{it.title || 'Untitled'}</span>
              <span className="text-[10px] text-slate-500 truncate">{summary(it)}</span>
            </div>
          )}
          renderItem={(item, { handleProps, isDragging, index: idx }) => {
            const isOpen = expandedId === item.id && !isDragging;
            const panelId = `perf-${item.id}-panel`;
            return (
              <div className={cx('border rounded-lg bg-white', isOpen ? 'border-slate-300 shadow-sm' : 'border-slate-200')}>
                <CollapsibleRowHeader
                  dense
                  handle={<DragHandle {...handleProps} label={`Reorder ${item.title || 'performance'}`} isDragging={isDragging} />}
                  isOpen={isOpen}
                  onToggle={() => setExpandedId(isOpen ? null : item.id)}
                  controlsId={panelId}
                  title={item.title || 'Untitled'}
                  meta={summary(item) ? <span className="text-[10px] text-slate-500 truncate">{summary(item)}</span> : undefined}
                  actions={
                    <>
                      {targetSections && targetSections.length > 0 && onMoveToSection && (
                        <MoveItemToSectionDropdown
                          targetSections={targetSections}
                          onMove={(targetSectionId) => onMoveToSection(item.id, targetSectionId)}
                        />
                      )}
                      <IconButton label={`Remove ${item.title || 'performance'}`} icon={Trash2} tone="danger" onClick={() => setPendingRemoveId(item.id)} />
                    </>
                  }
                />
                {isOpen && (
                  <div id={panelId} className="px-3 pb-3 pt-3 border-t border-slate-200 grid grid-cols-2 gap-2">
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor={`${panelId}-title`}>Title</label>
                      <input id={`${panelId}-title`} type="text" className={inputClass} value={item.title} onChange={(e) => updateItem(idx, { title: e.target.value })} placeholder="Performance title" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor={`${panelId}-date`}>Date</label>
                      <input id={`${panelId}-date`} type="text" className={inputClass} value={item.date} onChange={(e) => updateItem(idx, { date: e.target.value })} placeholder="March 15, 2025" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor={`${panelId}-time`}>Time</label>
                      <input id={`${panelId}-time`} type="text" className={inputClass} value={item.time ?? ''} onChange={(e) => updateItem(idx, { time: e.target.value })} placeholder="7:00 PM" />
                    </div>
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor={`${panelId}-venue`}>Venue</label>
                      <input id={`${panelId}-venue`} type="text" className={inputClass} value={item.venue ?? ''} onChange={(e) => updateItem(idx, { venue: e.target.value })} placeholder="Venue name" />
                    </div>
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor={`${panelId}-address`}>Address</label>
                      <input id={`${panelId}-address`} type="text" className={inputClass} value={item.address ?? ''} onChange={(e) => updateItem(idx, { address: e.target.value })} placeholder="For the maps link (optional)" />
                    </div>
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor={`${panelId}-desc`}>Description</label>
                      <input id={`${panelId}-desc`} type="text" className={inputClass} value={item.description ?? ''} onChange={(e) => updateItem(idx, { description: e.target.value })} placeholder="Optional" />
                    </div>
                    <div className="col-span-2">
                      <label className={labelClass} htmlFor={`${panelId}-program`}>Program</label>
                      <textarea id={`${panelId}-program`} className={inputClass} rows={2} value={item.program ?? ''} onChange={(e) => updateItem(idx, { program: e.target.value })} placeholder="One piece per line (optional)" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor={`${panelId}-ticketurl`}>Ticket / RSVP URL</label>
                      <input id={`${panelId}-ticketurl`} type="text" className={inputClass} value={item.ticketUrl ?? ''} onChange={(e) => updateItem(idx, { ticketUrl: e.target.value })} placeholder="Optional" />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor={`${panelId}-ticketinfo`}>Ticket info</label>
                      <input id={`${panelId}-ticketinfo`} type="text" className={inputClass} value={item.ticketInfo ?? ''} onChange={(e) => updateItem(idx, { ticketInfo: e.target.value })} placeholder="Optional" />
                    </div>
                  </div>
                )}
              </div>
            );
          }}
        />
      )}
    </div>
  );
}

function getAudioDuration(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio(url);
    audio.addEventListener('loadedmetadata', () => {
      const secs = Math.round(audio.duration);
      const m = Math.floor(secs / 60);
      const s = secs % 60;
      URL.revokeObjectURL(url);
      resolve(`${m}:${s.toString().padStart(2, '0')}`);
    });
    audio.addEventListener('error', () => {
      URL.revokeObjectURL(url);
      resolve(null);
    });
  });
}

function DownloadItemUploadButton({
  idx,
  onUploaded,
  currentUrl,
}: {
  idx: number;
  onUploaded: (idx: number, updates: Partial<DownloadItem>) => void;
  currentUrl?: string;
}) {
  const audioRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAudio = async (file: File) => {
    setError(null);
    setUploading(true);
    try {
      const duration = await getAudioDuration(file);
      const result = await uploadToR2(file, 'recordings');
      if (result.error) { setError(result.error); }
      else if (result.url) {
        if (currentUrl) await deleteR2ObjectByUrl(currentUrl).catch(() => undefined);
        onUploaded(idx, {
          url: result.url,
          fileSize: result.fileSize ?? undefined,
          ...(duration ? { duration } : {}),
        });
      }
    } catch { setError('Upload failed'); }
    finally { setUploading(false); }
  };

  const handleDoc = async (file: File) => {
    setError(null);
    setUploading(true);
    try {
      const result = await uploadToR2(file, 'documents');
      if (result.error) { setError(result.error); }
      else if (result.url) {
        if (currentUrl) await deleteR2ObjectByUrl(currentUrl).catch(() => undefined);
        onUploaded(idx, {
          url: result.url,
          fileSize: result.fileSize ?? undefined,
        });
      }
    } catch { setError('Upload failed'); }
    finally { setUploading(false); }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1">
      <input ref={audioRef} type="file" accept="audio/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAudio(f); e.target.value = ''; }} />
      <input ref={docRef} type="file" accept=".pdf,.xlsx,.xls,.docx,.doc,.html,.txt,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleDoc(f); e.target.value = ''; }} />
      <Button size="xs" icon={Music} disabled={uploading} onClick={() => audioRef.current?.click()}>
        Upload audio
      </Button>
      <Button size="xs" icon={FileText} disabled={uploading} onClick={() => docRef.current?.click()}>
        Upload document
      </Button>
      {uploading && <span className="text-[11px] text-slate-500 inline-flex items-center gap-1"><Upload size={11} className="animate-pulse" /> Uploading…</span>}
      {error && <span role="alert" className="text-[11px] text-red-700">{error}</span>}
    </div>
  );
}

function MediaHubItemsEditor({
  items,
  onChange,
  inputClass,
  mediaType,
  targetSections,
  onMoveToSection,
}: {
  items: GalleryMediaItem[];
  onChange: (items: GalleryMediaItem[]) => void;
  inputClass: string;
  mediaType: 'audio' | 'video';
  targetSections?: { id: string; title: string }[];
  onMoveToSection?: (itemId: string, targetSectionId: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileUpload = async (file: File) => {
    setError(null);
    if (mediaType === 'video') {
      videoPrep.start([file]);
      return;
    }
    setUploading(true);
    try {
      let duration: string | null = null;
      duration = await new Promise<string | null>((resolve) => {
        const url = URL.createObjectURL(file);
        const audio = new Audio(url);
        audio.addEventListener('loadedmetadata', () => {
          const secs = Math.round(audio.duration);
          const m = Math.floor(secs / 60);
          const s = secs % 60;
          URL.revokeObjectURL(url);
          resolve(`${m}:${s.toString().padStart(2, '0')}`);
        });
        audio.addEventListener('error', () => { URL.revokeObjectURL(url); resolve(null); });
      });
      const result = await uploadToR2(file, 'recordings');
      if (result.error) {
        setError(result.error);
      } else if (result.url) {
        const id = Math.random().toString(36).substring(2, 11);
        const caption = file.name.replace(/\.[^.]+$/, '');
        onChange([...items, { id, type: mediaType, url: result.url, caption, ...(duration ? { duration } : {}), ...(result.fileSize ? { fileSize: result.fileSize } : {}) }]);
      }
    } catch {
      setError('Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const videoPrep = useVideoPrepQueue(items, onChange, (part, source) => part.caption ?? source.name.replace(/\.[^.]+$/, ''));

  const handleVideoFilesUpload = (files: File[]) => {
    if (files.length > MAX_VIDEO_FILES_PER_BATCH) {
      setError(`You can upload up to ${MAX_VIDEO_FILES_PER_BATCH} videos at a time. You selected ${files.length}.`);
      return;
    }
    setError(null);
    videoPrep.start(files);
  };

  const addUrlItem = () => {
    const id = Math.random().toString(36).substring(2, 11);
    onChange([...items, { id, type: mediaType, url: '', caption: '' }]);
  };

  const updateItem = (id: string, updates: Partial<GalleryMediaItem>) => {
    onChange(items.map((m) => (m.id === id ? { ...m, ...updates } : m)));
  };

  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const removeItem = (id: string) => {
    onChange(items.filter((m) => m.id !== id));
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemoveId) return;
    const item = items.find((m) => m.id === pendingRemoveId);
    if (!item) {
      setPendingRemoveId(null);
      return;
    }
    setIsDeleting(true);
    try {
      if (item.url) await deleteR2ObjectByUrl(item.url);
      if (item.type === 'video' && item.thumbnailUrl) await deleteR2ObjectByUrl(item.thumbnailUrl);
      removeItem(pendingRemoveId);
    } catch {
      removeItem(pendingRemoveId);
    } finally {
      setIsDeleting(false);
      setPendingRemoveId(null);
    }
  };

  const acceptType = mediaType === 'audio' ? 'audio/*' : 'video/mp4,video/webm,video/quicktime,.mov,.m4v';
  const typeLabel = mediaType === 'audio' ? 'Recording' : 'Video';

  const thumb = (item: GalleryMediaItem, size = 'w-12 h-12') =>
    mediaType === 'video' && getVideoThumbnail(item) ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={getVideoThumbnail(item)} alt="" className={cx(size, 'rounded object-cover shrink-0 ring-1 ring-slate-900/5')} />
    ) : (
      <div className={cx(size, 'rounded flex items-center justify-center shrink-0', mediaType === 'audio' ? 'bg-red-50' : 'bg-slate-100')}>
        {mediaType === 'audio' ? <Music size={16} className="text-red-400" /> : <Video size={16} className="text-slate-400" />}
      </div>
    );
  const describe = (item: GalleryMediaItem, idx: number) => item.caption?.trim() || `${typeLabel.toLowerCase()} ${idx + 1}`;

  return (
    <div className="space-y-2">
      {videoPrep.dialog}
      {pendingRemoveId && (
        <ConfirmDeleteMediaModal
          mediaLabel={typeLabel.toLowerCase()}
          onConfirm={handleConfirmRemove}
          onCancel={() => setPendingRemoveId(null)}
          isDeleting={isDeleting}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={groupHeadingClass}>{typeLabel}s{items.length > 0 ? ` (${items.length})` : ''}</p>
        <div className="flex gap-1">
          <input ref={fileInputRef} type="file" accept={acceptType} multiple={mediaType === 'video'} className="hidden" onChange={(e) => {
            if (mediaType === 'video') {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) handleVideoFilesUpload(files);
            } else {
              const f = e.target.files?.[0];
              if (f) handleFileUpload(f);
            }
            e.target.value = '';
          }} />
          <Button size="xs" variant="primary" icon={mediaType === 'audio' ? Music : Upload} loading={uploading} onClick={() => fileInputRef.current?.click()}>
            {uploading ? 'Uploading…' : (mediaType === 'video' ? 'Upload videos' : `Upload ${typeLabel.toLowerCase()}`)}
          </Button>
          {mediaType === 'video' && (
            <Button size="xs" icon={LinkIcon} onClick={addUrlItem}>Video link</Button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="text-[11px] text-red-700">{error}</p>}
      {items.length === 0 ? (
        <EmptyState icon={mediaType === 'audio' ? Music : Video}>No {typeLabel.toLowerCase()}s yet.</EmptyState>
      ) : (
        <SortableList
          items={items}
          getId={(item) => item.id}
          onReorder={onChange}
          noun={typeLabel.toLowerCase()}
          ariaLabel={`${typeLabel}s`}
          getItemLabel={describe}
          className="space-y-1.5"
          renderOverlay={(item) => (
            <div className="flex items-center gap-2 p-1.5 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500"><GripVertical size={16} /></span>
              {thumb(item, 'w-8 h-8')}
              <span className="text-xs text-slate-800 truncate">{item.caption || typeLabel}</span>
            </div>
          )}
          renderItem={(item, { handleProps, isDragging, index }) => (
            <div className="flex items-start gap-2 p-2 border border-slate-200 rounded-lg bg-white">
              <DragHandle {...handleProps} label={`Reorder ${describe(item, index)}`} isDragging={isDragging} className="mt-3" />
              {thumb(item)}
              <div className="flex-1 space-y-1.5 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] font-bold uppercase text-slate-500">{mediaType}</span>
                  {item.duration && <span className="text-[10px] text-slate-500">({item.duration})</span>}
                </div>
                <input type="text" className={inputClass} value={item.caption ?? ''} onChange={(e) => updateItem(item.id, { caption: e.target.value })} placeholder={mediaType === 'audio' ? 'Recording title' : 'Video title'} aria-label={mediaType === 'audio' ? 'Recording title' : 'Video title'} />
                <input type="url" className={inputClass} value={item.url} onChange={(e) => updateItem(item.id, { url: e.target.value })} placeholder={mediaType === 'audio' ? 'Audio file URL' : 'YouTube/Vimeo link or video file URL'} aria-label={mediaType === 'audio' ? 'Audio file URL' : 'Video URL'} />
                <MediaSlotUploadButton
                  kind={mediaType}
                  currentUrl={item.url || undefined}
                  currentThumbnailUrl={item.thumbnailUrl}
                  onUploaded={(updates) => updateItem(item.id, updates)}
                />
                {mediaType === 'video' && (
                  <>
                    <input type="url" className={inputClass} value={item.thumbnailUrl ?? ''} onChange={(e) => updateItem(item.id, { thumbnailUrl: e.target.value || undefined })} placeholder="Thumbnail URL (optional, automatic for YouTube)" aria-label="Thumbnail URL" />
                    <MediaSlotUploadButton
                      kind="thumbnail"
                      currentThumbnailUrl={item.thumbnailUrl}
                      onUploaded={(updates) => updateItem(item.id, updates)}
                    />
                  </>
                )}
              </div>
              <div className="flex flex-col gap-0.5 shrink-0">
                {targetSections && targetSections.length > 0 && onMoveToSection && (
                  <MoveItemToSectionDropdown
                    targetSections={targetSections}
                    onMove={(targetSectionId) => onMoveToSection(item.id, targetSectionId)}
                  />
                )}
                <IconButton label={`Remove ${typeLabel.toLowerCase()}`} icon={Trash2} tone="danger" onClick={() => setPendingRemoveId(item.id)} />
              </div>
            </div>
          )}
        />
      )}
    </div>
  );
}

function DownloadsEditor({
  section,
  onUpdate,
  inputClass,
  targetSections,
  onMoveItemToSection,
}: {
  section: PageSection;
  onUpdate: (updates: Partial<PageSection>) => void;
  inputClass: string;
  targetSections?: { id: string; title: string }[];
  onMoveItemToSection?: (itemIndex: number, targetSectionId: string) => void;
}) {
  const [mode, setMode] = useState<'flat' | 'grouped'>(
    (section.downloadGroups && section.downloadGroups.length > 0) ? 'grouped' : 'flat'
  );

  const items = section.downloadItems ?? [];
  const groups = section.downloadGroups ?? [];

  const addItem = () => {
    onUpdate({ downloadItems: [...items, { label: 'New item', url: '#' }] });
  };
  const updateItem = (idx: number, updates: Partial<DownloadItem>) => {
    const next = items.map((it, i) => i === idx ? { ...it, ...updates } : it);
    onUpdate({ downloadItems: next });
  };
  const removeItem = (idx: number) => {
    onUpdate({ downloadItems: items.filter((_, i) => i !== idx) });
  };

  const addGroup = () => {
    onUpdate({ downloadGroups: [...groups, { title: 'New Group', items: [] }] });
  };
  const updateGroup = (idx: number, updates: Partial<DownloadGroup>) => {
    const next = groups.map((g, i) => i === idx ? { ...g, ...updates } : g);
    onUpdate({ downloadGroups: next });
  };
  const removeGroup = (idx: number) => {
    onUpdate({ downloadGroups: groups.filter((_, i) => i !== idx) });
  };
  const addGroupItem = (gIdx: number) => {
    const g = groups[gIdx];
    updateGroup(gIdx, { items: [...g.items, { label: 'New item', url: '#' }] });
  };
  const updateGroupItem = (gIdx: number, iIdx: number, updates: Partial<DownloadItem>) => {
    const g = groups[gIdx];
    const nextItems = g.items.map((it, i) => i === iIdx ? { ...it, ...updates } : it);
    updateGroup(gIdx, { items: nextItems });
  };
  const removeGroupItem = (gIdx: number, iIdx: number) => {
    const g = groups[gIdx];
    updateGroup(gIdx, { items: g.items.filter((_, i) => i !== iIdx) });
  };
  const addItemLink = (gIdx: number, iIdx: number) => {
    const item = groups[gIdx].items[iIdx];
    const links = item.links ?? [];
    updateGroupItem(gIdx, iIdx, { links: [...links, { label: 'Link', url: '#' }] });
  };
  const updateItemLink = (gIdx: number, iIdx: number, lIdx: number, updates: Partial<DownloadLink>) => {
    const item = groups[gIdx].items[iIdx];
    const links = (item.links ?? []).map((l, i) => i === lIdx ? { ...l, ...updates } : l);
    updateGroupItem(gIdx, iIdx, { links });
  };
  const removeItemLink = (gIdx: number, iIdx: number, lIdx: number) => {
    const item = groups[gIdx].items[iIdx];
    updateGroupItem(gIdx, iIdx, { links: (item.links ?? []).filter((_, i) => i !== lIdx) });
  };

  const [pendingRemove, setPendingRemove] = useState<
    { kind: 'item'; idx: number } | { kind: 'group'; idx: number } | { kind: 'groupItem'; gIdx: number; iIdx: number } | null
  >(null);

  const confirmCopy = (() => {
    if (!pendingRemove) return null;
    if (pendingRemove.kind === 'item') {
      return { title: `Remove “${items[pendingRemove.idx]?.label || 'item'}”?`, confirm: 'Remove item', run: () => removeItem(pendingRemove.idx) };
    }
    if (pendingRemove.kind === 'group') {
      const g = groups[pendingRemove.idx];
      const n = g?.items.length ?? 0;
      return {
        title: `Remove group “${g?.title || 'Untitled'}”?`,
        extra: n > 0 ? ` It contains ${n} item${n === 1 ? '' : 's'}.` : '',
        confirm: 'Remove group',
        run: () => removeGroup(pendingRemove.idx),
      };
    }
    const it = groups[pendingRemove.gIdx]?.items[pendingRemove.iIdx];
    return { title: `Remove “${it?.label || 'item'}”?`, confirm: 'Remove item', run: () => removeGroupItem(pendingRemove.gIdx, pendingRemove.iIdx) };
  })();

  const rowOverlay = (label: string) => (
    <div className="flex items-center gap-2 px-2 py-1.5 bg-white border border-slate-300 rounded-lg">
      <span className="text-slate-500"><GripVertical size={16} /></span>
      <span className="text-xs font-medium text-slate-800 truncate">{label || 'Untitled'}</span>
    </div>
  );

  return (
    <div className="space-y-3 pb-2">
      {confirmCopy && (
        <ConfirmDialog
          title={confirmCopy.title}
          description={`${'extra' in confirmCopy ? confirmCopy.extra ?? '' : ''} ${REVERT_HINT}`.trim()}
          confirmLabel={confirmCopy.confirm}
          onConfirm={() => { confirmCopy.run(); setPendingRemove(null); }}
          onCancel={() => setPendingRemove(null)}
        />
      )}
      <div className="flex items-center gap-3">
        <span className={groupHeadingClass}>Mode</span>
        <SegmentedControl
          ariaLabel="List mode"
          size="xs"
          value={mode}
          onChange={setMode}
          options={[{ value: 'flat' as const, label: 'Flat list' }, { value: 'grouped' as const, label: 'Grouped list' }]}
        />
      </div>

      {mode === 'flat' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className={groupHeadingClass}>Items</p>
            <Button size="xs" variant="primary" icon={Plus} onClick={addItem}>Add item</Button>
          </div>
          {items.length === 0 ? (
            <EmptyState icon={FileText}>No items yet.</EmptyState>
          ) : (
            <SortableList
              items={items}
              getId={(_, idx) => `dl-${idx}`}
              onReorder={(next) => onUpdate({ downloadItems: next })}
              noun="item"
              ariaLabel="Download items"
              getItemLabel={(it) => it.label}
              className="space-y-1.5"
              renderOverlay={(it) => rowOverlay(it.label)}
              renderItem={(item, { handleProps, isDragging, index: idx }) => (
                <div className="flex items-start gap-2 p-2 border border-slate-200 rounded-lg bg-white">
                  <DragHandle {...handleProps} label={`Reorder ${item.label || 'item'}`} isDragging={isDragging} className="mt-1.5" />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <input type="text" className={inputClass} value={item.label} onChange={(e) => updateItem(idx, { label: e.target.value })} placeholder="Label" aria-label="Label" />
                    <input type="url" className={inputClass} value={item.url ?? ''} onChange={(e) => updateItem(idx, { url: e.target.value })} placeholder="URL (or upload below)" aria-label="URL" />
                    <input type="text" className={inputClass} value={item.description ?? ''} onChange={(e) => updateItem(idx, { description: e.target.value })} placeholder="Description (optional)" aria-label="Description" />
                    <div className="flex gap-2">
                      <input type="text" className={inputClass} value={item.fileSize ?? ''} onChange={(e) => updateItem(idx, { fileSize: e.target.value })} placeholder="File size" aria-label="File size" />
                      <input type="text" className={inputClass} value={item.duration ?? ''} onChange={(e) => updateItem(idx, { duration: e.target.value })} placeholder="Duration" aria-label="Duration" />
                    </div>
                    <DownloadItemUploadButton idx={idx} onUploaded={updateItem} currentUrl={item.url} />
                  </div>
                  <div className="flex flex-col gap-0.5 shrink-0">
                    {targetSections && targetSections.length > 0 && onMoveItemToSection && (
                      <MoveItemToSectionDropdown
                        targetSections={targetSections}
                        onMove={(targetSectionId) => onMoveItemToSection(idx, targetSectionId)}
                      />
                    )}
                    <IconButton label={`Remove ${item.label || 'item'}`} icon={Trash2} tone="danger" onClick={() => setPendingRemove({ kind: 'item', idx })} />
                  </div>
                </div>
              )}
            />
          )}
        </div>
      )}

      {mode === 'grouped' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className={groupHeadingClass}>Groups</p>
            <Button size="xs" variant="primary" icon={Plus} onClick={addGroup}>Add group</Button>
          </div>
          {groups.length === 0 ? (
            <EmptyState icon={LayoutList}>No groups yet.</EmptyState>
          ) : (
            <SortableList
              items={groups}
              getId={(_, gIdx) => `dlg-${gIdx}`}
              onReorder={(next) => onUpdate({ downloadGroups: next })}
              noun="group"
              ariaLabel="Download groups"
              getItemLabel={(g) => g.title}
              className="space-y-2"
              renderOverlay={(g) => rowOverlay(g.title)}
              renderItem={(group, { handleProps, isDragging, index: gIdx }) => (
                <div className="border border-slate-200 rounded-lg bg-slate-50/60">
                  <div className="flex items-center gap-1.5 px-2 py-2 border-b border-slate-200">
                    <DragHandle {...handleProps} label={`Reorder group ${group.title || 'Untitled'}`} isDragging={isDragging} />
                    <input type="text" className={`${inputClass} flex-1`} value={group.title} onChange={(e) => updateGroup(gIdx, { title: e.target.value })} placeholder="Group title (e.g. 2024-2025)" aria-label="Group title" />
                    <IconButton label={`Remove group ${group.title || 'Untitled'}`} icon={Trash2} tone="danger" onClick={() => setPendingRemove({ kind: 'group', idx: gIdx })} />
                  </div>
                  <div className="px-2 py-2 space-y-2">
                    {group.items.length === 0 && <p className={cx(hintClass, 'px-1')}>No items in this group.</p>}
                    <SortableList
                      items={group.items}
                      getId={(_, iIdx) => `dlg-${gIdx}-i-${iIdx}`}
                      onReorder={(next) => updateGroup(gIdx, { items: next })}
                      noun="item"
                      ariaLabel={`Items in ${group.title || 'group'}`}
                      getItemLabel={(it) => it.label}
                      className="space-y-1.5"
                      renderOverlay={(it) => rowOverlay(it.label)}
                      renderItem={(item, { handleProps: itemHandle, isDragging: itemDragging, index: iIdx }) => (
                        <div className="border border-slate-200 rounded-lg p-2 bg-white space-y-1.5">
                          <div className="flex items-start gap-2">
                            <DragHandle {...itemHandle} label={`Reorder ${item.label || 'item'}`} isDragging={itemDragging} className="mt-1.5" />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <input type="text" className={inputClass} value={item.label} onChange={(e) => updateGroupItem(gIdx, iIdx, { label: e.target.value })} placeholder="Label (e.g. Jan 22, 2015)" aria-label="Label" />
                              <input type="url" className={inputClass} value={item.url ?? ''} onChange={(e) => updateGroupItem(gIdx, iIdx, { url: e.target.value })} placeholder="URL (or leave empty for multi-link)" aria-label="URL" />
                              <DownloadItemUploadButton idx={iIdx} onUploaded={(i, updates) => updateGroupItem(gIdx, i, updates)} currentUrl={item.url} />
                              {item.description !== undefined && (
                                <input type="text" className={inputClass} value={item.description} onChange={(e) => updateGroupItem(gIdx, iIdx, { description: e.target.value })} placeholder="Description" aria-label="Description" />
                              )}
                            </div>
                            <IconButton label={`Remove ${item.label || 'item'}`} icon={Trash2} tone="danger" onClick={() => setPendingRemove({ kind: 'groupItem', gIdx, iIdx })} />
                          </div>
                          <div className="pl-8 space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Links</span>
                              <Button size="xs" variant="ghost" icon={Plus} onClick={() => addItemLink(gIdx, iIdx)}>Add link</Button>
                            </div>
                            {(item.links ?? []).map((link, lIdx) => (
                              <div key={lIdx} className="flex items-center gap-1">
                                <input type="text" className={inputClass.replace('w-full', 'w-24 shrink-0')} value={link.label} onChange={(e) => updateItemLink(gIdx, iIdx, lIdx, { label: e.target.value })} placeholder="Label" aria-label="Link label" />
                                <input type="url" className={`${inputClass} flex-1`} value={link.url} onChange={(e) => updateItemLink(gIdx, iIdx, lIdx, { url: e.target.value })} placeholder="URL" aria-label="Link URL" />
                                <IconButton label="Remove link" icon={X} tone="danger" onClick={() => removeItemLink(gIdx, iIdx, lIdx)} />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    />
                    <Button size="xs" icon={Plus} onClick={() => addGroupItem(gIdx)}>Add item</Button>
                  </div>
                </div>
              )}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ImageUploadField({
  value,
  onChange,
  label,
  compact,
  hideRemoveButton,
  onBeforeReplace,
  onBeforeRemove,
}: {
  value: string | undefined;
  onChange: (url: string | undefined) => void;
  label?: string;
  compact?: boolean;
  hideRemoveButton?: boolean;
  onBeforeReplace?: (url: string) => Promise<void>;
  onBeforeRemove?: (url: string) => Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = async (file: File) => {
    setError(null);
    setUploading(true);
    try {
      const result = await uploadToR2(file, 'images');
      if (result.error) {
        setError(result.error);
      } else if (result.url) {
        // Only remove the old image once the new one is safely stored.
        if (value && onBeforeReplace) {
          try { await onBeforeReplace(value); } catch { /* best-effort */ }
        }
        onChange(result.url);
      }
    } catch {
      setError('Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveClick = () => {
    if (!value) return;
    if (onBeforeRemove) {
      setConfirmingRemove(true);
      return;
    }
    onChange(undefined);
  };

  const confirmRemove = async () => {
    if (!value) { setConfirmingRemove(false); return; }
    setRemoving(true);
    try {
      if (onBeforeRemove) await onBeforeRemove(value);
      onChange(undefined);
    } finally {
      setRemoving(false);
      setConfirmingRemove(false);
    }
  };

  const isImageFile = (f: File | undefined) => !!f && /^image\/(jpeg|png|gif|webp)$/.test(f.type);

  return (
    <div
      onDragOver={(e) => {
        if (uploading || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (isImageFile(f)) handleFile(f!);
        else if (f) setError('Please drop a JPG, PNG, GIF or WebP image.');
      }}
      className={cx('rounded-lg transition-shadow', dragOver && 'ring-2 ring-red-600/40 ring-offset-2')}
    >
      {confirmingRemove && (
        <ConfirmDialog
          title="Delete this image?"
          description="It will be permanently removed from storage. This can't be undone."
          confirmLabel="Delete image"
          busy={removing}
          busyLabel="Deleting…"
          onConfirm={confirmRemove}
          onCancel={() => setConfirmingRemove(false)}
        />
      )}
      {!compact && <span className={labelClass}>{label ?? 'Image'}</span>}
      {value && (
        <div className={`relative ${compact ? 'mb-1' : 'mb-2'} rounded-lg overflow-hidden border border-slate-200 bg-slate-50`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="" className={`w-full ${compact ? 'h-16' : 'h-24'} object-cover`} />
          {!hideRemoveButton && (
            <IconButton
              label="Remove image"
              icon={Trash2}
              tone="danger"
              onClick={handleRemoveClick}
              className="absolute top-1 right-1 bg-white/90 shadow-sm"
            />
          )}
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = '';
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size={compact ? 'xs' : 'sm'} icon={Upload} loading={uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? 'Uploading…' : value ? 'Replace' : 'Upload'}
        </Button>
        {!compact && !uploading && <span className={hintClass}>or drop an image here</span>}
      </div>
      {error && <p role="alert" className="text-[11px] text-red-700 mt-1">{error}</p>}
    </div>
  );
}

interface SectionEditorProps {
  sections: PageSection[];
  onChange: (sections: PageSection[]) => void;
  currentPageId?: string;
  allPages?: PageConfig[];
  onMoveSection?: (sectionId: string, targetPageId: string) => void;
  onMoveSectionToNewPage?: (sectionId: string) => void;
}

export function SectionEditor({ sections, onChange, currentPageId, allPages, onMoveSection, onMoveSectionToNewPage }: SectionEditorProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);

  const updateSection = (id: string, updates: Partial<PageSection>) => {
    onChange(
      sections.map((s) => (s.id === id ? { ...s, ...updates } : s)),
    );
  };

  const moveItemBetweenSections = (
    fromSectionId: string,
    toSectionId: string,
    itemKey: string,
    itemIdentifier: string | number,
  ) => {
    const fromSection = sections.find(s => s.id === fromSectionId);
    const toSection = sections.find(s => s.id === toSectionId);
    if (!fromSection || !toSection) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fromItems: any[] = (fromSection as any)[itemKey] ?? [];
    const itemIndex = typeof itemIdentifier === 'number'
      ? itemIdentifier
      : fromItems.findIndex((it: { id?: string }) => it.id === itemIdentifier);
    if (itemIndex < 0 || itemIndex >= fromItems.length) return;

    const item = fromItems[itemIndex];
    const newFromItems = [...fromItems.slice(0, itemIndex), ...fromItems.slice(itemIndex + 1)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const toItems: any[] = (toSection as any)[itemKey] ?? [];

    onChange(sections.map(s => {
      if (s.id === fromSectionId) return { ...s, [itemKey]: newFromItems };
      if (s.id === toSectionId) return { ...s, [itemKey]: [...toItems, item] };
      return s;
    }));
  };

  const addSection = (type: PageSectionType) => {
    const id = Math.random().toString(36).substring(2, 11);
    const label = SECTION_TYPE_LABELS[type] ?? type;
    const defaultHeight = DEFAULT_HEIGHTS[type];
    const galleryDefaults = type === 'gallery' ? {
      galleryEvents: [],
      galleryColumns: 3 as const,
      galleryCardSize: 'md' as const,
      galleryThumbnailAspect: 'landscape' as const,
      galleryShowDescription: true,
    } : {};
    const performancesDefaults = type === 'performances' ? {
      performanceItems: [] as PerformanceItem[],
    } : {};
    const downloadsDefaults = type === 'downloads' ? {
      downloadItems: [] as DownloadItem[],
      downloadGroups: [] as DownloadGroup[],
    } : {};
    const audioPlaylistDefaults = type === 'audio-playlist' ? { audioItems: [] as GalleryMediaItem[] } : {};
    const videoGalleryDefaults = type === 'video-gallery' ? {
      videoItems: [] as GalleryMediaItem[],
      galleryEvents: [] as GalleryEvent[],
      galleryColumns: 3 as const,
      galleryCardSize: 'md' as const,
      galleryThumbnailAspect: 'landscape' as const,
      galleryShowDescription: true,
    } : {};
    const newSection: PageSection = {
      id,
      type,
      title: label,
      content: '',
      ...(defaultHeight != null && { minHeight: defaultHeight }),
      ...galleryDefaults,
      ...performancesDefaults,
      ...downloadsDefaults,
      ...audioPlaylistDefaults,
      ...videoGalleryDefaults,
    };
    onChange([...sections, newSection]);
    setExpandedId(id);
  };

  const removeSection = (id: string) => {
    const next = sections.filter((s) => s.id !== id);
    if (expandedId === id) {
      setExpandedId(null);
    }
    onChange(next);
  };

  const otherPages = (allPages && currentPageId)
    ? allPages.filter(p => p.id !== currentPageId).map(p => ({ id: p.id, title: p.title }))
    : undefined;

  const inputClass = sharedInputClass;

  const pendingSection = sections.find((s) => s.id === pendingRemoveId);

  const addMenuItems: MenuItem[] = SECTION_TYPE_OPTIONS.map(({ value, label }) => ({
    key: value,
    label,
    onSelect: () => addSection(value),
  }));

  return (
    <div className="space-y-2">
      {pendingSection && (
        <ConfirmDialog
          title={`Remove the “${pendingSection.title || 'Untitled'}” section?`}
          description={`Its content will be removed from this page. ${REVERT_HINT}`}
          confirmLabel="Remove section"
          onConfirm={() => { removeSection(pendingSection.id); setPendingRemoveId(null); }}
          onCancel={() => setPendingRemoveId(null)}
        />
      )}
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-1.5">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-widest">
            Page sections
          </h3>
          <SectionHelpTooltip />
        </div>
        <Menu
          heading="Add a section"
          items={addMenuItems}
          renderTrigger={(props) => (
            <Button {...props} variant="primary" size="sm" icon={Plus}>
              Add section
            </Button>
          )}
        />
      </div>
      <p className={cx(hintClass, 'mb-3')}>
        Changes show in the preview right away. Click a section to open its settings; drag the grip to reorder.
      </p>
      {sections.length === 0 ? (
        <EmptyState
          icon={LayoutList}
          action={
            <Menu
              heading="Add a section"
              align="left"
              items={addMenuItems}
              renderTrigger={(props) => (
                <Button {...props} size="xs" icon={Plus}>Add your first section</Button>
              )}
            />
          }
        >
          This page has no sections yet.
        </EmptyState>
      ) : (
        <SortableList
          items={sections}
          getId={(s) => s.id}
          onReorder={onChange}
          noun="section"
          ariaLabel="Page sections list"
          getItemLabel={(s) => `${s.title || 'Untitled'} section`}
          className="space-y-2"
          onDragStart={(s) => { if (expandedId === s.id) setExpandedId(null); }}
          renderOverlay={(s) => (
            <div className="flex items-center gap-1.5 px-1.5 py-2 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500 px-1"><GripVertical size={16} /></span>
              <span className="text-sm font-medium text-slate-800 truncate flex-1">{s.title || 'Untitled'}</span>
              <TypePill>{SECTION_TYPE_LABELS[s.type] ?? s.type}</TypePill>
            </div>
          )}
          renderItem={(section, { handleProps, isDragging }) => (
            <SortableSectionItem
              section={section}
              handle={
                <DragHandle
                  {...handleProps}
                  label={`Drag ${section.title || 'Untitled'} section to reorder`}
                  isDragging={isDragging}
                />
              }
              isExpanded={expandedId === section.id && !isDragging}
              onToggleExpand={() =>
                setExpandedId((current) => (current === section.id ? null : section.id))
              }
              onUpdate={(updates) => updateSection(section.id, updates)}
              onRemove={() => setPendingRemoveId(section.id)}
              inputClass={inputClass}
              otherPages={otherPages}
              onMoveToPage={onMoveSection}
              onMoveToNewPage={onMoveSectionToNewPage}
              allSections={sections}
              onMoveSectionItem={moveItemBetweenSections}
            />
          )}
        />
      )}
    </div>
  );
}
