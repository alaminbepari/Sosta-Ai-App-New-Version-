import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  evaluateAdminLoginPolicy,
  getNextCycleDate,
  isOwnerAdminEmail,
  OWNER_ADMIN_EMAILS,
  validatePhoneInput,
  validateRegistrationInput,
  validateStrongAdminPassword,
} from '../../shared/billingLogic';
import type { UserProfile } from '../../shared/types';
import { db, getRuntimeConfig, getSystemSettings, removeDeletedUserEmail } from '../db';
import { scheduleBackgroundAdminCloudSync } from '../cloudPersistence';
import { refreshUserBillingCycleIfDue, getUserCreditQuotaSnapshot } from '../creditService';
import { getUserQuotaStatus } from '../quotaService';
import {
  checkFreeCreditEligibility,
  extractDeviceFingerprint,
  generateReferralCode,
} from '../abuseGuard';
import {
  authenticateSessionToken,
  clearSessionCookie,
  createRateLimiter,
  createSession,
  extractBearerToken,
  hashPassword,
  hashSessionToken,
  markTokenRevoked,
  requireAuth,
  revokeUserSessions,
  setSessionCookie,
  verifyPassword,
} from '../security';
import {
  clearAdminFirebaseTokenBySessionHash,
  setAdminFirebaseToken,
  verifyFirebaseIdToken,
} from '../firebaseVerify';
import {
  createAndSendOtpChallenge,
  getOtpDeliveryStatus,
  verifyOtpChallenge,
} from '../otpService';
import {
  checkAdminLockout,
  clearAdminLoginFailures,
  getActiveAdminPortalPath,
  getClientIp,
  isAdminAccessPinRequired,
  logAdminSecurityEvent,
  matchesActiveAdminPortalPath,
  recordAdminLoginFailure,
  verifyAdminAccessPin,
  verifyTotpCode,
} from '../adminSecurity';

export const authRouter = Router();

const authRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'auth',
});

const adminAuthRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 12,
  keyPrefix: 'admin-auth',
});

const sessionRefreshRateLimit = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'session-refresh',
});

function resolveDefaultFreeCredits(
  rawSetting: string | undefined,
  planMonthlyCredits: number | undefined
): number {
  if (rawSetting !== undefined && rawSetting.trim() !== '') {
    const parsed = Number(rawSetting);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return planMonthlyCredits ?? 100_000;
}

export async function loadUserProfile(userId: string): Promise<UserProfile | null> {
  await refreshUserBillingCycleIfDue(userId);
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.credits_balance, COALESCE(u.topup_credits, 0) as topup_credits, u.plan_id,
              u.billing_cycle, u.cycle_renews_at, u.default_model_id, u.has_password, u.created_at,
              p.name as plan_name, p.slug as plan_slug, p.monthly_credits as plan_monthly_credits
       FROM users u
       JOIN subscription_plans p ON p.id = u.plan_id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        id: string;
        email: string;
        name: string;
        role: 'user' | 'admin';
        status: 'active' | 'suspended';
        credits_balance: number;
        topup_credits: number;
        plan_id: string;
        billing_cycle: 'monthly' | 'yearly';
        cycle_renews_at: string;
        default_model_id: string;
        has_password: number;
        created_at: string;
        plan_name: string;
        plan_slug: string;
        plan_monthly_credits: number;
      }
    | undefined;

  if (!row) return null;
  const creditSnap = await getUserCreditQuotaSnapshot(row.id);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    creditsBalance: row.credits_balance,
    topupCredits: Number(row.topup_credits ?? 0),
    dailyCreditsUsed: creditSnap?.dailyCreditsUsed ?? 0,
    dailyCreditLimit: creditSnap?.dailyCreditLimit ?? 7500,
    weeklyCreditsUsed: creditSnap?.weeklyCreditsUsed ?? 0,
    weeklyCreditLimit: creditSnap?.weeklyCreditLimit ?? 37500,
    planId: row.plan_id,
    planName: row.plan_name,
    planSlug: row.plan_slug,
    planMonthlyCredits: row.plan_monthly_credits,
    billingCycle: row.billing_cycle,
    cycleRenewsAt: row.cycle_renews_at,
    defaultModelId: row.default_model_id,
    hasPassword: row.has_password !== 0,
    createdAt: row.created_at,
    quotaStatus: await getUserQuotaStatus(row.id),
    ...(row.role === 'admin' ? { adminPortalPath: await getActiveAdminPortalPath() } : {}),
  };
}


authRouter.get('/portal-access', async (req, res) => {
  const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
  res.json({ allowed: await matchesActiveAdminPortalPath(rawPath) });
});

authRouter.get('/bootstrap-status', async (_req, res) => {
  const adminCount = (
    await db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
  ).c;
  const ownerPlaceholders = OWNER_ADMIN_EMAILS.map(() => '?').join(', ');
  const ownerAdmin = await db
    .prepare(`SELECT id FROM users WHERE LOWER(email) IN (${ownerPlaceholders}) AND role = 'admin' LIMIT 1`)
    .get(...OWNER_ADMIN_EMAILS);
  const envPasscodeConfigured = Boolean(
    process.env.ADMIN_BOOTSTRAP_PASSCODE && process.env.ADMIN_BOOTSTRAP_PASSCODE.trim().length > 0
  );
  const canClaimAdmin = adminCount === 0 || !ownerAdmin;
  res.json({
    hasAdmin: adminCount > 0,
    canClaimAdmin,
    ownerAdminExists: Boolean(ownerAdmin),
    requiresEnvPasscode: envPasscodeConfigured,
    requiresAccessPin: isAdminAccessPinRequired(),
    adminGoogleOnly: (await getSystemSettings()).adminGoogleOnly === 'true',
  });
});

authRouter.get('/providers', async (_req, res) => {
  const otp = getOtpDeliveryStatus();
  res.json({
    googleConfigured: true,
    phoneEnabled: true,
    emailEnabled: true,
    emailOtpConfigured: otp.emailOtpConfigured,
    phoneOtpConfigured: otp.phoneOtpConfigured,
  });
});

const firebaseLoginSchema = z.object({
  idToken: z.string().min(20).max(8192),
  adminPortal: z.boolean().optional(),
  accessPin: z.string().max(128).optional(),
  totpCode: z.string().max(12).optional(),
});

authRouter.post('/firebase', authRateLimit, async (req, res) => {
  const parsed = firebaseLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A valid Firebase ID token is required.' });
    return;
  }

  const isAdminPortalRequest = Boolean(parsed.data.adminPortal);
  const clientIp = getClientIp(req);

  if (isAdminPortalRequest) {
    const ipLock = await checkAdminLockout(clientIp);
    if (ipLock.locked) {
      res.setHeader('Retry-After', String(ipLock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed administrator attempts. Try again in ${Math.ceil(ipLock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }
    if (isAdminAccessPinRequired() && !verifyAdminAccessPin(parsed.data.accessPin)) {
      await recordAdminLoginFailure(clientIp);
      await logAdminSecurityEvent({
        eventType: 'admin_google_pin_failed',
        ip: clientIp,
        success: false,
        details: 'Invalid Security Access PIN during Google admin sign-in',
      });
      res.status(401).json({ error: 'Invalid administrator security PIN.' });
      return;
    }
  }

  let decoded;
  try {
    decoded = await verifyFirebaseIdToken(parsed.data.idToken);
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Unable to verify Google sign-in token.',
    });
    return;
  }

  const normalizedEmail = (decoded.email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    res.status(400).json({ error: 'Google account did not provide an email address.' });
    return;
  }
  if (!decoded.email_verified) {
    res.status(403).json({ error: 'Please verify your Google email address before signing in.' });
    return;
  }

  const isOwnerAdmin = isOwnerAdminEmail(normalizedEmail);
  const existingUser = await db
    .prepare('SELECT id, status, role, totp_secret, totp_enabled FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | {
        id: string;
        status: string;
        role: 'user' | 'admin';
        totp_secret: string | null;
        totp_enabled: number;
      }
    | undefined;

  if (isAdminPortalRequest) {
    const accountLock = await checkAdminLockout(clientIp, normalizedEmail);
    if (accountLock.locked) {
      res.setHeader('Retry-After', String(accountLock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed administrator attempts. Account locked for ${Math.ceil(accountLock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }

    const authorizedAdmin =
      isOwnerAdmin || (existingUser && existingUser.role === 'admin');
    if (!authorizedAdmin) {
      await recordAdminLoginFailure(clientIp, normalizedEmail);
      logAdminSecurityEvent({
        eventType: 'admin_google_denied',
        email: normalizedEmail,
        ip: clientIp,
        success: false,
        details: 'Non-administrator Google account attempted Admin Portal access',
      });
      res.status(403).json({
        error: `The Google account (${normalizedEmail}) does not have administrator privileges. Please select the authorized owner Google account.`,
      });
      return;
    }

    if (existingUser && existingUser.status === 'suspended') {
      res.status(403).json({ error: 'This administrator account is suspended.' });
      return;
    }

    if (existingUser && existingUser.totp_enabled === 1 && existingUser.totp_secret) {
      if (!parsed.data.totpCode || !parsed.data.totpCode.trim()) {
        res.json({ requiresTotp: true });
        return;
      }
      if (!verifyTotpCode(existingUser.totp_secret, parsed.data.totpCode)) {
        const fail = await recordAdminLoginFailure(clientIp, normalizedEmail);
        await logAdminSecurityEvent({
          eventType: 'admin_2fa_failed',
          email: normalizedEmail,
          ip: clientIp,
          success: false,
          details: fail.locked
            ? 'Invalid 2FA authenticator code during Google admin sign-in (locked 15m)'
            : 'Invalid 2FA authenticator code during Google admin sign-in',
        });
        res.status(fail.locked ? 429 : 401).json({
          error: fail.locked
            ? 'Too many failed attempts. Administrator sign-in is locked for 15 minutes.'
            : 'Invalid 6-digit authenticator code.',
        });
        return;
      }
    }
  } else if (isOwnerAdmin || existingUser?.role === 'admin') {
    // Prevent bypassing admin lockout, Access PIN, or 2FA via standard Google sign-in
    const accountLock = await checkAdminLockout(clientIp, normalizedEmail);
    if (accountLock.locked) {
      res.setHeader('Retry-After', String(accountLock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed administrator attempts. Account locked for ${Math.ceil(accountLock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }

    const policy = evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'google',
      viaAdminPortal: false,
      adminGoogleOnly: (await getSystemSettings()).adminGoogleOnly === 'true',
      totpEnabled: Boolean(existingUser && existingUser.totp_enabled === 1 && existingUser.totp_secret),
      accessPinRequired: isAdminAccessPinRequired(),
    });
    if (!policy.allowed) {
      await logAdminSecurityEvent({
        eventType: 'admin_standard_login_blocked',
        email: normalizedEmail,
        ip: clientIp,
        success: false,
        details: 'Admin Google sign-in outside Admin Portal blocked due to active 2FA/PIN',
      });
      res.status(policy.status ?? 403).json({
        error: policy.error,
        ...(policy.requiresPortal
          ? { requiresPortal: true, portalPath: await getActiveAdminPortalPath() }
          : {}),
      });
      return;
    }
  }

  if (existingUser) {
    if (existingUser.status === 'suspended') {
      res.status(403).json({ error: 'This account is suspended. Please contact an administrator.' });
      return;
    }
    let effectiveRole: 'user' | 'admin' = existingUser.role;
    if (isOwnerAdmin && existingUser.role !== 'admin') {
      await db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        existingUser.id
      );
      effectiveRole = 'admin';
    }
    if (isAdminPortalRequest) {
      await clearAdminLoginFailures(clientIp, normalizedEmail);
      await logAdminSecurityEvent({
        eventType: 'admin_google_login',
        email: normalizedEmail,
        ip: clientIp,
        success: true,
        details:
          existingUser.totp_enabled === 1
            ? 'Verified Google + 2FA admin login (4h session)'
            : 'Verified Google admin login (4h session)',
      });
    }
    const session = await createSession(existingUser.id, {
      role: effectiveRole,
      revokeExisting: isAdminPortalRequest,
    });
    if (effectiveRole === 'admin' || isOwnerAdmin) {
      setAdminFirebaseToken({
        idToken: parsed.data.idToken,
        decoded,
        userId: existingUser.id,
        sessionTokenHash: hashSessionToken(session.token),
      });
    }
    const user = await loadUserProfile(existingUser.id);
    setSessionCookie(req, res, session.token, session.maxAgeSec);
    scheduleBackgroundAdminCloudSync(400);
    res.json({ token: session.token, expiresAt: session.expiresAt, user });
    return;
  }

  const settings = await getSystemSettings();
  if (settings.allowRegistration === 'false' && !isOwnerAdmin) {
    res.status(403).json({ error: 'New account registration is currently disabled by the administrator.' });
    return;
  }

  const targetPlan = await db
    .prepare(
      isOwnerAdmin
        ? "SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'pro' OR id = 'plan-pro' LIMIT 1"
        : "SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'free' LIMIT 1"
    )
    .get() as { id: string; monthly_credits: number } | undefined;
  const planId = targetPlan?.id ?? 'plan-free';
  const deviceId = extractDeviceFingerprint(req);
  const eligibility = await checkFreeCreditEligibility({
    email: normalizedEmail,
    deviceId,
    ip: clientIp,
    isOwnerAdmin,
  });
  const baseFreeCredits = isOwnerAdmin
    ? targetPlan?.monthly_credits ?? 9000
    : resolveDefaultFreeCredits(settings.defaultFreeCredits, targetPlan?.monthly_credits);
  const defaultCredits = isOwnerAdmin || eligibility.eligible ? baseFreeCredits : 0;

  const userId = 'usr-' + crypto.randomUUID();
  const referralCode = generateReferralCode();
  const displayName =
    (typeof decoded.name === 'string' && decoded.name.trim()) ||
    normalizedEmail.split('@')[0] ||
    'SostaAI User';
  const nowIso = new Date().toISOString();
  const nextRenewal = getNextCycleDate('monthly');
  const randomPassword = crypto.randomBytes(32).toString('hex');

  const defaultModelId = (await getRuntimeConfig()).defaultNewUserModelId || 'mdl-or-gpt6-luna';

  const result = await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO users (
        id, email, name, password_hash, role, status, credits_balance, plan_id,
        billing_cycle, cycle_renews_at, default_model_id, has_password,
        canonical_email, signup_ip, device_id, referral_code, free_credits_granted,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, 'monthly', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      normalizedEmail,
      displayName.slice(0, 80),
      hashPassword(randomPassword),
      isOwnerAdmin ? 'admin' : 'user',
      defaultCredits,
      planId,
      nextRenewal,
      defaultModelId,
      eligibility.canonicalEmail,
      clientIp || null,
      deviceId || null,
      referralCode,
      defaultCredits > 0 ? 1 : 0,
      nowIso,
      nowIso
    );

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, 'monthly', 'active', 'manual', NULL, ?, ?, ?, ?)
    `).run('sub-' + crypto.randomUUID(), userId, planId, nowIso, nextRenewal, nowIso, nowIso);

    if (defaultCredits > 0) {
      await db.prepare(`
        INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
        VALUES (?, ?, ?, ?, 'cycle_reset', 'Welcome monthly credit grant', ?, ?)
      `).run('ctx-' + crypto.randomUUID(), userId, defaultCredits, defaultCredits, `welcome:${userId}`, nowIso);
    }
  });

  await removeDeletedUserEmail(normalizedEmail);

  if (isAdminPortalRequest && isOwnerAdmin) {
    await clearAdminLoginFailures(clientIp, normalizedEmail);
    await logAdminSecurityEvent({
      eventType: 'admin_google_login',
      email: normalizedEmail,
      ip: clientIp,
      success: true,
      details: 'Owner Google admin account initialized and signed in (4h session)',
    });
  }

  const session = await createSession(userId, {
    role: isOwnerAdmin ? 'admin' : 'user',
  });
  if (isOwnerAdmin) {
    setAdminFirebaseToken({
      idToken: parsed.data.idToken,
      decoded,
      userId,
      sessionTokenHash: hashSessionToken(session.token),
    });
  }
  const user = await loadUserProfile(userId);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  scheduleBackgroundAdminCloudSync(400);
  res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
});

const otpRequestSchema = z.object({
  channel: z.enum(['email', 'phone']),
  target: z.string().min(3).max(254),
});

authRouter.post('/otp/request', authRateLimit, async (req, res) => {
  const parsed = otpRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address or phone number.' });
    return;
  }

  let normalizedTarget = '';
  let exists = false;

  if (parsed.data.channel === 'email') {
    const emailCheck = z.string().email().safeParse(parsed.data.target.trim().toLowerCase());
    if (!emailCheck.success) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    normalizedTarget = emailCheck.data;
    exists = Boolean(await db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedTarget));
  } else {
    const phoneCheck = validatePhoneInput(parsed.data.target);
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }
    normalizedTarget = phoneCheck.normalized;
    exists = Boolean(await db.prepare('SELECT id FROM users WHERE phone = ?').get(normalizedTarget));
  }

  const settings = await getSystemSettings();
  const siteName = settings.siteName || 'SostaAI';

  try {
    const result = await createAndSendOtpChallenge({
      channel: parsed.data.channel,
      target: normalizedTarget,
      siteName,
    });
    res.json({
      challengeId: result.challengeId,
      normalizedTarget,
      exists,
      expiresInSeconds: result.expiresInSeconds,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send OTP code.';
    const unconfigured = msg.includes('not configured on this server');
    res.status(unconfigured ? 503 : 502).json({
      code: unconfigured ? 'OTP_PROVIDER_UNCONFIGURED' : 'OTP_DELIVERY_FAILED',
      error: msg,
      normalizedTarget,
      exists,
    });
  }
});

const otpVerifySchema = z.object({
  challengeId: z.string().min(4).max(128),
  channel: z.enum(['email', 'phone']),
  target: z.string().min(3).max(254),
  code: z.string().min(6).max(10),
  name: z.string().min(2).max(80).optional(),
});

authRouter.post('/otp/verify', authRateLimit, async (req, res) => {
  const parsed = otpVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter the 6-digit verification code.' });
    return;
  }

  let normalizedTarget = '';
  if (parsed.data.channel === 'email') {
    normalizedTarget = parsed.data.target.trim().toLowerCase();
  } else {
    const phoneCheck = validatePhoneInput(parsed.data.target);
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }
    normalizedTarget = phoneCheck.normalized;
  }

  const check = await verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    channel: parsed.data.channel,
    target: normalizedTarget,
    code: parsed.data.code,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return;
  }

  const existing = (
    parsed.data.channel === 'email'
      ? await db
          .prepare('SELECT id, email, status, role, totp_enabled, totp_secret FROM users WHERE email = ?')
          .get(normalizedTarget)
      : await db
          .prepare('SELECT id, email, status, role, totp_enabled, totp_secret FROM users WHERE phone = ?')
          .get(normalizedTarget)
  ) as
    | {
        id: string;
        email: string;
        status: string;
        role: 'user' | 'admin';
        totp_enabled: number;
        totp_secret: string | null;
      }
    | undefined;

  if (existing) {
    if (existing.status === 'suspended') {
      res.status(403).json({ error: 'This account is suspended. Please contact an administrator.' });
      return;
    }
    const isAdminAccount =
      existing.role === 'admin' ||
      (parsed.data.channel === 'email' && isOwnerAdminEmail(normalizedTarget));

    if (isAdminAccount) {
      const clientIp = getClientIp(req);
      const lock = await checkAdminLockout(clientIp, existing.email);
      if (lock.locked) {
        res.setHeader('Retry-After', String(lock.retryAfterSec));
        res.status(429).json({
          error: `Too many failed administrator attempts. Account locked for ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
        });
        return;
      }
      const policy = evaluateAdminLoginPolicy({
        isAdmin: true,
        method: 'otp',
        viaAdminPortal: false,
        adminGoogleOnly: (await getSystemSettings()).adminGoogleOnly === 'true',
        totpEnabled: Boolean(existing.totp_enabled === 1 && existing.totp_secret),
        accessPinRequired: isAdminAccessPinRequired(),
      });
      if (!policy.allowed) {
        await logAdminSecurityEvent({
          eventType: 'admin_otp_login_blocked',
          email: existing.email,
          ip: clientIp,
          success: false,
          details: policy.error || 'Admin OTP sign-in blocked by security policy',
        });
        res.status(policy.status ?? 403).json({
          error: policy.error,
          ...(policy.requiresPortal
            ? { requiresPortal: true, portalPath: await getActiveAdminPortalPath() }
            : {}),
        });
        return;
      }
    }

    let effectiveRole: 'user' | 'admin' = existing.role;
    if (parsed.data.channel === 'email' && isOwnerAdminEmail(normalizedTarget) && existing.role !== 'admin') {
      await db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        existing.id
      );
      effectiveRole = 'admin';
    }
    const session = await createSession(existing.id, { role: effectiveRole });
    const user = await loadUserProfile(existing.id);
    setSessionCookie(req, res, session.token, session.maxAgeSec);
    res.json({ token: session.token, expiresAt: session.expiresAt, user });
    return;
  }

  const settings = await getSystemSettings();
  const isOwnerAdmin = parsed.data.channel === 'email' && isOwnerAdminEmail(normalizedTarget);
  if (settings.allowRegistration === 'false' && !isOwnerAdmin) {
    res.status(403).json({ error: 'New account registration is currently disabled by the administrator.' });
    return;
  }

  const targetPlan = await db
    .prepare(
      isOwnerAdmin
        ? "SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'pro' OR id = 'plan-pro' LIMIT 1"
        : "SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'free' LIMIT 1"
    )
    .get() as { id: string; monthly_credits: number } | undefined;
  const planId = targetPlan?.id ?? 'plan-free';
  const defaultCredits = isOwnerAdmin
    ? targetPlan?.monthly_credits ?? 9000
    : resolveDefaultFreeCredits(settings.defaultFreeCredits, targetPlan?.monthly_credits);

  const userId = 'usr-' + crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const nextRenewal = getNextCycleDate('monthly');
  const emailValue =
    parsed.data.channel === 'email'
      ? normalizedTarget
      : `phone_${normalizedTarget.replace(/\D/g, '')}@phone.sostaai.local`;
  const phoneValue = parsed.data.channel === 'phone' ? normalizedTarget : null;
  const fallbackName =
    parsed.data.name?.trim() ||
    (parsed.data.channel === 'email' ? normalizedTarget.split('@')[0] : 'SostaAI User');
  const randomPassword = crypto.randomBytes(32).toString('hex');

  const defaultModelId = (await getRuntimeConfig()).defaultNewUserModelId || 'mdl-or-gpt6-luna';

  const result = await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO users (
        id, email, phone, name, password_hash, role, status, credits_balance, plan_id,
        billing_cycle, cycle_renews_at, default_model_id, has_password, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, 'monthly', ?, ?, 0, ?, ?)
    `).run(
      userId,
      emailValue,
      phoneValue,
      fallbackName.slice(0, 80),
      hashPassword(randomPassword),
      isOwnerAdmin ? 'admin' : 'user',
      defaultCredits,
      planId,
      nextRenewal,
      defaultModelId,
      nowIso,
      nowIso
    );

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, 'monthly', 'active', 'manual', NULL, ?, ?, ?, ?)
    `).run('sub-' + crypto.randomUUID(), userId, planId, nowIso, nextRenewal, nowIso, nowIso);

    await db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, 'cycle_reset', 'Welcome monthly credit grant', ?, ?)
    `).run('ctx-' + crypto.randomUUID(), userId, defaultCredits, defaultCredits, `welcome:${userId}`, nowIso);
  });

  const session = await createSession(userId, { role: isOwnerAdmin ? 'admin' : 'user' });
  const user = await loadUserProfile(userId);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  await removeDeletedUserEmail(emailValue);
  scheduleBackgroundAdminCloudSync(400);
  res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
});

const identifySchema = z
  .object({
    email: z.string().email().optional(),
    phone: z.string().min(5).max(32).optional(),
  })
  .refine((v) => Boolean(v.email || v.phone), {
    message: 'Please provide an email address or phone number.',
  });

authRouter.post('/identify', authRateLimit, async (req, res) => {
  const parsed = identifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid identifier.' });
    return;
  }

  if (parsed.data.email) {
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const row = await db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    res.json({ exists: Boolean(row), method: 'email' });
    return;
  }

  const phoneCheck = validatePhoneInput(parsed.data.phone || '');
  if (!phoneCheck.valid) {
    res.status(400).json({ error: phoneCheck.error });
    return;
  }
  const row = await db.prepare('SELECT id FROM users WHERE phone = ?').get(phoneCheck.normalized);
  res.json({ exists: Boolean(row), method: 'phone', normalizedPhone: phoneCheck.normalized });
});

const claimAdminSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  password: z.string().min(12).max(128),
  bootstrapPasscode: z.string().optional(),
  accessPin: z.string().max(128).optional(),
});

authRouter.post('/claim-admin', adminAuthRateLimit, async (req, res) => {
  const clientIp = getClientIp(req);
  const lock = await checkAdminLockout(clientIp);
  if (lock.locked) {
    res.setHeader('Retry-After', String(lock.retryAfterSec));
    res.status(429).json({
      error: `Too many failed administrator attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
    });
    return;
  }

  const parsed = claimAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin setup details.' });
    return;
  }

  const { name, email, password, bootstrapPasscode, accessPin } = parsed.data;
  const normalizedEmail = email.trim().toLowerCase();

  const pwCheck = validateStrongAdminPassword(password);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }

  if (isAdminAccessPinRequired() && !verifyAdminAccessPin(accessPin)) {
    await recordAdminLoginFailure(clientIp, normalizedEmail);
    logAdminSecurityEvent({
      eventType: 'admin_claim_pin_failed',
      email: normalizedEmail,
      ip: clientIp,
      success: false,
      details: 'Invalid Admin Access PIN during setup',
    });
    res.status(403).json({ error: 'Invalid administrator security PIN.' });
    return;
  }

  const configuredPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
  if (configuredPasscode) {
    if (!bootstrapPasscode || bootstrapPasscode !== configuredPasscode) {
      await recordAdminLoginFailure(clientIp, normalizedEmail);
      res.status(403).json({ error: 'Invalid server admin bootstrap passcode.' });
      return;
    }
  }

  const result = await db.transaction(async () => {
    const adminCount = (
      await db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    const ownerAdminRow = await db
      .prepare("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND role = 'admin' LIMIT 1")
      .get(normalizedEmail);
    const isOwnerClaim = isOwnerAdminEmail(normalizedEmail) && !ownerAdminRow;

    if (!isOwnerClaim && !configuredPasscode) {
      return {
        error:
          adminCount > 0
            ? 'Administrator setup is locked. Please sign in with an authorized administrator account.'
            : 'Initial administrator setup is restricted to the platform owner account. Please use the owner email or Google sign-in.',
        status: 403 as const,
      };
    }

    if (adminCount > 0 && !isOwnerClaim && !configuredPasscode) {
      return {
        error: 'Administrator setup is locked. Please sign in with an authorized administrator account.',
        status: 409 as const,
      };
    }

    const existing = await db.prepare('SELECT id, role FROM users WHERE email = ?').get(normalizedEmail) as
      | { id: string; role: string }
      | undefined;
    if (existing) {
      if (isOwnerClaim) {
        await db.prepare("UPDATE users SET name = ?, password_hash = ?, has_password = 1, role = 'admin', updated_at = ? WHERE id = ?").run(
          name.trim(),
          hashPassword(password),
          new Date().toISOString(),
          existing.id
        );
        return { userId: existing.id, status: 200 as const };
      }
      return { error: 'An account with this email already exists.', status: 409 as const };
    }

    const proPlan = await db
      .prepare("SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'pro' OR id = 'plan-pro' LIMIT 1")
      .get() as { id: string; monthly_credits: number } | undefined;
    const planId = proPlan?.id ?? 'plan-free';
    const initialCredits = proPlan?.monthly_credits ?? 9000;

    const userId = 'usr-' + crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const nextRenewal = getNextCycleDate('monthly');

    await db.prepare(`
      INSERT INTO users (
        id, email, name, password_hash, role, status, credits_balance, plan_id,
        billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'admin', 'active', ?, ?, 'monthly', ?, 'mdl-or-gpt6-luna', ?, ?)
    `).run(userId, normalizedEmail, name.trim(), hashPassword(password), initialCredits, planId, nextRenewal, nowIso, nowIso);

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, 'monthly', 'active', 'manual', NULL, ?, ?, ?, ?)
    `).run('sub-' + crypto.randomUUID(), userId, planId, nowIso, nextRenewal, nowIso, nowIso);

    await db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, 'plan_upgrade', ?, ?, ?)
    `).run(
      'ctx-' + crypto.randomUUID(),
      userId,
      initialCredits,
      initialCredits,
      'Initial Administrator Pro workspace credit allocation',
      `admin-init:${userId}`,
      nowIso
    );

    return { userId, status: 201 as const };
  });

  if ('error' in result) {
    await recordAdminLoginFailure(clientIp, normalizedEmail);
    await logAdminSecurityEvent({
      eventType: 'admin_claim_failed',
      email: normalizedEmail,
      ip: clientIp,
      success: false,
      details: result.error,
    });
    res.status(result.status).json({ error: result.error });
    return;
  }

  await clearAdminLoginFailures(clientIp, normalizedEmail);
  await logAdminSecurityEvent({
    eventType: 'admin_claim_success',
    email: normalizedEmail,
    ip: clientIp,
    success: true,
    details: 'Owner administrator account initialized (4h session)',
  });
  const session = await createSession(result.userId, { role: 'admin', revokeExisting: true });
  const user = await loadUserProfile(result.userId);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
});

authRouter.post('/register', authRateLimit, async (req, res) => {
  const settings = await getSystemSettings();
  if (settings.allowRegistration === 'false') {
    res.status(403).json({ error: 'New account registration is currently disabled by the administrator.' });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name : '';
  const email = typeof req.body?.email === 'string' ? req.body.email : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  const check = validateRegistrationInput({ name, email, password });
  if (!check.valid) {
    res.status(400).json({ error: check.error });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const freePlan = await db
    .prepare("SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'free' LIMIT 1")
    .get() as { id: string; monthly_credits: number } | undefined;
  const planId = freePlan?.id ?? 'plan-free';
  const clientIp = getClientIp(req);
  const deviceId = extractDeviceFingerprint(req);
  const eligibility = await checkFreeCreditEligibility({
    email: normalizedEmail,
    deviceId,
    ip: clientIp,
  });
  const baseFreeCredits = resolveDefaultFreeCredits(settings.defaultFreeCredits, freePlan?.monthly_credits);
  const defaultCredits = eligibility.eligible ? baseFreeCredits : 0;

  const userId = 'usr-' + crypto.randomUUID();
  const referralCode = generateReferralCode();
  const nowIso = new Date().toISOString();
  const nextRenewal = getNextCycleDate('monthly');

  const defaultModelId = (await getRuntimeConfig()).defaultNewUserModelId || 'mdl-or-gpt6-luna';

  const result = await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO users (
        id, email, name, password_hash, role, status, credits_balance, plan_id,
        billing_cycle, cycle_renews_at, default_model_id,
        canonical_email, signup_ip, device_id, referral_code, free_credits_granted,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'user', 'active', ?, ?, 'monthly', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      normalizedEmail,
      name.trim(),
      hashPassword(password),
      defaultCredits,
      planId,
      nextRenewal,
      defaultModelId,
      eligibility.canonicalEmail,
      clientIp || null,
      deviceId || null,
      referralCode,
      defaultCredits > 0 ? 1 : 0,
      nowIso,
      nowIso
    );

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, 'monthly', 'active', 'manual', NULL, ?, ?, ?, ?)
    `).run('sub-' + crypto.randomUUID(), userId, planId, nowIso, nextRenewal, nowIso, nowIso);

    if (defaultCredits > 0) {
      await db.prepare(`
        INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
        VALUES (?, ?, ?, ?, 'cycle_reset', 'Welcome monthly credit grant', ?, ?)
      `).run('ctx-' + crypto.randomUUID(), userId, defaultCredits, defaultCredits, `welcome:${userId}`, nowIso);
    }
  });

  const session = await createSession(userId);
  const user = await loadUserProfile(userId);
  setSessionCookie(req, res, session.token);
  await removeDeletedUserEmail(normalizedEmail);
  scheduleBackgroundAdminCloudSync(400);
  res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/login', authRateLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email and password.' });
    return;
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const clientIp = getClientIp(req);
  const row = await db
    .prepare('SELECT id, email, password_hash, status, role, totp_enabled, totp_secret FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | {
        id: string;
        email: string;
        password_hash: string;
        status: string;
        role: 'user' | 'admin';
        totp_enabled: number;
        totp_secret: string | null;
      }
    | undefined;

  if (row?.role === 'admin') {
    const lock = await checkAdminLockout(clientIp, normalizedEmail);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed administrator attempts. Account locked for ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }
  }

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    if (row?.role === 'admin') {
      await recordAdminLoginFailure(clientIp, normalizedEmail);
      await logAdminSecurityEvent({
        eventType: 'admin_login_failed',
        email: normalizedEmail,
        ip: clientIp,
        success: false,
        details: 'Failed admin password attempt via standard login route',
      });
    }
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (row.status === 'suspended') {
    res.status(403).json({ error: 'This account is suspended. Please contact an administrator.' });
    return;
  }

  if (row.role === 'admin') {
    const policy = evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'password',
      viaAdminPortal: false,
      adminGoogleOnly: (await getSystemSettings()).adminGoogleOnly === 'true',
      totpEnabled: Boolean(row.totp_enabled === 1 && row.totp_secret),
      accessPinRequired: isAdminAccessPinRequired(),
    });
    if (!policy.allowed) {
      await logAdminSecurityEvent({
        eventType: 'admin_standard_login_blocked',
        email: normalizedEmail,
        ip: clientIp,
        success: false,
        details: policy.error || 'Admin password login blocked on standard route',
      });
      res.status(policy.status ?? 403).json({
        error: policy.error,
        ...(policy.requiresPortal
          ? { requiresPortal: true, portalPath: await getActiveAdminPortalPath() }
          : {}),
      });
      return;
    }
    await clearAdminLoginFailures(clientIp, normalizedEmail);
  }

  const session = await createSession(row.id, { role: row.role });
  const user = await loadUserProfile(row.id);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.json({ token: session.token, expiresAt: session.expiresAt, user });
});

const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
  totpCode: z.string().max(12).optional(),
  accessPin: z.string().max(128).optional(),
});

authRouter.post('/admin-login', adminAuthRateLimit, async (req, res) => {
  const clientIp = getClientIp(req);

  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid administrator credentials.' });
    return;
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const lock = await checkAdminLockout(clientIp, normalizedEmail);
  if (lock.locked) {
    res.setHeader('Retry-After', String(lock.retryAfterSec));
    res.status(429).json({
      error: `Too many failed administrator attempts. Account locked for ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
    });
    return;
  }

  if ((await getSystemSettings()).adminGoogleOnly === 'true') {
    logAdminSecurityEvent({
      eventType: 'admin_password_blocked',
      email: normalizedEmail,
      ip: clientIp,
      success: false,
      details: 'Password login rejected because Google-Only Admin Login is enabled',
    });
    res.status(403).json({
      error: 'Administrator password sign-in is disabled. Please sign in with Google.',
    });
    return;
  }

  if (isAdminAccessPinRequired() && !verifyAdminAccessPin(parsed.data.accessPin)) {
    const fail = await recordAdminLoginFailure(clientIp, normalizedEmail);
    logAdminSecurityEvent({
      eventType: 'admin_login_failed',
      email: normalizedEmail,
      ip: clientIp,
      success: false,
      details: fail.locked ? 'Invalid Security Access PIN (locked 15m)' : 'Invalid Security Access PIN',
    });
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  const row = await db
    .prepare('SELECT id, password_hash, role, status, totp_secret, totp_enabled FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | {
        id: string;
        password_hash: string;
        role: 'user' | 'admin';
        status: string;
        totp_secret: string | null;
        totp_enabled: number;
      }
    | undefined;

  // Return identical generic 401 for missing user, wrong password, or non-admin role to block enumeration
  if (!row || row.role !== 'admin' || !verifyPassword(parsed.data.password, row.password_hash)) {
    const fail = await recordAdminLoginFailure(clientIp, normalizedEmail);
    logAdminSecurityEvent({
      eventType: 'admin_login_failed',
      email: normalizedEmail,
      ip: clientIp,
      success: false,
      details: fail.locked
        ? 'Failed password attempt (locked 15m after 5 failures)'
        : `Failed password attempt (${fail.remainingAttempts} left before lockout)`,
    });
    if (fail.locked) {
      res.setHeader('Retry-After', String(fail.retryAfterSec));
      res.status(429).json({
        error: 'Too many failed attempts. Administrator sign-in is locked for 15 minutes.',
      });
      return;
    }
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  if (row.status === 'suspended') {
    res.status(403).json({ error: 'This administrator account is suspended.' });
    return;
  }

  if (row.totp_enabled === 1 && row.totp_secret) {
    if (!parsed.data.totpCode || !parsed.data.totpCode.trim()) {
      res.json({ requiresTotp: true });
      return;
    }
    if (!verifyTotpCode(row.totp_secret, parsed.data.totpCode)) {
      const fail = await recordAdminLoginFailure(clientIp, normalizedEmail);
      await logAdminSecurityEvent({
        eventType: 'admin_2fa_failed',
        email: normalizedEmail,
        ip: clientIp,
        success: false,
        details: fail.locked ? 'Invalid 2FA authenticator code (locked 15m)' : 'Invalid 2FA authenticator code',
      });
      res.status(fail.locked ? 429 : 401).json({
        error: fail.locked
          ? 'Too many failed attempts. Administrator sign-in is locked for 15 minutes.'
          : 'Invalid 6-digit authenticator code.',
      });
      return;
    }
  }

  await clearAdminLoginFailures(clientIp, normalizedEmail);
  await logAdminSecurityEvent({
    eventType: 'admin_password_login',
    email: normalizedEmail,
    ip: clientIp,
    success: true,
    details: row.totp_enabled === 1 ? 'Verified password + 2FA login (4h session)' : 'Verified password login (4h session)',
  });
  const session = await createSession(row.id, { role: 'admin', revokeExisting: true });
  const user = await loadUserProfile(row.id);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.json({ token: session.token, expiresAt: session.expiresAt, user });
});

const phoneRegisterSchema = z.object({
  name: z.string().min(2).max(80),
  phone: z.string().min(5).max(32),
  password: z.string().min(8).max(128),
});

authRouter.post('/phone-register', authRateLimit, async (req, res) => {
  const settings = await getSystemSettings();
  if (settings.allowRegistration === 'false') {
    res.status(403).json({ error: 'New account registration is currently disabled by the administrator.' });
    return;
  }

  const parsed = phoneRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid phone registration details.' });
    return;
  }

  const phoneCheck = validatePhoneInput(parsed.data.phone);
  if (!phoneCheck.valid) {
    res.status(400).json({ error: phoneCheck.error });
    return;
  }

  const existing = await db.prepare('SELECT id FROM users WHERE phone = ?').get(phoneCheck.normalized);
  if (existing) {
    res.status(409).json({ error: 'An account with this phone number already exists.' });
    return;
  }

  const freePlan = await db
    .prepare("SELECT id, monthly_credits FROM subscription_plans WHERE slug = 'free' LIMIT 1")
    .get() as { id: string; monthly_credits: number } | undefined;
  const planId = freePlan?.id ?? 'plan-free';
  const defaultCredits = resolveDefaultFreeCredits(settings.defaultFreeCredits, freePlan?.monthly_credits);

  const userId = 'usr-' + crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const nextRenewal = getNextCycleDate('monthly');
  const syntheticEmail = `phone_${phoneCheck.normalized.replace(/\D/g, '')}@phone.sostaai.local`;
  const defaultModelId = (await getRuntimeConfig()).defaultNewUserModelId || 'mdl-or-gpt6-luna';

  const result = await db.transaction(async () => {
    await db.prepare(`
      INSERT INTO users (
        id, email, phone, name, password_hash, role, status, credits_balance, plan_id,
        billing_cycle, cycle_renews_at, default_model_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'user', 'active', ?, ?, 'monthly', ?, ?, ?, ?)
    `).run(
      userId,
      syntheticEmail,
      phoneCheck.normalized,
      parsed.data.name.trim(),
      hashPassword(parsed.data.password),
      defaultCredits,
      planId,
      nextRenewal,
      defaultModelId,
      nowIso,
      nowIso
    );

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, 'monthly', 'active', 'manual', NULL, ?, ?, ?, ?)
    `).run('sub-' + crypto.randomUUID(), userId, planId, nowIso, nextRenewal, nowIso, nowIso);

    await db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, 'cycle_reset', 'Welcome monthly credit grant', ?, ?)
    `).run('ctx-' + crypto.randomUUID(), userId, defaultCredits, defaultCredits, `welcome:${userId}`, nowIso);
  });

  const session = await createSession(userId);
  const user = await loadUserProfile(userId);
  setSessionCookie(req, res, session.token);
  await removeDeletedUserEmail(syntheticEmail);
  scheduleBackgroundAdminCloudSync(400);
  res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
});

const phoneLoginSchema = z.object({
  phone: z.string().min(5).max(32),
  password: z.string().min(1),
});

authRouter.post('/phone-login', authRateLimit, async (req, res) => {
  const parsed = phoneLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid phone number and password.' });
    return;
  }

  const phoneCheck = validatePhoneInput(parsed.data.phone);
  if (!phoneCheck.valid) {
    res.status(400).json({ error: phoneCheck.error });
    return;
  }

  const clientIp = getClientIp(req);
  const row = await db
    .prepare('SELECT id, email, password_hash, status, role, totp_enabled, totp_secret FROM users WHERE phone = ?')
    .get(phoneCheck.normalized) as
    | {
        id: string;
        email: string;
        password_hash: string;
        status: string;
        role: 'user' | 'admin';
        totp_enabled: number;
        totp_secret: string | null;
      }
    | undefined;

  if (row?.role === 'admin') {
    const lock = await checkAdminLockout(clientIp, row.email);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed administrator attempts. Account locked for ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }
  }

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    if (row?.role === 'admin') {
      await recordAdminLoginFailure(clientIp, row.email);
    }
    res.status(401).json({ error: 'Invalid phone number or password.' });
    return;
  }

  if (row.status === 'suspended') {
    res.status(403).json({ error: 'This account is suspended. Please contact an administrator.' });
    return;
  }

  if (row.role === 'admin') {
    const policy = evaluateAdminLoginPolicy({
      isAdmin: true,
      method: 'password',
      viaAdminPortal: false,
      adminGoogleOnly: (await getSystemSettings()).adminGoogleOnly === 'true',
      totpEnabled: Boolean(row.totp_enabled === 1 && row.totp_secret),
      accessPinRequired: isAdminAccessPinRequired(),
    });
    if (!policy.allowed) {
      await logAdminSecurityEvent({
        eventType: 'admin_phone_login_blocked',
        email: row.email,
        ip: clientIp,
        success: false,
        details: policy.error || 'Admin phone login blocked by security policy',
      });
      res.status(policy.status ?? 403).json({
        error: policy.error,
        ...(policy.requiresPortal
          ? { requiresPortal: true, portalPath: await getActiveAdminPortalPath() }
          : {}),
      });
      return;
    }
    await clearAdminLoginFailures(clientIp, row.email);
  }

  const session = await createSession(row.id, { role: row.role });
  const user = await loadUserProfile(row.id);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.json({ token: session.token, expiresAt: session.expiresAt, user });
});

authRouter.post('/logout', async (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    const tokenHash = hashSessionToken(token);
    clearAdminFirebaseTokenBySessionHash(tokenHash);
    markTokenRevoked(token);
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/me', async (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.json({ user: null, authenticated: false });
    return;
  }

  const lookup = await authenticateSessionToken(token);
  if (!lookup.row) {
    if (lookup.expired || lookup.revoked) {
      clearSessionCookie(req, res);
    }
    res.json({ user: null, authenticated: false });
    return;
  }

  if (lookup.row.status === 'suspended') {
    clearSessionCookie(req, res);
    res.status(403).json({ error: 'Your account has been suspended. Contact support for assistance.' });
    return;
  }

  const user = await loadUserProfile(lookup.row.id);
  res.json({ user, authenticated: true });
});

authRouter.post('/session/refresh', sessionRefreshRateLimit, requireAuth, async (req, res) => {
  const authUser = req.authUser!;
  const nowIso = new Date().toISOString();
  await db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').run(authUser.id, nowIso);
  const session = await createSession(authUser.id, { role: authUser.role, revokeExisting: false });
  const user = await loadUserProfile(authUser.id);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.json({ token: session.token, expiresAt: session.expiresAt, user });
});

const updateProfileSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  defaultModelId: z.string().min(1).max(100).optional(),
});

authRouter.patch('/profile', requireAuth, async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    return;
  }
  const nowIso = new Date().toISOString();
  if (parsed.data.name) {
    await db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(
      parsed.data.name.trim(),
      nowIso,
      req.authUser!.id
    );
  }
  if (parsed.data.defaultModelId) {
    const modelExists = await db
      .prepare('SELECT id FROM ai_models WHERE id = ? AND is_active = 1')
      .get(parsed.data.defaultModelId);
    if (modelExists) {
      await db.prepare('UPDATE users SET default_model_id = ?, updated_at = ? WHERE id = ?').run(
        parsed.data.defaultModelId,
        nowIso,
        req.authUser!.id
      );
    }
  }
  res.json({ user: await loadUserProfile(req.authUser!.id) });
});

const changePasswordSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128),
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }

  const row = await db
    .prepare('SELECT password_hash, has_password FROM users WHERE id = ?')
    .get(req.authUser!.id) as { password_hash: string; has_password: number } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  if (row.has_password !== 0) {
    if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
  }

  await db.prepare('UPDATE users SET password_hash = ?, has_password = 1, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    new Date().toISOString(),
    req.authUser!.id
  );
  res.json({ ok: true, user: await loadUserProfile(req.authUser!.id) });
});

const setAdminPasswordSchema = z.object({
  newPassword: z.string().min(12).max(128),
});

authRouter.post('/set-admin-password', requireAuth, async (req, res) => {
  if (req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges are required.' });
    return;
  }
  const parsed = setAdminPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Administrator password must be at least 12 characters with upper, lower, number, and symbol.',
    });
    return;
  }
  const pwCheck = validateStrongAdminPassword(parsed.data.newPassword);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }
  await db.prepare('UPDATE users SET password_hash = ?, has_password = 1, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    new Date().toISOString(),
    req.authUser!.id
  );
  // Revoke all other active sessions for this administrator
  const revoked = await revokeUserSessions(req.authUser!.id, req.sessionTokenHash);
  await logAdminSecurityEvent({
    eventType: 'admin_password_updated',
    email: req.authUser!.email,
    ip: req.ip || req.socket.remoteAddress || 'unknown',
    success: true,
    details: `Password rotated; revoked ${revoked} other session(s)`,
  });
  res.json({ ok: true, revokedSessions: revoked });
});

/* ===================== FORGOT PASSWORD / OTP RESET ===================== */
const passwordResetRequestSchema = z.object({
  channel: z.enum(['email', 'phone']),
  target: z.string().min(3).max(160),
});

authRouter.post('/password-reset/request', authRateLimit, async (req, res) => {
  const parsed = passwordResetRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address or phone number.' });
    return;
  }

  let normalizedTarget = '';
  let userRow: { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number } | undefined;

  if (parsed.data.channel === 'email') {
    const email = parsed.data.target.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    normalizedTarget = email;
    userRow = await db
      .prepare('SELECT id, role, status, totp_enabled FROM users WHERE email = ?')
      .get(email) as { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number } | undefined;
  } else {
    const phoneCheck = validatePhoneInput(parsed.data.target);
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }
    normalizedTarget = phoneCheck.normalized;
    userRow = await db
      .prepare('SELECT id, role, status, totp_enabled FROM users WHERE phone = ?')
      .get(phoneCheck.normalized) as { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number } | undefined;
  }

  if (!userRow) {
    res.status(404).json({
      error:
        parsed.data.channel === 'email'
          ? 'No account was found with this email address.'
          : 'No account was found with this phone number.',
    });
    return;
  }

  if (userRow.status === 'suspended') {
    res.status(403).json({ error: 'This account is suspended. Please contact support.' });
    return;
  }

  const settings = await getSystemSettings();
  if (userRow.role === 'admin' && settings.adminGoogleOnly === 'true') {
    res.status(403).json({
      error: 'Administrator password reset is disabled while Google-only admin sign-in is enabled.',
    });
    return;
  }

  try {
    const challenge = await createAndSendOtpChallenge({
      channel: parsed.data.channel,
      target: normalizedTarget,
      siteName: settings.siteName || 'SostaAI',
    });
    res.json({
      challengeId: challenge.challengeId,
      normalizedTarget,
      expiresInSeconds: challenge.expiresInSeconds,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to send password reset code.';
    const status = message.includes('not configured')
      ? 503
      : message.includes('Too many OTP')
        ? 429
        : 502;
    res.status(status).json({ error: message });
  }
});

const passwordResetConfirmSchema = z.object({
  channel: z.enum(['email', 'phone']),
  target: z.string().min(3).max(160),
  challengeId: z.string().min(6).max(120),
  code: z.string().min(6).max(12),
  newPassword: z.string().min(8).max(128),
});

authRouter.post('/password-reset/confirm', authRateLimit, async (req, res) => {
  const parsed = passwordResetConfirmSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please enter the 6-digit verification code and a new password (at least 8 characters).',
    });
    return;
  }

  let normalizedTarget = '';
  let userRow: { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number } | undefined;

  if (parsed.data.channel === 'email') {
    normalizedTarget = parsed.data.target.trim().toLowerCase();
    userRow = await db
      .prepare('SELECT id, role, status, totp_enabled FROM users WHERE email = ?')
      .get(normalizedTarget) as
      | { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number }
      | undefined;
  } else {
    const phoneCheck = validatePhoneInput(parsed.data.target);
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }
    normalizedTarget = phoneCheck.normalized;
    userRow = await db
      .prepare('SELECT id, role, status, totp_enabled FROM users WHERE phone = ?')
      .get(normalizedTarget) as
      | { id: string; role: 'user' | 'admin'; status: string; totp_enabled: number }
      | undefined;
  }

  if (!userRow || userRow.status === 'suspended') {
    res.status(404).json({ error: 'Account not found or unavailable for password reset.' });
    return;
  }

  if (userRow.role === 'admin') {
    const settings = await getSystemSettings();
    if (settings.adminGoogleOnly === 'true') {
      res.status(403).json({
        error: 'Administrator password reset is disabled while Google-only admin sign-in is enabled.',
      });
      return;
    }
    const strongCheck = validateStrongAdminPassword(parsed.data.newPassword);
    if (!strongCheck.valid) {
      res.status(400).json({ error: strongCheck.error });
      return;
    }
  }

  const verification = await verifyOtpChallenge({
    challengeId: parsed.data.challengeId,
    channel: parsed.data.channel,
    target: normalizedTarget,
    code: parsed.data.code,
  });

  if (!verification.ok) {
    const failed = verification as { ok: false; error: string; status: number };
    res.status(failed.status).json({ error: failed.error });
    return;
  }

  await db.prepare('UPDATE users SET password_hash = ?, has_password = 1, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    new Date().toISOString(),
    userRow.id
  );
  await revokeUserSessions(userRow.id);

  // Never auto-issue an admin session via password reset; enforce Admin Portal (PIN/2FA) sign-in.
  if (userRow.role === 'admin') {
    res.json({
      passwordResetOnly: true,
      requiresAdminPortal: true,
      portalPath: await getActiveAdminPortalPath(),
      message:
        'Administrator password updated. All previous sessions were revoked — please sign in through your Admin Portal.',
    });
    return;
  }

  const session = await createSession(userRow.id, { role: userRow.role });
  const user = await loadUserProfile(userRow.id);
  setSessionCookie(req, res, session.token, session.maxAgeSec);
  res.json({ token: session.token, expiresAt: session.expiresAt, user });
});

/* ===================== ACCOUNT DATA EXPORT & DELETION ===================== */
authRouter.get('/account/export', requireAuth, async (req, res) => {
  const userId = req.authUser!.id;
  const profile = await loadUserProfile(userId);
  const projects = await db
    .prepare('SELECT id, name, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId);
  const conversations = await db
    .prepare(
      'SELECT id, title, mode, model_id, is_saved, is_pinned, project_id, created_at, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{ id: string }>;
  const messages = await db
    .prepare(
      `SELECT m.id, m.conversation_id, m.role, m.content, m.model_id, m.input_tokens, m.output_tokens, m.credits_charged, m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(userId);
  const creditTransactions = await db
    .prepare(
      'SELECT id, amount, balance_after, type, description, created_at FROM credit_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 500'
    )
    .all(userId);

  res.json({
    exportedAt: new Date().toISOString(),
    profile,
    projects,
    conversations,
    messages,
    creditTransactions,
  });
});

const deleteAccountSchema = z.object({
  confirmation: z.literal('DELETE'),
});

authRouter.delete('/account', requireAuth, async (req, res) => {
  const parsed = deleteAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Type DELETE to confirm permanent account deletion.' });
    return;
  }

  const user = req.authUser!;
  if (isOwnerAdminEmail(user.email)) {
    res.status(403).json({
      error: 'The primary owner administrator account cannot be deleted from self-service settings.',
    });
    return;
  }

  if (user.role === 'admin') {
    const adminCount = (
      await db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    if (adminCount <= 1) {
      res.status(403).json({
        error: 'Cannot delete the last remaining administrator account.',
      });
      return;
    }
  }

  await revokeUserSessions(user.id);
  await db.transaction(async (tx) => {
    await tx.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    await tx.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  });

  clearSessionCookie(req, res);
  res.json({ ok: true });
});
