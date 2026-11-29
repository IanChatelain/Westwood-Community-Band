'use client';

import React, { useState } from 'react';
import { PageConfig } from '@/types';
import { Plus, Trash2, Archive, FilePlus2 } from 'lucide-react';
import { Button, IconButton, Modal, ConfirmDialog, inputClass, labelClass, hintClass, cx, focusRing } from '@/components/cms/ui';

interface PageNavBarProps {
  pages: PageConfig[];
  currentPageId?: string;
  onAddPage: (title: string, slug: string, addToNav: boolean) => PageConfig;
  onRemovePage: (pageId: string) => void;
  onSetAdminTab: (tab: string) => void;
  onArchivePage?: (pageId: string) => void;
}

export default function PageNavBar({
  pages,
  currentPageId,
  onAddPage,
  onRemovePage,
  onSetAdminTab,
  onArchivePage,
}: PageNavBarProps) {
  const activePages = pages.filter((p) => p.isArchived !== true);
  const [showAddPage, setShowAddPage] = useState(false);
  const [newPageTitle, setNewPageTitle] = useState('');
  const [addToNav, setAddToNav] = useState(true);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [archiveConfirmId, setArchiveConfirmId] = useState<string | null>(null);

  function slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/['']/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  const handleAddPage = () => {
    const title = newPageTitle.trim() || 'New Page';
    let baseSlug = slugify(title) || 'page';
    let slug = `/${baseSlug}`;
    let suffix = 1;
    while (pages.some((p) => p.slug === slug)) {
      slug = `/${baseSlug}-${suffix}`;
      suffix++;
    }
    const newPage = onAddPage(title, slug, addToNav);
    setShowAddPage(false);
    setNewPageTitle('');
    setAddToNav(true);
    onSetAdminTab(`edit-page-${newPage.id}`);
  };

  const deletePage = activePages.find((p) => p.id === deleteConfirmId);
  const archivePage = activePages.find((p) => p.id === archiveConfirmId);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="primary"
        size="md"
        icon={Plus}
        onClick={() => {
          setNewPageTitle('');
          setShowAddPage(true);
        }}
      >
        Add page
      </Button>
      <div className="flex flex-nowrap sm:flex-wrap gap-1.5 p-1 bg-slate-200/70 rounded-xl max-w-full overflow-x-auto sm:w-fit" role="tablist" aria-label="Pages">
        {activePages.map((p) => {
          const active = currentPageId === p.id;
          return (
            <div
              key={p.id}
              className={cx(
                'group flex flex-shrink-0 items-center rounded-lg overflow-hidden transition-all',
                active ? 'bg-white shadow-sm ring-1 ring-red-700/30' : 'bg-white/70 hover:bg-white ring-1 ring-slate-900/5',
              )}
            >
              <button
                role="tab"
                aria-selected={active}
                onClick={() => onSetAdminTab(`edit-page-${p.id}`)}
                className={cx(
                  'pl-3 pr-2 py-2 text-sm font-semibold whitespace-nowrap transition-colors',
                  active ? 'text-red-800' : 'text-slate-700 hover:text-slate-900',
                  focusRing,
                )}
              >
                {active && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-700 mr-2 align-middle" aria-hidden />}
                {p.title}
              </button>
              {onArchivePage && (
                <IconButton
                  label={`Archive ${p.title}`}
                  icon={Archive}
                  onClick={() => setArchiveConfirmId(p.id)}
                  disabled={p.slug === '/'}
                  className="hover:text-amber-700 hover:bg-amber-50"
                />
              )}
              <IconButton
                label={`Delete ${p.title}`}
                icon={Trash2}
                tone="danger"
                onClick={() => setDeleteConfirmId(p.id)}
                disabled={activePages.length <= 1 || p.slug === '/'}
                className="mr-0.5"
              />
            </div>
          );
        })}
      </div>

      {showAddPage && (
        <Modal
          title="Add new page"
          icon={FilePlus2}
          size="md"
          onClose={() => setShowAddPage(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowAddPage(false)}>Cancel</Button>
              <Button variant="primary" type="submit" form="add-page-form" icon={Plus}>Add page</Button>
            </>
          }
        >
          <form
            id="add-page-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleAddPage();
            }}
          >
            <div>
              <label htmlFor="new-page-title" className={labelClass}>Page title</label>
              <input
                id="new-page-title"
                data-autofocus
                className={inputClass}
                value={newPageTitle}
                onChange={(e) => setNewPageTitle(e.target.value)}
                placeholder="e.g. About Us"
              />
              <p className={cx(hintClass, 'mt-1')}>
                URL will be /{newPageTitle.trim() ? slugify(newPageTitle.trim()) || '…' : '…'}
              </p>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={addToNav}
                onChange={(e) => setAddToNav(e.target.checked)}
                className="rounded border-slate-300 text-red-700 focus:ring-red-600"
              />
              <span className="text-sm text-slate-700">Show in navigation</span>
            </label>
          </form>
        </Modal>
      )}

      {deleteConfirmId && (
        <ConfirmDialog
          title={`Delete “${deletePage?.title ?? 'this page'}”?`}
          description="This will remove the page and its content, and remove it from the menu."
          confirmLabel="Delete page"
          onConfirm={() => {
            onRemovePage(deleteConfirmId);
            setDeleteConfirmId(null);
            onSetAdminTab('pages');
          }}
          onCancel={() => setDeleteConfirmId(null)}
        />
      )}

      {archiveConfirmId && onArchivePage && (
        <ConfirmDialog
          tone="primary"
          title={`Archive “${archivePage?.title ?? 'this page'}”?`}
          description="This page will be removed from navigation and hidden from the public site. You can restore it later from the Archive tab."
          confirmLabel="Archive page"
          onConfirm={() => {
            onArchivePage(archiveConfirmId);
            setArchiveConfirmId(null);
            onSetAdminTab('pages');
          }}
          onCancel={() => setArchiveConfirmId(null)}
        />
      )}
    </div>
  );
}
