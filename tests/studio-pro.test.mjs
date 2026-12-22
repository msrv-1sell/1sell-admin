import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStudioDesignText, readStudioDesign, studioProducts } from '../src/app/studio-design.ts';
import { reverseKeys, studioDesign } from './studio-pro-fixture.mjs';

test('normalizes JSONB object key order while preserving array order and exact text', () => {
  const shuffled = parseStudioDesignText(JSON.stringify(reverseKeys(studioDesign)));
  assert.equal(JSON.stringify(shuffled), JSON.stringify(readStudioDesign(studioDesign)));
  const reordered = structuredClone(studioDesign);
  reordered.collections[0].product_ids.reverse();
  assert.notDeepEqual(readStudioDesign(reordered), shuffled);
});

test('rejects unknown keys, markup, out-of-bounds JSON, duplicate groups and invalid product references', () => {
  for (const design of [
    { ...studioDesign, javascript: 'external' },
    { ...studioDesign, hero: { ...studioDesign.hero, title: { ...studioDesign.hero.title, en: '<img>' } } },
    { ...studioDesign, hero: { ...studioDesign.hero, product_id: '../mug' } },
    { ...studioDesign, hero: { ...studioDesign.hero, product_id: 'mug\n' } },
    { ...studioDesign, catalog: { ...studioDesign.catalog, featured_product_ids: ['mug-a', 'mug-a'] } },
    { ...studioDesign, collections: [studioDesign.collections[0], studioDesign.collections[0]] },
  ]) assert.equal(readStudioDesign(design), undefined);
  assert.equal(parseStudioDesignText(' '.repeat(16_384) + '{}'), undefined);
  assert.equal(parseStudioDesignText(' '.repeat(16_000) + JSON.stringify(studioDesign)), undefined);
});

test('projects only permitted preview fields from Core products', () => {
  assert.deepEqual(studioProducts([{ id: 'mug-a', title: 'Cup', primary_image_url: '/media/a.webp', price: 99, extra: true }]),
    [{ id: 'mug-a', title: 'Cup', primary_image_url: '/media/a.webp' }]);
  assert.equal(studioProducts({}), null);
  assert.deepEqual(studioProducts([{ id: '../mug', title: 'Cup' }]), []);
});
