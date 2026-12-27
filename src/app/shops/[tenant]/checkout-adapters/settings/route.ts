import { CoreError, internalCoreResponse } from '../../../../core';
import { readSellerJson, requireSellerJsonOrigin } from '../../../../integrations/seller-json-origin';
import { checkStatus, matches, parseProfileData, pinKey, projectMetrics, projectPackaging, projectPackagingState,
  projectProfile, record, safeOrderRef, uuid } from '../../../../integrations/checkout-adapter-data';
import { adapterAccess, adapterError, adapterHeaders, adapterJson, adapterPath, readAdapters, readPackaging } from '../../../../integrations/checkout-adapter-server';

type Context = { params: Promise<{ tenant: string }> };
const reply = (value: object) => Response.json(value, { headers: adapterHeaders });

export async function GET(request: Request, { params }: Context) {
  try {
    const { tenant } = await params;
    const target = new URL(request.url).searchParams.get('target');
    if (target !== 'profiles' && target !== 'packaging') throw new CoreError(400);
    const { token } = await adapterAccess(tenant, 'integrations.manage');
    return reply(target === 'profiles' ? await readAdapters(tenant, token) : await readPackaging(tenant, token));
  } catch (error) {
    return adapterError(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    requireSellerJsonOrigin(request);
    const { tenant } = await params;
    const target = new URL(request.url).searchParams.get('target');
    if (target !== 'profiles' && target !== 'packaging' && target !== 'metrics') throw new CoreError(400);
    const { token } = await adapterAccess(tenant, target === 'metrics' ? 'catalog.write' : 'integrations.manage');
    const data = record(await readSellerJson(request, 96 * 1024));
    if (!data) throw new CoreError(422);
    const base = adapterPath(tenant);
    if (target === 'metrics') {
      const offer = data.offer_id;
      const metrics = projectMetrics(data);
      if (!safeOrderRef(offer) || !metrics) throw new CoreError(422);
      const response = await internalCoreResponse(base + '/logistics/offers/' + encodeURIComponent(offer),
        { token, method: 'PUT', body: metrics });
      return reply(await adapterJson(response, projectMetrics));
    }
    const version = data.expected_version;
    if (version !== null && !matches(version, uuid)) throw new CoreError(422);
    if (target === 'packaging') {
      const packaging = projectPackaging(data);
      if (!packaging) throw new CoreError(422);
      const response = await internalCoreResponse(base + '/logistics/packaging',
        { token, method: 'PUT', body: { expected_version: version, ...packaging } });
      return reply(await adapterJson(response, projectPackagingState));
    }
    const { profile_id: id, operation } = data;
    if (!matches(id, uuid) || (operation !== 'save' && operation !== 'check' && operation !== 'disable')) throw new CoreError(422);
    const current = await readAdapters(tenant, token);
    const profile = current.profiles.find(item => item.profile_id === id);
    if ((profile?.version ?? null) !== version) throw new CoreError(409);
    const path = base + '/' + id;
    if (operation === 'disable') {
      if (!profile || profile.disabled) throw new CoreError(409);
      const response = await internalCoreResponse(path + '/disable', { token, method: 'POST', body: { expected_version: version } });
      return reply(await adapterJson(response, raw => {
        const updated = projectProfile(raw);
        return updated?.profile_id === id && updated.disabled ? { disabled: true } : undefined;
      }));
    }
    const adapter = current.adapters.find(item => pinKey(item) === data.adapter);
    if (!adapter || (profile && pinKey(profile) !== pinKey(adapter))) throw new CoreError(403);
    const settings = parseProfileData(adapter, data);
    if (!settings) throw new CoreError(422);
    const { kind, adapter_id, adapter_version } = adapter;
    const body = { kind, adapter_id, adapter_version, expected_version: version, ...settings };
    if (operation === 'check') {
      const response = await internalCoreResponse(path + '/check', { token, method: 'POST', body, timeout: 20000 });
      return reply({ status: await adapterJson(response, raw => checkStatus(raw)) });
    }
    const response = await internalCoreResponse(path, { token, method: 'PUT', body, timeout: 20000 });
    return reply(await adapterJson(response, raw => {
      const saved = projectProfile(raw, adapter);
      return saved?.profile_id === id ? saved : undefined;
    }));
  } catch (error) {
    return adapterError(error);
  }
}
