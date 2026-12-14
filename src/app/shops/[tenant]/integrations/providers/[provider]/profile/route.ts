import { core, CoreError, offset, shopApi } from '../../../../../../core';
import { isCheckoutProvider } from '../../../../../../integrations/checkout-providers';
import { projectProfileCheck, projectProviderProfile, readProfileChange } from '../../../../../../integrations/provider-profile';
import { integrationSession, providerProfilePath, readProviderProfile } from '../../../../../../integrations/provider-profile-server';

type Context = { params: Promise<{ tenant: string; provider: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const sizeLimit = 2 * 1024 * 1024;

function catalogText(value: unknown, length: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= length;
}

async function guard({ params }: Context) {
  const { tenant, provider } = await params;
  if (!isCheckoutProvider(provider)) throw new CoreError(404);
  const { shop, token } = await integrationSession(tenant);
  return { tenant, provider, shop, token };
}

function errorResponse(error: unknown) {
  const allowed = [400, 401, 403, 404, 409, 413, 422, 429, 503];
  const status = error instanceof CoreError && allowed.includes(error.status) ? error.status : 502;
  return Response.json({ error: status }, { status, headers });
}

async function catalog(tenant: string, token: string, query: URLSearchParams) {
  const search = query.get('q')?.trim() ?? '';
  const mode = query.get('catalog');
  const at = offset(query.get('offset') ?? undefined);
  if (!search || search.length > 128) throw new CoreError(422);
  const pageSize = 15;
  if (mode === 'products') {
    const filter = new URLSearchParams({ q: search, limit: String(pageSize + 1), offset: String(at) });
    const products = await core<{ external_id: string; title: string }[]>(shopApi(tenant) + '/catalog?' + filter, { token });
    return { products: products.slice(0, pageSize)
      .filter(product => catalogText(product.external_id, 128) && catalogText(product.title, 512))
      .map(({ external_id, title }) => ({ id: external_id, title })),
      next: products.length > pageSize ? at + pageSize : null };
  }
  if (mode !== 'variants') throw new CoreError(422);
  const filter = new URLSearchParams({ external_id: search, limit: String(pageSize), offset: String(at) });
  const detail = await core<{ variants: { id: string; sku: string }[]; next_offset: number | null }>(
    shopApi(tenant) + '/catalog/detail?' + filter, { token },
  );
  return { variants: detail.variants.filter(variant => catalogText(variant.id, 64) && catalogText(variant.sku, 128))
    .map(({ id, sku }) => ({ id, sku })),
    next: detail.next_offset !== null && Number.isSafeInteger(detail.next_offset) && detail.next_offset > at ? detail.next_offset : null };
}

export async function GET(request: Request, context: Context) {
  try {
    const { tenant, provider, shop, token } = await guard(context);
    const query = new URL(request.url).searchParams;
    if (query.has('catalog')) {
      if (provider !== 'cdek' || !shop.operations.includes('catalog.read')) throw new CoreError(403);
      return Response.json(await catalog(tenant, token, query), { headers });
    }
    return Response.json({ profile: await readProviderProfile(tenant, provider, token) }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}

function requireSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || request.headers.get('x-requested-with') !== 'seller-cabinet' ||
      request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new CoreError(403);
  const target = URL.parse(origin);
  if (!target || target.origin !== origin || target.host !== request.headers.get('host') ||
      (target.protocol !== 'https:' && (target.protocol !== 'http:' || process.env.NODE_ENV === 'production'))) {
    throw new CoreError(403);
  }
}

async function readJson(request: Request): Promise<unknown> {
  if (!request.body) throw new CoreError(422);
  if (Number(request.headers.get('content-length')) > sizeLimit) throw new CoreError(413);
  const reader = request.body.getReader();
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > sizeLimit) throw new CoreError(413);
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError(422);
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function POST(request: Request, context: Context) {
  try {
    requireSameOrigin(request);
    const { tenant, provider, token } = await guard(context);
    const current = await readProviderProfile(tenant, provider, token);
    if (!current.can_manage) throw new CoreError(403);
    const change = readProfileChange(provider, await readJson(request));
    if (!change) throw new CoreError(422);
    if (change.expected_version !== current.version) throw new CoreError(409);
    const { operation, ...body } = change;
    const path = providerProfilePath(tenant, provider);
    const target = operation === 'disable' ? path + '/disable' : operation === 'save' ? path : path + '/check';
    const result = await core<unknown>(target, { token, method: operation === 'save' ? 'PUT' : 'POST',
      body: operation === 'check_saved' ? undefined : body, timeout: 20000 });
    const profile = projectProviderProfile(provider, result);
    const check = operation === 'check_new' || operation === 'check_saved' ? projectProfileCheck(result) : undefined;
    if (!profile || ((operation === 'check_new' || operation === 'check_saved') && !check)) throw new CoreError(502);
    return Response.json({ profile, ...(check ? { check } : {}) }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
