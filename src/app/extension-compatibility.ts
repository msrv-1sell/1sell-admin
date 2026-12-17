import { satisfies, valid, validRange } from 'semver';

export type ExtensionPlatform = { coreApi?: string; connectorApi?: string; appearance?: string };
export type Compatibility = 'compatible' | 'incompatible' | 'unknown';

type ConnectorRequirements = { core: string; connector_api: string };

export function extensionPlatform(value: unknown): ExtensionPlatform {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const { core, connector_api, appearance } = value as Record<string, unknown>;
  return {
    coreApi: typeof core === 'string' && core.length <= 96 ? valid(core) ?? undefined : undefined,
    connectorApi: typeof connector_api === 'string' && /^[1-9][0-9]{0,7}$/.test(connector_api) ? connector_api : undefined,
    appearance: typeof appearance === 'string' && /^appearance-v[1-9][0-9]{0,7}$/.test(appearance) ? appearance : undefined,
  };
}

export function connectorCompatibility(requirements: ConnectorRequirements, platform: ExtensionPlatform): Compatibility {
  const { coreApi, connectorApi } = platform;
  if (!coreApi || !valid(coreApi) || !connectorApi || !requirements.core.split('||').every(part => part.trim()) ||
      !validRange(requirements.core)) return 'unknown';
  return connectorApi === requirements.connector_api && satisfies(coreApi, requirements.core)
    ? 'compatible' : 'incompatible';
}
