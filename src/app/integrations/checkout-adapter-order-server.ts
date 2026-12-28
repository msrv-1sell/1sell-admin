import { createHmac } from 'node:crypto';
import { CoreError, internalCoreResponse, coreResponse, shopApi } from '../core';
import { record, safeOrderRef } from './checkout-adapter-data';
import { hasNoCarrierShipment, projectCarrierOrder, projectRefundState } from './checkout-adapter-order-data';
import { adapterJson, adapterPath } from './checkout-adapter-server';
import { projectOrderFiscalState } from './order-fiscal-data';

export function adapterOrderPath(tenant: string, order: string) {
  if (!safeOrderRef(order)) throw new CoreError(400);
  return adapterPath(tenant) + '/orders/' + encodeURIComponent(order);
}

export async function readAdapterRefunds(tenant: string, order: string, token: string) {
  return adapterJson(await internalCoreResponse(adapterOrderPath(tenant, order) + '/refunds', { token, timeout: 5000 }), projectRefundState);
}

export async function readOrderFiscalState(tenant: string, order: string, token: string) {
  const response = await internalCoreResponse(adapterOrderPath(tenant, order) + '/fiscal-documents', { token, timeout: 5000 });
  return adapterJson(response, raw => projectOrderFiscalState(raw, order));
}

export function adapterRefundScope(tenant: string, order: string, token: string) {
  return createHmac('sha256', token).update(JSON.stringify(['adapter-refund', tenant, order])).digest('base64url');
}

export async function readAdapterCarrierOrder(tenant: string, order: string, token: string) {
  const query = new URLSearchParams({ order_id: order });
  const result = await coreResponse(shopApi(tenant) + '/orders/detail?' + query, { token, timeout: 5000 });
  return adapterJson(result, raw => {
    const row = record(raw);
    if (row?.id !== order) return;
    if (hasNoCarrierShipment(row.shipping)) throw new CoreError(404);
    return projectCarrierOrder(row.shipping);
  });
}
