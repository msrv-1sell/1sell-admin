import { createHmac } from 'node:crypto';
import { CoreError, internalCoreResponse, shopApi, type Access } from './core';
import { fiscalRefundErrorCode, fiscalRefundOrderId, projectFiscalRefund, projectFiscalRefundState, type FiscalRefundErrorCode, type RefundSelection } from './fiscal-refund-data';

export class FiscalRefundError extends CoreError {
  constructor(status: number, public readonly code?: FiscalRefundErrorCode) { super(status); }
}

async function resultOf(response: Response) {
  const result = await response.json().catch(() => undefined);
  if (!response.ok) throw new FiscalRefundError(response.status, fiscalRefundErrorCode(result?.detail?.code));
  return result;
}

function path(tenant: string, order: string) {
  if (!fiscalRefundOrderId(order)) throw new CoreError(400);
  return shopApi(tenant) + '/orders/' + encodeURIComponent(order) + '/fiscal-refunds';
}

export function fiscalRefundRecoveryScope(token: string, tenant: string, order: string) {
  return createHmac('sha256', token).update(JSON.stringify(['fiscal-refund-recovery-v1', tenant, order])).digest('base64url');
}

export function canWriteFiscalRefund(shop: Access) {
  return shop.role === 'owner' && shop.operations.includes('orders.write');
}

export async function readFiscalRefunds(tenant: string, order: string, token: string, canWrite: boolean) {
  const response = await internalCoreResponse(path(tenant, order), { token, timeout: 5000 });
  const state = projectFiscalRefundState(await resultOf(response), canWrite);
  if (!state) throw new CoreError(502);
  return state;
}

export async function createFiscalRefund(tenant: string, order: string, token: string, key: string, selection: RefundSelection) {
  const response = await internalCoreResponse(path(tenant, order), {
    token, method: 'POST', idempotencyKey: key, body: selection, timeout: 20_000,
  });
  const refund = projectFiscalRefund(await resultOf(response));
  if (!refund || refund.payment_id !== selection.payment_id || (response.status !== 201 && response.status !== 202) ||
      refund.lines.length !== selection.lines.length || !selection.lines.every(line => refund.lines.some(item =>
        item.line_id === line.line_id && item.quantity === line.quantity))) throw new CoreError(502);
  return { refund, status: response.status };
}
