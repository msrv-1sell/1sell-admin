import { checkAccess, CoreError, sellerToken } from '../../../../core';
import { fiscalRefundOrderId, parseRefundSelection, refundKey } from '../../../../fiscal-refund-data';
import { canWriteFiscalRefund, createFiscalRefund, FiscalRefundError, readFiscalRefunds } from '../../../../fiscal-refund-server';
import { readSellerJson, requireSellerJsonOrigin } from '../../../../integrations/seller-json-origin';

type Context = { params: Promise<{ tenant: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function denied(error: unknown) {
  const known = [400, 401, 403, 404, 408, 409, 410, 413, 422, 429, 503, 504];
  const status = error instanceof CoreError && known.includes(error.status) ? error.status : 502;
  const code = error instanceof FiscalRefundError ? error.code : undefined;
  return Response.json({ error: status, ...(code && { code }) }, { status, headers });
}

async function scope(request: Request, { params }: Context, write: boolean) {
  const { tenant } = await params;
  const orders = new URL(request.url).searchParams.getAll('order_id');
  const [order] = orders;
  if (orders.length !== 1 || !fiscalRefundOrderId(order)) throw new CoreError(400);
  const token = await sellerToken();
  const operation = write ? 'orders.write' : 'orders.read';
  const shop = await checkAccess(tenant, token).catch(error => {
    // The access endpoint without an operation returns 403 when there is no active membership.
    if (error instanceof CoreError && error.status === 403) throw new CoreError(404);
    throw error;
  });
  if (shop.tenant_id !== tenant) throw new CoreError(404);
  if (shop.role !== 'owner' || !Array.isArray(shop.operations) || !shop.operations.includes(operation)) {
    throw new CoreError(403);
  }
  return { tenant, order, token, canWrite: canWriteFiscalRefund(shop) };
}

export async function GET(request: Request, context: Context) {
  try {
    const { tenant, order, token, canWrite } = await scope(request, context, false);
    return Response.json(await readFiscalRefunds(tenant, order, token, canWrite), { headers });
  } catch (error) {
    return denied(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSellerJsonOrigin(request);
    const { tenant, order, token } = await scope(request, context, true);
    const key = request.headers.get('idempotency-key');
    const selection = parseRefundSelection(await readSellerJson(request, 12 * 1024));
    if (!key || !refundKey.test(key) || !selection) throw new CoreError(422);
    const { refund, status } = await createFiscalRefund(tenant, order, token, key, selection);
    return Response.json(refund, { status, headers });
  } catch (error) {
    return denied(error);
  }
}
