import { CoreError, internalCoreResponse } from '../../../../core';
import { matches, record, safeOrderRef, uuid } from '../../../../integrations/checkout-adapter-data';
import { parseRefundSelection, projectRefund, projectShipmentAction, shipmentActionKinds } from '../../../../integrations/checkout-adapter-order-data';
import { adapterOrderPath, readAdapterCarrierOrder, readAdapterRefunds } from '../../../../integrations/checkout-adapter-order-server';
import { adapterAccess, adapterError, adapterHeaders, adapterJson } from '../../../../integrations/checkout-adapter-server';
import { readSellerJson, requireSellerJsonOrigin } from '../../../../integrations/seller-json-origin';

type Context = { params: Promise<{ tenant: string }> };
const reply = (value: object) => Response.json(value, { headers: adapterHeaders });

function query(request: Request) {
  const params = new URL(request.url).searchParams;
  const order = params.get('order_id');
  const target = params.get('target');
  const shipment = params.get('shipment_id');
  const kind = params.get('shipment_action');
  const shipmentAction = shipmentActionKinds.find(action => action === kind);
  if (!safeOrderRef(order) || (target !== 'refunds' && target !== 'shipments') ||
      (shipment !== null && (target !== 'shipments' || !safeOrderRef(shipment))) ||
      (kind !== null && (!shipment || !shipmentAction))) throw new CoreError(400);
  return { order, target, shipment, shipmentAction };
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { tenant } = await params;
    const { order, target, shipment, shipmentAction } = query(request);
    const { token } = await adapterAccess(tenant, 'orders.read', target === 'refunds');
    if (target === 'refunds') return reply(await readAdapterRefunds(tenant, order, token));
    const carrier = await readAdapterCarrierOrder(tenant, order, token);
    if (!shipment) return reply(carrier);
    const current = carrier.shipments.find(item => item.shipment_id === shipment);
    const endpoint = adapterOrderPath(tenant, order) + '/shipments/' + encodeURIComponent(shipment);
    if (shipmentAction) {
      if (!current) throw new CoreError(404);
      const response = await internalCoreResponse(endpoint + '/actions/' + shipmentAction, { token, timeout: 5000 });
      return reply(await adapterJson(response, raw => projectShipmentAction(raw, shipmentAction)));
    }
    if (!current?.actions.includes('label')) throw new CoreError(403);
    const response = await internalCoreResponse(endpoint + '/label', { token, timeout: 20000 });
    if (response.status === 202) return new Response(null, { status: 202, headers: adapterHeaders });
    if (!response.ok) throw new CoreError(response.status);
    if (response.headers.get('content-type')?.split(';', 1)[0] !== 'application/pdf' || !response.body) throw new CoreError(502);
    return new Response(response.body, { headers: { ...adapterHeaders, 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="shipment-label.pdf"', 'Content-Security-Policy': 'sandbox' } });
  } catch (error) {
    return adapterError(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    requireSellerJsonOrigin(request);
    const { tenant } = await params;
    const { order, target, shipment, shipmentAction } = query(request);
    if (shipmentAction) throw new CoreError(400);
    const { token } = await adapterAccess(tenant, 'orders.write', target === 'refunds');
    const data = await readSellerJson(request, 32 * 1024);
    const path = adapterOrderPath(tenant, order);
    if (target === 'refunds') {
      const key = request.headers.get('Idempotency-Key');
      const body = parseRefundSelection(data);
      if (!matches(key, uuid) || !body) throw new CoreError(422);
      const response = await internalCoreResponse(path + '/refunds', { token, method: 'POST', body, idempotencyKey: key, timeout: 20000 });
      return reply(await adapterJson(response, projectRefund));
    }
    const action = record(data)?.action;
    if (!shipment || (action !== 'create' && action !== 'reconcile' && action !== 'cancel' && action !== 'prepare_label')) throw new CoreError(422);
    const carrier = await readAdapterCarrierOrder(tenant, order, token);
    const current = carrier.shipments.find(item => item.shipment_id === shipment);
    if (!current?.actions.includes(action)) throw new CoreError(409);
    const endpoint = path + '/shipments/' + encodeURIComponent(shipment);
    if (action === 'prepare_label') {
      const response = await internalCoreResponse(endpoint + '/actions/label', { token, method: 'POST', timeout: 20000 });
      await adapterJson(response, raw => projectShipmentAction(raw, 'label'));
      return reply(await readAdapterCarrierOrder(tenant, order, token));
    }
    const response = await internalCoreResponse(endpoint + (action === 'cancel' ? '/cancel' : ''), {
      token, method: 'POST', ...(action === 'create' ? { body: { parcel_ids: current.parcel_ids } } : {}), timeout: 20000,
    });
    if (!response.ok) throw new CoreError(response.status);
    return reply(await readAdapterCarrierOrder(tenant, order, token));
  } catch (error) {
    return adapterError(error);
  }
}
