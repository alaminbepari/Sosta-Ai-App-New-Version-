import { useEffect, useState, type FormEvent } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react';
import type { UserProfile } from '../../shared/types';
import { api, beginGoogleSignInFlow, endGoogleSignInFlow, setAuthToken } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';

interface AdminPortalGateProps {
  siteName: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAdminAuthenticated: (user: UserProfile) => void;
  onReturnToUserApp: () => void;
}

export function AdminPortalGate({
  siteName,
  theme,
  onToggleTheme,
  onAdminAuthenticated,
  onReturnToUserApp,
}: AdminPortalGateProps) {
  const [checking, setChecking] = useState(true);
  const [canClaimAdmin, setCanClaimAdmin] = useState(false);
  const [requiresEnvPasscode, setRequiresEnvPasscode] = useState(false);
  const [requiresAccessPin, setRequiresAccessPin] = useState(false);
  const [adminGoogleOnly, setAdminGoogleOnly] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [bootstrapPasscode, setBootstrapPasscode] = useState('');
  const [accessPin, setAccessPin] = useState('');
  const [showAccessPin, setShowAccessPin] = useState(false);
  const [totpStep, setTotpStep] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [pendingGoogleIdToken, setPendingGoogleIdToken] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleIframeBlocked, setGoogleIframeBlocked] = useState(false);
  const [loading, setLoading] = useState(false);

  const isEmbeddedIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  useEffect(() => {
    let active = true;
    api
      .getBootstrapStatus()
      .then((st) => {
        if (!active) return;
        setCanClaimAdmin(st.canClaimAdmin);
        setRequiresEnvPasscode(st.requiresEnvPasscode);
        setRequiresAccessPin(Boolean(st.requiresAccessPin));
        setAdminGoogleOnly(Boolean(st.adminGoogleOnly));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (requiresAccessPin && !accessPin.trim()) {
      setError('Enter the Security Access PIN to continue.');
      return;
    }
    setLoading(true);
    try {
      if (canClaimAdmin) {
        const res = await api.claimAdmin({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          bootstrapPasscode: requiresEnvPasscode ? bootstrapPasscode : undefined,
          accessPin: requiresAccessPin ? accessPin.trim() : undefined,
        });
        setAuthToken(res.token);
        onAdminAuthenticated(res.user);
        return;
      }

      if (totpStep && pendingGoogleIdToken) {
        const res = await api.firebaseLogin({
          idToken: pendingGoogleIdToken,
          adminPortal: true,
          accessPin: requiresAccessPin ? accessPin.trim() : undefined,
          totpCode: totpCode.trim(),
        });
        if ('token' in res && res.user) {
          setPendingGoogleIdToken(null);
          setAuthToken(res.token);
          onAdminAuthenticated(res.user);
        }
        return;
      }

      const res = await api.adminLogin({
        email: email.trim().toLowerCase(),
        password,
        totpCode: totpStep ? totpCode.trim() : undefined,
        accessPin: requiresAccessPin ? accessPin.trim() : undefined,
      });

      if ('requiresTotp' in res && res.requiresTotp) {
        setTotpStep(true);
        setTotpCode('');
        return;
      }

      if ('token' in res && res.user) {
        setAuthToken(res.token);
        onAdminAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAdminSignIn = async () => {
    setError(null);
    setGoogleIframeBlocked(false);
    if (requiresAccessPin && !accessPin.trim()) {
      setError('Enter the Security Access PIN before signing in with Google.');
      return;
    }
    setGoogleLoading(true);
    beginGoogleSignInFlow();
    try {
      if (auth.currentUser) {
        await auth.signOut().catch(() => {});
      }
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken(true);
      const res = await api.firebaseLogin({
        idToken,
        adminPortal: true,
        accessPin: requiresAccessPin ? accessPin.trim() : undefined,
      });

      if ('requiresTotp' in res && res.requiresTotp) {
        setPendingGoogleIdToken(idToken);
        setTotpStep(true);
        setTotpCode('');
        return;
      }

      if ('token' in res && res.user) {
        setAuthToken(res.token);
        onAdminAuthenticated(res.user);
      }
    } catch (err) {
      await auth.signOut().catch(() => {});
      setPendingGoogleIdToken(null);
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError(null);
      } else if (code === 'auth/popup-blocked') {
        setGoogleIframeBlocked(true);
        setError('Pop-up was blocked by your browser. Open the Admin Portal in a new tab or use email & password.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `Google Sign-In is not authorized for "${host}" in Firebase Console. Add "${host}" to Authentication → Settings → Authorized domains, or sign in with email & password.`
        );
      } else if (
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported'
      ) {
        setGoogleIframeBlocked(true);
        setError(
          'Your embedded browser blocked Google popup storage. Open the Admin Portal in a new tab, allow popups/third-party cookies, or sign in with email & password.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Google administrator sign-in failed.');
      }
    } finally {
      endGoogleSignInFlow();
      setGoogleLoading(false);
    }
  };

  const inputClass =
    'w-full h-11 px-4 rounded-xl text-sm bg-white dark:bg-[#171717] border border-[#D9D9D9] dark:border-[#343434] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white transition-colors';

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F7F8] dark:bg-[#121214] text-[#0D0D0D] dark:text-[#ECECEC]">
      {/* Minimal Admin Portal Header */}
      <header className="h-14 px-6 border-b border-[#E5E5E5] dark:border-[#262629] bg-white/80 dark:bg-[#18181B]/80 backdrop-blur-md flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] flex items-center justify-center">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-sm font-bold tracking-tight">
            {siteName} Admin Portal
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onReturnToUserApp}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#27272A] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Workspace</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="p-2 rounded-lg text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#27272A] transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Centered Secure Admin Card */}
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[420px] rounded-3xl border border-[#E5E5E5] dark:border-[#2B2B30] bg-white dark:bg-[#1B1B1F] p-8 shadow-[0_16px_48px_rgba(0,0,0,0.08)] dark:shadow-none">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-11 h-11 rounded-2xl border border-[#E5E5E5] dark:border-[#323238] bg-[#F9F9FA] dark:bg-[#242429] flex items-center justify-center mb-4">
              {totpStep ? (
                <Smartphone className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              ) : (
                <Lock className="w-5 h-5 text-[#0D0D0D] dark:text-white" />
              )}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
              {totpStep
                ? 'Two-Factor Verification'
                : canClaimAdmin
                ? 'Initialize Administrator'
                : 'Administrator Sign In'}
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[#6B6B6B] dark:text-[#A1A1AA] max-w-[310px]">
              {totpStep
                ? 'Enter the 6-digit code from your Authenticator app to unlock this console.'
                : canClaimAdmin
                ? 'Complete one-time administrator setup with your email and a strong password.'
                : 'Sign in with your administrator email and password. All attempts are audited and rate-limited.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 space-y-2"
            >
              <p>{error}</p>
              {googleIframeBlocked && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold underline hover:opacity-80"
                >
                  <span>Open Admin Portal in New Tab</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {checking ? (
            <div className="py-10 flex items-center justify-center text-xs text-[#6B6B6B] dark:text-[#A1A1AA] gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Verifying portal security...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {requiresAccessPin && !totpStep && (
                <div>
                  <label
                    htmlFor="admin-portal-pin"
                    className="flex items-center gap-1.5 text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Security Access PIN</span>
                  </label>
                  <div className="relative">
                    <input
                      id="admin-portal-pin"
                      type={showAccessPin ? 'text' : 'password'}
                      required
                      autoComplete="off"
                      value={accessPin}
                      onChange={(e) => setAccessPin(e.target.value)}
                      placeholder="Enter secret portal access PIN"
                      className={`${inputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAccessPin((prev) => !prev)}
                      aria-label={showAccessPin ? 'Hide access PIN' : 'Show access PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                    >
                      {showAccessPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {totpStep ? (
                <>
                  <div>
                    <label
                      htmlFor="admin-portal-totp"
                      className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                    >
                      6-Digit Authenticator Code
                    </label>
                    <input
                      id="admin-portal-totp"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      autoFocus
                      autoComplete="one-time-code"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className={`${inputClass} text-center font-mono text-lg tracking-[0.35em]`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || totpCode.length !== 6}
                    className="w-full h-11 px-4 rounded-xl text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Verify &amp; Open Console</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTotpStep(false);
                      setTotpCode('');
                      setPendingGoogleIdToken(null);
                      setError(null);
                    }}
                    className="w-full py-2 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                  >
                    Back to credentials
                  </button>
                </>
              ) : (
                <>
                  {(!adminGoogleOnly || canClaimAdmin) && (
                    <>
                      {canClaimAdmin && (
                        <div>
                          <label
                            htmlFor="admin-portal-name"
                            className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                          >
                            Administrator Name
                          </label>
                          <input
                            id="admin-portal-name"
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Full name"
                            className={inputClass}
                          />
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="admin-portal-email"
                          className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                        >
                          Administrator Email
                        </label>
                        <input
                          id="admin-portal-email"
                          type="email"
                          required
                          autoComplete="username"
                          autoFocus={!requiresAccessPin}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="admin@domain.com"
                          className={inputClass}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="admin-portal-password"
                          className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                        >
                          {canClaimAdmin ? 'Create Strong Admin Password' : 'Password'}
                        </label>
                        <div className="relative">
                          <input
                            id="admin-portal-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={canClaimAdmin ? 12 : 1}
                            autoComplete={canClaimAdmin ? 'new-password' : 'current-password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={
                              canClaimAdmin
                                ? 'Min 12 chars (upper, lower, number, symbol)'
                                : 'Enter administrator password'
                            }
                            className={`${inputClass} pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        {canClaimAdmin && (
                          <p className="mt-1.5 text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                            Requires 12+ characters with uppercase, lowercase, number, and symbol.
                          </p>
                        )}
                      </div>

                      {canClaimAdmin && requiresEnvPasscode && (
                        <div>
                          <label
                            htmlFor="admin-portal-passcode"
                            className="block text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] mb-1.5"
                          >
                            Server Bootstrap Passcode
                          </label>
                          <input
                            id="admin-portal-passcode"
                            type="password"
                            required
                            value={bootstrapPasscode}
                            onChange={(e) => setBootstrapPasscode(e.target.value)}
                            placeholder="Configured in environment secrets"
                            className={inputClass}
                          />
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={loading || googleLoading}
                        className="w-full h-11 px-4 rounded-xl text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>
                          {canClaimAdmin
                            ? 'Initialize Admin Console'
                            : 'Sign in to Admin Console'}
                        </span>
                      </button>
                    </>
                  )}

                  <>
                    {(!adminGoogleOnly || canClaimAdmin) && (
                      <div className="relative py-1">
                        <div className="absolute inset-0 flex items-center">
                          <div className="w-full border-t border-[#E5E5E5] dark:border-[#2E2E34]" />
                        </div>
                        <div className="relative flex justify-center text-[11px]">
                          <span className="px-2.5 bg-white dark:bg-[#1B1B1F] text-[#7A7A82]">
                            {canClaimAdmin
                              ? 'or initialize directly with owner Google account'
                              : 'or verify with owner account'}
                          </span>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={loading || googleLoading}
                      onClick={() => void handleGoogleAdminSignIn()}
                      className="w-full h-11 px-4 rounded-xl text-sm font-medium border border-[#D9D9D9] dark:border-[#34343B] bg-white dark:bg-[#17171A] hover:bg-[#F5F5F7] dark:hover:bg-[#222227] text-[#0D0D0D] dark:text-white disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      {googleLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                          />
                        </svg>
                      )}
                      <span>Continue with Google (Admin)</span>
                    </button>

                    {!canClaimAdmin && !adminGoogleOnly && (
                      <p className="text-[11px] text-center leading-relaxed text-[#7A7A82] dark:text-[#8E8E93]">
                        No admin password set yet? Sign in with Google first, then set an Admin Password in Settings → Security.
                      </p>
                    )}

                    {isEmbeddedIframe && typeof window !== 'undefined' && (
                      <div className="pt-1 text-center">
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline"
                        >
                          <span>Open Admin Portal in New Tab (recommended for Google Sign-In)</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </>
                </>
              )}
            </form>
          )}
        </div>
      </main>
    </div>
  );
}


