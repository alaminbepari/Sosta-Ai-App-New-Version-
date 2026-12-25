import crypto from 'crypto';
import type { Request } from 'express';
import { db } from './db';

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  '10minutemail.com',
  'guerrillamail.com',
  'guerrillamailblock.com',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'mohmal.com',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.cc',
  'sharklasers.com',
  'mintemail.com',
  'throwawaymail.com',
]);

/**
 * Normalizes email addresses to catch Gmail dot/plus alias farming
 * (e.g. "a.b.c+promo2@googlemail.com" -> "abc@gmail.com").
 */
export function canonicalizeEmailForAbuse(email: string): string {
  const trimmed = (email || '').trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0) return trimmed;

  let local = trimmed.slice(0, atIdx);
  let domain = trimmed.slice(atIdx + 1);

  if (domain === 'googlemail.com') {
    domain = 'gmail.com';
  }

  const plusIdx = local.indexOf('+');
  if (plusIdx !== -1) {
    local = local.slice(0, plusIdx);
  }

  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }

  return `${local}@${domain}`;
}

export function isDisposableEmailDomain(email: string): boolean {
  const trimmed = (email || '').trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0) return false;
  const domain = trimmed.slice(atIdx + 1);
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export function extractDeviceFingerprint(req: Request): string {
  const raw =
    (typeof req.headers['x-device-id'] === 'string' && req.headers['x-device-id']) ||
    (typeof req.headers['x-guest-id'] === 'string' && req.headers['x-guest-id']) ||
    (typeof req.body?.deviceId === 'string' && req.body.deviceId) ||
    '';
  return raw.trim().slice(0, 128);
}

export function generateReferralCode(): string {
  return 'SOSTA' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

export interface FreeCreditEligibilityResult {
  eligible: boolean;
  canonicalEmail: string;
  reason?: string;
}

export async function checkFreeCreditEligibility(params: {
  email: string;
  deviceId: string;
  ip: string;
  isOwnerAdmin?: boolean;
}): Promise<FreeCreditEligibilityResult> {
  const canonicalEmail = canonicalizeEmailForAbuse(params.email);

  if (params.isOwnerAdmin) {
    return { eligible: true, canonicalEmail };
  }

  if (isDisposableEmailDomain(params.email)) {
    return {
      eligible: false,
      canonicalEmail,
      reason: 'Disposable or temporary email addresses are not eligible for free credits.',
    };
  }

  const existingCanonical = await db
    .prepare(
      `SELECT id FROM users
       WHERE canonical_email = ? AND free_credits_granted = 1
       LIMIT 1`
    )
    .get(canonicalEmail) as { id: string } | undefined;

  if (existingCanonical) {
    return {
      eligible: false,
      canonicalEmail,
      reason: 'Free welcome credits were already claimed by an alias of this email.',
    };
  }

  const cleanDeviceId = (params.deviceId || '').trim();
  if (cleanDeviceId.length >= 8) {
    const existingDevice = await db
      .prepare(
        `SELECT id FROM users
         WHERE device_id = ? AND free_credits_granted = 1
         LIMIT 1`
      )
      .get(cleanDeviceId) as { id: string } | undefined;

    if (existingDevice) {
      return {
        eligible: false,
        canonicalEmail,
        reason: 'Free welcome credits were already claimed on this device.',
      };
    }
  }

  const cleanIp = (params.ip || '').trim();
  const isLocalIp =
    !cleanIp || cleanIp === '127.0.0.1' || cleanIp === '::1' || cleanIp === '::ffff:127.0.0.1';
  if (!isLocalIp) {
    const ipRow = await db
      .prepare(
        `SELECT COUNT(*) as c FROM users
         WHERE signup_ip = ? AND free_credits_granted = 1`
      )
      .get(cleanIp) as { c: number } | undefined;

    if ((ipRow?.c ?? 0) >= 2) {
      return {
        eligible: false,
        canonicalEmail,
        reason: 'Maximum free credit accounts reached for this network.',
      };
    }
  }

  return { eligible: true, canonicalEmail };
}

export const REFERRAL_REWARD_REFERRER = 25_000;
export const REFERRAL_REWARD_REFERRED = 15_000;

/**
 * Awards referral top-up credits only when the new signup is eligible for free credits
 * and does not share a device_id or IP with the referrer (blocks self-referral farming).
 */
export async function applyReferralRewardOnSignup(params: {
  newUserId: string;
  referralCode?: string;
  deviceId: string;
  ip: string;
  eligibleForFreeCredits: boolean;
}): Promise<void> {
  if (!params.eligibleForFreeCredits) return;
  const code = (params.referralCode || '').trim().toUpperCase();
  if (!code) return;

  const referrer = await db
    .prepare(
      `SELECT id, device_id, signup_ip, topup_credits
       FROM users
       WHERE referral_code = ? AND status = 'active'
       LIMIT 1`
    )
    .get(code) as
    | { id: string; device_id: string | null; signup_ip: string | null; topup_credits: number }
    | undefined;

  if (!referrer || referrer.id === params.newUserId) return;

  // Block self-referral from the same device or same non-local IP
  if (params.deviceId && referrer.device_id && params.deviceId === referrer.device_id) {
    return;
  }
  const cleanIp = (params.ip || '').trim();
  const isLocalIp =
    !cleanIp || cleanIp === '127.0.0.1' || cleanIp === '::1' || cleanIp === '::ffff:127.0.0.1';
  if (!isLocalIp && referrer.signup_ip && referrer.signup_ip === cleanIp) {
    return;
  }

  const nowIso = new Date().toISOString();
  await db.transaction(async () => {
    await db.prepare('UPDATE users SET referred_by_user_id = ?, topup_credits = topup_credits + ? WHERE id = ?').run(
      referrer.id,
      REFERRAL_REWARD_REFERRED,
      params.newUserId
    );
    await db.prepare('UPDATE users SET topup_credits = topup_credits + ? WHERE id = ?').run(
      REFERRAL_REWARD_REFERRER,
      referrer.id
    );
    await db.prepare(
      `INSERT OR IGNORE INTO referral_rewards (
        id, referrer_user_id, referred_user_id, referrer_credits, referred_credits, status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'awarded', ?)`
    ).run(
      'ref-' + crypto.randomUUID(),
      referrer.id,
      params.newUserId,
      REFERRAL_REWARD_REFERRER,
      REFERRAL_REWARD_REFERRED,
      nowIso
    );
  });

}
