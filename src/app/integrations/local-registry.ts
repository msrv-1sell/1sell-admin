import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connectorName, parseRegistry } from './registry';

export function readLocalRegistry() {
  return readFile(join(process.cwd(), 'src/app/integrations/registry.json'))
    .then(parseRegistry, () => ({ status: 'invalid' } as const));
}

export async function orderChannelNames(approved: readonly string[]): Promise<Record<string, string>> {
  if (!approved.length) return {};
  const registry = await readLocalRegistry();
  const importers = registry.status === 'ready'
    ? registry.connectors.filter(connector => connector.capabilities.includes('orders.import')) : [];
  return Object.fromEntries(approved.map(channel => {
    const matches = importers.filter(connector => connector.permissions.includes('connector:' + channel));
    return [channel, matches.length === 1 ? connectorName(matches[0], 'ru') : channel];
  }));
}
