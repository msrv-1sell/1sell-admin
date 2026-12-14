export const checkoutProviderIds = ['yookassa', 'cdek'] as const;
export type CheckoutProvider = typeof checkoutProviderIds[number];
export type CheckoutProviderStatus = 'disabled' | 'test' | 'misconfigured' | 'unknown';

export function isCheckoutProvider(value: string): value is CheckoutProvider {
  return checkoutProviderIds.some(provider => provider === value);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function checkoutProviderStatuses(response: unknown): Record<typeof checkoutProviderIds[number], CheckoutProviderStatus> {
  const providers = record(response) && Array.isArray(response.providers) ? response.providers.filter(record) : [];
  function status(id: typeof checkoutProviderIds[number]): CheckoutProviderStatus {
    const matches = providers.filter(provider => provider.id === id);
    if (matches.length !== 1) return 'unknown';
    const value = matches[0].status;
    return value === 'disabled' || value === 'test' || value === 'misconfigured' ? value : 'unknown';
  }
  return { yookassa: status('yookassa'), cdek: status('cdek') };
}
