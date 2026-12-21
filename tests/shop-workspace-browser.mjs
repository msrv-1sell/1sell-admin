import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const ops = ['catalog.read', 'catalog.write', 'orders.read', 'orders.write', 'appearance.read', 'appearance.write',
  'appearance.publish', 'integrations.manage', 'sale.manage', 'domains.manage', 'billing.manage'];
const platform = { core: '0.1.45', connector_api: '1', appearance: 'appearance-v1' };
const studio = { id: 'studio-pro', version: '1.0.0', publisher: '1sell', name: { en: 'Studio Pro', ru: 'Студия Про' },
  description: { en: 'Example', ru: 'Пример' }, countries: [], languages: ['ru', 'en'], license: 'commercial',
  kind: 'template', distribution: 'commercial', compatibility: 'appearance-v1',
  preset: { theme: 'soft', accent: '#a0432f', layout: 'editorial' }, selectable: true };
const { selectable: _selectable, ...starterBase } = studio;
const starter = { ...starterBase, id: 'starter-basic', name: { en: 'Starter Basic', ru: 'Базовая витрина' },
  distribution: 'builtin', license: 'MIT', preset: { theme: 'classic', accent: '#2563eb', layout: 'standard' } };
const logs = [];
let products = [];
let manyOrders = false;
let storefrontsOffline = false;
let deliveryUnavailable = false;
const storefront = { theme: 'soft', accent: '#a0432f', brand: 'A', headline: null, description: null, logo_url: null,
  cover_url: null, navigation: [], storefront_id: studio.id, storefront_version: studio.version };
const responsive = { 390: 900, 1440: 1000 };

process.env.INTEGRATION_ACCESS_MODE = 'on-prem';
process.env.SAAS_LEGAL_MODE = 'pilot';
const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = url.pathname.match(/^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/);
  const reply = (code, payload) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
  if (!match) return reply(404, {});
  const [, tenant, route] = match;
  const actor = req.headers.authorization?.replace('Bearer ', '');
  const owner = actor === 'owner-' + tenant;
  const staff = actor === 'staff-a' && tenant === 'a';
  if (!owner && !staff) return reply(403, {});
  const operations = owner ? ops : ['catalog.read', 'orders.read'];
  logs.push({ tenant, route, query: url.search, method: req.method });
  if (route === '/access') {
    const operation = url.searchParams.get('operation');
    if (operation && !operations.includes(operation)) return reply(403, {});
    return reply(200, { tenant_id: tenant, name: tenant === 'a' ? 'Северный магазин' : 'Второй магазин',
      role: owner ? 'owner' : 'staff', operations, extension_compatibility: platform });
  }
  if (route === '/catalog' && req.method === 'PUT') {
    assert.ok(owner);
    const body = JSON.parse((await Array.fromAsync(req)).map(part => part.toString()).join(''));
    assert.equal(body.offer.sku, 'MUG-TEST');
    products = [{ id: 'a-product', external_id: body.external_id, title: body.title, category_title: null, min_price: '125.00' }];
    return reply(200, {});
  }
  if (route === '/catalog') return tenant === 'b' ? reply(503, {}) :
    reply(200, url.searchParams.has('q') ? [] : products);
  if (route === '/orders') return reply(200, tenant === 'a' && products.length ? [
    { id: 'ordinary-order', channel: 'web', status: 'paid', total: '125.00', created_at: '2026-12-20T09:00:00Z' },
    ...Array.from({ length: manyOrders ? 49 : 0 }, (_, i) => ({
      id: 'other-order-' + i, channel: 'web', status: 'paid', total: '125.00', created_at: '2026-12-20T09:00:00Z',
    })),
  ] : []);
  if (route === '/assistant') return reply(200, { enabled: [], available: [], can_manage: false, can_ask: false });
  if (route === '/domains') return reply(200, tenant === 'a' ? ['fixture-store.example.invalid'] : ['a@unsafe.invalid']);
  if (route === '/catalog/categories') return reply(200, []);
  if (route === '/sale-terms') return reply(200, { version: null, document_url: null, settings: null });
  if (route === '/synchronizations') return reply(200, { block: 'sync', records: [], one_c_configured: tenant === 'a' });
  if (route === '/appearance') return reply(200, { draft: null, draft_version: null,
    published: tenant === 'a' && products.length ? storefront : null, published_version: tenant === 'a' && products.length ? 'published-a' : null,
    history: [], media_origin: null });
  if (route === '/appearance/storefronts') return storefrontsOffline ? reply(503, {}) : reply(200, {
    schema_version: 1, items: [starter, { ...studio, selectable: tenant === 'a' }],
  });
  if (route === '/checkout-providers') return deliveryUnavailable ? reply(503, {}) : reply(200, { providers: [
    { id: 'yookassa', status: 'disabled' }, { id: 'cdek', status: tenant === 'a' ? 'test' : 'disabled' },
  ] });
  if (route.startsWith('/checkout-providers/')) return reply(200, { provider: route.split('/').at(-1),
    version: null, source: 'none', status: 'disabled', can_manage: true, settings: null });
  return reply(404, {});
});

await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const screenshotDirectory = process.argv[2];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(40_000);
  const visit = url => open(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const shot = async name => {
    if (!screenshotDirectory) return;
    if (await page.locator('#shop-workspace').count()) await page.locator('.shop-menu[data-shop-ready]').waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(screenshotDirectory, name + '.png'), style: 'nextjs-portal { display: none; }' });
  };
  const link = name => page.getByRole('link', { name, exact: true });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const menu = page.locator('.shop-menu[data-shop-ready] .shop-menu-toggle');
  const chooseSection = async id => {
    await page.locator('.shop-menu[data-shop-ready]').waitFor();
    if (await menu.isVisible()) await menu.press('Enter');
    const section = page.locator(`#shop-navigation a[href="#${id}"]`);
    await section.waitFor();
    await section.press('Enter');
  };

  await signIn('owner-a');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: responsive[width] });
    await visit('/shops/a');
    await heading('Северный магазин').waitFor();
    await heading('Обзор магазина').waitFor();
    await page.locator('#overview').getByText('Каталог пуст', { exact: true }).waitFor();
    await page.locator('#overview').getByText('ЮKassa · Выключен', { exact: true }).waitFor();
    await page.locator('#overview').getByText('СДЭК · Тестовый профиль настроен', { exact: true }).waitFor();
    assert.equal(await heading('Тариф SaaS').count(), 0);
    await fits();
    await page.locator('.shop-menu[data-shop-ready]').waitFor();
    await shot('shop-overview-' + width);
    if (width === 390) {
      await menu.waitFor();
      await menu.press('Enter');
      await page.locator('.shop-menu-toggle[aria-expanded="true"]').waitFor();
      await link('Оформление витрины').waitFor();
      await fits();
      await shot('shop-menu-390');
      await page.keyboard.press('Escape');
      await page.locator('.shop-menu-toggle[aria-expanded="false"]').waitFor();
      await chooseSection('catalog');
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.match(await menu.innerText(), /Каталог/);
      try {
        await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Каталог', undefined, { timeout: 5000 });
      } catch (error) {
        console.error(await page.evaluate(() => ({ hash: location.hash, active: document.activeElement?.tagName,
          headingFocus: document.querySelector('#catalog h2')?.getAttribute('tabindex') })));
        throw error;
      }
      await chooseSection('overview');
    } else assert.equal(await page.locator('#shop-navigation a[href="#overview"]').getAttribute('aria-current'), 'location');
  }
  await link('Начать настройку').press('Enter');
  await heading('Мастер запуска').waitFor();
  await heading('Товары').waitFor();
  await link('Добавить товар').press('Enter');
  const form = page.locator('#catalog form').filter({ has: page.locator('input[name="sku"]') });
  await form.getByLabel('Внешний ID').fill('mug-test');
  await form.getByLabel('Название').fill('Синтетическая кружка');
  await form.getByLabel('SKU').fill('MUG-TEST');
  await form.getByLabel('Цена в рублях').fill('125.00');
  await form.getByLabel('Остаток, шт.').fill('2');
  await form.getByRole('button', { name: 'Сохранить товар' }).press('Enter');
  await page.getByRole('rowheader', { name: 'Синтетическая кружка' }).waitFor();
  await link('Вернуться к шагу мастера').press('Enter');
  await page.locator('#first-steps').getByText('Товары добавлены', { exact: true }).waitFor();
  await link('Дальше').press('Enter');
  await link('Открыть редактор витрины').press('Enter');
  await link('Вернуться в мастер').press('Enter');
  await heading('Витрина').waitFor();
  await link('Дальше').press('Enter');
  await link('Открыть настройки провайдеров').press('Enter');
  await heading('Центр расширений').waitFor();
  await page.getByText('Применено на витрине', { exact: false }).waitFor();
  await page.getByText('Настроен ключ обмена', { exact: false }).waitFor();
  await page.locator('.integration-profiles').getByRole('link', { name: 'Настроить профиль' }).first().press('Enter');
  await link('Вернуться в мастер').press('Enter');
  await heading('Оплата и доставка').waitFor();
  await link('Дальше').press('Enter');
  await heading('Проверка заказа').waitFor();
  await page.getByText('Заказ с витрины есть. Core не сообщает, был ли он пробным.').waitFor();
  assert.equal(await link('Открыть витрину').filter({ visible: true }).getAttribute('href'), 'https://fixture-store.example.invalid');
  await link('Дальше').press('Enter');
  await heading('Проверка перед запуском').waitFor();
  await page.waitForFunction(() => document.querySelector('.shop-menu-toggle strong')?.textContent === 'Мастер запуска');
  assert.equal(await link('Вернуться к шагу мастера').count(), 0);
  await fits();
  await shot('setup-review-1440');
  await page.setViewportSize({ width: 390, height: 900 });
  await fits();
  await shot('setup-review-390');

  await visit('/shops/a?q=not-found#catalog');
  await page.getByText('Товары не найдены.', { exact: true }).waitFor();
  await chooseSection('overview');
  await page.locator('#overview').getByText('Товары добавлены', { exact: true }).waitFor();
  assert.ok(logs.some(call => call.route === '/catalog' && call.query === '?limit=1&offset=0'));
  await visit('/shops/a?q=not-found#new-product');
  await form.getByLabel('SKU').waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'new-product');
  const [firstProduct] = products;
  products = [firstProduct, ...Array.from({ length: 49 }, (_, i) => ({
    ...firstProduct, id: 'other-product-' + i, external_id: 'other-' + i, title: 'Товар ' + i,
  }))];
  manyOrders = true;
  await visit('/shops/a');
  assert.equal(await page.locator('#catalog tbody tr:visible').count(), 4);
  assert.equal(await page.locator('#orders summary:visible').count(), 4);
  products = [firstProduct];
  manyOrders = false;

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: responsive[width] });
    for (const [locale, title, studioName, paid, purchase] of [
      ['ru', 'Центр расширений', 'Студия Про', 'Платный коннектор', 'Условия и покупка на GitSell.ru'],
      ['en', 'Extension center', 'Studio Pro', 'Paid connector', 'Terms and purchase on GitSell.ru'],
    ]) {
      await visit('/shops/a/integrations?center=1&lang=' + locale);
      await heading(title).waitFor();
      await page.getByRole('article', { name: studioName, exact: true }).waitFor();
      for (const slug of ['ozon', 'wildberries', 'yandex-market']) {
        const card = page.locator(`article[aria-labelledby="connector.${slug}"]`);
        await card.getByText(paid, { exact: false }).waitFor();
        assert.equal(await card.getByRole('link', { name: purchase, exact: true }).getAttribute('href'),
          `https://gitsell.ru/msrv-1sell/1sell-connector-${slug}`);
        assert.equal(await card.getByText('0.2.3', { exact: true }).count(), 1);
      }
      await fits();
      await shot(`extension-center-${locale}-${width}`);
    }
  }
  await visit('/shops/a/integrations?center=1&category=storefronts&lang=en&q=Studio');
  await heading('Extension center').waitFor();
  assert.equal(await page.getByRole('article').count(), 1);
  await link('Open in appearance editor').waitFor();
  await visit('/shops/a/integrations?lang=en&category=shipping');
  await heading('Integrations').waitFor();
  assert.equal(await page.getByRole('article').count(), 1);
  await link('Storefront catalog').press('Enter');
  await heading('Storefront appearance').waitFor();

  // Keep the distributable installer’s existing Russian/English route and gallery checks working.
  await signIn('owner-b');
  await visit('/shops/b');
  await page.locator('#orders').waitFor();
  await link('Интеграции').press('Enter');
  await heading('Интеграции').waitFor();
  assert.deepEqual(await page.locator('.integration-profiles dd').allInnerTexts(), ['Выключен', 'Выключен']);
  const filters = page.locator('form.integration-filters');
  await filters.locator('[name="q"]').fill('cdek');
  await filters.locator('[name="country"]').selectOption('RU');
  await filters.locator('[name="category"]').selectOption('shipping');
  await filters.locator('[name="lang"]').selectOption('en');
  await filters.locator('[name="compatible"]').check();
  await filters.getByRole('button', { name: 'Показать', exact: true }).press('Enter');
  await heading('Integrations').waitFor();
  assert.deepEqual(await page.locator('.integration-profiles dd').allInnerTexts(), ['Disabled', 'Disabled']);
  assert.equal(await page.locator('.integration-card').count(), 1);
  await link('Storefront catalog').press('Enter');
  await page.waitForURL('**/shops/b/appearance?lang=en');
  for (const [locale, free, paid] of [
    ['en', 'Preview · Starter Basic', 'Preview · Studio Pro'], ['ru', 'Предпросмотр · Базовая витрина', 'Предпросмотр · Студия Про'],
  ]) {
    await open('/shops/b/appearance?lang=' + locale);
    await page.locator(`main[lang="${locale}"]`).waitFor();
    for (const [name, allowed] of [[free, true], [paid, false]]) {
      await page.getByRole('button', { name, exact: true }).press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.equal(await dialog.locator('button.appearance-primary').count(), Number(allowed));
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }
    if (locale === 'en') {
      await page.locator('a[lang="ru"]').press('Enter');
      await page.waitForURL('**/shops/b/appearance?lang=ru');
    }
  }
  await link('К магазину').press('Enter');
  await page.locator('#orders').waitFor();
  await signIn('owner-a');

  const { rename } = await import('node:fs/promises');
  await rename(join(appDirectory, 'src/app/integrations/delivery.json'), join(appDirectory, 'delivery-missing.json'));
  storefrontsOffline = true;
  await visit('/shops/a/integrations?center=1');
  await page.getByText('Сведения о поставке недоступны.').waitFor();
  await page.getByRole('article', { name: 'Ozon', exact: true }).waitFor();
  assert.equal(await link('Условия и покупка на GitSell.ru').count(), 0);
  deliveryUnavailable = true;
  await visit('/shops/a/integrations?view=connected');
  await page.getByText('Часть сведений о настройках недоступна.').waitFor();
  await page.getByText('Настроен ключ обмена', { exact: false }).waitFor();
  assert.equal(await page.getByText('Применено на витрине', { exact: false }).count(), 0);

  await visit('/shops/b');
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  await signIn('owner-b');
  await visit('/shops/b');
  await heading('Второй магазин').waitFor();
  assert.equal(await page.getByText('Товары добавлены', { exact: true }).count(), 0);
  assert.equal(await link('Открыть витрину').count(), 0);
  await signIn('staff-a');
  await page.setViewportSize({ width: 390, height: 900 });
  await visit('/shops/a');
  await heading('Обзор магазина').waitFor();
  assert.equal(await link('Мастер запуска').count(), 0);
  assert.equal(await link('Центр расширений').count(), 0);
  assert.equal(await page.locator('#overview').getByText(/ЮKassa|СДЭК/).count(), 0);
  await visit('/shops/a/integrations?center=1');
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  assert.deepEqual(logs.filter(call => call.method !== 'GET').map(call => call.route), ['/catalog']);
  assert.deepEqual(errors, []);
  console.log('Chromium 390/1440: workspace, keyboard product form, setup return, two shops, errors, extension delivery and old paths');
});
