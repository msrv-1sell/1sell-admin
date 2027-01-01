import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { connectorCompatibility, extensionPlatform } from '../src/app/extension-compatibility.ts';
import { isKnownPermission } from '../src/app/integrations/copy.ts';
import { connectorName, integrationFilters, matchingConnectors, parseRegistry } from '../src/app/integrations/registry.ts';

const externalConnector = {
  id: 'connector.external-example', publisher: 'Synthetic publisher', version: '1.2.3-preview.2+local',
  name: { en: 'External example' }, category: 'shipping', countries: [], languages: ['en'],
  compatibility: { core: '>=0.1.37 <0.2.0', connector_api: '1' },
  capabilities: ['shipping.export'], permissions: ['connector:future', 'future.read'],
  runtime: 'external', scope: 'tenant', license: { type: 'open-source' }, status: 'preview',
};
const snapshot = connectors => JSON.stringify({ schema_version: 1, connectors });
const repositories = {
  'connector.example': 'https://github.com/msrv-1sell/1sell-connector-template',
  'connector.cdek': 'https://github.com/msrv-1sell/1sell-connector-cdek',
  'connector.yookassa': 'https://github.com/msrv-1sell/1sell-connector-yookassa',
};

test('registry accepts an English-only name, other languages and declared future roles', () => {
  const local = { ...externalConnector, id: 'connector.local-test', name: { en: 'Local test', ru: 'Местный тест', de: 'Lokaler Test' },
    category: 'erp', countries: ['RU'], languages: ['ru', 'de'], repository: 'https://github.com/example/public-repo' };
  const registry = parseRegistry(snapshot([externalConnector, local]));
  assert.equal(registry.status, 'ready');
  assert.equal(connectorName(registry.connectors[0], 'ru'), 'External example');
  assert.equal(connectorName(registry.connectors[1], 'ru'), 'Местный тест');
  assert.deepEqual(registry.connectors[0].permissions, externalConnector.permissions);
  for (const role of ['read', 'write', 'readwrite', 'connector:future']) assert.ok(isKnownPermission(role));
  for (const role of ['integrations.manage', 'future.read', 'connector:*', 'connector:']) assert.ok(!isKnownPermission(role));
  const match = input => matchingConnectors(registry.connectors, integrationFilters(input)).map(item => item.id);
  assert.deepEqual(match({ country: 'RU' }), ['connector.external-example', 'connector.local-test']);
  assert.deepEqual(match({ country: 'DE' }), ['connector.external-example']);
  assert.deepEqual(match({ country: 'global' }), ['connector.external-example']);
  assert.deepEqual(match({ country: 'RU', category: 'erp', q: ' МЕСТНЫЙ ' }), ['connector.local-test']);
  assert.deepEqual(match({ lang: 'ru', q: 'Lokaler' }), ['connector.local-test']);
  assert.deepEqual(match({ q: 'synthetic publisher', category: 'shipping' }), ['connector.external-example']);
  assert.deepEqual(match({ country: 'DE', category: 'erp' }), []);
  assert.deepEqual(integrationFilters({ lang: ['en'], category: 'other', country: 'ZZ', q: ['one', 'two'] }),
    { locale: 'ru', country: '', category: '', compatibleOnly: false, search: '' });
});

test('registry rejects unsupported versions, malformed or duplicate JSON and invalid connector entries', () => {
  assert.deepEqual(parseRegistry('{"schema_version":2,"connectors":[]}'), { status: 'unsupported' });
  assert.deepEqual(parseRegistry('{"schema_version":"1","connectors":[]}'), { status: 'invalid' });
  assert.deepEqual(parseRegistry('{"schema_version":2,"schema_version":1,"connectors":[]}'), { status: 'invalid' });
  const escapedDuplicate = snapshot([externalConnector]).replace('"en":"External example"', '"en":"one","\\u0065n":"two"');
  assert.deepEqual(parseRegistry(escapedDuplicate), { status: 'invalid' });
  assert.deepEqual(parseRegistry('{broken'), { status: 'invalid' });
  assert.deepEqual(parseRegistry(Buffer.from([0xff])), { status: 'invalid' });
  assert.deepEqual(parseRegistry(snapshot([externalConnector, externalConnector])), { status: 'invalid' });
  for (const invalid of [
    { name: { ru: 'Только русский' } }, { name: { en: '   ' } }, { name: { en: 'Example', xyz: 'Invalid language' } },
    { countries: ['ZZ'] }, { countries: ['RU', 'RU'] }, { languages: [] }, { languages: ['xyz'] },
    { category: 'unlisted' }, { version: '01.2.3' }, { version: '1.2.3-01' },
    { compatibility: { core: '0.1.37', connector_api: '2' } }, { capabilities: ['Catalog'] }, { permissions: [1] },
    { license: { type: 'open-source', provider: 'gitsell' } }, { license: { type: 'commercial', provider: 'other' } },
    { token: 'SYNTHETIC' }, { scope: 'operator' }, { status: 'installed' },
    { repository: 'javascript:alert(1)' }, { repository: 'https://user:pass@github.com/org/repo' },
    { repository: 'https://github.com/org/repo?token=synthetic' }, { repository: 'https://registry.internal/org/repo' },
    { repository: 'https://127.0.0.1/org/repo' },
  ]) assert.equal(parseRegistry(snapshot([{ ...externalConnector, ...invalid }])).status, 'invalid', JSON.stringify(invalid));
});

test('checked-in registry is valid and 1C preview declares only supported operations', async () => {
  const bytes = await readFile(new URL('../src/app/integrations/registry.json', import.meta.url));
  const registry = parseRegistry(bytes);
  assert.equal(registry.status, 'ready');
  const entries = JSON.parse(bytes).connectors;
  const oneC = entries.find(item => item.id === 'connector.1c');
  assert.ok(oneC);
  assert.equal(oneC.status, 'preview');
  assert.deepEqual(oneC.license, { type: 'pending' });
  assert.ok(!Object.hasOwn(oneC, 'repository'));
  assert.deepEqual(new Set(oneC.capabilities), new Set(['catalog.export', 'stocks.export', 'prices.export']));
  assert.deepEqual(oneC.permissions, ['write']);
  for (const [id, repository] of Object.entries(repositories)) {
    assert.equal(entries.find(card => card.id === id)?.repository, repository);
  }
  const yookassa = registry.connectors.find(item => item.id === 'connector.yookassa');
  const cdek = registry.connectors.find(item => item.id === 'connector.cdek');
  for (const card of [yookassa, cdek]) {
    assert.ok(card);
    assert.equal(card.runtime, 'core');
    assert.equal(card.status, 'preview');
    assert.equal(card.compatibility.core, '>=0.1.39 <0.2.0');
    assert.deepEqual(card.permissions, []);
  }
});

test('a pending license is allowed only on a preview without a provider or repository', () => {
  const pending = { ...externalConnector, license: { type: 'pending' } };
  assert.deepEqual(parseRegistry(snapshot([pending])), { status: 'ready', connectors: [pending] });
  for (const invalid of [
    { status: 'available' },
    { license: { type: 'pending', provider: 'gitsell' } },
    { repository: repositories['connector.example'] },
  ]) assert.deepEqual(parseRegistry(snapshot([{ ...pending, ...invalid }])), { status: 'invalid' });
});

test('only the legacy 1C preview drops an incorrect open-source label and repository', () => {
  const legacy = { ...externalConnector, id: 'connector.1c', repository: 'https://github.com/example/legacy-profile' };
  const result = parseRegistry(snapshot([legacy, externalConnector]));
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.connectors[0], { ...externalConnector, id: legacy.id, license: { type: 'pending' } });
  assert.deepEqual(result.connectors[1], externalConnector);
});

test('the offline import copies exact bytes, reports stale copies and preserves the last valid snapshot', async t => {
  const temp = await mkdtemp(join(tmpdir(), '1sell-registry-import-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const data = join(temp, 'src/app/integrations');
  const scripts = join(temp, 'scripts');
  await Promise.all([mkdir(data, { recursive: true }), mkdir(scripts)]);
  await Promise.all([
    writeFile(join(temp, 'package.json'), '{"type":"module"}'),
    copyFile(new URL('../src/app/integrations/registry.ts', import.meta.url), join(data, 'registry.ts')),
    copyFile(new URL('../scripts/import-integration-registry.mjs', import.meta.url), join(scripts, 'import.mjs')),
  ]);
  const source = join(temp, 'source.json');
  const dest = join(data, 'registry.json');
  const run = (...args) => promisify(execFile)(process.execPath, [join(scripts, 'import.mjs'), ...args, source], { cwd: temp });
  const bytes = Buffer.from(snapshot([externalConnector]) + '\r\n');
  await writeFile(source, bytes);
  await assert.rejects(run('--check'), /Local registry differs/);
  await run();
  assert.deepEqual(await readFile(dest), bytes);
  assert.match((await run()).stdout, /snapshot is current/);
  await run('--check');
  await writeFile(source, snapshot([]));
  await assert.rejects(run('--check'), /Local registry differs/);
  await writeFile(source, '{"schema_version":9,"connectors":[]}');
  await assert.rejects(run(), /Registry is unsupported/);
  await writeFile(source, '{broken');
  await assert.rejects(run(), /Registry is invalid/);
  assert.deepEqual(await readFile(dest), bytes);
});


test('connector compatibility uses only reported platform versions and interprets SemVer ranges', () => {
  const versions = { core: '0.1.44', connector_api: '1', appearance: 'appearance-v1' };
  const platform = extensionPlatform(versions);
  assert.deepEqual(platform, { coreApi: '0.1.44', connectorApi: '1', appearance: 'appearance-v1' });
  const check = (core, runtime = platform) => connectorCompatibility({ core, connector_api: '1' }, runtime);
  for (const range of ['>=0.1.37 <0.2.0', '0.1.44', '^0.1.43', '~0.1.43', '0.1.x', '0.1.40 - 0.1.44', '0.0.5 || 0.1.44']) {
    assert.equal(check(range), 'compatible', range);
  }
  for (const range of ['>0.1.44', '<0.1.44', '^0.0.43', '0.2.x']) assert.equal(check(range), 'incompatible', range);
  for (const range of ['', 'not a range', '>=0.1.44 ||', '|| 0.1.44', '<=0.1.999999999999999999999999']) {
    assert.equal(check(range), 'unknown', range);
  }
  assert.equal(check('>=0.1.45 <0.2.0', extensionPlatform({ ...versions, core: '0.1.45' })), 'compatible');
  assert.equal(check('>=0.1.45 <0.2.0'), 'incompatible');
  assert.equal(check('0.1.x', extensionPlatform({ ...versions, connector_api: '2' })), 'incompatible');
  assert.equal(check('0.1.x', extensionPlatform({ ...versions, connector_api: 1 })), 'unknown');
  assert.equal(check('0.1.x', extensionPlatform({ ...versions, core: 'draft' })), 'unknown');
  assert.equal(check('0.1.x', extensionPlatform(undefined)), 'unknown');
  assert.equal(check('>=0.1.44', extensionPlatform({ ...versions, core: '0.1.45-rc.1' })), 'incompatible');
  assert.equal(check('>=0.1.45-rc.1 <0.1.45', extensionPlatform({ ...versions, core: '0.1.45-rc.1' })), 'compatible');
  assert.equal(integrationFilters({ compatible: '1' }).compatibleOnly, true);
  assert.equal(integrationFilters({ compatible: ['1', '0'] }).compatibleOnly, false);
});
