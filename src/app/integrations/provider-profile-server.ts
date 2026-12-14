import { checkAccess, core, CoreError, sellerToken, shopApi } from '../core';
import type { CheckoutProvider } from './checkout-providers';
import { projectProviderProfile } from './provider-profile';
import { integrationOperation } from './registry';

export async function integrationSession(tenant: string) {
  const token = await sellerToken();
  const shop = await checkAccess(tenant, token, integrationOperation);
  if (shop.tenant_id !== tenant || !Array.isArray(shop.operations) || !shop.operations.includes(integrationOperation)) {
    throw new CoreError(403);
  }
  return { shop, token };
}

export function providerProfilePath(tenant: string, provider: CheckoutProvider) {
  return shopApi(tenant) + '/checkout-providers/' + provider;
}

export async function readProviderProfile(tenant: string, provider: CheckoutProvider, token: string) {
  const result = await core<unknown>(providerProfilePath(tenant, provider), { token });
  const profile = projectProviderProfile(provider, result);
  if (!profile) throw new CoreError(502);
  return profile;
}
