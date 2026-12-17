import { ActionForm } from './action-form';
import { AgentBlockFields } from './agent-block-fields';
import { agentBlocks, hasSyncRetryBlocks, isAgentReadBlock, type AgentBlock, type AgentGrant, type AgentSettings } from './agent-panel-data';
import { AgentReportForm } from './agent-report-form';
import { changeAgentAccess } from './actions';
import { isOnPremInstallation } from './installation-mode';
import { core, failure, sellerToken, shopApi } from './core';
import { readSyncRetries, syncRetryFailure, type SyncRetryResult } from './sync-retry-core';
import { SyncRetryPanel } from './sync-retry-panel';

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });

export async function SellerAgentPanel({ tenant, manageRetries, orderNames, allowMcpIssue }: {
  tenant: string; manageRetries: boolean; orderNames: Record<string, string>; allowMcpIssue: boolean;
}) {
  const base = `${shopApi(tenant)}/assistant`;
  const token = await sellerToken();
  const onPrem = isOnPremInstallation();
  const [settings, grants] = await Promise.all([
    core<AgentSettings>(base, { token }).catch(error => ({ error: failure(error) })),
    onPrem ? [] : core<AgentGrant[]>(`${base}/mcp-grants`, { token }).catch(error => ({ error: failure(error) })),
  ]);
  const canUseRetries = manageRetries && !('error' in settings) && hasSyncRetryBlocks(settings.enabled) && hasSyncRetryBlocks(settings.available);
  const journal = canUseRetries ? await readSyncRetries(tenant, token)
    .then((records): SyncRetryResult => ({ records }), error => syncRetryFailure(error, 'list')) : null;
  const configurableBlocks = (Object.keys(agentBlocks) as AgentBlock[]).filter(block => block !== 'sync_retry' || manageRetries);
  const canConnectMcp = !onPrem && allowMcpIssue && !('error' in settings) && settings.available.length > 0;
  const activeGrants = Array.isArray(grants) ? grants : [];
  return <section id="seller-assistant" aria-labelledby="seller-assistant-title">
    <h2 id="seller-assistant-title">Помощник продавца</h2>
    {'error' in settings ? <p role="alert">{settings.error}</p> : <>
      {settings.can_manage && <details>
        <summary>Доступ ИИ</summary>
        <ActionForm action={changeAgentAccess.bind(null, tenant, 'settings')} submit="Сохранить доступ ИИ">
          <p>{onPrem ? 'Выберите, какие данные и действия доступны помощнику.' :
            'Выберите, какие данные и действия доступны помощнику и MCP.'}</p>
          <AgentBlockFields key={`${tenant}:${settings.enabled.join(',')}`} blocks={configurableBlocks} enabled={settings.enabled} />
        </ActionForm>
      </details>}
      {settings.available.some(isAgentReadBlock) &&
        <AgentReportForm key={JSON.stringify([tenant, settings.can_ask, settings.available, orderNames])}
          tenant={tenant} settings={settings} orderNames={orderNames} />}
      {journal && <SyncRetryPanel key={JSON.stringify([tenant, Array.isArray(grants) ? grants.length : null, journal])}
        tenant={tenant} initial={journal} />}
      {!settings.available.length && <p>Владелец магазина может включить блоки в разделе «Доступ ИИ».</p>}
      {(canConnectMcp || activeGrants.length > 0) && <details>
        <summary>{canConnectMcp ? 'Подключение MCP' : 'Токены MCP'}</summary>
        {canConnectMcp && <>
          <p>Адрес сервера <code>https://seller.1sell.ru/mcp</code></p>
          <ActionForm action={changeAgentAccess.bind(null, tenant, 'issue')} submit="Выдать токен MCP">
            <AgentBlockFields key={`${tenant}:${settings.available.join(',')}:${activeGrants.length}`}
              blocks={settings.available.filter(block => block !== 'sync_retry' || canUseRetries)} />
          </ActionForm>
        </>}
        {activeGrants.length > 0 && <ul aria-label="Активные токены MCP">
          {activeGrants.map(grant => <li key={grant.id}>
            <p>{grant.blocks.map(block => agentBlocks[block]).join(', ')} · до {date.format(new Date(grant.expires_at))} UTC</p>
            <ActionForm action={changeAgentAccess.bind(null, tenant, 'revoke')} submit="Отозвать токен MCP">
              <input type="hidden" name="grant" value={grant.id} />
            </ActionForm>
          </li>)}
        </ul>}
        {'error' in grants && <p role="alert">{grants.error}</p>}
      </details>}
    </>}
  </section>;
}
