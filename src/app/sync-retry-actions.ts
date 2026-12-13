'use server';

import { canManageSyncRetries, hasSyncRetryBlocks, type AgentSettings } from './agent-panel-data';
import { checkAccess, core, CoreError, sellerToken, shopApi } from './core';
import { marketplaceChannels } from './sync-detail-data';
import { readSyncRetries, syncRetryApi, syncRetryFailure, type SyncRetry, type SyncRetryResult } from './sync-retry-core';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function manageSyncRetry(tenant: string, _: SyncRetryResult, form: FormData): Promise<SyncRetryResult> {
  const operation = form.get('operation');
  if (operation !== 'list' && operation !== 'preview' && operation !== 'confirm') return syncRetryFailure(new CoreError(400));
  try {
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'integrations.manage');
    if (shop.tenant_id !== tenant || !canManageSyncRetries(shop)) throw new CoreError(403);
    const settings = await core<AgentSettings>(`${shopApi(tenant)}/assistant`, { token });
    if (!hasSyncRetryBlocks(settings.enabled) || !hasSyncRetryBlocks(settings.available)) throw new CoreError(403);

    const base = syncRetryApi(tenant);
    let message: string | undefined;
    if (operation === 'preview') {
      const [channel, ...others] = form.getAll('channel');
      if (typeof channel !== 'string' || others.length || !marketplaceChannels.includes(channel)) throw new CoreError(400);
      const proposal = await core<SyncRetry>(`${base}/preview`, { method: 'POST', token, body: { channel } });
      if (proposal.state === 'pending') message = 'Предложение подготовлено. Проверьте окно сверки перед подтверждением.';
    } else if (operation === 'confirm') {
      const [id, ...others] = form.getAll('proposal');
      if (typeof id !== 'string' || others.length || !uuid.test(id)) throw new CoreError(400);
      const proposal = await core<SyncRetry>(`${base}/${id}/confirm`, { method: 'POST', token });
      if (proposal.state === 'queued') message = 'Повтор поставлен в очередь.';
    }
    try {
      return { message, records: await readSyncRetries(tenant, token) };
    } catch (error) {
      const failed = syncRetryFailure(error, 'list');
      return failed.denied ? failed : { ...failed, message };
    }
  } catch (error) {
    return syncRetryFailure(error, operation);
  }
}
