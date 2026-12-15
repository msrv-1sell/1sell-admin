import {
  catalogAssistantDraftReason, catalogAssistantUuid, parseAssistantChanges, parseAssistantDraftRequest, projectAssistantDraft,
} from '../../../../catalog-assistant-data';
import { catalogAssistantPath, readAssistantRemaining } from '../../../../catalog-assistant-server';
import { checkAccess, core, coreResponse, CoreError, sellerToken } from '../../../../core';
import { requireSellerJsonOrigin } from '../../../../integrations/seller-json-origin';
import { sellerLegalPolicy } from '../../../../seller-onboarding-legal';

const responseHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const maxPayloadSize = 96 * 1024;
const messages = [400, 401, 403, 404, 409, 413, 422, 429, 502, 503, 504];

async function draftError(upstream: Response) {
  const { status } = upstream;
  const body: unknown = status === 403 || status === 409 || status === 422
    ? await upstream.json().catch(() => undefined) : undefined;
  const reason = catalogAssistantDraftReason(status, body);
  const safeStatus = messages.includes(status) ? status : 503;
  return Response.json({ error: safeStatus, reason }, { status: safeStatus, headers: responseHeaders });
}

async function requestJson(request: Request) {
  if (!request.body) throw new CoreError(400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let raw = '';
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.length;
      if (size > maxPayloadSize) throw new CoreError(413);
      raw += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode()) as unknown;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error instanceof CoreError ? error : new CoreError(400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  try {
    requireSellerJsonOrigin(request);
    const { tenant } = await params;
    const token = await sellerToken();
    if (sellerLegalPolicy().mode !== 'pilot') throw new CoreError(403);
    const shop = await checkAccess(tenant, token, 'catalog.write');
    if (shop.tenant_id !== tenant || !shop.operations.includes('catalog.read') || !shop.operations.includes('catalog.write')) {
      throw new CoreError(403);
    }
    const query = new URL(request.url).searchParams;
    const ids = query.getAll('draft_id');
    if (ids.length > 1 || (ids.length === 1 && !catalogAssistantUuid(ids[0]))) throw new CoreError(400);
    const body = await requestJson(request);
    const base = catalogAssistantPath(tenant) + '/drafts';
    const id = ids[0];
    if (id) {
      const changes = parseAssistantChanges(body);
      if (!changes) throw new CoreError(400);
      const outcome = await core<{ applied: boolean }>(`${base}/${id}/apply`, { method: 'POST', token, body: changes });
      if (outcome?.applied !== true) throw new CoreError(502);
      return Response.json({ applied: true }, { headers: responseHeaders });
    }

    const command = parseAssistantDraftRequest(body);
    if (!command) throw new CoreError(400);
    const upstream = await coreResponse(base, { method: 'POST', token, body: command, timeout: 95000 });
    if (!upstream.ok) return draftError(upstream);
    const draft = projectAssistantDraft(await upstream.json(), command);
    if (!draft) throw new CoreError(502);
    const remaining = await readAssistantRemaining(tenant, token, shop.operations.includes('billing.manage'));
    return Response.json({ draft, remaining }, { headers: responseHeaders });
  } catch (error) {
    const status = error instanceof CoreError && messages.includes(error.status) ? error.status : 503;
    return Response.json({ error: status }, { status, headers: responseHeaders });
  }
}
