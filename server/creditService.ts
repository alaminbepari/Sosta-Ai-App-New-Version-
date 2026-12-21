import crypto from 'node:crypto';
import {
  getNextCycleDate,
  shouldResetBillingCycle,
  validateCreditBalance,
} from '../shared/billingLogic';
import { db } from './db';

export function refreshUserBillingCycleIfDue(userId: string): void {
  const tx = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT u.id, u.credits_balance, u.billing_cycle, u.cycle_renews_at,
                p.monthly_credits, p.name as plan_name
         FROM users u
         JOIN subscription_plans p ON p.id = u.plan_id
         WHERE u.id = ?`
      )
      .get(userId) as
      | {
          id: string;
          credits_balance: number;
          billing_cycle: 'monthly' | 'yearly';
          cycle_renews_at: string;
          monthly_credits: number;
          plan_name: string;
        }
      | undefined;

    if (!row) return;
    if (!shouldResetBillingCycle(row.cycle_renews_at)) return;

    const nowIso = new Date().toISOString();
    const nextRenewal = getNextCycleDate(row.billing_cycle);
    const delta = row.monthly_credits - row.credits_balance;

    db.prepare(
      'UPDATE users SET credits_balance = ?, cycle_renews_at = ?, updated_at = ? WHERE id = ?'
    ).run(row.monthly_credits, nextRenewal, nowIso, userId);

    db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, 'cycle_reset', ?, ?, ?)
    `).run(
      'ctx-' + crypto.randomUUID(),
      userId,
      delta,
      row.monthly_credits,
      `Monthly credit reset for ${row.plan_name} plan`,
      `reset:${userId}:${row.cycle_renews_at}`,
      nowIso
    );
  });
  tx();
}

export interface UserCreditQuotaSnapshot {
  creditsBalance: number;
  topupCredits: number;
  monthlyCredits: number;
  dailyCreditsUsed: number;
  dailyCreditLimit: number;
  weeklyCreditsUsed: number;
  weeklyCreditLimit: number;
  role: 'user' | 'admin';
}

export function getUserCreditQuotaSnapshot(userId: string): UserCreditQuotaSnapshot | null {
  const row = db
    .prepare(
      `SELECT u.credits_balance, COALESCE(u.topup_credits, 0) as topup_credits, u.role,
              p.id as plan_id, p.tier_level, p.monthly_credits
       FROM users u
       JOIN subscription_plans p ON p.id = u.plan_id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        credits_balance: number;
        topup_credits: number;
        role: 'user' | 'admin';
        plan_id: string;
        tier_level: number;
        monthly_credits: number;
      }
    | undefined;
  if (!row) return null;

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const dailyRow = db
    .prepare(
      `SELECT COALESCE(SUM(credits_used), 0) as total
       FROM usage_logs
       WHERE user_id = ? AND status = 'success' AND created_at >= ?`
    )
    .get(userId, dayStart.toISOString()) as { total: number } | undefined;

  const weeklyRow = db
    .prepare(
      `SELECT COALESCE(SUM(credits_used), 0) as total
       FROM usage_logs
       WHERE user_id = ? AND status = 'success' AND created_at >= ?`
    )
    .get(userId, weekStart.toISOString()) as { total: number } | undefined;

  const isUnlimitedDailyWeekly =
    row.plan_id === 'plan-free' ||
    row.plan_id === 'plan-starter' ||
    row.plan_id === 'plan-pro' ||
    Number(row.tier_level) <= 2;
  const monthlyCredits = Math.max(10_000, Number(row.monthly_credits || 150_000));
  const dailyCreditLimit = isUnlimitedDailyWeekly ? 0 : Math.max(5_000, Math.round(monthlyCredits / 20));
  const weeklyCreditLimit = isUnlimitedDailyWeekly ? 0 : Math.max(25_000, Math.round(monthlyCredits / 4));

  return {
    creditsBalance: Number(row.credits_balance || 0),
    topupCredits: Number(row.topup_credits || 0),
    monthlyCredits,
    dailyCreditsUsed: Number(dailyRow?.total || 0),
    dailyCreditLimit,
    weeklyCreditsUsed: Number(weeklyRow?.total || 0),
    weeklyCreditLimit,
    role: row.role,
  };
}

export function deductCreditsAtomic(params: {
  userId: string;
  amount: number;
  description: string;
  idempotencyKey: string;
  preferTopup?: boolean;
}): { ok: true; balanceAfter: number; alreadyCharged?: boolean } | { ok: false; error: string } {
  const safeAmount = Math.max(1, Math.ceil(params.amount));

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT balance_after FROM credit_transactions WHERE idempotency_key = ?')
      .get(params.idempotencyKey) as { balance_after: number } | undefined;

    if (existing) {
      return { ok: true as const, balanceAfter: existing.balance_after, alreadyCharged: true };
    }

    const userRow = db
      .prepare('SELECT credits_balance, COALESCE(topup_credits, 0) as topup_credits FROM users WHERE id = ?')
      .get(params.userId) as { credits_balance: number; topup_credits: number } | undefined;

    if (!userRow) {
      return { ok: false as const, error: 'User account not found.' };
    }

    const totalAvailable = userRow.credits_balance + userRow.topup_credits;
    const check = validateCreditBalance(totalAvailable, safeAmount);
    if (!check.sufficient) {
      return {
        ok: false as const,
        error: `Insufficient credits. This request requires ${safeAmount} credits, and you have ${totalAvailable} remaining.`,
      };
    }

    let nextMonthly = userRow.credits_balance;
    let nextTopup = userRow.topup_credits;
    let remainingToDeduct = safeAmount;

    if (params.preferTopup || nextMonthly <= 0) {
      const fromTopup = Math.min(nextTopup, remainingToDeduct);
      nextTopup -= fromTopup;
      remainingToDeduct -= fromTopup;
      if (remainingToDeduct > 0) {
        nextMonthly = Math.max(0, nextMonthly - remainingToDeduct);
      }
    } else {
      const fromMonthly = Math.min(nextMonthly, remainingToDeduct);
      nextMonthly -= fromMonthly;
      remainingToDeduct -= fromMonthly;
      if (remainingToDeduct > 0) {
        nextTopup = Math.max(0, nextTopup - remainingToDeduct);
      }
    }

    const nowIso = new Date().toISOString();

    db.prepare('UPDATE users SET credits_balance = ?, topup_credits = ?, updated_at = ? WHERE id = ?').run(
      nextMonthly,
      nextTopup,
      nowIso,
      params.userId
    );

    db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, 'usage', ?, ?, ?)
    `).run(
      'ctx-' + crypto.randomUUID(),
      params.userId,
      -safeAmount,
      nextMonthly + nextTopup,
      params.description,
      params.idempotencyKey,
      nowIso
    );

    return { ok: true as const, balanceAfter: nextMonthly };
  });

  return tx();
}

export function adjustCreditsAtomic(params: {
  userId: string;
  delta: number;
  type: 'admin_adjustment' | 'plan_upgrade' | 'refund';
  description: string;
  idempotencyKey?: string;
}): { ok: true; balanceAfter: number; alreadyApplied?: boolean } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    if (params.idempotencyKey) {
      const existing = db
        .prepare('SELECT balance_after FROM credit_transactions WHERE idempotency_key = ?')
        .get(params.idempotencyKey) as { balance_after: number } | undefined;
      if (existing) {
        return { ok: true as const, balanceAfter: existing.balance_after, alreadyApplied: true };
      }
    }

    const userRow = db
      .prepare('SELECT credits_balance FROM users WHERE id = ?')
      .get(params.userId) as { credits_balance: number } | undefined;
    if (!userRow) {
      return { ok: false as const, error: 'User not found.' };
    }

    const nextBalance = Math.max(0, userRow.credits_balance + Math.trunc(params.delta));
    const appliedDelta = nextBalance - userRow.credits_balance;
    const nowIso = new Date().toISOString();

    db.prepare('UPDATE users SET credits_balance = ?, updated_at = ? WHERE id = ?').run(
      nextBalance,
      nowIso,
      params.userId
    );

    db.prepare(`
      INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'ctx-' + crypto.randomUUID(),
      params.userId,
      appliedDelta,
      nextBalance,
      params.type,
      params.description,
      params.idempotencyKey ?? null,
      nowIso
    );

    return { ok: true as const, balanceAfter: nextBalance };
  });

  return tx();
}
