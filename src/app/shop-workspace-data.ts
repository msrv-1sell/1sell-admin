import type { CheckoutProviderStatus } from './integrations/checkout-providers';

export const setupSteps = ['sale', 'catalog', 'appearance', 'checkout', 'trial', 'review'] as const;
export type SetupStep = typeof setupSteps[number];
export type ShopSignal = 'present' | 'empty' | 'unknown';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function saleDocument(value: unknown) {
  if (!nonempty(value) || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
}

function appearanceSettings(value: unknown) {
  return record(value) && (value.theme === 'classic' || value.theme === 'soft') &&
    typeof value.accent === 'string' && /^#[0-9a-f]{6}$/i.test(value.accent) && Array.isArray(value.navigation);
}

function presence(value: unknown, matches: (row: unknown) => boolean): ShopSignal {
  if (!Array.isArray(value)) return 'unknown';
  if (!value.length) return 'empty';
  return value.every(matches) ? 'present' : 'unknown';
}

export function storefrontAddress(domains: unknown) {
  if (!Array.isArray(domains)) return undefined;
  const hostname = domains.find((name): name is string =>
    typeof name === 'string' && name.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name));
  return hostname && `https://${hostname}`;
}

export function shopFacts({ catalog, webOrder, sale, appearance, domains, payment, carrier }: {
  catalog: unknown; webOrder: unknown; sale: unknown; appearance: unknown; domains: unknown;
  payment: CheckoutProviderStatus; carrier: CheckoutProviderStatus;
}) {
  const seller = record(sale) && record(sale.settings) ? sale.settings.seller : undefined;
  const settings = record(sale) && record(sale.settings) ? sale.settings : undefined;
  const documents = settings?.documents;
  const shipping = record(settings?.shipping) ? settings.shipping : undefined;
  const delivery = shipping?.delivery;
  const localShipping = !!shipping && (nonempty(shipping.pickup) ||
    (record(delivery) && typeof delivery.fee === 'string' && /^\d{1,8}(?:\.\d{1,2})?$/.test(delivery.fee)));
  const salePublished = record(sale) && nonempty(sale.version) && record(seller) &&
    nonempty(seller.name) && nonempty(seller.address) &&
    typeof seller.inn === 'string' && /^(?:\d{10}|\d{12})$/.test(seller.inn) &&
    typeof seller.registrationNumber === 'string' && /^(?:\d{13}|\d{15})$/.test(seller.registrationNumber) &&
    typeof seller.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(seller.email) &&
    record(documents) && ['offer', 'payment', 'delivery', 'returns'].every(field => saleDocument(documents[field])) && localShipping;
  const saleState: ShopSignal = salePublished ? 'present' :
    record(sale) && sale.version === null && sale.settings === null ? 'empty' : 'unknown';
  const hasDraft = record(appearance) && nonempty(appearance.draft_version) && appearanceSettings(appearance.draft);
  return {
    products: presence(catalog, row => record(row) && nonempty(row.id)),
    storefrontOrders: presence(webOrder, row => record(row) && nonempty(row.id) && row.channel === 'web'),
    saleState, localShipping: salePublished && localShipping,
    appearance: !record(appearance) ? 'unknown' as const :
      nonempty(appearance.published_version) && appearanceSettings(appearance.published) ? 'published' as const :
      appearance.published_version === null && appearance.published === null
        ? hasDraft ? 'draft' as const :
          appearance.draft_version === null && appearance.draft === null ? 'default' as const : 'unknown' as const
        : 'unknown' as const,
    storefront: storefrontAddress(domains),
    domainsKnown: Array.isArray(domains) && !domains.length,
    payment, carrier,
  };
}

export type ShopFacts = ReturnType<typeof shopFacts>;

export function requestedSetupStep(input: unknown): SetupStep | undefined {
  return setupSteps.find(step => step === input);
}

export function nextSetupStep(facts: ShopFacts, onPrem: boolean): SetupStep {
  if (!onPrem && facts.saleState !== 'present') return 'sale';
  if (facts.products !== 'present') return 'catalog';
  if (facts.appearance === 'unknown' || facts.appearance === 'draft') return 'appearance';
  if (!onPrem && (!facts.localShipping || facts.payment === 'unknown' || facts.payment === 'misconfigured' ||
      facts.carrier === 'unknown' || facts.carrier === 'misconfigured')) return 'checkout';
  return 'trial';
}
