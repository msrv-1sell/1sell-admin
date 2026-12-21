import { core, CoreError, shopApi, type Access } from './core';
import { isOnPremInstallation } from './installation-mode';
import { projectManualPaymentSettings, projectOrderManualPayment } from './manual-payment-data';

export function hasManualCheckout(tenant: string) {
  return tenant === 'default' && isOnPremInstallation();
}

export function isOrderOwner(shop: Access) {
  return shop.role === 'owner' && shop.operations.includes('orders.read');
}

export function manualPaymentSettingsPath(tenant: string) {
  return `${shopApi(tenant)}/checkout/manual-payment-settings`;
}

export function manualOrderPaymentPath(tenant: string, order: string) {
  if (!order || order.length > 64 || order === '.' || order === '..' || /[/\\]/.test(order)) throw new CoreError(400);
  return `${shopApi(tenant)}/orders/${encodeURIComponent(order)}/manual-payment`;
}

export async function readManualPaymentSettings(tenant: string, token: string) {
  const settings = projectManualPaymentSettings(await core<unknown>(manualPaymentSettingsPath(tenant), { token, timeout: 3000 }));
  if (!settings) throw new CoreError(502);
  return settings;
}

export async function readOrderManualPayment(tenant: string, order: string, token: string) {
  return projectOrderManualPayment(await core<unknown>(manualOrderPaymentPath(tenant, order), { token, timeout: 3000 }), order);
}
