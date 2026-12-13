import { checkAccess, core, CoreError, failure, offset, orderChannel, ordersQuery, sellerToken, shopApi } from '../../../core';

export async function GET(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  try {
    const { tenant } = await params;
    const token = await sellerToken();
    await checkAccess(tenant, token, 'data.export');
    const query = new URL(request.url).searchParams;
    const page = offset(query.get('offset') ?? undefined);
    const channel = orderChannel(query.get('channel'));
    const upstream = ordersQuery(50, page, channel);
    if (query.get('include_items') === 'true') upstream.set('include_items', 'true');
    const data = await core(`${shopApi(tenant)}/orders/export?${upstream}`, { token });
    return Response.json(data, {
      headers: { ...headers, 'Content-Disposition': `attachment; filename="orders-${page}.json"` },
    });
  } catch (error) {
    return Response.json({ error: failure(error) }, { headers, status: error instanceof CoreError ? error.status : 502 });
  }
}
