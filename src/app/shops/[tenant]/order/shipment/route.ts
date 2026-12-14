import { checkAccess, coreResponse, CoreError, sellerToken } from '../../../../core';
import { projectShipment, shipmentOrderId } from '../../../../integrations/cdek-shipment';
import { readShipment, shipmentPath } from '../../../../integrations/cdek-shipment-server';
import { requireSellerJsonOrigin } from '../../../../integrations/seller-json-origin';

type Context = { params: Promise<{ tenant: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function errorResponse(error: unknown) {
  const known = [400, 401, 403, 404, 409, 422, 429, 503];
  const status = error instanceof CoreError && known.includes(error.status) ? error.status : 502;
  return Response.json({ error: status }, { status, headers });
}

async function guard(request: Request, context: Context, write: boolean) {
  const { tenant } = await context.params;
  const query = new URL(request.url).searchParams;
  const orders = query.getAll('order_id');
  const [order] = orders;
  if (orders.length !== 1 || !shipmentOrderId(order)) throw new CoreError(400);
  const token = await sellerToken();
  const required = write ? 'orders.write' : 'orders.read';
  const shop = await checkAccess(tenant, token, required);
  if (shop.tenant_id !== tenant || !Array.isArray(shop.operations) || !shop.operations.includes(required)) throw new CoreError(403);
  return { tenant, order, token };
}

function pending(upstream: Response) {
  const retry = upstream.headers.get('retry-after');
  return new Response(null, { status: 202, headers: { ...headers,
    ...(retry && /^[1-9]\d{0,3}$/.test(retry) ? { 'Retry-After': retry } : {}),
  } });
}

export async function GET(request: Request, context: Context) {
  try {
    const operation = new URL(request.url).searchParams.get('operation');
    if (operation !== null && operation !== 'label') throw new CoreError(400);
    const { tenant, order, token } = await guard(request, context, operation === 'label');
    if (operation === null) {
      const state = await readShipment(tenant, order, token);
      if (!state) throw new CoreError(404);
      return Response.json(state, { headers });
    }
    const upstream = await coreResponse(shipmentPath(tenant, order, '/label'), { token, timeout: 20000 });
    if (upstream.status === 202) return pending(upstream);
    if (!upstream.ok) throw new CoreError(upstream.status);
    if (upstream.headers.get('content-type')?.split(';', 1)[0] !== 'application/pdf' || !upstream.body) throw new CoreError(502);
    return new Response(upstream.body, { headers: { ...headers, 'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="shipment-label.pdf"', 'Content-Security-Policy': 'sandbox',
    } });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSellerJsonOrigin(request);
    const query = new URL(request.url).searchParams;
    const operations = query.getAll('operation');
    const [operation] = operations;
    if (operations.length !== 1 || !['create', 'sync', 'cancel', 'label'].includes(operation)) throw new CoreError(400);
    const { tenant, order, token } = await guard(request, context, true);
    const upstream = await coreResponse(shipmentPath(tenant, order, operation === 'create' ? '' : '/' + operation),
      { token, method: 'POST', timeout: 20000 });
    if (operation === 'label' && upstream.status === 202) return pending(upstream);
    if (!upstream.ok) throw new CoreError(upstream.status);
    const shipment = projectShipment(await upstream.json());
    if (!shipment) throw new CoreError(502);
    return Response.json({ kind: 'ready', shipment }, { headers });
  } catch (error) { return errorResponse(error); }
}
