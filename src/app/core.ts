import { cookies } from 'next/headers';
import { orderChannels } from './order-channels';
import { sellerText, type SellerLanguage } from './seller-language';

export { orderChannels } from './order-channels';
export { orderStatusLabel } from './order-status';

export type Shop = { tenant_id: string; name: string; role: 'owner' | 'staff' };
export type Access = Shop & { operations: string[]; order_read_channels?: string[]; extension_compatibility?: unknown };
type CatalogGalleryItem = { id: string; preview_url: string | null; kind: 'image' | 'video'; alt?: string | null };
export type CatalogGallery = {
  version: string;
  items: CatalogGalleryItem[];
};
export type SpecificationScalar = string | number | boolean;
export type SpecificationValue = SpecificationScalar | SpecificationScalar[] | null;
export type ManualSpecification = {
  value: SpecificationValue;
  removed: boolean;
  import_state: 'unavailable' | 'missing' | 'available';
  imported_value: SpecificationValue;
};
export type CatalogSpecifications = {
  version: string;
  values: Record<string, SpecificationValue>;
  manual?: Record<string, ManualSpecification>;
};

export const accessCookie = process.env.NODE_ENV === 'production' ? '__Host-1sell-access' : '1sell-access';
export const seller = '/seller/shops';
export const sellerOnboarding = '/seller/onboarding';

function segment(id: string) {
  if (!id || id === '.' || id === '..' || /[/\\]/.test(id)) throw new CoreError(400);
  return encodeURIComponent(id);
}

export const shopApi = (tenant: string) => `${seller}/${segment(tenant)}`;
export const shopHref = (tenant: string) => `/shops/${segment(tenant)}`;

export function catalogSearch(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 128) : '';
}

export type ShopPageQuery = Partial<Record<'catalog' | 'orders' | 'channel' | 'q' | 'category' | 'min_price' | 'max_price' | 'lang', string | string[]>>;
export const catalogFilterNames = ['q', 'category', 'min_price', 'max_price'] as const;

export function shopPageFilters(query: ShopPageQuery) {
  const price = (value: string | string[] | undefined) => typeof value === 'string'
    ? value.trim().slice(0, 24).replace(',', '.')
    : '';
  return {
    catalog: String(offset(query.catalog)), orders: String(offset(query.orders)), channel: orderChannel(query.channel),
    q: catalogSearch(query.q), category: typeof query.category === 'string' ? query.category.slice(0, 517) : '',
    min_price: price(query.min_price), max_price: price(query.max_price),
  };
}

export class CoreError extends Error {
  constructor(public status: number) {
    super(`Core HTTP ${status}`);
  }
}

export function failure(error: unknown, language: SellerLanguage = 'ru') {
  const t = sellerText(language);
  const messages: Record<number, string> = {
    400: t('Проверьте введённые данные.', 'Check the information you entered.'),
    401: t('Войдите снова или проверьте данные для входа.', 'Sign in again or check your sign-in details.'),
    403: t('Доступ запрещён.', 'Access denied.'),
    404: t('Запись не найдена.', 'Record not found.'),
    409: t('Действие недоступно в текущем состоянии.', 'This action is unavailable in the current state.'),
    410: t('Срок действия приглашения истёк.', 'The invitation has expired.'),
    413: t('Загрузите фото размером до 900 КБ.', 'Upload a photo no larger than 900 KB.'),
    422: t('Проверьте введённые данные.', 'Check the information you entered.'),
    429: t('Слишком много запросов. Повторите позже.', 'Too many requests. Try again later.'),
  };
  return (error instanceof CoreError && messages[error.status]) || t('Сервис временно недоступен.', 'The service is temporarily unavailable.');
}

type CoreOptions = { method?: string; body?: object; token?: string; timeout?: number; idempotencyKey?: string };

async function fetchCore(
  path: string,
  { method = 'GET', body, token, timeout = 10000, idempotencyKey }: CoreOptions = {},
): Promise<Response> {
  const base = process.env.CORE_BASE_URL;
  if (!base) throw new CoreError(503);
  const headers = new Headers({ Accept: 'application/json', 'Accept-Language': 'ru' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
  const multipart = body instanceof FormData;
  if (body && !multipart) headers.set('Content-Type', 'application/json');
  return fetch(`${base.replace(/\/$/, '')}${path}`, {
    method,
    headers,
    body: multipart ? body : body && JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
}

export function coreResponse(path: string, options?: CoreOptions) {
  return fetchCore(`/api/v1${path}`, options);
}

export function internalCoreResponse(path: string, options?: CoreOptions) {
  return fetchCore(`/internal/v1${path}`, options);
}

export async function requestExistingSellerLoginCode(email: string) {
  const response = await fetchCore('/internal/v1/seller/login-code', {
    method: 'POST', body: { email },
  });
  if (response.status !== 202) throw new CoreError(503);
}

export async function loginExistingSeller(email: string, otpCode: string) {
  const response = await fetchCore('/internal/v1/seller/login', {
    method: 'POST', body: { email, otp_code: otpCode },
  });
  if (!response.ok) throw new CoreError(response.status === 404 || response.status === 405 ? 503 : response.status);
  return await response.json() as { access_token: string; expires_in: number };
}

export async function core<T>(path: string, options?: CoreOptions): Promise<T> {
  const response = await coreResponse(path, options);
  if (!response.ok) throw new CoreError(response.status);
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export async function sellerToken() {
  const token = (await cookies()).get(accessCookie)?.value;
  if (!token) throw new CoreError(401);
  return token;
}

export async function checkAccess(tenant: string, token: string, operation?: string) {
  const query = operation ? `?operation=${encodeURIComponent(operation)}` : '';
  return core<Access>(`${shopApi(tenant)}/access${query}`, { token });
}

export function offset(value: string | string[] | undefined) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 0;
  const number = Number(value);
  return number <= 2_147_483_547 ? number : 0;
}

const fulfillmentSteps: Record<string, string> = { paid: 'packed', packed: 'shipped', shipped: 'delivered' };

export function nextFulfillment(status: string, channel: string | null) {
  if (channel !== 'web' && orderChannel(channel)) {
    return ['new', 'processing', 'paid'].includes(status) ? 'packed' : null;
  }
  return Object.hasOwn(fulfillmentSteps, status) ? fulfillmentSteps[status] : null;
}

export function orderChannel(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(orderChannels, value) ? value : '';
}

export function ordersQuery(limit: number, pageOffset: number, channel: string) {
  const query = new URLSearchParams({ limit: String(limit), offset: String(pageOffset) });
  if (channel) query.set('channel', channel);
  return query;
}
