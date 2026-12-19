import type {
  ManualAccountType,
  ManualPaymentConfig,
  ManualPaymentMeta,
  ManualPaymentMethod,
} from './types';

export const DEFAULT_MANUAL_BDT_RATE = 120;

export function normalizeBdMobileNumber(raw: string): string {
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  if (digits.startsWith('880') && digits.length === 13) {
    return digits.slice(2);
  }
  if (digits.startsWith('88') && digits.length === 13) {
    return digits.slice(2);
  }
  return digits;
}

export function validateBdMobileNumber(raw: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const normalized = normalizeBdMobileNumber(raw);
  if (!/^01[3-9]\d{8}$/.test(normalized)) {
    return {
      valid: false,
      error: 'Enter a valid 11-digit Bangladeshi mobile number (e.g. 017XXXXXXXX).',
    };
  }
  return { valid: true, normalized };
}

export function normalizeTrxId(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function validateTrxId(raw: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const normalized = normalizeTrxId(raw);
  if (!/^[A-Z0-9_-]{6,32}$/.test(normalized)) {
    return {
      valid: false,
      error: 'Enter a valid Transaction ID (6–32 letters or numbers, e.g. 8N7A5K2P9Q).',
    };
  }
  return { valid: true, normalized };
}

export function calculateManualBdtAmount(amountUsd: number, bdtRate: number): number {
  const safeUsd = Number.isFinite(amountUsd) && amountUsd > 0 ? amountUsd : 0;
  const safeRate =
    Number.isFinite(bdtRate) && bdtRate >= 50 && bdtRate <= 500
      ? bdtRate
      : DEFAULT_MANUAL_BDT_RATE;
  return Math.max(1, Math.round(safeUsd * safeRate));
}

export function buildManualGatewaySessionKey(
  method: ManualPaymentMethod,
  normalizedTrxId: string
): string {
  return `MANUAL:${method.toUpperCase()}:${normalizeTrxId(normalizedTrxId)}`;
}

export function getManualTransferActionLabel(accountType: ManualAccountType): string {
  if (accountType === 'merchant') return 'Make Payment';
  if (accountType === 'agent') return 'Cash Out';
  return 'Send Money';
}

export function isManualMethodReady(
  config: ManualPaymentConfig | null | undefined,
  method: ManualPaymentMethod
): boolean {
  if (!config || !config.enabled) return false;
  if (method === 'bkash') {
    return Boolean(config.bkashEnabled && validateBdMobileNumber(config.bkashNumber).valid);
  }
  return Boolean(config.nagadEnabled && validateBdMobileNumber(config.nagadNumber).valid);
}

export function parseManualPaymentMetadata(rawJson: unknown): ManualPaymentMeta | null {
  if (!rawJson) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof rawJson === 'string') {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (typeof rawJson === 'object') {
    obj = rawJson as Record<string, unknown>;
  }

  if (!obj) return null;
  const method = obj.manualMethod;
  if (method !== 'bkash' && method !== 'nagad') return null;

  const accountType: ManualAccountType =
    obj.accountType === 'merchant' || obj.accountType === 'agent' ? obj.accountType : 'personal';

  return {
    manualMethod: method,
    senderNumber: typeof obj.senderNumber === 'string' ? obj.senderNumber : '',
    trxId: typeof obj.trxId === 'string' ? obj.trxId : '',
    bdtAmount: typeof obj.bdtAmount === 'number' && Number.isFinite(obj.bdtAmount) ? obj.bdtAmount : 0,
    bdtRate:
      typeof obj.bdtRate === 'number' && Number.isFinite(obj.bdtRate)
        ? obj.bdtRate
        : DEFAULT_MANUAL_BDT_RATE,
    receiverNumber: typeof obj.receiverNumber === 'string' ? obj.receiverNumber : '',
    accountType,
    note: typeof obj.note === 'string' ? obj.note : undefined,
    adminNote: typeof obj.adminNote === 'string' ? obj.adminNote : undefined,
    reviewedBy: typeof obj.reviewedBy === 'string' ? obj.reviewedBy : undefined,
    reviewedAt: typeof obj.reviewedAt === 'string' ? obj.reviewedAt : undefined,
    originalAmountUsd:
      typeof obj.originalAmountUsd === 'number' && Number.isFinite(obj.originalAmountUsd)
        ? obj.originalAmountUsd
        : undefined,
    discountPercent:
      typeof obj.discountPercent === 'number' && Number.isFinite(obj.discountPercent)
        ? obj.discountPercent
        : undefined,
    promoTitle: typeof obj.promoTitle === 'string' ? obj.promoTitle : undefined,
  };
}
