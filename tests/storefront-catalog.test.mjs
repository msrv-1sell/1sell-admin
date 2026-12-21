import assert from 'node:assert/strict';
import test from 'node:test';
import { canSelectStorefront, selectedStorefront, storefrontAvailability, storefrontCatalog, storefrontCompatibility, storefrontSelection } from '../src/app/storefront-catalog.ts';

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


test('only the storefront version authorized by Core in on-prem can be selected as a paid template', () => {
  const paid = { ...card, id: 'studio-pro', distribution: 'commercial' };
  const projected = (entry, onPrem = true) => storefrontCatalog({ schema_version: 1, items: [entry] }, onPrem).items[0];
  const allowed = projected({ ...paid, selectable: true });
  assert.equal(storefrontAvailability(allowed, 'appearance-v1'), 'licensed');
  assert.ok(canSelectStorefront(allowed, 'appearance-v1'));
  assert.equal(storefrontAvailability(allowed, 'appearance-v2'), 'incompatible');
  assert.equal(storefrontCompatibility(allowed), 'unknown');
  assert.equal(canSelectStorefront(allowed), false);
  assert.equal(selectedStorefront([allowed], { storefront_id: paid.id, storefront_version: '1.2.2' }), undefined);
  for (const item of [paid, { ...paid, selectable: false }, { ...paid, selectable: 'true' }]) {
    assert.equal(storefrontAvailability(projected(item), 'appearance-v1'), 'commercial');
  }
  assert.equal(storefrontAvailability(projected({ ...paid, selectable: true }, false), 'appearance-v1'), 'commercial');
  assert.equal(storefrontAvailability(projected({ ...paid, kind: 'standalone', preset: null, selectable: true }), 'appearance-v1'), 'standalone');
  assert.equal(storefrontCompatibility(card), 'unknown');
  assert.equal(canSelectStorefront(card), true);
  assert.equal(storefrontCompatibility(card, 'appearance-v1'), 'compatible');
});

test('the SaaS test accepts only the exact Studio Pro card made selectable by Core', () => {
  const studio = { ...card, id: 'studio-pro', version: '1.0.0', distribution: 'commercial' };
  const allowed = value => canSelectStorefront(storefrontCatalog({ schema_version: 1, items: [value] }, false, true).items[0], 'appearance-v1');
  assert.equal(allowed({ ...studio, selectable: true }), true);
  for (const value of [studio, { ...studio, selectable: false }, { ...studio, selectable: 'true' },
    { ...studio, selectable: true, version: '1.0.1' }, { ...studio, selectable: true, id: 'other-pro' }]) {
    assert.equal(allowed(value), false);
  }
});
