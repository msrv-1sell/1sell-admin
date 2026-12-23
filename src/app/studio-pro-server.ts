import { isDeepStrictEqual } from 'node:util';
import { checkAccess, CoreError, internalCoreResponse, sellerToken, shopApi } from './core';
import { isOnPremInstallation } from './installation-mode';
import { readStudioDesign, studioProducts, type StudioDesign } from './studio-design';
import { readStudioState, studioPurchaseUrl, studioRecord } from './studio-pro-data';

export function studioProEnabled() {
  return process.env.STUDIO_PRO_UI_ENABLED === '1';
}

export async function studioOwner(tenant: string, operation: 'appearance.read' | 'appearance.write' | 'appearance.publish') {
  if (!studioProEnabled()) throw new CoreError(404);
  const token = await sellerToken();
  const access = await checkAccess(tenant, token, operation);
  if (access.tenant_id !== tenant || access.role !== 'owner' || !access.operations.includes(operation)) {
    throw new CoreError(403);
  }
  return { token, access };
}

export class StudioRequestError extends CoreError {
  constructor(status: number, public readonly reason?: string) { super(status); }
}

export async function studioRequest(tenant: string, token: string, endpoint = '', method = 'GET', body?: object, timeout?: number): Promise<unknown> {
  const response = await internalCoreResponse(shopApi(tenant) + '/studio-design' + endpoint, { token, method, body, timeout });
  if (!response.ok) {
    const payload = studioRecord(await response.json().catch(() => undefined));
    const reason = studioRecord(payload?.detail)?.code ?? studioRecord(payload?.error)?.code;
    throw new StudioRequestError(response.status, typeof reason === 'string' ? reason : undefined);
  }
  return response.json();
}

export async function readStudioWorkspace(tenant: string, token: string) {
  try {
    return { state: readStudioState(await studioRequest(tenant, token), isOnPremInstallation()), denied: false };
  } catch (error) {
    return { denied: error instanceof CoreError && (error.status === 401 || error.status === 403) };
  }
}

export async function previewStudioDraft(tenant: string, token: string, design: StudioDesign) {
  const result = studioRecord(await studioRequest(tenant, token, '/preview', 'POST', { design }).catch(() => undefined));
  if (!result || !isDeepStrictEqual(readStudioDesign(result.design), design)) return null;
  return studioProducts(result.products, 85);
}

export async function previewStudioBaseline(tenant: string, token: string) {
  const result = studioRecord(await studioRequest(tenant, token, '/preview').catch(() => undefined));
  const design = readStudioDesign(result?.design);
  const products = studioProducts(result?.products, 85);
  return design && products ? { design, products } : undefined;
}

export function studioLinkingEnabled() {
  return studioProEnabled() && process.env.STUDIO_PRO_LINKING_ENABLED === '1';
}

export function configuredStudioPurchaseUrl() {
  return studioProEnabled() && process.env.STUDIO_PRO_PURCHASE_ENABLED === '1'
    ? studioPurchaseUrl(process.env.STUDIO_PRO_RU_LISTING_URL) : undefined;
}
