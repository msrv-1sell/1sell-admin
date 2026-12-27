import { checkAccess, CoreError, internalCoreResponse, sellerToken, shopApi } from '../core';
import { isOnPremInstallation } from '../installation-mode';
import { projectPackagingState, projectProfiles } from './checkout-adapter-data';

export function checkoutAdaptersEnabled() {
  return process.env.CHECKOUT_ADAPTERS_V1 === '1' && !isOnPremInstallation();
}

export const adapterPath = (tenant: string) => shopApi(tenant) + '/checkout-adapters';

export async function adapterAccess(tenant: string, operation: string, ownerOnly = false) {
  if (!checkoutAdaptersEnabled()) throw new CoreError(404);
  const token = await sellerToken();
  const shop = await checkAccess(tenant, token, operation);
  if (shop.tenant_id !== tenant || !shop.operations.includes(operation) || (ownerOnly && shop.role !== 'owner')) {
    throw new CoreError(403);
  }
  return { token, shop };
}

export async function adapterJson<T>(response: Response, project: (data: unknown) => T | undefined): Promise<T> {
  if (!response.ok) throw new CoreError(response.status);
  const value = project(await response.json().catch(() => undefined));
  if (value === undefined) throw new CoreError(502);
  return value;
}

export async function readAdapters(tenant: string, token: string) {
  return adapterJson(await internalCoreResponse(adapterPath(tenant), { token }), projectProfiles);
}

export async function readPackaging(tenant: string, token: string) {
  return adapterJson(await internalCoreResponse(adapterPath(tenant) + '/logistics/packaging', { token }), projectPackagingState);
}

export const adapterHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function adapterError(error: unknown) {
  const status = error instanceof CoreError && [400, 401, 403, 404, 405, 409, 413, 422, 429, 503].includes(error.status)
    ? error.status : 502;
  return Response.json({ error: status }, { status, headers: adapterHeaders });
}
