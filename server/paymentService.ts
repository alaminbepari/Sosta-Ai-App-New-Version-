import crypto from 'node:crypto';
import type { BillingCycle, PaymentGateway } from '../shared/types';
import { getNextCycleDate } from '../shared/billingLogic';
import { db } from './db';
import { adjustCreditsAtomic } from './creditService';

export function activateVerifiedSubscriptionPayment(paymentId: string): boolean {
  const tx = db.transaction(() => {
    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as
      | {
          id: string;
          user_id: string;
          plan_id: string;
          billing_cycle: BillingCycle;
          gateway: PaymentGateway;
          gateway_session_id: string | null;
          status: string;
        }
      | undefined;

    if (!payment || payment.status === 'verified') return false;

    const plan = db
      .prepare('SELECT id, name, monthly_credits FROM subscription_plans WHERE id = ?')
      .get(payment.plan_id) as { id: string; name: string; monthly_credits: number } | undefined;
    if (!plan) return false;

    const nowIso = new Date().toISOString();
    const nextRenewal = getNextCycleDate(payment.billing_cycle);

    db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').run(
      'verified',
      nowIso,
      payment.id
    );

    db.prepare(
      'UPDATE users SET plan_id = ?, billing_cycle = ?, cycle_renews_at = ?, updated_at = ? WHERE id = ?'
    ).run(plan.id, payment.billing_cycle, nextRenewal, nowIso, payment.user_id);

    db.prepare(
      "UPDATE subscriptions SET status = 'canceled', updated_at = ? WHERE user_id = ? AND status = 'active'"
    ).run(nowIso, payment.user_id);

    db.prepare(`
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

    adjustCreditsAtomic({
      userId: payment.user_id,
      delta: plan.monthly_credits,
      type: 'plan_upgrade',
      description: `Verified ${plan.name} (${payment.billing_cycle}) subscription activation`,
      idempotencyKey: `pay-activate:${payment.id}`,
    });

    return true;
  });

  return tx();
}
