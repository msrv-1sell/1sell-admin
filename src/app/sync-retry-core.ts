import { core, CoreError, failure, shopApi } from './core';

export type SyncRetry = {
  id: string;
  channel: string;
  since: string;
  until: string;
  created_at: string;
  expires_at: string;
  source: 'cabinet' | 'mcp';
  state: 'pending' | 'expired' | 'stale' | 'queued';
  confirmed_at: string | null;
};

export type SyncRetryResult = { records?: SyncRetry[]; message?: string; error?: string; denied?: boolean };

export const syncRetryApi = (tenant: string) => `${shopApi(tenant)}/assistant/sync-retries`;

export async function readSyncRetries(tenant: string, token: string): Promise<SyncRetry[]> {
  const { records } = await core<{ records: SyncRetry[] }>(syncRetryApi(tenant), { token });
  return records.slice(0, 20).map(({ id, channel, since, until, created_at, expires_at, source, state, confirmed_at }) =>
    ({ id, channel, since, until, created_at, expires_at, source, state, confirmed_at }));
}

export function syncRetryFailure(error: unknown, operation?: 'list' | 'preview' | 'confirm'): SyncRetryResult {
  if (error instanceof CoreError) {
    if (error.status === 401 || error.status === 403) return { error: failure(error), denied: true };
    if (error.status === 404 && operation === 'confirm') return { error: 'Предложение недоступно. Обновите журнал.' };
    if (error.status === 409 && operation === 'confirm') {
      return { error: 'Предложение больше нельзя подтвердить. Обновите журнал.' };
    }
    if (error.status === 409 && operation === 'preview') {
      return { error: 'Сейчас нет подходящей неуспешной сверки для этого канала.' };
    }
  }
  return { error: failure(error) };
}
