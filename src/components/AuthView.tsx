import { useEffect, useRef, useState, type FormEvent } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Moon, Phone, Sun, X } from 'lucide-react';
import type { UserProfile } from '../../shared/types';
import { api, beginGoogleSignInFlow, endGoogleSignInFlow, setAuthToken } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import { ensureFirestoreUserProfile } from '../lib/firestoreSync';
import {
  authStepVariants,
  bottomSheetVariants,
  modalBackdropVariants,
  modalDialogVariants,
} from '../lib/motionConfig';
import type { LegalDocType } from './LegalPageView';

interface AuthViewProps {
  siteName: string;
  tagline: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (user: UserProfile) => void;
  asModal?: boolean;
  initialMode?: 'login' | 'register';
  reasonMessage?: string | null;
  onOpenLegal?: (doc: LegalDocType) => void;
  onOpenAdminPortal?: (portalPath: string) => void;
  onClose?: () => void;
}

type AuthStep =
  | 'landing'
  | 'email-otp'
  | 'email-login'
  | 'email-register'
  | 'phone-entry'
  | 'phone-otp'
  | 'phone-login'
  | 'phone-register'
  | 'password-reset';

function GoogleLogoSvg() {
  return (
    <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function deriveNameFromEmail(rawEmail: string): string {
  const local = rawEmail.split('@')[0] || '';
  const cleaned = local
    .replace(/[._+-]+/g, ' ')
    .replace(/\d+/g, ' ')
    .trim();
  if (cleaned.length < 2) return '';
  return cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 60);
}

export function AuthView({
  siteName,
  tagline,
  theme,
  onToggleTheme,
  onAuthenticated,
  asModal = false,
  initialMode = 'login',
  reasonMessage = null,
  onOpenLegal,
  onOpenAdminPortal,
  onClose,
}: AuthViewProps) {
  const [step, setStep] = useState<AuthStep>('landing');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpAccountExists, setOtpAccountExists] = useState(true);
  const [resetChannel, setResetChannel] = useState<'email' | 'phone'>('email');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [providerStatus, setProviderStatus] = useState<{
    emailOtpConfigured: boolean;
    phoneOtpConfigured: boolean;
  }>({ emailOtpConfigured: false, phoneOtpConfigured: false });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [portalPathRedirect, setPortalPathRedirect] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showEmailFormMobile, setShowEmailFormMobile] = useState(false);

  const emailInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setStep('landing');
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setShowPassword(false);
    setShowEmailFormMobile(false);
  }, [initialMode]);

  useEffect(() => {
    if (!asModal || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [asModal, onClose]);

  useEffect(() => {
    let active = true;
    api
      .getAuthProviders()
      .then((res) => {
        if (!active) return;
        setProviderStatus({
          emailOtpConfigured: Boolean(res.emailOtpConfigured),
          phoneOtpConfigured: Boolean(res.phoneOtpConfigured),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Direct Google / Gmail Sign-In — instant Firebase Auth, no OTP required
  const handleGoogleClick = async () => {
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setLoading(true);
    beginGoogleSignInFlow();
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await api.firebaseLogin({ idToken });
      if ('token' in res && res.user) {
        setAuthToken(res.token);
        void ensureFirestoreUserProfile(cred.user, {
          defaultModelId: res.user.defaultModelId,
          theme,
        }).catch(() => {});
        onAuthenticated(res.user);
      }
    } catch (err) {
      const payload = (err as Error & { payload?: { requiresPortal?: boolean; portalPath?: string } }).payload;
      if (payload?.requiresPortal) {
        setPortalPathRedirect(payload.portalPath || '/zelora-admin');
      }
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setNotice('Google sign-in popup was closed. Click again whenever you are ready.');
      } else if (code === 'auth/popup-blocked') {
        setError('Your browser blocked the Google sign-in popup. Please allow popups and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `Google Sign-In is not authorized for "${host}" in Firebase Authentication yet. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains, or sign in with email or phone below.`
        );
      } else if (
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported'
      ) {
        setError(
          'Your embedded browser blocked Google popup storage. Open the app in a full browser tab, allow third-party cookies/popups, or sign in with email or phone below.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
      }
    } finally {
      endGoogleSignInFlow();
      setLoading(false);
    }
  };

  const openEmailPasswordFlow = async (targetEmail: string) => {
    const res = await api.identifyAuth({ email: targetEmail });
    setEmail(targetEmail);
    setPassword('');
    setShowPassword(false);
    if (res.exists) {
      setStep('email-login');
    } else {
      if (!name.trim()) setName(deriveNameFromEmail(targetEmail));
      setStep('email-register');
    }
  };

  const openPhonePasswordFlow = async (targetPhone: string) => {
    const res = await api.identifyAuth({ phone: targetPhone });
    if (res.normalizedPhone) setPhone(res.normalizedPhone);
    setPassword('');
    setShowPassword(false);
    setStep(res.exists ? 'phone-login' : 'phone-register');
  };

  // Email Continue -> sends 6-digit OTP when email OTP delivery is configured, otherwise opens password login/signup seamlessly
  const handleEmailContinue = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) return;
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setLoading(true);
    try {
      if (providerStatus.emailOtpConfigured) {
        try {
          const res = await api.requestOtp({ channel: 'email', target: trimmed });
          setEmail(res.normalizedTarget);
          setOtpChallengeId(res.challengeId);
          setOtpAccountExists(res.exists);
          setOtpCode('');
          if (!res.exists && !name.trim()) {
            setName(deriveNameFromEmail(res.normalizedTarget));
          }
          setNotice(`We sent a 6-digit verification code to ${res.normalizedTarget}.`);
          setStep('email-otp');
          return;
        } catch (otpErr) {
          const payload = (otpErr as Error & { payload?: { code?: string } }).payload;
          if (payload?.code !== 'OTP_PROVIDER_UNCONFIGURED') {
            throw otpErr;
          }
        }
      }
      await openEmailPasswordFlow(trimmed);
    } catch (err) {
      const payload = (err as Error & { payload?: { requiresPortal?: boolean; portalPath?: string } }).payload;
      if (payload?.requiresPortal) {
        setPortalPathRedirect(payload.portalPath || '/zelora-admin');
      }
      setError(err instanceof Error ? err.message : 'Please enter a valid email address.');
    } finally {
      setLoading(false);
    }
  };

  // Phone Continue -> sends 6-digit SMS OTP when Twilio is configured, otherwise opens phone password login/signup seamlessly
  const handlePhoneContinue = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = phone.trim();
    if (!trimmed) return;
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setLoading(true);
    try {
      if (providerStatus.phoneOtpConfigured) {
        try {
          const res = await api.requestOtp({ channel: 'phone', target: trimmed });
          setPhone(res.normalizedTarget);
          setOtpChallengeId(res.challengeId);
          setOtpAccountExists(res.exists);
          setOtpCode('');
          setNotice(`We sent a 6-digit SMS code to ${res.normalizedTarget}.`);
          setStep('phone-otp');
          return;
        } catch (otpErr) {
          const payload = (otpErr as Error & { payload?: { code?: string } }).payload;
          if (payload?.code !== 'OTP_PROVIDER_UNCONFIGURED') {
            throw otpErr;
          }
        }
      }
      await openPhonePasswordFlow(trimmed);
    } catch (err) {
      const payload = (err as Error & { payload?: { requiresPortal?: boolean; portalPath?: string } }).payload;
      if (payload?.requiresPortal) {
        setPortalPathRedirect(payload.portalPath || '/zelora-admin');
      }
      setError(err instanceof Error ? err.message : 'Please enter a valid phone number.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setLoading(true);
    const channel: 'email' | 'phone' = step === 'email-otp' ? 'email' : 'phone';
    const target = channel === 'email' ? email : phone;
    try {
      const res = await api.verifyOtp({
        challengeId: otpChallengeId,
        channel,
        target,
        code: otpCode.trim(),
        name: !otpAccountExists ? name.trim() || undefined : undefined,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      const payload = (err as Error & { payload?: { requiresPortal?: boolean; portalPath?: string } }).payload;
      if (payload?.requiresPortal) {
        setPortalPathRedirect(payload.portalPath || '/zelora-admin');
      }
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    const channel: 'email' | 'phone' = step === 'email-otp' ? 'email' : 'phone';
    const target = channel === 'email' ? email : phone;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await api.requestOtp({ channel, target });
      setOtpChallengeId(res.challengeId);
      setOtpCode('');
      setNotice(`A new 6-digit code was sent to ${res.normalizedTarget}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend code.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompletePasswordAuth = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setLoading(true);
    try {
      let res: { token: string; user: UserProfile };
      if (step === 'email-login') {
        res = await api.login({ email, password });
      } else if (step === 'email-register') {
        res = await api.register({
          name: name.trim() || deriveNameFromEmail(email) || 'SostaAI User',
          email,
          password,
        });
      } else if (step === 'phone-login') {
        res = await api.phoneLogin({ phone, password });
      } else {
        res = await api.phoneRegister({
          name: name.trim() || 'SostaAI User',
          phone,
          password,
        });
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      const payload = (err as Error & { payload?: { requiresPortal?: boolean; portalPath?: string } }).payload;
      if (payload?.requiresPortal) {
        setPortalPathRedirect(payload.portalPath || '/zelora-admin');
      }
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleStartPasswordReset = async (channel: 'email' | 'phone') => {
    const target = channel === 'email' ? email.trim() : phone.trim();
    if (!target) {
      setError(channel === 'email' ? 'Enter your email address first.' : 'Enter your phone number first.');
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await api.requestPasswordReset({ channel, target });
      setResetChannel(channel);
      setOtpChallengeId(res.challengeId);
      setOtpCode('');
      setResetNewPassword('');
      setShowPassword(false);
      if (channel === 'email') setEmail(res.normalizedTarget);
      else setPhone(res.normalizedTarget);
      setNotice(`We sent a 6-digit reset code to ${res.normalizedTarget}.`);
      setStep('password-reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset code.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompletePasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const target = resetChannel === 'email' ? email : phone;
      const res = await api.confirmPasswordReset({
        channel: resetChannel,
        target,
        challengeId: otpChallengeId,
        code: otpCode.trim(),
        newPassword: resetNewPassword,
      });
      if ('passwordResetOnly' in res) {
        setResetNewPassword('');
        setOtpCode('');
        setStep('landing');
        setNotice(res.message || 'Password updated. Please sign in to continue.');
        return;
      }
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  };

  const resetToLanding = () => {
    setStep('landing');
    setError(null);
    setNotice(null);
    setPortalPathRedirect(null);
    setPassword('');
    setResetNewPassword('');
    setOtpCode('');
    setShowPassword(false);
  };

  const pillInputClass =
    'w-full h-[50px] px-5 rounded-full text-[16px] sm:text-[15px] bg-white dark:bg-[#1A1A1A] border border-[#D4D4D4] dark:border-[#3D3D3D] text-[#0D0D0D] dark:text-white placeholder:text-[#737373] dark:placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white transition-all duration-150';

  const socialPillBtnClass =
    'w-full h-[50px] px-5 rounded-full border border-[#D4D4D4] dark:border-[#3D3D3D] bg-white dark:bg-[#242424] hover:bg-[#F7F7F7] dark:hover:bg-[#2E2E2E] active:scale-[0.985] text-[15px] font-medium text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-2.5 transition-all duration-150 cursor-pointer';

  const primaryContinueBtnClass =
    'w-full h-[50px] px-5 rounded-full text-[15px] font-medium text-white bg-[#0D0D0D] hover:bg-[#242424] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] active:scale-[0.985] disabled:opacity-60 transition-all duration-150 inline-flex items-center justify-center gap-2 cursor-pointer';

  const cardContent = (
    <div
      role={asModal ? 'dialog' : undefined}
      aria-modal={asModal ? 'true' : undefined}
      aria-labelledby="auth-dialog-title"
      className={`w-full sm:max-w-[408px] bg-white dark:bg-[#212121] relative border border-[#EBEBEB] dark:border-[#323232] shadow-[0_24px_64px_rgba(0,0,0,0.22)] ${
        asModal
          ? 'rounded-t-[28px] sm:rounded-[28px] px-6 sm:px-8 pt-4 sm:pt-10 pb-[max(1.75rem,env(safe-area-inset-bottom))] sm:pb-8 max-h-[92dvh] overflow-y-auto'
          : 'rounded-[28px] px-6 sm:px-8 pt-9 pb-8'
      }`}
    >
      {/* Mobile Bottom-Sheet Grab Handle */}
      {asModal && (
        <div
          aria-hidden="true"
          className="w-10 h-1 rounded-full bg-[#DCDCDC] dark:bg-[#444444] mx-auto mb-5 sm:hidden"
        />
      )}

      {/* Top-Left Back Button on secondary steps */}
      {step !== 'landing' && (
        <button
          type="button"
          onClick={resetToLanding}
          aria-label="Back to login options"
          className="absolute top-4 sm:top-5 left-4 sm:left-5 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-full text-[#404040] dark:text-[#A1A1AA] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
      )}

      {/* Top-Right Close Button */}
      {asModal && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication modal"
          className="absolute top-4 sm:top-5 right-4 sm:right-5 min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-full text-[#0D0D0D] dark:text-[#A1A1AA] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] transition-colors"
        >
          <X className="w-[18px] h-[18px] stroke-[1.8]" />
        </button>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          variants={authStepVariants}
          initial="initial"
          animate="animate"
          exit="exit"
        >
      {/* STEP 1: Clean Unified Bottom Sheet (Mobile) & Modal (Desktop) */}
      {step === 'landing' && (
        <div>
          <div className="text-center mb-6 sm:mb-7 pt-1 sm:pt-0">
            <img
              src="/sostaai-logo.png"
              alt={siteName}
              referrerPolicy="no-referrer"
              className="w-14 h-14 mx-auto mb-3 rounded-[20%] shadow-sm object-cover"
            />
            <h1
              id="auth-dialog-title"
              className="font-display text-[26px] sm:text-[28px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white leading-tight"
            >
              {initialMode === 'register' ? 'Create your account' : 'Welcome back'}
            </h1>
            <p className="mt-2.5 text-[14.5px] sm:text-[15px] leading-[1.45] text-[#5C5C5C] dark:text-[#B4B4B8] max-w-[300px] mx-auto">
              {reasonMessage ||
                (initialMode === 'register'
                  ? 'Sign up to work with smarter models, create visuals, and save your chats.'
                  : 'Log in to work with smarter models, create visuals, and save your chats.')}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center leading-relaxed space-y-2"
            >
              <p>{error}</p>
              {portalPathRedirect && onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={() => onOpenAdminPortal(portalPathRedirect)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Open Admin Portal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-4 rounded-2xl border border-[#E5E5E5] dark:border-[#383838] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-4 py-2.5 text-xs text-[#3D3D3D] dark:text-[#D4D4D8] text-center leading-relaxed"
            >
              {notice}
            </div>
          )}

          {/* Stacked Pill Buttons (No Apple): Clean 3-pill mobile sheet + instant email on desktop */}
          <div className="space-y-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGoogleClick()}
              className={socialPillBtnClass}
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleLogoSvg />}
              <span>Continue with Google</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setError(null);
                setNotice(null);
                setStep('phone-entry');
              }}
              className={socialPillBtnClass}
            >
              <Phone className="w-[17px] h-[17px] shrink-0 stroke-[1.75]" />
              <span>Continue with phone</span>
            </button>

            {!showEmailFormMobile && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setShowEmailFormMobile(true);
                  setTimeout(() => emailInputRef.current?.focus(), 60);
                }}
                className={`sm:hidden ${socialPillBtnClass}`}
              >
                <span>Log in another way</span>
              </button>
            )}
          </div>

          {/* Email Form: always visible on desktop sm+, smoothly revealed on mobile via "Log in another way" */}
          <div className={showEmailFormMobile ? 'block' : 'hidden sm:block'}>
            <div className="my-5 flex items-center gap-3.5">
              <div className="h-px flex-1 bg-[#E5E5E5] dark:bg-[#343434]" />
              <span className="text-[12px] font-medium tracking-wider uppercase text-[#6B6B6B] dark:text-[#8E8E93]">
                OR
              </span>
              <div className="h-px flex-1 bg-[#E5E5E5] dark:bg-[#343434]" />
            </div>

            <form onSubmit={handleEmailContinue} className="space-y-3.5">
              <div>
                <label htmlFor="auth-email" className="sr-only">
                  Email address
                </label>
                <input
                  ref={emailInputRef}
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email address"
                  className={pillInputClass}
                />
              </div>

              <button type="submit" disabled={loading} className={primaryContinueBtnClass}>
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Continue</span>
              </button>
            </form>
          </div>

          {onOpenLegal && (
            <p className="mt-5 text-center text-[11.5px] text-[#737373] dark:text-[#8E8E93]">
              By continuing, you agree to our{' '}
              <button
                type="button"
                onClick={() => onOpenLegal('terms')}
                className="underline hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                Terms
              </button>{' '}
              and{' '}
              <button
                type="button"
                onClick={() => onOpenLegal('privacy')}
                className="underline hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                Privacy Policy
              </button>
              .
            </p>
          )}
        </div>
      )}

      {/* STEP 2: 6-Digit OTP Verification (Email or Phone) */}
      {(step === 'email-otp' || step === 'phone-otp') && (
        <div>
          <div className="text-center mb-6">
            <h1
              id="auth-dialog-title"
              className="font-display text-[24px] font-medium tracking-[-0.02em] text-[#0D0D0D] dark:text-white"
            >
              Enter verification code
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA]">
              {step === 'email-otp'
                ? 'Enter the 6-digit code sent to your email.'
                : 'Enter the 6-digit SMS code sent to your phone.'}
            </p>
          </div>

          <div className="mb-4 h-11 px-4 rounded-full border border-[#E5E5E5] dark:border-[#383838] bg-[#FAFAFA] dark:bg-[#1A1A1A] flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-mono text-[#262626] dark:text-[#E5E5E5]">
              {step === 'email-otp' ? email : phone}
            </span>
            <button
              type="button"
              onClick={() => setStep(step === 'email-otp' ? 'landing' : 'phone-entry')}
              className="text-xs font-medium text-[#0D0D0D] dark:text-white hover:underline shrink-0"
            >
              Edit
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center space-y-2"
            >
              <p>{error}</p>
              {portalPathRedirect && onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={() => onOpenAdminPortal(portalPathRedirect)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Open Admin Portal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-4 rounded-2xl border border-[#E5E5E5] dark:border-[#383838] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-4 py-2.5 text-xs text-[#3D3D3D] dark:text-[#D4D4D8] text-center"
            >
              {notice}
            </div>
          )}

          <form onSubmit={handleVerifyOtp} className="space-y-3.5">
            {!otpAccountExists && (
              <div>
                <label htmlFor="auth-otp-name" className="sr-only">
                  Full name
                </label>
                <input
                  id="auth-otp-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  className={pillInputClass}
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-otp-code" className="sr-only">
                6-digit verification code
              </label>
              <input
                id="auth-otp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className={`${pillInputClass} text-center font-mono text-lg tracking-[0.4em]`}
              />
            </div>

            <button
              type="submit"
              disabled={loading || otpCode.length < 6}
              className={primaryContinueBtnClass}
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Continue</span>
            </button>
          </form>

          <div className="mt-4 flex items-center justify-center gap-4 text-xs">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleResendOtp()}
              className="font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline cursor-pointer"
            >
              Resend code
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setError(null);
                setNotice(null);
                setLoading(true);
                try {
                  if (step === 'email-otp') {
                    await openEmailPasswordFlow(email);
                  } else {
                    await openPhonePasswordFlow(phone);
                  }
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to switch to password.');
                } finally {
                  setLoading(false);
                }
              }}
              className="font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline cursor-pointer"
            >
              Use password instead
            </button>
          </div>
        </div>
      )}

      {/* STEP 2A: Email Password Login or Sign Up */}
      {(step === 'email-login' || step === 'email-register') && (
        <div>
          <div className="text-center mb-6">
            <h1
              id="auth-dialog-title"
              className="font-display text-[24px] font-medium tracking-[-0.02em] text-[#0D0D0D] dark:text-white"
            >
              {step === 'email-login' ? 'Enter your password' : 'Create your account'}
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA]">
              {step === 'email-login'
                ? 'Welcome back — enter your password to continue.'
                : 'Add your name and password to create your free account.'}
            </p>
          </div>

          <div className="mb-4 h-11 px-4 rounded-full border border-[#E5E5E5] dark:border-[#383838] bg-[#FAFAFA] dark:bg-[#1A1A1A] flex items-center justify-between gap-2 text-sm">
            <span className="truncate text-[#262626] dark:text-[#E5E5E5]">{email}</span>
            <button
              type="button"
              onClick={resetToLanding}
              className="text-xs font-medium text-[#0D0D0D] dark:text-white hover:underline shrink-0"
            >
              Edit
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center space-y-2"
            >
              <p>{error}</p>
              {portalPathRedirect && onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={() => onOpenAdminPortal(portalPathRedirect)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Open Admin Portal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleCompletePasswordAuth} className="space-y-3.5">
            {step === 'email-register' && (
              <div>
                <label htmlFor="auth-name" className="sr-only">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  className={pillInputClass}
                />
              </div>
            )}

            <div className="relative">
              <label htmlFor="auth-password" className="sr-only">
                Password
              </label>
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                minLength={step === 'email-login' ? 1 : 8}
                autoComplete={step === 'email-login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={step === 'email-login' ? 'Password' : 'Create a password (min 8 chars)'}
                className={`${pillInputClass} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button type="submit" disabled={loading} className={primaryContinueBtnClass}>
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Continue</span>
            </button>
          </form>

          {step === 'email-login' && (
            <div className="mt-4 text-center">
              {providerStatus.emailOtpConfigured ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleStartPasswordReset('email')}
                  className="text-xs font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline transition-colors"
                >
                  Forgot password?
                </button>
              ) : (
                <p className="text-[11.5px] text-[#7A7A82] dark:text-[#8E8E93]">
                  Need help signing in? Continue with Google or contact support.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 2B: Continue with Phone */}
      {step === 'phone-entry' && (
        <div>
          <div className="text-center mb-6">
            <h1
              id="auth-dialog-title"
              className="font-display text-[24px] font-medium tracking-[-0.02em] text-[#0D0D0D] dark:text-white"
            >
              Continue with phone
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA]">
              Enter your mobile number with country code to continue.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center leading-relaxed"
            >
              {error}
            </div>
          )}

          <form onSubmit={handlePhoneContinue} className="space-y-3.5">
            <div>
              <label htmlFor="auth-phone" className="sr-only">
                Phone number
              </label>
              <input
                id="auth-phone"
                type="tel"
                required
                autoFocus
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+880 1XXX-XXXXXX"
                className={pillInputClass}
              />
            </div>

            <button type="submit" disabled={loading} className={primaryContinueBtnClass}>
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Continue</span>
            </button>
          </form>
        </div>
      )}

      {(step === 'phone-login' || step === 'phone-register') && (
        <div>
          <div className="text-center mb-6">
            <h1
              id="auth-dialog-title"
              className="font-display text-[24px] font-medium tracking-[-0.02em] text-[#0D0D0D] dark:text-white"
            >
              {step === 'phone-login' ? 'Enter your password' : 'Create phone account'}
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA]">
              {step === 'phone-login'
                ? 'Welcome back — enter your password to sign in.'
                : 'Add your name and password to finish signing up.'}
            </p>
          </div>

          <div className="mb-4 h-11 px-4 rounded-full border border-[#E5E5E5] dark:border-[#383838] bg-[#FAFAFA] dark:bg-[#1A1A1A] flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-mono text-[#262626] dark:text-[#E5E5E5]">{phone}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep('phone-entry');
              }}
              className="text-xs font-medium text-[#0D0D0D] dark:text-white hover:underline shrink-0"
            >
              Edit
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center space-y-2"
            >
              <p>{error}</p>
              {portalPathRedirect && onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={() => onOpenAdminPortal(portalPathRedirect)}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span>Open Admin Portal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <form onSubmit={handleCompletePasswordAuth} className="space-y-3.5">
            {step === 'phone-register' && (
              <div>
                <label htmlFor="auth-phone-name" className="sr-only">
                  Full name
                </label>
                <input
                  id="auth-phone-name"
                  type="text"
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  className={pillInputClass}
                />
              </div>
            )}

            <div className="relative">
              <label htmlFor="auth-phone-password" className="sr-only">
                Password
              </label>
              <input
                id="auth-phone-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus={step === 'phone-login'}
                minLength={step === 'phone-login' ? 1 : 8}
                autoComplete={step === 'phone-login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={step === 'phone-login' ? 'Password' : 'Create a password (min 8 chars)'}
                className={`${pillInputClass} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button type="submit" disabled={loading} className={primaryContinueBtnClass}>
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Continue</span>
            </button>
          </form>

          {step === 'phone-login' && (
            <div className="mt-4 text-center">
              {providerStatus.phoneOtpConfigured ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleStartPasswordReset('phone')}
                  className="text-xs font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline transition-colors"
                >
                  Forgot password?
                </button>
              ) : (
                <p className="text-[11.5px] text-[#7A7A82] dark:text-[#8E8E93]">
                  Need help signing in? Continue with Google or contact support.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 3: OTP-Verified Password Reset */}
      {step === 'password-reset' && (
        <div>
          <div className="text-center mb-6">
            <h1
              id="auth-dialog-title"
              className="font-display text-[24px] font-medium tracking-[-0.02em] text-[#0D0D0D] dark:text-white"
            >
              Reset your password
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA]">
              Enter the 6-digit code sent to{' '}
              <span className="font-medium text-[#0D0D0D] dark:text-white">
                {resetChannel === 'email' ? email : phone}
              </span>{' '}
              and choose a new password.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300 text-center"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-4 rounded-2xl border border-[#E5E5E5] dark:border-[#383838] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-4 py-2.5 text-xs text-[#3D3D3D] dark:text-[#D4D4D8] text-center"
            >
              {notice}
            </div>
          )}

          <form onSubmit={handleCompletePasswordReset} className="space-y-3.5">
            <div>
              <label htmlFor="reset-otp-code" className="sr-only">
                6-digit verification code
              </label>
              <input
                id="reset-otp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit code"
                className={`${pillInputClass} text-center font-mono text-lg tracking-[0.35em]`}
              />
            </div>

            <div className="relative">
              <label htmlFor="reset-new-password" className="sr-only">
                New password
              </label>
              <input
                id="reset-new-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={resetNewPassword}
                onChange={(e) => setResetNewPassword(e.target.value)}
                placeholder="New password (min 8 chars)"
                className={`${pillInputClass} pr-12`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading || otpCode.length < 6 || resetNewPassword.length < 8}
              className={primaryContinueBtnClass}
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Reset password &amp; sign in</span>
            </button>
          </form>

          <div className="mt-4 text-center">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleStartPasswordReset(resetChannel)}
              className="text-xs font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white underline transition-colors"
            >
              Resend code
            </button>
          </div>
        </div>
      )}
        </motion.div>
      </AnimatePresence>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
        <motion.div
          aria-hidden="true"
          variants={modalBackdropVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          onClick={onClose}
          className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
        />
        <motion.div
          variants={
            typeof window !== 'undefined' && window.innerWidth < 640
              ? bottomSheetVariants
              : modalDialogVariants
          }
          initial="initial"
          animate="animate"
          exit="exit"
          className="relative z-10 w-full sm:max-w-[408px]"
        >
          {cardContent}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F9F9F9] dark:bg-[#171717] text-[#0D0D0D] dark:text-[#ECECEC] px-6 py-12">
      <div className="w-full max-w-[408px] mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <img
              src="/sostaai-logo.png"
              alt={siteName}
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-[20%] shadow-xs object-cover shrink-0"
            />
            <div>
              <p className="font-display text-lg font-bold tracking-tight text-[#0D0D0D] dark:text-white">
                {siteName}
              </p>
              <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">{tagline}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="p-2 rounded-full border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#212121] text-[#5C5C5C] dark:text-[#D4D4D8] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
        {cardContent}
      </div>
    </div>
  );
}

