import { parseRefundSelection, refundKey, type RefundSelection } from './fiscal-refund-data';

const slot = '1sell:fiscal-refund-recovery:v1';
// Core reserves the provider key for 24 hours minus one minute.
export const fiscalRefundRetryWindow = (24 * 60 - 1) * 60_000;

export type RefundRecovery = {
  key: string;
  selection: RefundSelection;
  expiresAt: number;
  refundId?: string;
};

export function readRefundRecovery(scope: string | null, paymentId?: string, discardMismatch = true): RefundRecovery | null {
  try {
    const raw = sessionStorage.getItem(slot);
    if (!raw) return null;
    const value = JSON.parse(raw);
    const intent = value?.intent;
    const selection = parseRefundSelection(intent?.selection);
    if (scope && value?.scope === scope && selection && (!paymentId || selection.payment_id === paymentId) &&
        typeof intent.key === 'string' && refundKey.test(intent.key) && Number.isSafeInteger(intent.expiresAt) &&
        (intent.refundId === undefined || (typeof intent.refundId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(intent.refundId)))) {
      return { key: intent.key, selection, expiresAt: intent.expiresAt, refundId: intent.refundId };
    }
  } catch {
    // Invalid storage cannot identify a request to resume.
  }
  if (discardMismatch) removeRefundRecovery();
  return null;
}

export function saveRefundRecovery(scope: string, intent: RefundRecovery) {
  try {
    const { key, selection, expiresAt, refundId } = intent;
    sessionStorage.setItem(slot, JSON.stringify({ scope, intent: { key, selection, expiresAt, refundId } }));
    return true;
  } catch {
    return false;
  }
}

export function removeRefundRecovery(scope?: string, key?: string) {
  try {
    if (scope) {
      const current = JSON.parse(sessionStorage.getItem(slot) ?? 'null');
      if (current?.scope !== scope || (key && current?.intent?.key !== key)) return;
    }
    sessionStorage.removeItem(slot);
  } catch {
    // Storage may be disabled in the current browser context.
  }
}
