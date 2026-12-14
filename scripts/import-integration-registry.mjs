import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseRegistry } from '../src/app/integrations/registry.ts';

const args = process.argv.slice(2);
const check = args[0] === '--check';
if (check) args.shift();
const defaultSource = new URL('../../1sell-registry/registry.json', import.meta.url);
const destination = fileURLToPath(new URL('../src/app/integrations/registry.json', import.meta.url));

try {
  if (args.length > 1 || args[0]?.startsWith('-')) {
    throw new Error('Usage: npm run registry:import -- [--check] [registry.json]');
  }
  const bytes = await readFile(args[0] ?? defaultSource).catch(() => {
    throw new Error('Source registry cannot be read.');
  });
  const result = parseRegistry(bytes);
  if (result.status !== 'ready') throw new Error('Registry is ' + result.status + '.');

  const current = await readFile(destination).catch(error => {
    if (error.code !== 'ENOENT') throw new Error('Local registry cannot be read.');
  });
  if (current?.equals(bytes)) {
    console.log('Integration registry snapshot is current.');
  } else {
    if (check) throw new Error('Local registry differs from the source.');
    const temporary = destination + '.' + process.pid + '.tmp';
    await writeFile(temporary, bytes, { flag: 'wx' });
    try {
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    console.log('Imported integration registry snapshot.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
