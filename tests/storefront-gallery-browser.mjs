import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const cards = [
  ['starter-basic', 'Базовая витрина', 'Starter Basic', '1sell', 'builtin', 'standard', '#2563eb'],
  ['atelier-paper', 'Бумажное ателье', 'Atelier Paper', 'Atelier Demo', 'community', 'editorial', '#9A3412'],
  ['studio-pro', 'Студия Про', 'Studio Pro', 'Studio Demo', 'commercial', 'editorial', '#4338ca'],
  ['independent-demo', 'Независимая витрина', 'Independent Demo', 'Independent Demo', 'community'],
  ['future-layout', 'Будущая витрина', 'Future Layout', 'Future Demo', 'community', 'editorial', '#334455'],
].map(([id, ru, en, publisher, distribution, layout, accent]) => ({
  id, version: '1.0.0', publisher, name: { ru, en }, description: { ru: 'Описание витрины', en: 'Storefront description' },
  countries: id === 'future-layout' ? ['US'] : [], languages: ['ru', 'en'],
  license: distribution === 'commercial' ? 'Commercial' : 'MIT', kind: layout ? 'template' : 'standalone', distribution,
  compatibility: id === 'future-layout' ? 'appearance-v2' : 'appearance-v1',
  preset: layout ? { theme: id === 'atelier-paper' ? 'soft' : 'classic', accent, layout } : null,
}));
const [starter, atelier] = cards;
const seed = {
  theme: 'classic', accent: '#2667bb', brand: 'Лавка Чайка', headline: 'Посуда ручной работы', description: 'Коллекция для дома',
  logo_url: '/media/a/logo.png', cover_url: '/media/a/cover.png', navigation: [{ target: 'catalog', label: 'Вся посуда' }],
};
const baseline = randomUUID();
const shops = {
  a: { name: 'Чайка', draft: null, draft_version: null, published: seed, published_version: baseline, history: [{ version: baseline, settings: seed }] },
  b: { name: 'Другой магазин', draft: null, draft_version: null, published: null, published_version: null, history: [] },
};
let catalogMode = 'ready';
let conflict = false;
let saves = 0;
const savedRequests = [];
const operations = ['appearance.read', 'appearance.write', 'appearance.publish'];
const initialSettings = () => ({ ...seed, brand: null, headline: null, description: null, logo_url: null, cover_url: null, navigation: [] });
const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, path] = match;
  const shop = shops[tenant];
  const owner = req.headers.authorization === 'Bearer owner-' + tenant;
  const reader = tenant === 'a' && req.headers.authorization === 'Bearer reader';
  if (!owner && !reader) return send(403, {});
  if (path === '/access') return send(200, {
    tenant_id: tenant, name: shop.name, role: owner ? 'owner' : 'staff', operations: owner ? operations : ['appearance.read'],
  });
  if (path === '/appearance/storefronts') {
    if (catalogMode === 'old') return send(404, {});
    if (catalogMode === 'error') return send(503, {});
    if (catalogMode === 'empty') return send(200, { schema_version: 1, items: [] });
    if (catalogMode === 'unsupported') return send(200, { schema_version: 2, items: cards });
    const items = catalogMode === 'removed' ? cards.filter(card => card !== atelier) : cards;
    return send(200, { schema_version: 1, items });
  }
  const state = () => ({ ...shop, history: shop.history.map(({ version }) => ({ version, published_at: '2026-12-14T05:30:00Z' })),
    media_origin: 'http://127.0.0.1:' + stub.address().port });
  if (path === '/appearance') return send(200, state());
  if (!owner || req.method === 'GET') return send(403, {});
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (path === '/appearance/draft') {
    const { expected_draft_version, settings } = body;
    if (conflict || expected_draft_version !== shop.draft_version) return send(409, {});
    assert.ok(!Object.hasOwn(settings, 'layout'));
    if (settings.storefront_id || settings.storefront_version) {
      const card = cards.find(card => card.id === settings.storefront_id && card.version === settings.storefront_version);
      if (!card || card.kind === 'standalone' || card.distribution === 'commercial' || card.compatibility !== 'appearance-v1') return send(422, {});
      assert.ok(settings.theme && settings.accent);
    } else assert.ok(!Object.hasOwn(settings, 'storefront_id') && !Object.hasOwn(settings, 'storefront_version'));
    saves += 1;
    savedRequests.push(structuredClone(settings));
    shop.draft = settings;
    shop.draft_version = randomUUID();
    return send(200, state());
  }
  if (path === '/appearance/publish' || path === '/appearance/restore') {
    if (body.expected_published_version !== shop.published_version || !body.confirmed) return send(409, {});
    if (path.endsWith('/publish') && body.draft_version !== shop.draft_version) return send(409, {});
    shop.published = path.endsWith('/publish') ? shop.draft : body.target_version
      ? shop.history.find(item => item.version === body.target_version).settings : initialSettings();
    shop.published_version = randomUUID();
    shop.history.unshift({ version: shop.published_version, settings: shop.published });
    return send(200, state());
  }
  return send(404, {});
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cover = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="340"><rect width="600" height="340" fill="#e1cfb8"/><circle cx="300" cy="170" r="95" fill="#a66446"/></svg>';
  await page.route('http://127.0.0.1:' + stub.address().port + '/media/**',
    route => route.fulfill({ contentType: 'image/svg+xml', body: cover }));
  const path = '/shops/a/appearance';
  const button = name => page.getByRole('button', { name, exact: true });
  const label = name => page.getByLabel(name, { exact: true });
  const visible = locator => locator.waitFor({ state: 'visible' });
  const text = value => page.getByText(value, { exact: true });
  const dialog = page.getByRole('dialog');
  const withoutOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const intactTerms = async term => {
    const terms = page.locator('.storefront-card dt').filter({ hasText: new RegExp('^' + term + '$') });
    assert.equal(await terms.count(), cards.length);
    assert.ok(await terms.evaluateAll(nodes => nodes.every(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getClientRects().length === 1;
    })));
  };
  const capture = async (name, fullPage = true) => {
    if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '.png'), fullPage,
      style: 'nextjs-portal { display: none; }' });
  };
  await signIn('owner-a');
  for (const [width, height] of [[1200, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await open(path);
    await visible(page.getByRole('heading', { name: 'Каталог витрин' }));
    assert.equal(await page.getByRole('article').count(), cards.length);
    await withoutOverflow();
    await intactTerms('Совместимость');
    await capture('gallery-ru-' + width);
    await button('Предпросмотр · ' + atelier.name.ru).click();
    await visible(dialog.getByText(seed.headline, { exact: true }));
    assert.equal(await dialog.locator('[data-layout=editorial] img').count(), 2);
    await dialog.getByRole('button', { name: 'Телефон', exact: true }).click();
    assert.equal(await dialog.locator('.appearance-preview-mobile').count(), 1);
    await withoutOverflow();
    await capture('editorial-ru-' + width, false);
    await button('Закрыть предпросмотр').click();
  }
  assert.equal(saves, 0);
  await page.setViewportSize({ width: 320, height: 800 });
  await intactTerms('Совместимость');
  await withoutOverflow();
  await capture('gallery-ru-320');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Язык интерфейса · English' }).click();
  await visible(page.getByRole('heading', { name: 'Storefront catalog' }));
  await intactTerms('Compatibility');
  await capture('gallery-en-390');
  await page.setViewportSize({ width: 1200, height: 900 });
  await withoutOverflow();
  await capture('gallery-en-1200');
  await page.setViewportSize({ width: 320, height: 800 });
  await intactTerms('Compatibility');
  await withoutOverflow();
  await capture('gallery-en-320');
  await page.setViewportSize({ width: 390, height: 844 });
  await label('Search by name or publisher').fill('Atelier Demo');
  assert.equal(await page.getByRole('article').count(), 1);
  await label('Storefront type').selectOption('standalone');
  await visible(text('No storefronts match these filters.'));
  await button('Clear filters').click();
  await label('Availability terms').selectOption('commercial');
  assert.equal(await page.getByRole('article').count(), 1);
  await button('Preview · Studio Pro').click();
  await visible(dialog.getByText(/commercial template is not yet available/));
  assert.equal(await button('Choose for draft').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await button('Clear filters').click();
  await label('Country').selectOption('US');
  assert.equal(await page.getByRole('article').count(), cards.length);
  await button('Preview · Future Layout').click();
  await visible(dialog.getByText(/version is incompatible/));
  assert.equal(await button('Choose for draft').count(), 0);
  await button('Close preview').click();
  await button('Preview · Independent Demo').click();
  await visible(dialog.getByText(/Standalone apps cannot be previewed/));
  assert.equal(await button('Choose for draft').count(), 0);
  await button('Close preview').click();

  const headline = label('Homepage headline');
  await headline.fill('Новая коллекция');
  await button('Preview · Atelier Paper').click();
  await visible(dialog.getByText('Новая коллекция', { exact: true }));
  await button('Choose for draft').click();
  await visible(text(/edit the theme and accent before saving/));
  await page.waitForFunction(() => document.activeElement?.id === 'appearance-settings-title');
  assert.equal(await headline.inputValue(), 'Новая коллекция');
  assert.equal(await label('Theme').inputValue(), 'soft');
  assert.equal(await label('Accent color').inputValue(), '#9a3412');
  await label('Theme').selectOption('classic');
  await label('Accent color').fill('#224466');
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.storefront_id, atelier.id);
  assert.equal(shops.a.draft.storefront_version, atelier.version);
  assert.equal(shops.a.draft.theme, 'classic');
  assert.equal(shops.a.draft.accent, '#224466');
  for (const key of ['brand', 'description', 'logo_url', 'cover_url', 'navigation']) assert.deepEqual(shops.a.draft[key], seed[key]);
  assert.equal(shops.a.draft.headline, 'Новая коллекция');
  assert.equal(shops.a.published_version, baseline);
  await label('Accent color').fill('#335577');
  conflict = true;
  await button('Save draft').click();
  await visible(text(/appearance version has changed/));
  assert.equal(await label('Accent color').inputValue(), '#335577');
  conflict = false;
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.accent, '#335577');
  assert.equal(shops.a.draft.theme, 'classic');
  await label('I reviewed this version in the preview').check();
  await button('Publish draft').click();
  await visible(text('Appearance published.'));
  assert.equal(shops.a.published.storefront_id, atelier.id);
  assert.equal(shops.b.published, null);
  await text('Restore appearance').first().click();
  await label('Version to restore').selectOption(baseline);
  await label('Replace the current storefront appearance').check();
  await button('Restore appearance').click();
  await visible(text('Appearance restored.'));
  assert.deepEqual(shops.a.published, seed);

  catalogMode = 'removed';
  await open(path + '?lang=en');
  await visible(text(/saved template version is unavailable/).first());
  assert.ok(await button('Save draft').isDisabled());
  assert.equal(await page.getByRole('group', { name: 'Storefront preview' }).getAttribute('data-layout'), 'standard');
  await button('Preview · Starter Basic').click();
  await button('Choose for draft').click();
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.storefront_id, starter.id);
  assert.equal(savedRequests.at(-1).accent, '#2563eb');
  assert.equal(savedRequests.at(-1).theme, 'classic');
  assert.equal(shops.a.draft.brand, seed.brand);

  await signIn('reader');
  await open(path + '?lang=en');
  await visible(text(/need appearance editing access/));
  await button('Preview · Starter Basic').click();
  assert.equal(await button('Choose for draft').count(), 0);
  assert.equal(await button('Publish draft').count(), 0);
  await open('/shops/b/appearance');
  await visible(page.getByRole('alert').getByText('Доступ запрещён.'));
  assert.doesNotMatch(await page.content(), /Лавка Чайка/);
  await signIn('owner-b');
  for (const [mode, message] of [
    ['old', /Core version does not support/], ['error', /catalog is temporarily unavailable/],
    ['empty', /no storefronts in the catalog yet/], ['unsupported', /catalog version is unsupported/],
  ]) {
    catalogMode = mode;
    await open('/shops/b/appearance?lang=en');
    await visible(text(message));
    assert.equal(await page.getByRole('article').count(), 0);
    assert.doesNotMatch(await page.content(), /Лавка Чайка/);
  }
  catalogMode = 'old';
  await open('/shops/b/appearance?lang=en');
  await label('Shop name').fill('Legacy shop');
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.ok(!Object.hasOwn(shops.b.draft, 'storefront_id'));
  assert.deepEqual(errors, []);
  console.log('Chromium: storefront gallery, RU/EN, desktop/phone, filtering, preview, draft, publish, rollback, access and older Core passed');
});
