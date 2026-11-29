'use client';

import React, { useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAppContext } from '@/context/AppContext';
import AdminSidebar from '@/components/cms/AdminSidebar';
import PageEditor from '@/components/cms/PageEditor';
import DashboardOverview from '@/components/cms/admin/DashboardOverview';
import PageListTab from '@/components/cms/admin/PageListTab';
import PageNavBar from '@/components/cms/admin/PageNavBar';
import ArchiveTab from '@/components/cms/admin/ArchiveTab';
import SettingsTab from '@/components/cms/admin/SettingsTab';
import UsersTab from '@/components/cms/admin/UsersTab';
import MyAccountTab from '@/components/cms/admin/MyAccountTab';
import { changeOwnPassword } from '@/app/actions/auth';
import { ShieldCheck, HelpCircle, X, LogIn, AlertTriangle, Save, Trash2, Lock, Menu } from 'lucide-react';
import { validatePassword } from '@/lib/validation';
import { discardPageDraft } from '@/lib/pageDrafts';

function UnsavedChangesModal({
  onSave,
  onDiscard,
  onCancel,
  saving,
}: {
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
  saving: boolean;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200" aria-modal="true" role="dialog">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="p-6 pb-0">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-full bg-amber-50 flex-shrink-0">
              <AlertTriangle size={24} className="text-amber-500" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Unsaved changes</h3>
              <p className="text-sm text-slate-600 mt-1">
                You have unsaved changes on this page. Would you like to save before leaving?
              </p>
            </div>
          </div>
        </div>
        <div className="p-6 flex flex-col gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white transition-colors focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
          >
            <Save size={16} />
            {saving ? 'Saving...' : 'Save & leave'}
          </button>
          <button
            type="button"
            onClick={onDiscard}
            disabled={saving}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm border-2 border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2"
          >
            <Trash2 size={16} />
            Discard changes
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="w-full px-4 py-2.5 rounded-xl text-sm text-slate-500 hover:text-slate-700 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2"
          >
            Keep editing
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const router = useRouter();
  const { state, setState, logout, updatePage, addPage, removePage, persist, adminTab, setAdminTab, setIsLoginModalOpen, refreshCmsState, cmsLoadError, can } = useAppContext();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Forced password change state
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  const editorDirtyRef = useRef(false);
  const editorSaveFnRef = useRef<(() => Promise<void>) | null>(null);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [modalSaving, setModalSaving] = useState(false);

  const handleEditorDirtyChange = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty;
  }, []);

  const handleRegisterSave = useCallback((fn: (() => Promise<void>) | null) => {
    editorSaveFnRef.current = fn;
  }, []);

  const guardedSetTab = useCallback((tab: string) => {
    if (adminTab.startsWith('edit-page-') && editorDirtyRef.current && tab !== adminTab) {
      setPendingTab(tab);
      return;
    }
    setAdminTab(tab);
  }, [adminTab, setAdminTab]);

  const handleModalSave = async () => {
    if (editorSaveFnRef.current) {
      setModalSaving(true);
      await editorSaveFnRef.current();
      setModalSaving(false);
    }
    editorDirtyRef.current = false;
    if (pendingTab) {
      setAdminTab(pendingTab);
      setPendingTab(null);
    }
  };

  const discardCurrentDraft = () => {
    if (adminTab.startsWith('edit-page-')) discardPageDraft(adminTab.slice('edit-page-'.length));
  };

  const handleModalDiscard = () => {
    discardCurrentDraft();
    editorDirtyRef.current = false;
    if (pendingTab) {
      setAdminTab(pendingTab);
      setPendingTab(null);
    }
  };

  const handleModalCancel = () => {
    setPendingTab(null);
  };

  const handleLogout = async () => {
    if (adminTab.startsWith('edit-page-') && editorDirtyRef.current) {
      setPendingTab('__logout__');
      return;
    }
    await logout();
    router.push('/');
  };

  const handleModalSaveForLogout = async () => {
    if (editorSaveFnRef.current) {
      setModalSaving(true);
      await editorSaveFnRef.current();
      setModalSaving(false);
    }
    editorDirtyRef.current = false;
    setPendingTab(null);
    await logout();
    router.push('/');
  };

  const handleModalDiscardForLogout = async () => {
    discardCurrentDraft();
    editorDirtyRef.current = false;
    setPendingTab(null);
    await logout();
    router.push('/');
  };

  const mustChangePassword = state.currentUser?.mustChangePassword === true;

  const handleSubmitPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (!currentPw.trim()) { setPwError('Current password is required.'); return; }
    const pwErr = validatePassword(newPw);
    if (pwErr) { setPwError(pwErr); return; }
    if (newPw !== confirmPw) { setPwError('Passwords do not match.'); return; }
    setPwSaving(true);
    const result = await changeOwnPassword({ currentPassword: currentPw, newPassword: newPw });
    setPwSaving(false);
    if (result.error) { setPwError(result.error); return; }
    setState((prev) => ({
      ...prev,
      currentUser: prev.currentUser ? { ...prev.currentUser, mustChangePassword: false } : prev.currentUser,
    }));
    setCurrentPw('');
    setNewPw('');
    setConfirmPw('');
  };

  const handleArchivePage = async (pageId: string) => {
    const page = state.pages.find((p) => p.id === pageId);
    if (!page || page.slug === '/') return;
    await updatePage({ ...page, isArchived: true, showInNav: false });
  };

  const handleRestorePage = async (pageId: string) => {
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) return;
    await updatePage({ ...page, isArchived: false, showInNav: true });
  };

  if (cmsLoadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="text-center max-w-sm px-6">
          <div className="inline-flex p-4 rounded-full bg-amber-100 mb-4">
            <AlertTriangle size={32} className="text-amber-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">We&apos;re having trouble connecting</h1>
          <p className="text-slate-600 mb-6">The database is temporarily unavailable. Please try again in a few minutes.</p>
          <button
            type="button"
            onClick={() => refreshCmsState()}
            className="px-6 py-3 rounded-lg font-semibold text-white bg-red-800 hover:bg-red-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
          >
            Retry
          </button>
          <p className="mt-6 text-sm text-slate-500">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="text-red-600 hover:underline"
            >
              Return to site
            </button>
          </p>
        </div>
      </div>
    );
  }

  if (!state.currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="text-center max-w-sm px-6">
          <div className="inline-flex p-4 rounded-full bg-slate-200 mb-4">
            <LogIn size={32} className="text-slate-600" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">Sign in to continue</h1>
          <p className="text-slate-600 mb-6">Log in to access the admin dashboard and manage your site.</p>
          <button
            type="button"
            onClick={() => setIsLoginModalOpen(true)}
            className="px-6 py-3 rounded-lg font-semibold text-white bg-red-800 hover:bg-red-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
          >
            Log in
          </button>
          <p className="mt-6 text-sm text-slate-500">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="text-red-600 hover:underline"
            >
              Return to site
            </button>
          </p>
        </div>
      </div>
    );
  }

  if (mustChangePassword) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-10 ring-1 ring-slate-900/5">
          <div className="text-center mb-6">
            <div className="w-16 h-16 bg-gradient-to-br from-red-100 to-red-100 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-red-500/10">
              <Lock size={32} className="text-red-600" />
            </div>
            <h1 className="text-2xl font-black text-slate-900">Password change required</h1>
            <p className="text-slate-600 mt-2">Your account has been flagged to set a new password before continuing.</p>
          </div>
          <form onSubmit={handleSubmitPasswordChange} className="space-y-4">
            <div>
              <label htmlFor="cp-current" className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1">Current / Temporary Password</label>
              <input id="cp-current" type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} required autoComplete="current-password" className="w-full px-4 py-3 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none" />
            </div>
            <div>
              <label htmlFor="cp-new" className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1">New Password</label>
              <input id="cp-new" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} required autoComplete="new-password" className="w-full px-4 py-3 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none" placeholder="Min. 8 characters" />
            </div>
            <div>
              <label htmlFor="cp-confirm" className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1">Confirm New Password</label>
              <input id="cp-confirm" type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} required autoComplete="new-password" className="w-full px-4 py-3 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none" />
            </div>
            {pwError && <p className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg" role="alert">{pwError}</p>}
            <button type="submit" disabled={pwSaving} className="w-full bg-gradient-to-r from-slate-900 to-slate-800 hover:from-slate-800 hover:to-slate-700 disabled:opacity-70 text-white py-4 rounded-xl font-bold transition-all focus:outline-none focus:ring-2 focus:ring-red-600 focus:ring-offset-2 shadow-lg shadow-slate-900/25">
              {pwSaving ? 'Saving…' : 'Set new password'}
            </button>
          </form>
          <p className="mt-6 text-xs text-slate-500 text-center">
            Prefer to sign in with a different account?{' '}
            <button
              type="button"
              onClick={async () => {
                await logout();
                router.push('/');
              }}
              className="font-semibold text-red-700 hover:text-red-900 hover:underline"
            >
              Sign out
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-slate-100">
      <div className="md:hidden h-12 flex-shrink-0 px-4 flex items-center gap-3 bg-slate-900 text-white">
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="p-1.5 rounded-lg hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-red-400"
          aria-label="Open menu"
          aria-controls="admin-sidebar"
          aria-expanded={mobileNavOpen}
        >
          <Menu size={20} />
        </button>
        <span className="font-bold text-sm">WBC Admin</span>
      </div>
      <AdminSidebar
        currentTab={adminTab}
        setTab={(tab) => { setMobileNavOpen(false); guardedSetTab(tab); }}
        user={state.currentUser}
        onLogout={handleLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
        can={can}
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
      />
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 md:hidden"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <main className={`flex-grow min-w-0 max-h-[calc(100dvh-3rem)] md:max-h-screen overflow-y-auto ${adminTab.startsWith('edit-page-') ? 'p-3 md:p-4' : 'p-4 md:p-8'}`}>
        <header className={`flex flex-col-reverse gap-3 sm:flex-row sm:justify-between sm:items-end ${adminTab.startsWith('edit-page-') ? 'mb-4' : 'mb-6 md:mb-8'}`}>
          <div className="min-w-0">
            <h2 className={`font-extrabold text-slate-900 capitalize ${adminTab.startsWith('edit-page-') ? 'text-xl' : 'text-2xl md:text-3xl'}`}>
              {adminTab.startsWith('edit-page-') ? 'Edit page' : adminTab.replace(/-/g, ' ')}
            </h2>
            <p className="text-slate-600 mt-1 text-sm">
              {adminTab.startsWith('edit-page-') ? 'Edit sections in the panel on the right. The preview updates as you type.' : 'Manage your website content and structure with ease.'}
            </p>
          </div>
          <div className="flex gap-2 items-center self-end sm:self-auto">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-200 focus:outline-none focus:ring-2 focus:ring-red-500"
              title="Help"
              aria-label="Open help"
            >
              <HelpCircle size={20} />
            </button>
            <span className="text-[10px] font-bold bg-emerald-100 text-emerald-700 px-3 py-1 rounded-full uppercase tracking-widest flex items-center gap-1">
              <ShieldCheck size={12} /> {state.currentUser.role} ACCESS
            </span>
          </div>
        </header>

        {helpOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" aria-modal="true" role="dialog">
            <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[85vh] overflow-hidden flex flex-col">
              <div className="p-6 border-b border-slate-200 flex justify-between items-center">
                <h3 className="text-lg font-bold text-slate-900">How to use the CMS</h3>
                <button
                  type="button"
                  onClick={() => setHelpOpen(false)}
                  className="p-2 text-slate-500 hover:text-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
                  aria-label="Close help"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="p-6 overflow-y-auto space-y-6 text-sm text-slate-700">
                <section>
                  <h4 className="font-bold text-slate-900 mb-1">Dashboard</h4>
                  <p>Overview and quick stats. Use the sidebar to go to Page Content or Site Settings.</p>
                </section>
                <section>
                  <h4 className="font-bold text-slate-900 mb-1">Page Content</h4>
                  <p>
                    Click a page to edit its content and layout. Use <strong>Add page</strong> for new pages. Edit directly in the live preview—drag blocks to build your page.
                  </p>
                </section>
                <section>
                  <h4 className="font-bold text-slate-900 mb-1">Editing a page</h4>
                  <p>
                    Choose full-width or sidebar layout. Use the visual page builder to add and arrange blocks. Edits are auto-saved as a draft on this device, so nothing is lost if you leave—click <strong>Save</strong> to publish. Use <strong>Revert</strong> to discard the draft.
                  </p>
                </section>
                <section>
                  <h4 className="font-bold text-slate-900 mb-1">Site Settings</h4>
                  <p>
                    Band name and footer text are used across the site. Click <strong>Apply Global Changes</strong> to confirm.
                  </p>
                </section>
                <section>
                  <h4 className="font-bold text-slate-900 mb-1">Team &amp; RBAC</h4>
                  <p>
                    <strong>Team Members</strong> lets you manage users and assign roles.
                    Use the <strong>Contact Form</strong> toggle to control who appears as a recipient on the website contact form, add a label (e.g. President, Treasurer) so visitors know who they are contacting, and optionally a <strong>Send to</strong> address for their messages (otherwise their sign-in email is used).
                  </p>
                  <p className="mt-1">
                    <strong>Role Capabilities</strong> controls what each role can do&mdash;such as accessing the admin panel, managing users, or editing pages.
                  </p>
                </section>
              </div>
            </div>
          </div>
        )}

        {adminTab === 'overview' && (
          <DashboardOverview pageCount={state.pages.filter(p => !p.isArchived).length} userCount={state.users.length} />
        )}

        {adminTab === 'pages' && (
          <PageListTab
            pages={state.pages}
            onAddPage={addPage}
            onRemovePage={removePage}
            onSetAdminTab={guardedSetTab}
            onArchivePage={handleArchivePage}
          />
        )}

        {adminTab === 'archive' && (
          <ArchiveTab
            pages={state.pages}
            onRestorePage={handleRestorePage}
            globalSidebarBlocks={state.settings.globalSidebarBlocks}
          />
        )}

        {adminTab.startsWith('edit-page-') && (
          <>
            <div className="mb-4">
              <PageNavBar
                pages={state.pages}
                currentPageId={adminTab.replace('edit-page-', '')}
                onAddPage={addPage}
                onRemovePage={removePage}
                onSetAdminTab={guardedSetTab}
                onArchivePage={handleArchivePage}
              />
            </div>
            <PageEditor
              page={state.pages.find((p) => `edit-page-${p.id}` === adminTab)!}
              onSave={updatePage}
              onDirtyChange={handleEditorDirtyChange}
              onRegisterSave={handleRegisterSave}
            />
          </>
        )}

        {adminTab === 'settings' && (
          <SettingsTab
            settings={state.settings}
            onUpdateSettings={(settings) => setState((prev) => ({ ...prev, settings }))}
            onApply={persist}
          />
        )}

        {adminTab === 'users' && <UsersTab />}

        {adminTab === 'my-account' && state.currentUser && (
          <MyAccountTab user={state.currentUser} />
        )}
      </main>

      {pendingTab && pendingTab !== '__logout__' && (
        <UnsavedChangesModal
          onSave={handleModalSave}
          onDiscard={handleModalDiscard}
          onCancel={handleModalCancel}
          saving={modalSaving}
        />
      )}

      {pendingTab === '__logout__' && (
        <UnsavedChangesModal
          onSave={handleModalSaveForLogout}
          onDiscard={handleModalDiscardForLogout}
          onCancel={handleModalCancel}
          saving={modalSaving}
        />
      )}
    </div>
  );
}
