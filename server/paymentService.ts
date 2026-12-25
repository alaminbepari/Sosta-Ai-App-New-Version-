import crypto from 'node:crypto';
import type { BillingCycle, PaymentGateway } from '../shared/types';
import { getNextCycleDate } from '../shared/billingLogic';
import { db } from './db';
import { adjustCreditsAtomic } from './creditService';

export async function activateVerifiedSubscriptionPayment(paymentId: string): Promise<boolean> {
  return await db.transaction(async () => {
    const payment = await db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as
      | {
          id: string;
          user_id: string;
          plan_id: string;
          billing_cycle: BillingCycle;
          gateway: PaymentGateway;
          gateway_session_id: string | null;
          metadata_json?: string | null;
          status: string;
        }
      | undefined;

    if (!payment || payment.status === 'verified') return false;

    let meta: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(payment.metadata_json || '{}');
      if (parsed && typeof parsed === 'object') meta = parsed as Record<string, unknown>;
    } catch {
      meta = {};
    }

    const nowIso = new Date().toISOString();

    // One-time Credit Pack top-up: add to topup_credits (never expires, no daily limit)
    if (meta.purchaseType === 'credit_pack' && Number(meta.creditPackCredits) > 0) {
      const packCredits = Math.round(Number(meta.creditPackCredits));
      const packName = typeof meta.creditPackName === 'string' ? meta.creditPackName : 'Credit Pack';
      await db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').run(
        'verified',
        nowIso,
        payment.id
      );
      await db.prepare(
        'UPDATE users SET topup_credits = COALESCE(topup_credits, 0) + ?, updated_at = ? WHERE id = ?'
      ).run(packCredits, nowIso, payment.user_id);

      const userAfter = await db
        .prepare('SELECT credits_balance, COALESCE(topup_credits, 0) as topup_credits FROM users WHERE id = ?')
        .get(payment.user_id) as { credits_balance: number; topup_credits: number } | undefined;

      await db.prepare(`
        INSERT INTO credit_transactions (id, user_id, amount, balance_after, type, description, idempotency_key, created_at)
        VALUES (?, ?, ?, ?, 'plan_upgrade', ?, ?, ?)
      `).run(
        'ctx-' + crypto.randomUUID(),
        payment.user_id,
        packCredits,
        (userAfter?.credits_balance ?? 0) + (userAfter?.topup_credits ?? 0),
        `Top-up: ${packName} (+${packCredits.toLocaleString()} credits via ${payment.gateway}, No Daily Limit)`,
        `credit-pack:${payment.id}`,
        nowIso
      );
      return true;
    }

    const plan = await db
      .prepare('SELECT id, name, monthly_credits FROM subscription_plans WHERE id = ?')
      .get(payment.plan_id) as { id: string; name: string; monthly_credits: number } | undefined;
    if (!plan) return false;

    const nextRenewal = getNextCycleDate(payment.billing_cycle);

    await db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').run(
      'verified',
      nowIso,
      payment.id
    );

    await db.prepare(
      'UPDATE users SET plan_id = ?, billing_cycle = ?, cycle_renews_at = ?, updated_at = ? WHERE id = ?'
    ).run(plan.id, payment.billing_cycle, nextRenewal, nowIso, payment.user_id);

    await db.prepare(
      "UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE user_id = ? AND status = 'active'"
    ).run(nowIso, payment.user_id);

    await db.prepare(`
      INSERT INTO subscriptions (
        id, user_id, plan_id, billing_cycle, status, gateway, external_sub_id,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
    `).run(
      'sub-' + crypto.randomUUID(),
      payment.user_id,
      plan.id,
      payment.billing_cycle,
      payment.gateway,
      payment.gateway_session_id,
      nowIso,
      nextRenewal,
      nowIso,
      nowIso
    );

    await adjustCreditsAtomic({
      userId: payment.user_id,
      delta: plan.monthly_credits,
      type: 'plan_upgrade',
      description: `Verified ${plan.name} (${payment.billing_cycle}) subscription activation`,
      idempotencyKey: `pay-activate:${payment.id}`,
    });

    return true;
  });
}
