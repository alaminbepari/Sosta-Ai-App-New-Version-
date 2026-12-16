/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, onIdTokenChanged, signOut } from 'firebase/auth';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, RefreshCw, Wrench, X } from 'lucide-react';
import type { RuntimeConfigMap, UserProfile } from '../shared/types';
import {
  GUEST_FREE_CHAT_LIMIT,
  isAdminPortalPath,
  parseCheckoutReturnParams,
  type CheckoutReturnState,
} from '../shared/billingLogic';
import {
  api,
  getAuthToken,
  isGoogleSignInInProgress,
  isSessionActive,
  recoverSessionTokenSingleFlight,
  setAuthToken,
  setFirebaseIdTokenGetter,
  setOnUnauthorizedHandler,
  setSessionActive,
  setSessionRecoveryHandler,
} from './lib/api';
import { setGlobalProviderFamilyBranding } from './lib/providerFamilyUtils';
import { auth } from './lib/firebase';
import {
  clearFirestoreSyncQueue,
  ensureFirestoreUserProfile,
  reconcileAdminCloudState,
  subscribeAppSettings,
} from './lib/firestoreSync';
import {
  applyThemeToDocument,
  getSystemTheme,
  readThemePreference,
  resolveEffectiveTheme,
  savePersistedTheme,
  saveThemePreference,
  type AppTheme,
  type ThemePreference,
} from './lib/themeUtils';
import { pageRouteVariants } from './lib/motionConfig';
import { AuthView } from './components/AuthView';
import { UserWorkspace } from './components/UserWorkspace';
import { AdminPortalGate } from './components/AdminPortalGate';
import { lazyWithRetry } from './lib/lazyWithRetry';

const AdminDashboard = lazyWithRetry(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
import { LegalPageView, type LegalDocType } from './components/LegalPageView';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  computeViewportHeightPx,
  isKeyboardLikelyOpen,
  shouldLockDocumentScroll,
} from './lib/viewportUtils';

function resolveLegalDocFromPath(rawPath: string): LegalDocType | null {
  const clean = rawPath.trim().replace(/\/+$/, '').toLowerCase();
  if (clean === '/privacy') return 'privacy';
  if (clean === '/terms') return 'terms';
  if (clean === '/refund-policy') return 'refund';
  return null;
}

function getPathForLegalDoc(doc: LegalDocType): string {
  if (doc === 'privacy') return '/privacy';
  if (doc === 'terms') return '/terms';
  return '/refund-policy';
}

export default function App() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    readThemePreference('system')
  );
  const [systemTheme, setSystemTheme] = useState<AppTheme>(() => getSystemTheme());
  const theme: AppTheme = resolveEffectiveTheme(themePreference, systemTheme);
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [isAdminPortal, setIsAdminPortal] = useState<boolean>(() =>
    isAdminPortalPath(window.location.pathname)
  );
  const [checkingPortalPath, setCheckingPortalPath] = useState<boolean>(() => {
    const p = window.location.pathname;
    return p !== '/' && p !== '' && resolveLegalDocFromPath(p) === null;
  });
  const [user, setUser] = useState<UserProfile | null>(null);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [checkoutBanner, setCheckoutBanner] = useState<CheckoutReturnState | null>(() =>
    parseCheckoutReturnParams(window.location.search)
  );
  const sessionRestorePromiseRef = useRef<Promise<boolean> | null>(null);

  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    reason: string | null;
  }>({
    open: false,
    mode: 'login',
    reason: null,
  });

  const [branding, setBranding] = useState({
    siteName: 'SostaAI',
    tagline: 'One Workspace. Multiple AI Models.',
    supportEmail: 'support@sostaai.com',
  });

  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfigMap>({
    maintenanceMode: false,
    maintenanceMessage:
      'We are performing scheduled maintenance to upgrade our AI systems. Please check back shortly.',
    announcementEnabled: false,
    announcementText: '',
    guestChatEnabled: true,
    guestChatLimit: GUEST_FREE_CHAT_LIMIT,
    voiceChatEnabled: true,
    imageStudioEnabled: true,
    videoStudioEnabled: true,
    fileUploadEnabled: true,
    defaultNewUserModelId: 'mdl-or-gpt6-luna',
  });

  const themeRef = useRef(theme);
  useEffect(() => {
    themeRef.current = theme;
    savePersistedTheme(theme);
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const syncSystemTheme = () => {
      setSystemTheme(getSystemTheme());
    };
    syncSystemTheme();

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', syncSystemTheme);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(syncSystemTheme);
      }
    }

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncSystemTheme();
      }
    };
    window.addEventListener('focus', syncSystemTheme);
    window.addEventListener('pageshow', syncSystemTheme);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', syncSystemTheme);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(syncSystemTheme);
        }
      }
      window.removeEventListener('focus', syncSystemTheme);
      window.removeEventListener('pageshow', syncSystemTheme);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, []);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePath = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
  }, []);

  // Verify stealth Admin Portal URL server-side without ever exposing the secret path publicly
  useEffect(() => {
    const clean = pathname.trim() || '/';
    if (clean === '/' || resolveLegalDocFromPath(clean) !== null) {
      setIsAdminPortal(false);
      setCheckingPortalPath(false);
      return;
    }
    let active = true;
    setCheckingPortalPath(true);
    api
      .checkPortalAccess(clean)
      .then((res) => {
        if (active) {
          setIsAdminPortal(Boolean(res.allowed));
        }
      })
      .catch(() => {
        if (active) {
          setIsAdminPortal(isAdminPortalPath(clean));
        }
      })
      .finally(() => {
        if (active) setCheckingPortalPath(false);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const loadBranding = useCallback(async () => {
    try {
      const data = await api.getPublicCatalog();
      setBranding(data.branding);
      if (data.runtimeConfig) {
        setGlobalProviderFamilyBranding(data.runtimeConfig.providerFamilyBranding);
        setRuntimeConfig(data.runtimeConfig);
      }
    } catch {
      // Keep default branding if server is warming up
    }
  }, []);

  useEffect(() => {
    void loadBranding();
    const unsub = subscribeAppSettings((cloudBranding) => {
      setBranding(cloudBranding);
    });
    return () => unsub();
  }, [loadBranding]);

  // Restore active session from HttpOnly cookie on page load/refresh and mint an in-memory Bearer token
  useEffect(() => {
    let active = true;
    const restorePromise = api
      .me({ silentAuth: true })
      .then(async (res) => {
        if (active && res.user) {
          setSessionActive(true);
          setUser(res.user);
          if (!getAuthToken()) {
            try {
              const refreshed = await api.refreshSession({ silentAuth: true });
              if (active && refreshed?.token) {
                setAuthToken(refreshed.token);
                if (refreshed.user) {
                  setUser(refreshed.user);
                }
              }
            } catch {
              // Keep cookie session active; silent recovery handler retries if a mutation hits 401
            }
          }
          return true;
        }
        return false;
      })
      .catch(() => false);
    sessionRestorePromiseRef.current = restorePromise;
    return () => {
      active = false;
    };
  }, []);

  // Handle payment checkout return parameters (?checkout=success|canceled|failed)
  useEffect(() => {
    if (!checkoutBanner) return;
    // Strip checkout query params from the URL so refreshing does not replay the notice
    const url = new URL(window.location.href);
    url.searchParams.delete('checkout');
    url.searchParams.delete('payment_id');
    url.searchParams.delete('gateway');
    const cleanUrl = url.pathname + (url.search ? url.search : '') + url.hash;
    window.history.replaceState({}, '', cleanUrl);

    if (checkoutBanner.status === 'success') {
      // Refresh profile so newly activated subscription plan & credits reflect immediately
      const refreshTimer = setTimeout(() => {
        api
          .me({ silentAuth: true })
          .then((res) => {
            if (res.user) {
              setSessionActive(true);
              setUser(res.user);
              if (!getAuthToken()) {
                void recoverSessionTokenSingleFlight();
              }
            }
          })
          .catch(() => {});
      }, 600);
      return () => clearTimeout(refreshTimer);
    }
  }, [checkoutBanner]);

  const isAdminPortalRef = useRef(isAdminPortal);
  useEffect(() => {
    isAdminPortalRef.current = isAdminPortal;
  }, [isAdminPortal]);

  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    setSessionRecoveryHandler(async () => {
      // Preserve Admin Portal 2FA / Access PIN security boundary
      if (isAdminPortalRef.current || isAdminPortalPath(window.location.pathname)) {
        return null;
      }

      try {
        const refreshed = await api.refreshSession({ silentAuth: true });
        if (refreshed?.token) {
          setAuthToken(refreshed.token);
          if (refreshed.user) {
            setUser(refreshed.user);
          }
          return refreshed.token;
        }
      } catch {
        // Cookie or previous Bearer token unavailable — try Firebase Auth re-exchange below
      }

      const fbUser = auth.currentUser;
      if (fbUser && fbUser.emailVerified && !isGoogleSignInInProgress()) {
        const tryExchange = async (forceRefresh: boolean): Promise<string | null> => {
          try {
            const idToken = await fbUser.getIdToken(forceRefresh);
            const res = await api.firebaseLogin({ idToken }, { silentAuth: true });
            if ('token' in res && res.token && res.user) {
              setAuthToken(res.token);
              setSessionActive(true);
              setUser(res.user);
              return res.token;
            }
          } catch {
            // Fall through to force-refresh or null
          }
          return null;
        };

        const cachedToken = await tryExchange(false);
        if (cachedToken) return cachedToken;
        const freshToken = await tryExchange(true);
        if (freshToken) return freshToken;
      }

      return null;
    });

    const onVisibilityResume = () => {
      if (document.visibilityState === 'visible' && userRef.current && !getAuthToken()) {
        void recoverSessionTokenSingleFlight();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityResume);

    return () => {
      setSessionRecoveryHandler(null);
      document.removeEventListener('visibilitychange', onVisibilityResume);
    };
  }, []);

  // Track Firebase Auth state and sync verified Google users with Firestore + backend session
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser && fbUser.emailVerified) {
        setFirebaseUid(fbUser.uid);
        // Wait for initial HttpOnly cookie restoration before deciding whether to mint a new backend session
        if (sessionRestorePromiseRef.current) {
          try {
            await sessionRestorePromiseRef.current;
          } catch {
            // ignore
          }
        }
        if (!active) return;
        // Never race an active popup sign-in flow, overwrite an active session, or bypass Admin Portal PIN/2FA
        if (
          isGoogleSignInInProgress() ||
          isAdminPortalRef.current ||
          isAdminPortalPath(window.location.pathname) ||
          getAuthToken() ||
          isSessionActive()
        ) {
          void ensureFirestoreUserProfile(fbUser, { theme: themeRef.current }).catch(() => {});
          return;
        }
        try {
          const idToken = await fbUser.getIdToken();
          if (!active || isGoogleSignInInProgress() || getAuthToken() || isSessionActive()) {
            return;
          }
          const res = await api.firebaseLogin({ idToken });
          if (active && 'token' in res && res.user) {
            setAuthToken(res.token);
            setSessionActive(true);
            setUser((prev) => prev ?? res.user);
            void ensureFirestoreUserProfile(fbUser, {
              defaultModelId: res.user.defaultModelId,
              theme: themeRef.current,
            }).catch(() => {});
          }
        } catch {
          void ensureFirestoreUserProfile(fbUser, { theme: themeRef.current }).catch(() => {});
        }
      } else {
        setFirebaseUid(null);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Keep Firebase ID token synced in server RAM so admin mutations commit straight to Firestore before responding
  useEffect(() => {
    setFirebaseIdTokenGetter(async () => {
      const fbUser = auth.currentUser;
      if (!fbUser || !fbUser.emailVerified) return null;
      return fbUser.getIdToken();
    });
    const unsub = onIdTokenChanged(auth, (fbUser) => {
      if (userRef.current?.role === 'admin' && fbUser?.emailVerified) {
        void fbUser
          .getIdToken()
          .then((idToken) => api.adminRegisterCloudToken(idToken))
          .catch(() => {});
      }
    });
    return () => {
      setFirebaseIdTokenGetter(null);
      unsub();
    };
  }, []);

  const cloudReconciledAdminUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (user?.role !== 'admin' || !firebaseUid || !auth.currentUser?.emailVerified) {
      return;
    }
    void auth.currentUser
      .getIdToken()
      .then((idToken) => api.adminRegisterCloudToken(idToken))
      .catch(() => {});
    if (cloudReconciledAdminUidRef.current === user.id) {
      return;
    }
    cloudReconciledAdminUidRef.current = user.id;
    let active = true;
    void reconcileAdminCloudState({
      getSnapshot: api.adminCloudSnapshot,
      restoreSnapshot: api.adminCloudRestore,
      updatedBy: auth.currentUser?.email || user.email,
    }).then(async (res) => {
      if (!active || res.action !== 'restored') return;
      void loadBranding();
      try {
        const refreshed = await api.me({ silentAuth: true });
        if (active && refreshed.user) {
          setUser(refreshed.user);
        }
      } catch {
        // Ignore profile refresh errors
      }
    });
    return () => {
      active = false;
    };
  }, [user?.id, user?.role, user?.email, firebaseUid, loadBranding]);

  useEffect(() => {
    setOnUnauthorizedHandler((msg) => {
      setAuthToken(null);
      setSessionActive(false);
      setUser(null);
      clearFirestoreSyncQueue();
      if (!isAdminPortal) {
        setAuthModal({
          open: true,
          mode: 'login',
          reason: msg || 'Your session has expired. Please sign in again.',
        });
      }
    });
    return () => setOnUnauthorizedHandler(null);
  }, [isAdminPortal]);

  const handleSelectThemePreference = useCallback((nextPref: ThemePreference) => {
    setThemePreference(nextPref);
    saveThemePreference(nextPref);
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme: AppTheme = themeRef.current === 'dark' ? 'light' : 'dark';
    setThemePreference(nextTheme);
    saveThemePreference(nextTheme);
  }, []);

  const openAuthModal = (mode: 'login' | 'register' = 'login', reason?: string) => {
    setAuthModal({
      open: true,
      mode,
      reason: reason ?? null,
    });
  };

  const handleAuthenticated = (authenticatedUser: UserProfile) => {
    setSessionActive(true);
    setUser(authenticatedUser);
    setAuthModal({ open: false, mode: 'login', reason: null });
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    clearFirestoreSyncQueue();
    setAuthToken(null);
    setSessionActive(false);
    setFirebaseUid(null);
    setUser(null);
  };

  const legalDoc = resolveLegalDocFromPath(pathname);

  const openLegalDoc = useCallback(
    (doc: LegalDocType) => {
      setAuthModal((prev) => ({ ...prev, open: false }));
      navigatePath(getPathForLegalDoc(doc));
    },
    [navigatePath]
  );

  const routeKey = legalDoc
    ? `legal-${legalDoc}`
    : checkingPortalPath && !isAdminPortal && pathname !== '/'
      ? 'checking'
      : isAdminPortal
      ? user && user.role === 'admin'
        ? 'admin-dashboard'
        : 'admin-gate'
      : 'workspace';

  const isMaintenanceActive = runtimeConfig.maintenanceMode && user?.role !== 'admin';
  const lockDocumentScroll = shouldLockDocumentScroll(routeKey, isMaintenanceActive);
  const [workspaceMounted, setWorkspaceMounted] = useState<boolean>(
    () => routeKey === 'workspace' && !isMaintenanceActive
  );

  useEffect(() => {
    if (routeKey === 'workspace' && !isMaintenanceActive) {
      setWorkspaceMounted(true);
    }
  }, [routeKey, isMaintenanceActive]);

  // Keep --app-height synced to the real visual viewport so the header stays locked
  // at the top and the composer docks smoothly above the mobile keyboard.
  useEffect(() => {
    const root = document.documentElement;
    if (lockDocumentScroll) {
      root.classList.add('zelora-app-locked');
      window.scrollTo(0, 0);
    } else {
      root.classList.remove('zelora-app-locked', 'zelora-keyboard-open');
    }

    const syncViewport = () => {
      const vv = window.visualViewport;
      const heightPx = computeViewportHeightPx(vv?.height, window.innerHeight);
      if (heightPx !== null) {
        root.style.setProperty('--app-height', `${heightPx}px`);
      }
      const layoutHeight = window.innerHeight || document.documentElement.clientHeight;
      const keyboardOpen = isKeyboardLikelyOpen(vv?.height, layoutHeight);
      root.classList.toggle('zelora-keyboard-open', lockDocumentScroll && keyboardOpen);

      if (lockDocumentScroll && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0);
      }
    };

    syncViewport();
    const vv = window.visualViewport;
    window.addEventListener('resize', syncViewport, { passive: true });
    window.addEventListener('orientationchange', syncViewport, { passive: true });
    vv?.addEventListener('resize', syncViewport, { passive: true });
    vv?.addEventListener('scroll', syncViewport, { passive: true });

    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      root.classList.remove('zelora-app-locked', 'zelora-keyboard-open');
    };
  }, [lockDocumentScroll]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={
          lockDocumentScroll
            ? 'h-[var(--app-height,100dvh)] w-full max-w-full overflow-hidden bg-white dark:bg-[#212121]'
            : 'min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-white dark:bg-[#212121]'
        }
      >
        <AnimatePresence mode="wait" initial={false}>
          {routeKey === 'checking' && (
            <motion.div
              key="route-checking"
              variants={pageRouteVariants}
              initial={false}
              animate="animate"
              exit="exit"
              className="min-h-screen flex items-center justify-center bg-white dark:bg-[#212121]"
              aria-busy="true"
            >
              <div className="w-[84px] h-[84px] rounded-[20%] bg-white flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.08)] ring-1 ring-black/5 dark:shadow-[0_12px_36px_rgba(0,0,0,0.4)] dark:ring-white/10 animate-pulse">
                <img
                  src="/sostaai-mark.png"
                  alt={branding.siteName}
                  width={56}
                  height={56}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-[16%] object-contain"
                />
              </div>
            </motion.div>
          )}

          {routeKey === 'admin-dashboard' && user && (
            <motion.div
              key="route-admin-dashboard"
              variants={pageRouteVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="min-h-screen"
            >
              <Suspense
                fallback={
                  <div className="min-h-screen flex items-center justify-center bg-white dark:bg-[#212121] text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                    Loading Admin Console…
                  </div>
                }
              >
                <AdminDashboard
                  user={user}
                  theme={theme}
                  onToggleTheme={toggleTheme}
                  onBackToWorkspace={() => navigatePath('/')}
                  onLogout={() => void handleLogout()}
                  onCatalogUpdated={() => void loadBranding()}
                  onPortalPathChanged={(nextPath) => navigatePath(nextPath)}
                />
              </Suspense>
            </motion.div>
          )}

          {routeKey === 'admin-gate' && (
            <motion.div
              key="route-admin-gate"
              variants={pageRouteVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="min-h-screen"
            >
              <AdminPortalGate
                siteName={branding.siteName}
                theme={theme}
                onToggleTheme={toggleTheme}
                onAdminAuthenticated={handleAuthenticated}
                onReturnToUserApp={() => navigatePath('/')}
              />
            </motion.div>
          )}

          {legalDoc && (
            <motion.div
              key={`route-legal-${legalDoc}`}
              variants={pageRouteVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="min-h-screen"
            >
              <LegalPageView
                doc={legalDoc}
                siteName={branding.siteName}
                supportEmail={branding.supportEmail}
                onSelectDoc={openLegalDoc}
                onBack={() => navigatePath('/')}
              />
            </motion.div>
          )}

          {routeKey === 'workspace' && isMaintenanceActive && (
            <motion.div
              key="route-maintenance"
              variants={pageRouteVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="min-h-screen flex items-center justify-center px-6 py-12 bg-[#F8F9FC] dark:bg-[#0B0D12] text-[#0D0D0D] dark:text-[#ECECEC]"
            >
              <div className="w-full max-w-md rounded-3xl border border-[#E5E5E5] dark:border-[#262B38] bg-white dark:bg-[#141720] p-8 text-center shadow-sm space-y-5">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400 mx-auto flex items-center justify-center">
                  <Wrench className="w-6 h-6" />
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Scheduled Maintenance
                  </p>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
                    {branding.siteName} is updating
                  </h1>
                  <p className="text-sm text-[#5C5C5C] dark:text-[#A1A1AA] leading-relaxed">
                    {runtimeConfig.maintenanceMessage}
                  </p>
                </div>
                <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void loadBranding()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Check status</span>
                  </button>
                  <a
                    href={`mailto:${branding.supportEmail}`}
                    className="w-full sm:w-auto inline-flex items-center justify-center px-5 py-2.5 rounded-full border border-[#DCDCDC] dark:border-[#343A4A] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#1D2230] transition-colors"
                  >
                    Contact support
                  </a>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Keep UserWorkspace mounted once visited so switching to Legal or Admin Console and back never reloads chats or studios */}
        {workspaceMounted && !isMaintenanceActive && (
          <motion.div
            aria-hidden={routeKey !== 'workspace'}
            initial={false}
            animate={
              routeKey === 'workspace'
                ? { opacity: 1, scale: 1, display: 'block' }
                : { opacity: 0, scale: 0.992, transitionEnd: { display: 'none' } }
            }
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={{ pointerEvents: routeKey === 'workspace' ? 'auto' : 'none' }}
            className="h-full w-full max-w-full overflow-hidden will-change-transform"
          >
            <UserWorkspace
              user={user}
              firebaseUid={firebaseUid}
              siteName={branding.siteName}
              theme={theme}
              themePreference={themePreference}
              runtimeConfig={runtimeConfig}
              onToggleTheme={toggleTheme}
              onChangeThemePreference={handleSelectThemePreference}
              onUserUpdated={setUser}
              onLogout={() => void handleLogout()}
              onOpenAuth={openAuthModal}
              onOpenLegal={openLegalDoc}
              onOpenAdminPortal={
                user?.role === 'admin'
                  ? () => navigatePath(user.adminPortalPath || '/zelora-admin')
                  : undefined
              }
            />
          </motion.div>
        )}

        <AnimatePresence>
          {routeKey === 'workspace' && authModal.open && (
            <AuthView
              key="auth-modal"
              asModal
              siteName={branding.siteName}
              tagline={branding.tagline}
              theme={theme}
              onToggleTheme={toggleTheme}
              initialMode={authModal.mode}
              reasonMessage={authModal.reason}
              onAuthenticated={handleAuthenticated}
              onOpenLegal={openLegalDoc}
              onClose={() => setAuthModal((prev) => ({ ...prev, open: false }))}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {checkoutBanner && (
            <motion.div
              key="checkout-return-banner"
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.22 }}
              className="fixed top-3 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-24px)] max-w-md"
            >
              <div
                className={`rounded-2xl border px-4 py-3 shadow-lg backdrop-blur-md flex items-start gap-3 text-xs ${
                  checkoutBanner.status === 'success'
                    ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/95 dark:bg-[#13241C]/95 text-emerald-950 dark:text-emerald-100'
                    : checkoutBanner.status === 'canceled'
                    ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/95 dark:bg-[#261F12]/95 text-amber-950 dark:text-amber-100'
                    : 'border-red-300 dark:border-red-500/40 bg-red-50/95 dark:bg-[#261416]/95 text-red-950 dark:text-red-100'
                }`}
              >
                {checkoutBanner.status === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                )}
                <div className="flex-1 min-w-0 leading-relaxed">
                  <p className="font-semibold">
                    {checkoutBanner.status === 'success'
                      ? 'Payment received'
                      : checkoutBanner.status === 'canceled'
                      ? 'Checkout canceled'
                      : 'Payment could not be verified'}
                  </p>
                  <p className="mt-0.5 opacity-90">
                    {checkoutBanner.status === 'success'
                      ? 'Your subscription plan and credits are syncing automatically.'
                      : checkoutBanner.status === 'canceled'
                      ? 'No charge was made. You can upgrade anytime from Plans & Subscription.'
                      : 'Please try again or check your Billing History for details.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCheckoutBanner(null)}
                  aria-label="Dismiss payment notice"
                  className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
