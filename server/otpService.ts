import crypto from 'node:crypto';
import { db } from './db';

export type OtpChannel = 'email' | 'phone';

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const OTP_MAX_PER_WINDOW = 5;

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(code, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyOtpHash(code: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actual = crypto.scryptSync(code, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function getOtpDeliveryStatus(): {
  emailOtpConfigured: boolean;
  phoneOtpConfigured: boolean;
  emailProvider: 'resend' | 'brevo' | null;
  phoneProvider: 'twilio' | 'bulksmsbd' | null;
} {
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasBrevo = Boolean(process.env.BREVO_API_KEY?.trim());
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
  const hasBulkSmsBd = Boolean(
    process.env.BULKSMSBD_API_KEY?.trim() && process.env.BULKSMSBD_SENDER_ID?.trim()
  );

  return {
    emailOtpConfigured: hasResend || hasBrevo,
    phoneOtpConfigured: hasTwilio || hasBulkSmsBd,
    emailProvider: hasResend ? 'resend' : hasBrevo ? 'brevo' : null,
    phoneProvider: hasTwilio ? 'twilio' : hasBulkSmsBd ? 'bulksmsbd' : null,
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendEmailOtp(toEmail: string, code: string, siteName: string): Promise<void> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const safeSiteName = escapeHtml(siteName);
  const fromEmail = process.env.OTP_FROM_EMAIL?.trim() || `${siteName} <onboarding@resend.dev>`;

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        subject: `${code} is your ${siteName} verification code`,
        html: `<div style="font-family:Inter,Arial,sans-serif;max-width:460px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="margin:0 0 8px;font-size:20px;color:#0d0d0d;">${safeSiteName} Verification Code</h2>
          <p style="margin:0 0 18px;font-size:14px;color:#52525b;">Enter this 6-digit OTP to continue signing in. It expires in 5 minutes.</p>
          <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:16px;text-align:center;background:#f4f4f5;border-radius:10px;color:#0d0d0d;">${code}</div>
          <p style="margin:18px 0 0;font-size:12px;color:#71717a;">If you did not request this code, you can safely ignore this email.</p>
        </div>`,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Email OTP delivery failed (${res.status}): ${detail.slice(0, 180)}`);
    }
    return;
  }

  if (brevoKey) {
    const senderEmail = fromEmail.includes('<')
      ? fromEmail.slice(fromEmail.indexOf('<') + 1, fromEmail.indexOf('>')).trim()
      : fromEmail;
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: siteName, email: senderEmail },
        to: [{ email: toEmail }],
        subject: `${code} is your ${siteName} verification code`,
        htmlContent: `<p>Your ${safeSiteName} verification code is <strong>${code}</strong>. It expires in 5 minutes.</p>`,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Email OTP delivery failed (${res.status}): ${detail.slice(0, 180)}`);
    }
    return;
  }

  throw new Error(
    'Email OTP delivery is not configured on this server yet. Add RESEND_API_KEY (or BREVO_API_KEY) in Settings → Secrets, or sign in instantly with Google or your password.'
  );
}

async function sendPhoneOtp(toPhone: string, code: string, siteName: string): Promise<void> {
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_FROM_NUMBER?.trim();
  const bulkSmsKey = process.env.BULKSMSBD_API_KEY?.trim();
  const bulkSmsSender = process.env.BULKSMSBD_SENDER_ID?.trim();
  const smsBody = `Your ${siteName} verification code is ${code}. Valid for 5 minutes.`;

  if (twilioSid && twilioToken && twilioFrom) {
    const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const form = new URLSearchParams({
      To: toPhone,
      From: twilioFrom,
      Body: smsBody,
    });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`SMS OTP delivery failed (${res.status}): ${detail.slice(0, 180)}`);
    }
    return;
  }

  if (bulkSmsKey && bulkSmsSender) {
    const cleanNumber = toPhone.replace(/^\+/, '').replace(/\D/g, '');
    const qs = new URLSearchParams({
      api_key: bulkSmsKey,
      type: 'text',
      number: cleanNumber,
      senderid: bulkSmsSender,
      message: smsBody,
    });
    const res = await fetch(`https://bulksmsbd.net/api/smsapi?${qs.toString()}`);
    if (!res.ok) {
      throw new Error(`SMS OTP delivery failed (${res.status}).`);
    }
    return;
  }

  throw new Error(
    'SMS OTP delivery is not configured on this server yet. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER (or BULKSMSBD_API_KEY & BULKSMSBD_SENDER_ID) in Settings → Secrets, or sign in instantly with Google or your password.'
  );
}

export async function createAndSendOtpChallenge(params: {
  channel: OtpChannel;
  target: string;
  siteName: string;
}): Promise<{ challengeId: string; expiresInSeconds: number }> {
  const windowCutoff = new Date(Date.now() - OTP_RATE_WINDOW_MS).toISOString();
  const recentCount = (
    await db
      .prepare(
        `SELECT COUNT(*) as c FROM otp_challenges
         WHERE channel = ? AND target = ? AND created_at > ?`
      )
      .get(params.channel, params.target, windowCutoff) as { c: number }
  ).c;

  if (recentCount >= OTP_MAX_PER_WINDOW) {
    throw new Error('Too many OTP requests. Please wait a few minutes before requesting another code.');
  }

  const code = generateSixDigitOtp();
  if (params.channel === 'email') {
    await sendEmailOtp(params.target, code, params.siteName);
  } else {
    await sendPhoneOtp(params.target, code, params.siteName);
  }

  const challengeId = 'otp-' + crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

  // Invalidate older unconsumed challenges for the same target
  await db.prepare(
    `UPDATE otp_challenges SET consumed_at = ?
     WHERE channel = ? AND target = ? AND consumed_at IS NULL`
  ).run(nowIso, params.channel, params.target);

  await db.prepare(
    `INSERT INTO otp_challenges (
      id, channel, target, code_hash, attempts, max_attempts, expires_at, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, 0, ?, ?, NULL, ?)`
  ).run(
    challengeId,
    params.channel,
    params.target,
    hashOtpCode(code),
    OTP_MAX_ATTEMPTS,
    expiresAt,
    nowIso
  );

  return { challengeId, expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) };
}

export async function verifyOtpChallenge(params: {
  challengeId: string;
  channel: OtpChannel;
  target: string;
  code: string;
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const row = await db
    .prepare(
      `SELECT id, channel, target, code_hash, attempts, max_attempts, expires_at, consumed_at
       FROM otp_challenges
       WHERE id = ? AND channel = ? AND target = ?`
    )
    .get(params.challengeId, params.channel, params.target) as
    | {
        id: string;
        channel: OtpChannel;
        target: string;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        expires_at: string;
        consumed_at: string | null;
      }
    | undefined;

  if (!row) {
    return { ok: false, error: 'Verification session not found. Please request a new OTP.', status: 400 };
  }
  if (row.consumed_at) {
    return { ok: false, error: 'This verification code has already been used. Please request a new one.', status: 400 };
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return { ok: false, error: 'Verification code has expired. Please request a new OTP.', status: 400 };
  }
  if (row.attempts >= row.max_attempts) {
    return { ok: false, error: 'Too many invalid attempts. Please request a new OTP.', status: 429 };
  }

  const normalizedCode = params.code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalizedCode) || !verifyOtpHash(normalizedCode, row.code_hash)) {
    await db.prepare('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, error: 'Incorrect 6-digit verification code. Please try again.', status: 401 };
  }

  await db.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.id
  );
  return { ok: true };
}
