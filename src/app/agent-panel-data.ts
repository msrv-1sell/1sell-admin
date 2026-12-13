import type { SyncDetail } from './sync-detail-data';
import type { SyncData } from './sync-report';
import type { Access } from './core';

export const agentBlocks = {
  catalog: 'Каталог', orders: 'Заказы', sync: 'Синхронизации с 1С и маркетплейсами',
  appearance: 'Чтение оформления витрины', appearance_draft: 'Правка черновика оформления',
  sync_retry: 'Подготовка повтора сверки',
};
export type AgentBlock = keyof typeof agentBlocks;
type AgentReadBlock = Exclude<AgentBlock, 'appearance_draft' | 'sync_retry'>;
export type AgentSettings = {
  enabled: AgentBlock[]; available: AgentBlock[]; can_manage: boolean; can_ask: boolean; can_suggest_appearance: boolean;
};
export type AgentGrant = { id: string; blocks: AgentBlock[]; expires_at: string };
export type AgentReport = SyncDetail | SyncData | {
  block: Exclude<AgentReadBlock, 'sync'>;
  records: Record<string, unknown>[];
};

export function isAgentReadBlock(block: string): block is AgentReadBlock {
  return block !== 'appearance_draft' && block !== 'sync_retry' && Object.hasOwn(agentBlocks, block);
}

export function canManageSyncRetries(shop: Access) {
  return shop.role === 'owner' && shop.operations.includes('integrations.manage');
}

export function hasSyncRetryBlocks(blocks: AgentBlock[]) {
  return blocks.includes('sync') && blocks.includes('sync_retry');
}
