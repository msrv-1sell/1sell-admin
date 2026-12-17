import { catalogAssistantTokens, projectAssistantState, type CatalogAssistantAccess } from './catalog-assistant-data';
import { core, CoreError, shopApi } from './core';
import { isOnPremInstallation } from './installation-mode';

export function catalogAssistantPath(tenant: string) {
  return shopApi(tenant) + '/catalog/assistant';
}

export async function readAssistantRemaining(tenant: string, token: string, allowed: boolean) {
  if (!allowed || isOnPremInstallation()) return;
  const hosting = await core<{ assistant_budget?: { remaining?: unknown } }>(shopApi(tenant) + '/hosting', { token })
    .catch(() => undefined);
  const remaining = hosting?.assistant_budget?.remaining;
  if (catalogAssistantTokens(remaining)) return remaining;
}

export async function readCatalogAssistant(tenant: string, token: string, externalId: string, billing: boolean): Promise<CatalogAssistantAccess> {
  try {
    const data = await core<unknown>(catalogAssistantPath(tenant) + '?' + new URLSearchParams({ external_id: externalId }), { token });
    const state = projectAssistantState(data);
    if (!state) return { kind: 'unavailable' };
    const remaining = state.enabled ? await readAssistantRemaining(tenant, token, billing) : undefined;
    return { kind: 'ready', state, remaining };
  } catch (error) {
    const status = error instanceof CoreError ? error.status : undefined;
    if (status === 404 || status === 405 || status === 501) return { kind: 'old' };
    if (status === 401 || status === 403) return { kind: 'forbidden' };
    return { kind: 'unavailable' };
  }
}
