import { checkAccess, CoreError, sellerToken, shopApi, type Access } from '../core';
import { isOnPremInstallation } from '../installation-mode';
import { extensionEnrollmentProducts, type ExtensionEnrollmentProduct } from './extension-enrollment';

export function extensionEnrollmentEnabled() {
  return !isOnPremInstallation() && process.env.SAAS_EXTENSION_ENROLLMENT_ENABLED === '1';
}

export function enrollmentProductEnabled(product: ExtensionEnrollmentProduct) {
  return extensionEnrollmentEnabled() && (product !== 'storefront.studio-pro' || process.env.SAAS_EXTENSION_STUDIO_TEST_ENABLED === '1');
}

export function canEnrollExtension(shop: Access, product: ExtensionEnrollmentProduct) {
  return enrollmentProductEnabled(product) && shop.role === 'owner' &&
    Array.isArray(shop.operations) && shop.operations.includes(extensionEnrollmentProducts[product].operation);
}

export async function enrollmentSession(tenant: string, product: ExtensionEnrollmentProduct) {
  if (!enrollmentProductEnabled(product)) throw new CoreError(404);
  const token = await sellerToken();
  const shop = await checkAccess(tenant, token, extensionEnrollmentProducts[product].operation);
  if (shop.tenant_id !== tenant || !canEnrollExtension(shop, product)) throw new CoreError(403);
  return { shop, token };
}

export function internalEnrollmentPath(tenant: string) {
  return shopApi(tenant) + '/extension-enrollments';
}
