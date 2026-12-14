import type { CheckoutProvider, CheckoutProviderStatus } from './checkout-providers';

export type ReceiptSettings = {
  mode: 'with_payment';
  vat_code: number;
  payment_subject: 'commodity' | 'excise';
  payment_mode: 'full_payment' | 'full_prepayment';
  delivery_vat_code?: number;
};
export type YooSettings = { shop_id: string; receipt?: ReceiptSettings };
export const packageFields = ['weight', 'length', 'width', 'height'] as const;
export const profileLimits = { cities: 100, packages: 4000, credential: 512 };
export type PackageSize = Record<typeof packageFields[number], number>;
export type ShippingCity = { code: number; name: string };
export type CdekSettings = {
  origin_city_code: number;
  tariff_code: 136 | 137 | 138 | 139;
  shipment_point?: string;
  origin_address?: string;
  cities: ShippingCity[];
  packages: Record<string, PackageSize>;
};

type ProfileState = {
  status: Exclude<CheckoutProviderStatus, 'unknown'>;
  source: 'none' | 'operator' | 'seller';
  version: string | null;
  can_manage: boolean;
};
export type ProviderProfile = ProfileState & (
  { provider: 'yookassa'; settings: YooSettings | null } | { provider: 'cdek'; settings: CdekSettings | null }
);

export type ProfileCheck = { status: 'verified' | 'format_only' | 'rejected' | 'unavailable' };
export type ProfileReply = { profile: ProviderProfile; check?: ProfileCheck };

type ProfileChange = { expected_version: string | null } & (
  { operation: 'disable' | 'check_saved' } |
  { operation: 'save' | 'check_new'; settings: YooSettings | CdekSettings; credentials: Record<string, string> }
);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function version(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value));
}

function positiveInt(value: unknown, max = 2147483647): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
}

function label(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim() !== '' && !/[\x00-\x1f\x7f]/.test(value);
}

function yooSettings(value: unknown): YooSettings | undefined {
  if (!record(value) || typeof value.shop_id !== 'string' || !/^[1-9]\d{0,31}$/.test(value.shop_id)) return;
  const receipt = value.receipt;
  if (receipt === undefined || receipt === null) return { shop_id: value.shop_id };
  if (!record(receipt) || receipt.mode !== 'with_payment' || !positiveInt(receipt.vat_code, 12) ||
      (receipt.payment_subject !== 'commodity' && receipt.payment_subject !== 'excise') ||
      (receipt.payment_mode !== 'full_payment' && receipt.payment_mode !== 'full_prepayment')) return;
  const delivery = receipt.delivery_vat_code;
  if (delivery !== undefined && delivery !== null && !positiveInt(delivery, 12)) return;
  return { shop_id: value.shop_id, receipt: {
    mode: 'with_payment', vat_code: receipt.vat_code, payment_subject: receipt.payment_subject,
    payment_mode: receipt.payment_mode, ...(typeof delivery === 'number' ? { delivery_vat_code: delivery } : {}),
  } };
}

function cdekSettings(value: unknown): CdekSettings | undefined {
  if (!record(value) || !positiveInt(value.origin_city_code) ||
      (value.tariff_code !== 136 && value.tariff_code !== 137 && value.tariff_code !== 138 && value.tariff_code !== 139) ||
      !Array.isArray(value.cities) || !value.cities.length || value.cities.length > profileLimits.cities || !record(value.packages)) return;
  const { tariff_code, shipment_point, origin_address } = value;
  const warehouse = tariff_code === 136 || tariff_code === 137;
  const hasPoint = shipment_point != null;
  const hasAddress = origin_address != null;
  if ((hasPoint && (!warehouse || typeof shipment_point !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(shipment_point))) ||
      (hasAddress && (warehouse || !label(origin_address, 255))) ||
      (tariff_code === 137 && !hasPoint) || (tariff_code === 139 && !hasAddress)) return;
  const cities: ShippingCity[] = [];
  const seen = new Set<number>();
  for (const city of value.cities) {
    if (!record(city) || !positiveInt(city.code) || !label(city.name, 512) || seen.has(city.code)) return;
    cities.push({ code: city.code, name: city.name.trim() });
    seen.add(city.code);
  }
  const packages: [string, PackageSize][] = [];
  for (const [offerId, size] of Object.entries(value.packages)) {
    if (!label(offerId, 64) || offerId.trim() !== offerId || !record(size)) return;
    const { weight, length, width, height } = size;
    if (!positiveInt(weight) || !positiveInt(length) || !positiveInt(width) || !positiveInt(height)) return;
    packages.push([offerId, { weight, length, width, height }]);
  }
  if (!packages.length || packages.length > profileLimits.packages) return;
  return { origin_city_code: value.origin_city_code, tariff_code, cities, packages: Object.fromEntries(packages),
    ...(typeof shipment_point === 'string' ? { shipment_point } : {}),
    ...(typeof origin_address === 'string' ? { origin_address: origin_address.trim() } : {}),
  };
}

export function projectProviderProfile(provider: CheckoutProvider, response: unknown): ProviderProfile | undefined {
  if (!record(response) || response.provider !== provider || !version(response.version) ||
      typeof response.can_manage !== 'boolean') return;
  const { status, source } = response;
  if ((status !== 'disabled' && status !== 'test' && status !== 'misconfigured') ||
      (source !== 'none' && source !== 'operator' && source !== 'seller')) return;
  const state: ProfileState = { status, source, version: response.version, can_manage: response.can_manage };
  if (provider === 'yookassa') {
    const settings = response.settings === null ? null : yooSettings(response.settings);
    return settings !== undefined ? { ...state, provider, settings } : undefined;
  }
  const settings = response.settings === null ? null : cdekSettings(response.settings);
  return settings !== undefined ? { ...state, provider, settings } : undefined;
}

export function projectProfileCheck(response: unknown): ProfileCheck | undefined {
  if (!record(response) || !record(response.check)) return;
  const { status } = response.check;
  if (status === 'verified' || status === 'format_only' || status === 'rejected' || status === 'unavailable') return { status };
}

export function readProfileChange(provider: CheckoutProvider, raw: unknown): ProfileChange | undefined {
  if (!record(raw) || !version(raw.expected_version)) return;
  const { operation, expected_version } = raw;
  if (operation === 'check_saved' || operation === 'disable') return { operation, expected_version };
  if ((operation !== 'save' && operation !== 'check_new') || !record(raw.credentials)) return;
  const keys = provider === 'yookassa' ? ['secret_key'] : ['client_id', 'client_secret'];
  const credentials: [string, string][] = [];
  for (const key of keys) {
    const value = raw.credentials[key];
    if (typeof value !== 'string' || !value.length || value.length > profileLimits.credential || /[^\x21-\x7e]/.test(value)) return;
    credentials.push([key, value]);
  }
  const settings = provider === 'yookassa' ? yooSettings(raw.settings) : cdekSettings(raw.settings);
  if (settings) return { operation, expected_version, settings, credentials: Object.fromEntries(credentials) };
}
