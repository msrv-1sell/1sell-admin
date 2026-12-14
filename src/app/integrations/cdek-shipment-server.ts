import { coreResponse, CoreError, shopApi } from '../core';
import { projectShipment, type ShipmentState } from './cdek-shipment';

export function shipmentPath(tenant: string, order: string, suffix = '') {
  return `${shopApi(tenant)}/orders/shipment${suffix}?${new URLSearchParams({ order_id: order })}`;
}

export async function readShipment(tenant: string, order: string, token: string): Promise<ShipmentState | null> {
  const result = await coreResponse(shipmentPath(tenant, order), { token });
  if (result.status === 404) {
    const body = await result.json().catch(() => undefined);
    return body?.error?.code === 'shipment_not_found' ? { kind: 'missing' } : null;
  }
  if (!result.ok) throw new CoreError(result.status);
  const shipment = projectShipment(await result.json());
  if (!shipment) throw new CoreError(502);
  return { kind: 'ready', shipment };
}
