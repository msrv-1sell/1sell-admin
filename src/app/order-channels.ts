export const orderChannels: Record<string, string> = {
  web: 'Витрина',
  ozon: 'Ozon',
  'ozon-sandbox': 'Ozon · песочница',
  wildberries: 'Wildberries',
  'wildberries-sandbox': 'Wildberries · песочница',
  'yandex-market': 'Яндекс Маркет',
  'yandex-market-test': 'Яндекс Маркет · тест',
};

const extraOrderChannel = /^[a-z][a-z0-9-]{0,31}$/;

function isBuiltInOrderSource(value: string) {
  return value === 'agent' || Object.hasOwn(orderChannels, value);
}

export function additionalOrderReadChannels(access: { operations?: unknown; order_read_channels?: unknown }) {
  if (!Array.isArray(access.operations) || !access.operations.includes('orders.read') ||
      !Array.isArray(access.order_read_channels)) return [];
  return [...new Set(access.order_read_channels.filter((channel): channel is string =>
    typeof channel === 'string' && extraOrderChannel.test(channel) && !isBuiltInOrderSource(channel)))];
}

export function orderReadFilter(value: unknown, additional: readonly string[]): string | null {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && (Object.hasOwn(orderChannels, value) || additional.includes(value)) ? value : null;
}

export function canReadOrderSource(channel: unknown, additional: readonly string[]) {
  return channel == null || channel === '' || (typeof channel === 'string' &&
    (isBuiltInOrderSource(channel) || additional.includes(channel)));
}

export function isExternalOrderSource(channel: string | null) {
  return Boolean(channel && !isBuiltInOrderSource(channel));
}

export function orderSourceLabel(channel: string | null, names: Readonly<Record<string, string>>) {
  if (!channel) return 'Канал неизвестен';
  if (channel === 'agent') return 'Агент';
  if (Object.hasOwn(orderChannels, channel)) return orderChannels[channel];
  return Object.hasOwn(names, channel) ? names[channel] : channel;
}

export function externalOrderAmount(amount: unknown, currency: unknown) {
  if ((typeof amount !== 'number' && typeof amount !== 'string') ||
      (typeof amount === 'string' && !amount.trim()) || !Number.isFinite(Number(amount))) return '—';
  const unit = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null;
  const decimals = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return new Intl.NumberFormat('ru-RU', unit ? { ...decimals, style: 'currency', currency: unit } : decimals)
    .format(Number(amount));
}
