import { core, CoreError } from './core';
import { enrollmentProductEnabled } from './integrations/extension-enrollment-server';
import { storefrontCatalog, type StorefrontCatalog } from './storefront-catalog';

export async function readStorefrontCatalog(shop: string, token: string, onPrem: boolean): Promise<StorefrontCatalog> {
  try {
    return storefrontCatalog(await core<unknown>(shop + '/appearance/storefronts', { token }),
      onPrem, enrollmentProductEnabled('storefront.studio-pro'));
  } catch (error) {
    const status = error instanceof CoreError ? error.status : undefined;
    if (status === 404 || status === 405 || status === 501) return { state: 'old' };
    if (status === 401 || status === 403) return { state: 'denied' };
    return { state: 'unavailable' };
  }
}
