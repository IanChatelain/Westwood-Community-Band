'use client';

import React from 'react';
import { PageConfig, SidebarBlock, ContainerMaxWidth } from '@/types';
import { useAppContext } from '@/context/AppContext';
import { Save, Layout as LayoutIcon, Undo2, X, History, RotateCcw, PanelRight } from 'lucide-react';
import { SectionEditor } from '@/components/cms/SectionEditor';
import PageContent from '@/components/ui/PageContent';
import { getPageRevisions, saveSettings, type PageRevisionSummary } from '@/lib/cms';
import GlobalSidebarEditor from '@/components/cms/admin/GlobalSidebarEditor';
import { DEFAULT_SIDEBAR_BLOCKS } from '@/constants';
import { loadPageDraft, savePageDraft, clearPageDraft } from '@/lib/pageDrafts';

interface PageEditorProps {
  page: PageConfig;
  onSave: (updatedPage: PageConfig) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterSave?: (saveFn: (() => Promise<void>) | null) => void;
}

function pageConfigEqual(a: PageConfig, b: PageConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const PageEditor: React.FC<PageEditorProps> = ({ page, onSave, onDirtyChange, onRegisterSave }) => {
  const { revertPage, state, setState, moveSectionToPage, addPage, setAdminTab, restorePageRevision, can } = useAppContext();
  const lastSavedRef = React.useRef<PageConfig>(page);
  const [editedPage, setEditedPage] = React.useState<PageConfig>(() => {
    return { ...page, blocks: undefined };
  });
  const [showSavedFeedback, setShowSavedFeedback] = React.useState(false);
  // Below the lg breakpoint there's no room for both panes; show one at a time.
  const [mobilePane, setMobilePane] = React.useState<'sections' | 'preview'>('sections');
  const [saveError, setSaveError] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [moveToNewPageSectionId, setMoveToNewPageSectionId] = React.useState<string | null>(null);
  const [newPageTitle, setNewPageTitle] = React.useState('');
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [revisions, setRevisions] = React.useState<PageRevisionSummary[]>([]);
  const [loadingHistory, setLoadingHistory] = React.useState(false);
  const [restoringId, setRestoringId] = React.useState<string | null>(null);
  const [lastRestoredRevisionId, setLastRestoredRevisionId] = React.useState<string | null>(null);
  const [restoredDraft, setRestoredDraft] = React.useState<{ savedAt: number; staleBase: boolean } | null>(null);

  const [sidebarEditorOpen, setSidebarEditorOpen] = React.useState(false);
  const [sidebarDraft, setSidebarDraft] = React.useState<SidebarBlock[]>([]);
  const [savingSidebar, setSavingSidebar] = React.useState(false);
  const [sidebarSaveError, setSidebarSaveError] = React.useState<string | null>(null);
  const [sidebarSavedFeedback, setSidebarSavedFeedback] = React.useState(false);

  const openSidebarEditor = () => {
    const current = state.settings.globalSidebarBlocks !== undefined
      ? state.settings.globalSidebarBlocks
      : [...DEFAULT_SIDEBAR_BLOCKS];
    setSidebarDraft(current);
    setSidebarSaveError(null);
    setSidebarEditorOpen(true);
  };

  const handleSaveSidebar = async () => {
    setSavingSidebar(true);
    setSidebarSaveError(null);
    const updatedSettings = { ...state.settings, globalSidebarBlocks: sidebarDraft };
    setState(prev => ({ ...prev, settings: updatedSettings }));
    const ok = await saveSettings(updatedSettings);
    setSavingSidebar(false);
    if (ok) {
      setSidebarEditorOpen(false);
      setSidebarSavedFeedback(true);
      window.setTimeout(() => setSidebarSavedFeedback(false), 3000);
    } else {
      setSidebarSaveError('Failed to save sidebar changes. Please try again.');
    }
  };

  function slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/['']/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  const handleMoveToNewPage = async () => {
    if (!moveToNewPageSectionId) return;
    const title = newPageTitle.trim() || 'New Page';
    let baseSlug = slugify(title) || 'page';
    let slug = `/${baseSlug}`;
    let suffix = 1;
    while (state.pages.some(p => p.slug === slug)) {
      slug = `/${baseSlug}-${suffix}`;
      suffix++;
    }
    const newPage = addPage(title, slug, true);
    const ok = await moveSectionToPage(moveToNewPageSectionId, page.id, newPage.id);
    if (ok) {
      setEditedPage(prev => ({
        ...prev,
        sections: prev.sections.filter(s => s.id !== moveToNewPageSectionId),
      }));
    }
    setMoveToNewPageSectionId(null);
    setNewPageTitle('');
    setAdminTab(`edit-page-${newPage.id}`);
  };

  React.useEffect(() => {
    const p = { ...page, blocks: undefined };
    lastSavedRef.current = p;
    // Bring back any unsaved draft left from a previous visit (tab closed, refresh, crash).
    const draft = loadPageDraft(page.id);
    const baseJson = JSON.stringify(p);
    if (draft && JSON.stringify({ ...draft.page, blocks: undefined }) !== baseJson) {
      setEditedPage({ ...draft.page, blocks: undefined });
      setRestoredDraft({ savedAt: draft.savedAt, staleBase: draft.base !== baseJson });
    } else {
      if (draft) clearPageDraft(page.id);
      setEditedPage(p);
      setRestoredDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  const handleRevert = () => {
    const saved = lastSavedRef.current;
    setEditedPage(saved);
    revertPage(page.id, saved);
    clearPageDraft(page.id);
    setRestoredDraft(null);
  };

  const hasUnsavedChanges = !pageConfigEqual(editedPage, lastSavedRef.current);

  React.useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);

  // Auto-save the in-progress edit as a local draft (not published) so it survives leaving the page.
  const latestRef = React.useRef({ editedPage, pageId: page.id, dirty: hasUnsavedChanges });
  latestRef.current = { editedPage, pageId: page.id, dirty: hasUnsavedChanges };

  const flushDraft = React.useCallback(() => {
    const { editedPage: ep, pageId, dirty } = latestRef.current;
    // Guard against writing one page's edits under another page's id while switching pages.
    if (!dirty || ep.id !== pageId) return;
    savePageDraft(pageId, ep, JSON.stringify(lastSavedRef.current));
  }, []);

  React.useEffect(() => {
    if (!hasUnsavedChanges || editedPage.id !== page.id) return;
    const t = window.setTimeout(flushDraft, 400);
    return () => window.clearTimeout(t);
  }, [editedPage, hasUnsavedChanges, page.id, flushDraft]);

  React.useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flushDraft(); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushDraft();
      if (latestRef.current.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('pagehide', flushDraft);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      flushDraft();
      window.removeEventListener('pagehide', flushDraft);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flushDraft]);

  const handleSave = React.useCallback(async () => {
    setSaving(true);
    const toSave: PageConfig = { ...editedPage, blocks: undefined };
    const ok = await onSave(toSave);
    setSaving(false);
    if (ok) {
      lastSavedRef.current = toSave;
      clearPageDraft(toSave.id);
      setRestoredDraft(null);
      setShowSavedFeedback(true);
      setSaveError(false);
    } else {
      setSaveError(true);
    }
    window.setTimeout(() => {
      setShowSavedFeedback(false);
      setSaveError(false);
    }, 3000);
  }, [editedPage, onSave]);

  React.useEffect(() => {
    onRegisterSave?.(handleSave);
    return () => onRegisterSave?.(null);
  }, [handleSave, onRegisterSave]);

  const setSections = (sections: typeof editedPage.sections) => {
    setEditedPage((prev) => ({ ...prev, sections: sections ?? [] }));
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setLoadingHistory(true);
    const list = await getPageRevisions(page.id);
    setRevisions(list);
    setLoadingHistory(false);
  };

  const handleRestore = async (revisionId: string) => {
    setRestoringId(revisionId);
    const restored = await restorePageRevision(revisionId);
    setRestoringId(null);
    if (restored) {
      const p = { ...restored, blocks: undefined };
      setEditedPage(p);
      lastSavedRef.current = p;
      clearPageDraft(page.id);
      setRestoredDraft(null);
      setLastRestoredRevisionId(revisionId);
      setShowSavedFeedback(true);
      window.setTimeout(() => setShowSavedFeedback(false), 3000);
      const list = await getPageRevisions(page.id);
      setRevisions(list);
    }
  };

  return (
    <div className="flex flex-col lg:h-[calc(100vh-10rem)] lg:min-h-[500px] animate-in fade-in duration-300">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 px-3 sm:px-4 bg-white rounded-xl shadow-sm ring-1 ring-slate-900/5 mb-4">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold text-slate-500 uppercase">Layout</span>
          {(['full', 'sidebar-left', 'sidebar-right'] as const).map((layout) => (
            <button
              key={layout}
              onClick={() => setEditedPage((prev) => ({ ...prev, layout }))}
              className={`p-2 border rounded-lg flex items-center gap-1 transition-all text-xs font-medium ${
                editedPage.layout === layout
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-slate-300 hover:border-red-400 text-slate-700'
              }`}
            >
              <LayoutIcon size={14} />
              {layout.replace('-', ' ')}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[10px] font-bold text-slate-500 uppercase">Width</span>
          {([
            ['narrow', '5xl'],
            ['medium', '6xl'],
            ['default', '7xl'],
            ['wide', 'Wide'],
            ['full', 'Full'],
          ] as [ContainerMaxWidth, string][]).map(([value, label]) => (
            <button
              key={value}
              onClick={() => setEditedPage((prev) => ({ ...prev, containerMaxWidth: value }))}
              className={`px-2 py-1 border rounded-md text-[10px] font-medium transition-all ${
                (editedPage.containerMaxWidth ?? 'default') === value
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-slate-300 hover:border-red-400 text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {editedPage.layout !== 'full' && (
            <>
              <span className="text-[10px] font-bold text-slate-500 uppercase">Sidebar width</span>
              <input
                type="range"
                min="15"
                max="40"
                value={editedPage.sidebarWidth}
                onChange={(e) => setEditedPage((prev) => ({ ...prev, sidebarWidth: parseInt(e.target.value) }))}
                className="w-20 h-1.5 bg-slate-200 rounded accent-red-600"
              />
              <span className="text-xs text-slate-600 w-6">{editedPage.sidebarWidth}%</span>
            </>
          )}
          {can('manage_settings') ? (
            <button
              type="button"
              onClick={openSidebarEditor}
              className="px-3 py-1.5 rounded-lg font-semibold text-xs border-2 border-red-600 text-red-600 hover:bg-red-600 hover:text-white transition-colors flex items-center gap-1.5"
            >
              <PanelRight size={14} />
              Edit sidebar
            </button>
          ) : (
            <span className="text-[10px] text-slate-400">Sidebar content is managed globally by an admin.</span>
          )}
          {sidebarSavedFeedback && (
            <span className="text-[10px] font-medium text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">Sidebar saved</span>
          )}
        </div>

        <div className="flex-1" />
        <div className="flex items-center gap-2">
          {hasUnsavedChanges && (
            <span
              className="text-[10px] font-medium text-amber-700 bg-amber-100 px-2 py-0.5 rounded"
              title="Your edits are kept as a draft on this device. Click Save to publish."
            >
              Draft saved · not published
            </span>
          )}
          {showSavedFeedback && (
            <span className="text-[10px] font-medium text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">Saved</span>
          )}
          {saveError && (
            <span className="text-[10px] font-medium text-red-700 bg-red-100 px-2 py-0.5 rounded">Save failed</span>
          )}
          <button
            type="button"
            onClick={openHistory}
            className="px-3 py-2 rounded-lg font-medium text-sm border border-slate-300 text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
            title="View page history"
          >
            <History size={16} />
            History
          </button>
          {hasUnsavedChanges && (
            <button
              type="button"
              onClick={handleRevert}
              className="px-3 py-2 rounded-lg font-medium text-sm border border-slate-300 text-slate-700 hover:bg-slate-100 flex items-center gap-1.5"
              title="Discard unsaved changes"
            >
              <Undo2 size={16} />
              Revert
            </button>
          )}
          <button
            onClick={handleSave}
            disabled={!hasUnsavedChanges || saving}
            className="px-4 py-2 rounded-lg font-bold text-sm bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white flex items-center gap-1.5"
          >
            <Save size={16} />
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {restoredDraft && hasUnsavedChanges && (
        <div className="flex flex-wrap items-start gap-3 mb-4 px-4 py-3 rounded-xl bg-amber-50 ring-1 ring-amber-200 text-sm text-amber-900">
          <div className="flex-1 min-w-[200px]">
            <p>
              Restored your unsaved draft from{' '}
              <strong>{new Date(restoredDraft.savedAt).toLocaleString()}</strong>. It isn&apos;t published until you click <strong>Save</strong>.
            </p>
            {restoredDraft.staleBase && (
              <p className="mt-1 text-amber-800">
                Note: this page has been published since this draft was made. Saving will replace those changes.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRevert}
              className="px-3 py-1.5 rounded-lg font-medium text-xs border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
            >
              Discard draft
            </button>
            <button
              type="button"
              onClick={() => setRestoredDraft(null)}
              className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-100"
              aria-label="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Phone/tablet: switch between the section editor and the preview */}
      <div className="lg:hidden flex p-1 mb-3 bg-slate-200 rounded-xl" role="tablist" aria-label="Editor view">
        {([['sections', 'Edit sections'], ['preview', 'Preview']] as const).map(([pane, label]) => (
          <button
            key={pane}
            type="button"
            role="tab"
            aria-selected={mobilePane === pane}
            onClick={() => setMobilePane(pane)}
            className={`flex-1 py-2 text-sm font-bold rounded-lg transition-colors ${
              mobilePane === pane ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Editor: live preview + section panel */}
      <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-0">
        <div className={`${mobilePane === 'preview' ? 'flex' : 'hidden'} lg:flex flex-1 min-w-0 flex-col`}>
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-600 uppercase tracking-widest">
              Live preview
            </h2>
            <p className="text-[11px] text-slate-600">
              What you see here is exactly how the page will appear to visitors.
            </p>
          </div>
          <div className="lg:flex-1 lg:overflow-auto rounded-xl border-2 border-slate-200 bg-slate-50 p-2 sm:p-4">
            <PageContent page={editedPage} globalSidebarBlocks={state.settings.globalSidebarBlocks} />
          </div>
        </div>
        <div className={`${mobilePane === 'sections' ? 'block' : 'hidden'} lg:block w-full lg:w-96 lg:min-w-80 shrink-0 lg:overflow-auto bg-white rounded-xl border border-slate-200 p-3 sm:p-4`}>
          <SectionEditor
            sections={editedPage.sections}
            onChange={setSections}
            currentPageId={page.id}
            allPages={state.pages}
            onMoveSection={async (sectionId, targetPageId) => {
              const ok = await moveSectionToPage(sectionId, page.id, targetPageId);
              if (ok) {
                setEditedPage(prev => ({
                  ...prev,
                  sections: prev.sections.filter(s => s.id !== sectionId),
                }));
              }
            }}
            onMoveSectionToNewPage={(sectionId) => {
              setMoveToNewPageSectionId(sectionId);
              setNewPageTitle('');
            }}
          />
        </div>
      </div>

      {historyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30" onClick={() => setHistoryOpen(false)}>
          <div className="bg-white rounded-xl shadow-xl ring-1 ring-slate-900/5 p-6 w-full max-w-lg max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4">
              <div className="flex justify-between items-center">
                <h4 className="font-bold text-slate-900 flex items-center gap-2">
                  <History size={18} />
                  Page history
                </h4>
                <button onClick={() => setHistoryOpen(false)} className="p-1 text-slate-500 hover:text-slate-700" aria-label="Close">
                  <X size={20} />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Showing the last 15 saves for this page. Older versions are automatically cleaned up.
              </p>
            </div>
            {loadingHistory ? (
              <div className="flex-1 flex items-center justify-center py-12">
                <div className="w-6 h-6 border-2 border-slate-300 border-t-red-600 rounded-full animate-spin" />
              </div>
            ) : revisions.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">No previous versions saved yet. History is created each time you save.</p>
            ) : (
              <div className="flex-1 overflow-y-auto -mx-2 px-2 space-y-1">
                {(() => {
                  const now = new Date();
                  return revisions.map((rev) => {
                    const date = new Date(rev.createdAt.endsWith('Z') ? rev.createdAt : rev.createdAt + 'Z');
                    const isRestoring = restoringId === rev.id;
                    const isRestoredTarget = rev.id === lastRestoredRevisionId;
                    const minutesAgo = Math.round((now.getTime() - date.getTime()) / 60000);
                    let relative: string | null = null;
                    if (!Number.isNaN(minutesAgo)) {
                      if (minutesAgo < 1) relative = 'just now';
                      else if (minutesAgo < 60) relative = `${minutesAgo} minute${minutesAgo === 1 ? '' : 's'} ago`;
                      else {
                        const hours = Math.round(minutesAgo / 60);
                        if (hours < 24) relative = `${hours} hour${hours === 1 ? '' : 's'} ago`;
                        else {
                          const days = Math.round(hours / 24);
                          relative = `${days} day${days === 1 ? '' : 's'} ago`;
                        }
                      }
                    }
                    return (
                      <div
                        key={rev.id}
                        className={`flex items-center justify-between gap-3 p-3 rounded-lg border transition-colors ${
                          rev.isCurrent
                            ? 'bg-emerald-50 border-emerald-200'
                            : isRestoredTarget
                              ? 'bg-blue-50 border-blue-200'
                              : 'hover:bg-slate-50 border-transparent hover:border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 flex items-center gap-2">
                            {date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                            <span className="text-slate-500 font-normal">
                              {date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {rev.isCurrent && (
                              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">Current</span>
                            )}
                            {isRestoredTarget && !rev.isCurrent && (
                              <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">Restored to this version</span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {rev.label ?? (relative ? `Saved ${relative}` : '')}
                          </p>
                        </div>
                        <button
                          onClick={() => handleRestore(rev.id)}
                          disabled={rev.isCurrent || isRestoring || restoringId !== null}
                          className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 text-slate-700 hover:border-red-400 hover:text-red-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 transition-colors"
                        >
                          <RotateCcw size={13} className={isRestoring ? 'animate-spin' : ''} />
                          {isRestoring ? 'Restoring...' : rev.isCurrent ? 'Current' : 'Restore'}
                        </button>
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {moveToNewPageSectionId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30" onClick={() => setMoveToNewPageSectionId(null)}>
          <div className="bg-white rounded-xl shadow-xl ring-1 ring-slate-900/5 p-6 w-full max-w-md space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center">
              <h4 className="font-bold text-slate-900">Move section to new page</h4>
              <button onClick={() => setMoveToNewPageSectionId(null)} className="p-1 text-slate-500 hover:text-slate-700" aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">Page title</label>
              <input
                className="w-full p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none text-slate-900"
                value={newPageTitle}
                onChange={(e) => setNewPageTitle(e.target.value)}
                placeholder="e.g. About Us"
                autoFocus
              />
            </div>
            <p className="text-xs text-slate-500">
              URL will be /{newPageTitle.trim() ? (slugify(newPageTitle.trim()) || '\u2026') : '\u2026'}
            </p>
            <div className="flex gap-2 pt-1">
              <button
                onClick={handleMoveToNewPage}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg"
              >
                Create page &amp; move section
              </button>
              <button onClick={() => setMoveToNewPageSectionId(null)} className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-bold">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {sidebarEditorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30" onClick={() => setSidebarEditorOpen(false)}>
          <div className="bg-white rounded-xl shadow-xl ring-1 ring-slate-900/5 w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-6 pb-4 border-b border-slate-200">
              <div className="flex justify-between items-center">
                <h4 className="font-bold text-slate-900 flex items-center gap-2">
                  <PanelRight size={18} />
                  Edit global sidebar
                </h4>
                <button onClick={() => setSidebarEditorOpen(false)} className="p-1 text-slate-500 hover:text-slate-700" aria-label="Close">
                  <X size={20} />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                These blocks appear on every page that uses a sidebar layout. Changes are saved immediately to the site.
              </p>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <GlobalSidebarEditor blocks={sidebarDraft} onChange={setSidebarDraft} />
            </div>
            <div className="p-6 pt-4 border-t border-slate-200 flex items-center gap-3">
              {sidebarSaveError && (
                <span className="text-xs font-medium text-red-700 bg-red-100 px-2 py-1 rounded flex-1">{sidebarSaveError}</span>
              )}
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => setSidebarEditorOpen(false)}
                className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-bold text-sm hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSidebar}
                disabled={savingSidebar}
                className="px-5 py-2 rounded-lg font-bold text-sm bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white flex items-center gap-1.5"
              >
                <Save size={16} />
                {savingSidebar ? 'Saving...' : 'Save sidebar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PageEditor;
