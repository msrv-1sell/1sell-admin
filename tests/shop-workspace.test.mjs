import assert from 'node:assert/strict';
import test from 'node:test';
import { nextSetupStep, requestedSetupStep, shopFacts, storefrontAddress } from '../src/app/shop-workspace-data.ts';
import { connectorDelivery, parseDeliverySnapshot, parseRegistry, storefrontDelivery } from '../src/app/integrations/registry.ts';
import { readFile } from 'node:fs/promises';

const publishedSale = {
  version: 'terms-a', settings: {
    seller: { name: 'Test', inn: '1234567890', registrationNumber: '1234567890123', address: 'Test', email: 'test@example.invalid' },
    documents: { offer: 'https://example.invalid/offer', payment: 'https://example.invalid/payment',
      delivery: 'https://example.invalid/delivery', returns: 'https://example.invalid/returns' },
    shipping: { pickup: 'Test pickup', delivery: null },
  },
};
const defaultAppearance = { published_version: null, published: null, draft_version: null, draft: null };
const input = { catalog: [{ id: 'a' }], webOrder: [{ id: 'b', channel: 'web' }], sale: publishedSale,
  appearance: defaultAppearance, payment: 'disabled', carrier: 'disabled', domains: ['fixture.example'] };

test('setup continues through verified facts and never calls a storefront order a completed trial', () => {
  const facts = shopFacts(input);
  assert.equal(facts.products, 'present');
  assert.equal(facts.storefrontOrders, 'present');
  assert.equal(facts.appearance, 'default');
  assert.equal(nextSetupStep(facts, false), 'trial');
  assert.equal(nextSetupStep(shopFacts({ ...input, catalog: [] }), true), 'catalog');
  assert.equal(nextSetupStep(shopFacts({ ...input, sale: undefined }), false), 'sale');
  assert.equal(nextSetupStep(shopFacts({ ...input, appearance: { ...defaultAppearance, draft_version: 'draft',
    draft: { theme: 'classic', accent: '#123456', navigation: [] } } }), false), 'appearance');
  assert.equal(nextSetupStep({ ...facts, localShipping: false }, false), 'checkout');
  assert.equal(nextSetupStep(shopFacts({ ...input, payment: 'unknown' }), false), 'checkout');
  assert.equal(nextSetupStep(shopFacts({ ...input, carrier: 'misconfigured' }), false), 'checkout');
  assert.equal(requestedSetupStep('review'), 'review');
  assert.equal(requestedSetupStep(['trial']), undefined);
});

test('setup rejects unavailable and partial confirmed data, and only links a supplied host', () => {
  const facts = shopFacts({ ...input, catalog: undefined, webOrder: [{ id: 'x', channel: 'ozon' }], domains: undefined,
    sale: { ...publishedSale, settings: { ...publishedSale.settings, documents: {} } }, appearance: {} });
  assert.equal(facts.products, 'unknown');
  assert.equal(facts.storefrontOrders, 'unknown');
  assert.equal(facts.saleState, 'unknown');
  assert.equal(facts.appearance, 'unknown');
  assert.equal(facts.storefront, undefined);
  assert.equal(storefrontAddress(['bad.example/path', 'a@b.example', 'store.example?secret=1']), undefined);
  assert.equal(storefrontAddress(['store.example']), 'https://store.example');
});

test('delivery snapshot binds listings, package versions and states to the corresponding cards', async () => {
  const bytes = await readFile(new URL('../src/app/integrations/delivery.json', import.meta.url));
  const delivery = parseDeliverySnapshot(bytes);
  const registry = parseRegistry(await readFile(new URL('../src/app/integrations/registry.json', import.meta.url)));
  assert.equal(registry.status, 'ready');
  assert.ok(delivery);
  for (const card of registry.connectors) assert.ok(connectorDelivery(delivery, card), card.id);
  const ozon = registry.connectors.find(item => item.id === 'connector.ozon');
  for (const slug of ['ozon', 'wildberries', 'yandex-market']) {
    const card = registry.connectors.find(item => item.id === `connector.${slug}`);
    assert.deepEqual(connectorDelivery(delivery, card), { package_version: '0.2.3', state: 'paid_listing',
      listings: { ru: `https://gitsell.ru/msrv-1sell/1sell-connector-${slug}` } });
    for (const ru of [`https://gitsell.ru/other-publisher/1sell-connector-${slug}`,
      'https://gitsell.ru/msrv-1sell/wrong-repository']) {
      const substitute = { ...delivery, connectors: { ...delivery.connectors, [card.id]: {
        ...delivery.connectors[card.id], listings: { ru },
      } } };
      const parsed = parseDeliverySnapshot(JSON.stringify({ schema_version: 1, ...substitute }));
      assert.ok(parsed);
      assert.equal(connectorDelivery(parsed, card), undefined);
    }
  }
  assert.equal(connectorDelivery(delivery, { ...ozon, license: { type: 'pending' } }), undefined);
  assert.equal(connectorDelivery(delivery, { ...ozon, license: { type: 'commercial' } }), undefined);
  const original = JSON.parse(bytes);
  const old = structuredClone(original);
  old.connectors[ozon.id].state = 'sales_closed';
  assert.equal(connectorDelivery(parseDeliverySnapshot(JSON.stringify(old)), ozon).state, 'sales_closed');
  const validListing = original.connectors[ozon.id];
  for (const invalid of [undefined, {}, { tech: 'https://gitsell.tech/catalog/msrv-1sell/1sell-connector-ozon/' },
    { ru: validListing.listings.ru, tech: 'https://gitsell.tech/catalog/msrv-1sell/1sell-connector-ozon/' }]) {
    const edited = { ...original, connectors: { ...original.connectors, [ozon.id]: { ...validListing, listings: invalid } } };
    assert.equal(parseDeliverySnapshot(JSON.stringify(edited)), undefined);
  }
  const thirdPartyId = 'connector.sample';
  const thirdParty = { ...original, connectors: { ...original.connectors, [thirdPartyId]: {
    ...validListing, listings: { ru: 'https://gitsell.ru/sample-publisher/example-extension' },
  } } };
  const thirdPartyDelivery = parseDeliverySnapshot(JSON.stringify(thirdParty));
  assert.equal(connectorDelivery(thirdPartyDelivery, { ...ozon, id: thirdPartyId, publisher: 'Sample' }).state, 'paid_listing');
  assert.equal(connectorDelivery(thirdPartyDelivery, { ...ozon, id: thirdPartyId, license: { type: 'open-source' } }), undefined);
  assert.equal(storefrontDelivery(delivery, { id: 'studio-pro', version: '1.1.0', kind: 'template', distribution: 'commercial' }), undefined);
  assert.equal(storefrontDelivery(delivery, { id: 'studio-pro', version: '1.0.0', kind: 'template', distribution: 'commercial' }).state, 'commercial_demo');
  for (const replacement of ['https://gitsell.ru.evil.invalid/org/repo', 'https://gitsell.ru/org/..',
    'https://gitsell.ru/org/repo?purchase=true', 'https://gitsell.ru:443/org/repo']) {
    assert.equal(parseDeliverySnapshot(bytes.toString().replace(delivery.connectors[ozon.id].listings.ru, replacement)), undefined);
  }
  assert.equal(parseDeliverySnapshot(bytes.toString().replace('"schema_version": 1', '"schema_version": 2')), undefined);
  assert.equal(parseDeliverySnapshot(bytes.toString().replace('"schema_version": 1', '"schema_version": 1, "schema_version": 1')), undefined);
});
