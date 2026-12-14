import assert from 'node:assert/strict';
import test from 'node:test';
import { selectedStorefront, storefrontAvailability, storefrontCatalog, storefrontSelection } from '../src/app/storefront-catalog.ts';

const card = {
  id: 'outside-press', version: '1.2.3', publisher: 'Example Press',
  name: { ru: 'Пример', en: 'Example' }, description: { ru: 'Описание', en: 'Description' },
  countries: ['RU'], languages: ['ru', 'en'], license: 'MIT', kind: 'template', distribution: 'community',
  compatibility: 'appearance-v1', preset: { theme: 'soft', accent: '#9A3412', layout: 'editorial' },
};
const snapshot = (...items) => storefrontCatalog({ schema_version: 1, items });

test('storefront catalog accepts only v1 cards with safe presets and unique IDs', () => {
  assert.deepEqual(snapshot(card), { state: 'ready', items: [card] });
  assert.deepEqual(snapshot(), { state: 'ready', items: [] });
  assert.deepEqual(storefrontCatalog({ schema_version: 2, items: [] }), { state: 'unsupported' });
  for (const invalid of [
    { ...card, id: '../other' }, { ...card, version: '01.2.3' }, { ...card, url: 'https://example.test/' },
    { ...card, languages: [] }, { ...card, countries: ['RU', 'RU'] }, { ...card, name: { en: 'Missing translation' } },
    { ...card, preset: { ...card.preset, accent: 'url(https://example.test/)' } },
    { ...card, preset: { ...card.preset, layout: 'other' } }, { ...card, kind: 'standalone' },
  ]) {
    assert.deepEqual(snapshot(invalid), { state: 'unavailable' });
  }
  assert.deepEqual(snapshot(card, { ...card, version: '1.2.4' }), { state: 'unavailable' });
});

test('selection requires the exact ID and version and only eligible templates are selectable', () => {
  const selection = storefrontSelection(card.id, card.version);
  assert.equal(selectedStorefront([card], selection), card);
  assert.equal(selectedStorefront([card], { ...selection, storefront_version: '1.2.2' }), undefined);
  assert.equal(storefrontSelection(card.id, null), undefined);
  assert.equal(storefrontAvailability(card), 'available');
  assert.equal(storefrontAvailability({ ...card, distribution: 'commercial' }), 'commercial');
  assert.equal(storefrontAvailability({ ...card, compatibility: 'appearance-v2' }), 'incompatible');
  assert.equal(storefrontAvailability({ ...card, kind: 'standalone', preset: null }), 'standalone');
});
