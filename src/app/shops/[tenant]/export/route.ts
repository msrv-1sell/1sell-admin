import { additionalOrderReadChannels, canReadOrderSource, orderReadFilter } from '../../../order-channels';
import { checkAccess, core, CoreError, failure, offset, ordersQuery, sellerToken, shopApi } from '../../../core';

export async function GET(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  try {
    const { tenant } = await params;
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'data.export');
    if (shop.tenant_id !== tenant) throw new CoreError(403);
    const query = new URL(request.url).searchParams;
    const page = offset(query.get('offset') ?? undefined);
    const channels = query.getAll('channel');
    if (channels.length > 1) throw new CoreError(403);
    const requested = channels[0];
    const builtin = orderReadFilter(requested, []);
    // Core returns additional channels only for an orders.read or unscoped access check.
    const readAccess = !builtin && Array.isArray(shop.operations) && shop.operations.includes('orders.read')
      ? await checkAccess(tenant, token, 'orders.read') : undefined;
    if (readAccess && readAccess.tenant_id !== tenant) throw new CoreError(403);
    const additional = readAccess ? additionalOrderReadChannels(readAccess) : [];
    const channel = orderReadFilter(requested, additional);
    if (channel === null) throw new CoreError(403);
    const upstream = ordersQuery(50, page, channel);
    if (query.get('include_items') === 'true') upstream.set('include_items', 'true');
    const data = await core<{ orders: { channel?: string | null }[] }>(`${shopApi(tenant)}/orders/export?${upstream}`, { token });
    return Response.json({ ...data, orders: data.orders.filter(order => canReadOrderSource(order.channel, additional)) }, {
      headers: { ...headers, 'Content-Disposition': `attachment; filename="orders-${page}.json"` },
    });
  } catch (error) {
    return Response.json({ error: failure(error) }, { headers, status: error instanceof CoreError ? error.status : 502 });
  }
}
