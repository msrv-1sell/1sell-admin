import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectorDelivery, parseDeliverySnapshot, parseRegistry, storefrontDelivery } from '../src/app/integrations/registry.ts';

const options = process.argv.slice(2);
const check = options.includes('--check');
const delivery = options.includes('--delivery');
const args = options.filter(arg => arg !== '--check' && arg !== '--delivery');
const filename = delivery ? 'delivery.json' : 'registry.json';
const defaultSource = fileURLToPath(new URL('../../1sell-registry/' + filename, import.meta.url));
const destination = fileURLToPath(new URL('../src/app/integrations/' + filename, import.meta.url));

async function validateDelivery(bytes, source) {
  const { storefrontCatalog } = await import('../src/app/storefront-catalog.ts');
  const parsed = parseDeliverySnapshot(bytes);
  if (!parsed) throw new Error('Delivery snapshot is invalid or unsupported.');
  const [registryBytes, storefrontBytes] = await Promise.all(['registry.json', 'storefronts.json']
    .map(name => readFile(join(dirname(source), name))));
  const registry = parseRegistry(registryBytes);
  const storefronts = storefrontCatalog(JSON.parse(storefrontBytes.toString('utf8')));
  if (registry.status !== 'ready' || storefronts.state !== 'ready'
      || !Object.keys(parsed.connectors).every(id => registry.connectors.some(card => card.id === id && connectorDelivery(parsed, card)))
      || !Object.keys(parsed.storefronts).every(id => storefronts.items.some(card => card.id === id && storefrontDelivery(parsed, card)))) {
    throw new Error('Delivery snapshot does not match the source catalogues.');
  }
}

try {
  if (args.length > 1 || args[0]?.startsWith('-')) {
    throw new Error('Usage: npm run registry:import -- [--check] [--delivery] [snapshot.json]');
  }
  const source = args[0] ?? defaultSource;
  const bytes = await readFile(source).catch(() => {
    throw new Error('Source registry cannot be read.');
  });
  if (delivery) await validateDelivery(bytes, source);
  else {
    const result = parseRegistry(bytes);
    if (result.status !== 'ready') throw new Error('Registry is ' + result.status + '.');
  }

  const current = await readFile(destination).catch(error => {
    if (error.code !== 'ENOENT') throw new Error('Local registry cannot be read.');
  });
  if (current?.equals(bytes)) {
    console.log(delivery ? 'Delivery snapshot is current.' : 'Integration registry snapshot is current.');
  } else {
    if (check) throw new Error(delivery ? 'Local delivery differs from the source.' : 'Local registry differs from the source.');
    const temporary = destination + '.' + process.pid + '.tmp';
    await writeFile(temporary, bytes, { flag: 'wx' });
    try {
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    console.log(delivery ? 'Imported delivery snapshot.' : 'Imported integration registry snapshot.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
