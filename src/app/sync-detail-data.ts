import { orderChannels } from './order-channels';

export const syncDetailOperations = ['integrations.manage', 'orders.read', 'catalog.read'] as const;
export const marketplaceChannels = Object.keys(orderChannels).filter(channel => channel !== 'web');
export const syncDetailBlocks = ['sync', 'orders', 'catalog'] as const;
export const syncFilterNames = ['order_id', 'sku', 'sync_channel', 'sync_limit'] as const;
export type SyncSearchParams = Partial<Record<(typeof syncFilterNames)[number], string | string[]>>;

export const syncIdLengths = { order_id: 64, sku: 128 } as const;
export type SyncCriterion = keyof typeof syncIdLengths;
export function validSyncId(criterion: SyncCriterion, value: string) {
  return /\S/u.test(value) && Array.from(value).length <= syncIdLengths[criterion];
}

export type SyncFilters = ({ order_id: string; sku?: never } | { sku: string; order_id?: never }) & {
  channel?: string; limit?: number;
};

export type SyncDetail = {
  block: 'sync';
  detail: true;
  records: {
    order_id: string; channel: string; sku: string | null; status: string;
    observed_status: string | null; observed_at: string | null;
    outcome: 'updated' | 'unchanged' | 'stale' | null;
  }[];
  has_more: boolean;
};

export function selectSyncDetail(report: SyncDetail): SyncDetail {
  return {
    block: 'sync', detail: true, has_more: report.has_more,
    records: report.records.map(({ order_id, channel, sku, status, observed_status, observed_at, outcome }) =>
      ({ order_id, channel, sku, status, observed_status, observed_at, outcome })),
  };
}

export function parseSyncFilters(input: Partial<Record<(typeof syncFilterNames)[number], unknown>>): SyncFilters | null {
  if (syncFilterNames.some(name => input[name] !== undefined && typeof input[name] !== 'string')) return null;
  const { order_id, sku, sync_channel, sync_limit } = input as Partial<Record<(typeof syncFilterNames)[number], string>>;
  const criterion = order_id === undefined ? 'sku' : 'order_id';
  const value = order_id ?? sku;
  if (value === undefined || (order_id !== undefined && sku !== undefined) ||
    !validSyncId(criterion, value)) return null;
  if (sync_channel && !marketplaceChannels.includes(sync_channel)) return null;
  const limit = Number(sync_limit || '10');
  if (sync_limit && (!/^\d+$/.test(sync_limit) || limit < 1 || limit > 20)) return null;
  return {
    ...(criterion === 'order_id' ? { order_id: value } : { sku: value }),
    ...(sync_channel ? { channel: sync_channel } : {}),
    ...(sync_limit ? { limit } : {}),
  };
}
