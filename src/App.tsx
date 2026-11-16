/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AdminLayout,
  type AdminSection,
  type BreadcrumbItem,
} from './components/AdminLayout';
import { BatchDetailView } from './components/admin/BatchDetailView';
import { BatchesView } from './components/admin/BatchesView';
import { CandidateDetailView } from './components/admin/CandidateDetailView';
import { CandidatesView } from './components/admin/CandidatesView';
import { CatalogView } from './components/admin/CatalogView';
import { DashboardView } from './components/admin/DashboardView';
import { DocumentReviewView } from './components/admin/DocumentReviewView';
import { EducationListsView } from './components/admin/EducationListsView';
import { PaymentsView } from './components/admin/PaymentsView';
import { PlacementTeamView } from './components/admin/PlacementTeamView';
import { ReportsView } from './components/admin/ReportsView';
import { StaffView } from './components/admin/StaffView';
import { AdminTicketDetailView } from './components/admin/AdminTicketDetailView';
import { AdminTicketsView } from './components/admin/AdminTicketsView';
import { AdminPlacementOpportunitiesView } from './components/admin/AdminPlacementOpportunitiesView';
import { CandidatePortal } from './components/candidate/CandidatePortal';
import { ComingSoonScreen } from './components/ComingSoonScreen';
import { CounsellorPortal } from './components/counsellor/CounsellorPortal';
import { LoginScreen } from './components/LoginScreen';
import { PlacementPortal } from './components/placement/PlacementPortal';
import { ResetPasswordScreen } from './components/ResetPasswordScreen';
import { SetupScreen } from './components/SetupScreen';
import { SmePortal } from './components/sme/SmePortal';
import { ErrorState } from './components/ui/States';
import { envCheck, supabase } from './lib/supabase';
import type { Profile } from './types/database';
import {
  formatDbError,
  resolveAuthStateChangeAction,
  resolvePortalArea,
  sanitizeStoredAdminSection,
} from './utils/domain';
import {
  clearAllAppSessionDrafts,
  readSessionDraft,
  writeSessionDraft,
} from './utils/formDraft';
import { useTheme } from './utils/theme';

interface StoredAdminNav {
  activeSection: AdminSection;
  selectedBatchId: string | null;
  selectedBatchCode: string | null;
  selectedCandidateId: string | null;
  selectedCandidateCode: string | null;
  selectedTicketId: string | null;
  selectedTicketCode: string | null;
  selectedOpportunityId: string | null;
  selectedOpportunityLabel: string | null;
}

function getAdminNavStorageKey(userId: string) {
  return `de_admin_nav_${userId}`;
}

export default function App() {
  useTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(envCheck.valid);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [initialLoadDone, setInitialLoadDone] = useState(!envCheck.valid);
  const [loggingOut, setLoggingOut] = useState(false);
  const [isRecoveryRoute, setIsRecoveryRoute] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.pathname === '/reset-password' ||
      window.location.hash.includes('type=recovery')
    );
  });

  // Admin navigation state
  const [activeSection, setActiveSection] = useState<AdminSection>('dashboard');
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [selectedBatchCode, setSelectedBatchCode] = useState<string | null>(
    null,
  );
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(
    null,
  );
  const [selectedCandidateCode, setSelectedCandidateCode] = useState<
    string | null
  >(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [selectedTicketCode, setSelectedTicketCode] = useState<string | null>(
    null,
  );
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<
    string | null
  >(null);
  const [selectedOpportunityLabel, setSelectedOpportunityLabel] = useState<
    string | null
  >(null);
  const [openTicketsCount, setOpenTicketsCount] = useState<number>(0);
  const [candidateDeletedMsg, setCandidateDeletedMsg] = useState<string | null>(
    null,
  );

  const currentUserIdRef = useRef<string | null>(null);
  const profileLoadedRef = useRef<boolean>(false);
  const inFlightProfileUserRef = useRef<string | null>(null);
  const hasCompletedInitialLoadRef = useRef<boolean>(!envCheck.valid);
  const restoredAdminNavForUserRef = useRef<string | null>(null);

  const markInitialLoadDone = useCallback(() => {
    if (!hasCompletedInitialLoadRef.current) {
      hasCompletedInitialLoadRef.current = true;
      setInitialLoadDone(true);
    }
  }, []);

  const resetAdminNavigation = useCallback(() => {
    setSelectedBatchId(null);
    setSelectedBatchCode(null);
    setSelectedCandidateId(null);
    setSelectedCandidateCode(null);
    setSelectedTicketId(null);
    setSelectedTicketCode(null);
    setSelectedOpportunityId(null);
    setSelectedOpportunityLabel(null);
    setActiveSection('dashboard');
  }, []);

  const loadOpenTicketsCount = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('v_dashboard')
      .select('open_tickets')
      .maybeSingle();

    if (!error && data) {
      const count = Number((data as { open_tickets?: number }).open_tickets ?? 0);
      setOpenTicketsCount(isNaN(count) ? 0 : count);
    }
  }, []);

  const loadUserProfile = useCallback(
    async (userId: string, options?: { silent?: boolean; force?: boolean }) => {
      if (!supabase) return;
      if (inFlightProfileUserRef.current === userId && !options?.force) {
        return;
      }

      inFlightProfileUserRef.current = userId;
      const silent =
        Boolean(options?.silent) || hasCompletedInitialLoadRef.current;
      if (!silent) {
        setProfileLoading(true);
      }
      setProfileError(null);

      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, role, full_name, email, phone, active')
          .eq('id', userId)
          .maybeSingle();

        if (currentUserIdRef.current !== userId) {
          return;
        }

        if (error) {
          if (!silent || !profileLoadedRef.current) {
            setProfileError(formatDbError(error));
          }
          return;
        }

        const userProfile = (data as Profile | null) ?? null;
        profileLoadedRef.current = Boolean(userProfile);
        setProfile(userProfile);
        if (userProfile?.role === 'admin') {
          if (restoredAdminNavForUserRef.current !== userId) {
            restoredAdminNavForUserRef.current = userId;
            const stored = readSessionDraft<StoredAdminNav>(
              getAdminNavStorageKey(userId),
            );
            if (stored) {
              const safeSection = sanitizeStoredAdminSection(
                stored.activeSection,
              );
              if (safeSection) {
                setActiveSection(safeSection);
                setSelectedBatchId(stored.selectedBatchId ?? null);
                setSelectedBatchCode(stored.selectedBatchCode ?? null);
                setSelectedCandidateId(stored.selectedCandidateId ?? null);
                setSelectedCandidateCode(stored.selectedCandidateCode ?? null);
                setSelectedTicketId(stored.selectedTicketId ?? null);
                setSelectedTicketCode(stored.selectedTicketCode ?? null);
                setSelectedOpportunityId(stored.selectedOpportunityId ?? null);
                setSelectedOpportunityLabel(
                  stored.selectedOpportunityLabel ?? null,
                );
              }
            }
          }
          void loadOpenTicketsCount();
        }
      } catch (err) {
        if (currentUserIdRef.current === userId) {
          if (!silent || !profileLoadedRef.current) {
            setProfileError(formatDbError(err));
          }
        }
      } finally {
        if (inFlightProfileUserRef.current === userId) {
          inFlightProfileUserRef.current = null;
        }
        setProfileLoading(false);
        markInitialLoadDone();
      }
    },
    [loadOpenTicketsCount, markInitialLoadDone],
  );

  useEffect(() => {
    if (!supabase) return;

    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const nextUserId = data.session?.user?.id ?? null;

      if (!nextUserId) {
        currentUserIdRef.current = null;
        setSession(null);
        setAuthLoading(false);
        markInitialLoadDone();
        return;
      }

      if (
        currentUserIdRef.current === nextUserId &&
        (inFlightProfileUserRef.current === nextUserId ||
          profileLoadedRef.current ||
          hasCompletedInitialLoadRef.current)
      ) {
        setAuthLoading(false);
        return;
      }

      currentUserIdRef.current = nextUserId;
      setSession(data.session);
      setAuthLoading(false);
      void loadUserProfile(nextUserId, {
        silent: hasCompletedInitialLoadRef.current || profileLoadedRef.current,
      });
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;

      const nextUserId = nextSession?.user?.id ?? null;
      const action = resolveAuthStateChangeAction(
        event,
        currentUserIdRef.current,
        nextUserId,
        profileLoadedRef.current,
      );

      if (action === 'recovery') {
        currentUserIdRef.current = nextUserId;
        setIsRecoveryRoute(true);
        setSession(nextSession);
        setAuthLoading(false);
        markInitialLoadDone();
        return;
      }

      if (action === 'sign_out') {
        currentUserIdRef.current = null;
        profileLoadedRef.current = false;
        inFlightProfileUserRef.current = null;
        restoredAdminNavForUserRef.current = null;
        clearAllAppSessionDrafts();
        resetAdminNavigation();
        setSession(null);
        setProfile(null);
        setProfileError(null);
        setAuthLoading(false);
        setProfileLoading(false);
        markInitialLoadDone();
        return;
      }

      if (action === 'ignore_same_user') {
        // Tab focus/visibility regain or token refresh for the exact same user:
        // do literally nothing so current screens, modals, and unsaved form state remain untouched.
        return;
      }

      const prevUserId = currentUserIdRef.current;
      if (prevUserId && prevUserId !== nextUserId) {
        clearAllAppSessionDrafts();
        restoredAdminNavForUserRef.current = null;
        resetAdminNavigation();
      }

      currentUserIdRef.current = nextUserId;
      profileLoadedRef.current = false;
      setSession(nextSession);
      setAuthLoading(false);
      if (nextUserId) {
        void loadUserProfile(nextUserId);
      } else {
        markInitialLoadDone();
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadUserProfile, markInitialLoadDone, resetAdminNavigation]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || profile?.role !== 'admin') return;
    writeSessionDraft<StoredAdminNav>(getAdminNavStorageKey(userId), {
      activeSection,
      selectedBatchId,
      selectedBatchCode,
      selectedCandidateId,
      selectedCandidateCode,
      selectedTicketId,
      selectedTicketCode,
      selectedOpportunityId,
      selectedOpportunityLabel,
    });
  }, [
    session?.user?.id,
    profile?.role,
    activeSection,
    selectedBatchId,
    selectedBatchCode,
    selectedCandidateId,
    selectedCandidateCode,
    selectedTicketId,
    selectedTicketCode,
    selectedOpportunityId,
    selectedOpportunityLabel,
  ]);

  const handleLogout = async () => {
    if (!supabase) return;
    setLoggingOut(true);
    await supabase.auth.signOut();
    currentUserIdRef.current = null;
    profileLoadedRef.current = false;
    inFlightProfileUserRef.current = null;
    restoredAdminNavForUserRef.current = null;
    clearAllAppSessionDrafts();
    setLoggingOut(false);
    setSession(null);
    setProfile(null);
    setProfileError(null);
    resetAdminNavigation();
  };

  const handleNavigateSection = useCallback(
    (section: AdminSection) => {
      setActiveSection(section);
      setSelectedBatchId(null);
      setSelectedBatchCode(null);
      setSelectedCandidateId(null);
      setSelectedCandidateCode(null);
      setSelectedTicketId(null);
      setSelectedTicketCode(null);
      setSelectedOpportunityId(null);
      setSelectedOpportunityLabel(null);
      if (section === 'tickets' || section === 'dashboard') {
        void loadOpenTicketsCount();
      }
    },
    [loadOpenTicketsCount],
  );

  const handleOpenBatch = useCallback((batchId: string) => {
    setActiveSection('batches');
    setSelectedCandidateId(null);
    setSelectedCandidateCode(null);
    setSelectedTicketId(null);
    setSelectedTicketCode(null);
    setSelectedOpportunityId(null);
    setSelectedOpportunityLabel(null);
    setSelectedBatchCode(null);
    setSelectedBatchId(batchId);
  }, []);

  const handleOpenCandidate = useCallback((candidateId: string) => {
    setActiveSection('candidates');
    setCandidateDeletedMsg(null);
    setSelectedBatchId(null);
    setSelectedBatchCode(null);
    setSelectedTicketId(null);
    setSelectedTicketCode(null);
    setSelectedOpportunityId(null);
    setSelectedOpportunityLabel(null);
    setSelectedCandidateCode(null);
    setSelectedCandidateId(candidateId);
  }, []);

  const handleOpenTicket = useCallback((ticketId: string) => {
    setActiveSection('tickets');
    setSelectedBatchId(null);
    setSelectedBatchCode(null);
    setSelectedCandidateId(null);
    setSelectedCandidateCode(null);
    setSelectedOpportunityId(null);
    setSelectedOpportunityLabel(null);
    setSelectedTicketCode(null);
    setSelectedTicketId(ticketId);
  }, []);

  const breadcrumbs = useMemo<BreadcrumbItem[]>(() => {
    if (activeSection === 'dashboard') {
      return [{ label: 'Dashboard' }];
    }
    if (activeSection === 'catalog') {
      return [{ label: 'Programs & Modules' }];
    }
    if (activeSection === 'education_lists') {
      return [{ label: 'Education lists' }];
    }
    if (activeSection === 'placement') {
      return [{ label: 'Placement Team' }];
    }
    if (activeSection === 'placement_opportunities') {
      if (selectedOpportunityId) {
        return [
          {
            label: 'Placement',
            onClick: () => {
              setSelectedOpportunityId(null);
              setSelectedOpportunityLabel(null);
            },
          },
          { label: selectedOpportunityLabel ?? 'Opportunity Details' },
        ];
      }
      return [{ label: 'Placement' }];
    }
    if (activeSection === 'staff') {
      return [{ label: 'Staff' }];
    }
    if (activeSection === 'batches') {
      if (selectedBatchId) {
        return [
          {
            label: 'Batches',
            onClick: () => {
              setSelectedBatchId(null);
              setSelectedBatchCode(null);
            },
          },
          { label: selectedBatchCode ?? 'Batch Details' },
        ];
      }
      return [{ label: 'Batches' }];
    }
    if (activeSection === 'payments') {
      return [{ label: 'Payments' }];
    }
    if (activeSection === 'document_review') {
      return [{ label: 'Document Review' }];
    }
    if (activeSection === 'reports') {
      return [{ label: 'Reports' }];
    }
    if (activeSection === 'tickets') {
      if (selectedTicketId) {
        return [
          {
            label: 'Tickets',
            onClick: () => {
              setSelectedTicketId(null);
              setSelectedTicketCode(null);
              void loadOpenTicketsCount();
            },
          },
          { label: selectedTicketCode ?? 'Ticket Details' },
        ];
      }
      return [{ label: 'Tickets' }];
    }
    if (selectedCandidateId) {
      return [
        {
          label: 'Candidates',
          onClick: () => {
            setSelectedCandidateId(null);
            setSelectedCandidateCode(null);
          },
        },
        { label: selectedCandidateCode ?? 'Candidate Details' },
      ];
    }
    return [{ label: 'Candidates' }];
  }, [
    activeSection,
    selectedBatchId,
    selectedBatchCode,
    selectedCandidateId,
    selectedCandidateCode,
    selectedTicketId,
    selectedTicketCode,
    selectedOpportunityId,
    selectedOpportunityLabel,
    loadOpenTicketsCount,
  ]);

  // 1. Setup check: VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
  if (!envCheck.valid) {
    return <SetupScreen validation={envCheck} />;
  }

  // 2. Password recovery route
  if (isRecoveryRoute) {
    return (
      <ResetPasswordScreen
        onComplete={() => {
          setIsRecoveryRoute(false);
          window.history.replaceState({}, '', '/');
          if (session?.user?.id) {
            void loadUserProfile(session.user.id);
          }
        }}
        onBackToLogin={async () => {
          setIsRecoveryRoute(false);
          window.history.replaceState({}, '', '/');
          if (supabase) {
            await supabase.auth.signOut();
          }
        }}
      />
    );
  }

  // 3. First-load session initialization loading (never shown again after first load)
  if (!initialLoadDone && (authLoading || (session && profileLoading))) {
    return (
      <main
        role="status"
        aria-label="Loading session"
        className="min-h-screen bg-slate-50 flex items-center justify-center px-4"
      >
        <div className="text-center space-y-2">
          <div className="w-6 h-6 border-2 border-slate-300 border-t-blue-700 rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-600">Loading workspace…</p>
        </div>
      </main>
    );
  }

  // 4. Unauthenticated (or signing in cleanly from login screen before profile resolves) -> Login screen
  if (
    !session ||
    (!profile && !profileError && inFlightProfileUserRef.current === session.user.id)
  ) {
    return <LoginScreen />;
  }

  // 4. Profile read error
  if (profileError) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <div className="w-full max-w-lg space-y-4">
          <ErrorState
            title="Could not verify your account profile"
            message={profileError}
            onRetry={() => void loadUserProfile(session.user.id)}
          />
          <div className="text-center">
            <button
              type="button"
              onClick={handleLogout}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
            >
              Sign out and switch account
            </button>
          </div>
        </div>
      </main>
    );
  }

  // 5. Role routing: admin, candidate, sme, or counsellor
  const portalArea = resolvePortalArea(profile);
  if (portalArea === 'candidate' && profile) {
    return (
      <CandidatePortal
        userId={session.user.id}
        profile={profile}
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />
    );
  }

  if (portalArea === 'sme' && profile) {
    return (
      <SmePortal
        userId={session.user.id}
        profile={profile}
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />
    );
  }

  if (portalArea === 'counsellor' && profile) {
    return (
      <CounsellorPortal
        userId={session.user.id}
        profile={profile}
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />
    );
  }

  if (portalArea === 'placement' && profile) {
    return (
      <PlacementPortal
        profile={profile}
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />
    );
  }

  if (portalArea !== 'admin' || !profile) {
    return (
      <ComingSoonScreen
        profile={profile}
        userEmail={session.user.email}
        mode={
          portalArea === 'admin' ||
          portalArea === 'candidate' ||
          portalArea === 'sme' ||
          portalArea === 'counsellor' ||
          portalArea === 'placement'
            ? 'missing_profile'
            : portalArea
        }
        onLogout={handleLogout}
        loggingOut={loggingOut}
      />
    );
  }

  // 6. Authenticated Admin Portal
  return (
    <AdminLayout
      profile={profile}
      activeSection={activeSection}
      onNavigate={handleNavigateSection}
      breadcrumbs={breadcrumbs}
      openTicketsCount={openTicketsCount}
      onLogout={handleLogout}
      loggingOut={loggingOut}
    >
      {activeSection === 'dashboard' && (
        <DashboardView onNavigate={handleNavigateSection} />
      )}

      {activeSection === 'catalog' && (
        <CatalogView
          onNavigatePlacement={() => handleNavigateSection('placement')}
        />
      )}

      {activeSection === 'education_lists' && <EducationListsView />}

      {activeSection === 'placement' && <PlacementTeamView />}

      {activeSection === 'placement_opportunities' && (
        <AdminPlacementOpportunitiesView
          selectedOpportunityId={selectedOpportunityId}
          onSelectOpportunity={(id, label) => {
            setSelectedOpportunityId(id);
            setSelectedOpportunityLabel(label ?? null);
          }}
          onSelectCandidate={handleOpenCandidate}
        />
      )}

      {activeSection === 'staff' && (
        <StaffView
          currentUserId={session.user.id}
          onCurrentProfileUpdated={() =>
            void loadUserProfile(session.user.id, { silent: true })
          }
        />
      )}

      {activeSection === 'batches' &&
        (selectedBatchId ? (
          <BatchDetailView
            batchId={selectedBatchId}
            onBack={() => {
              setSelectedBatchId(null);
              setSelectedBatchCode(null);
            }}
            onSelectCandidate={handleOpenCandidate}
            onBatchCodeLoaded={setSelectedBatchCode}
          />
        ) : (
          <BatchesView onSelectBatch={handleOpenBatch} />
        ))}

      {activeSection === 'candidates' &&
        (selectedCandidateId ? (
          <CandidateDetailView
            candidateId={selectedCandidateId}
            adminUserId={session.user.id}
            onBack={() => {
              setSelectedCandidateId(null);
              setSelectedCandidateCode(null);
            }}
            onDeleted={(msg) => {
              setCandidateDeletedMsg(msg);
              setSelectedCandidateId(null);
              setSelectedCandidateCode(null);
            }}
            onSelectBatch={handleOpenBatch}
            onCandidateCodeLoaded={setSelectedCandidateCode}
          />
        ) : (
          <CandidatesView
            onSelectCandidate={handleOpenCandidate}
            deletedMessage={candidateDeletedMsg}
            onDismissDeletedMessage={() => setCandidateDeletedMsg(null)}
          />
        ))}

      {activeSection === 'payments' && (
        <PaymentsView
          adminUserId={session.user.id}
          onSelectCandidate={handleOpenCandidate}
        />
      )}

      {activeSection === 'document_review' && (
        <DocumentReviewView
          adminUserId={session.user.id}
          onSelectCandidate={handleOpenCandidate}
        />
      )}

      {activeSection === 'reports' && (
        <ReportsView
          onSelectCandidate={handleOpenCandidate}
          onSelectBatch={handleOpenBatch}
        />
      )}

      {activeSection === 'tickets' &&
        (selectedTicketId ? (
          <AdminTicketDetailView
            ticketId={selectedTicketId}
            adminUserId={session.user.id}
            onBack={() => {
              setSelectedTicketId(null);
              setSelectedTicketCode(null);
              void loadOpenTicketsCount();
            }}
            onSelectCandidate={handleOpenCandidate}
            onRefreshList={loadOpenTicketsCount}
            onTicketCodeLoaded={setSelectedTicketCode}
          />
        ) : (
          <AdminTicketsView
            onSelectTicket={handleOpenTicket}
            onSelectCandidate={handleOpenCandidate}
          />
        ))}
    </AdminLayout>
  );
}
