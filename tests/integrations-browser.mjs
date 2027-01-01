import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parseRegistry } from '../src/app/integrations/registry.ts';
import { withLocalBrowser } from './local-browser.mjs';

const requests = [];
const onPrem = process.env.INTEGRATION_ACCESS_MODE === 'on-prem';
const platform = { core: '0.1.45', connector_api: '1', appearance: 'appearance-v1' };
const stub = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const route = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!route) return send(404, {});
  const [, tenant, path] = route;
  const token = req.headers.authorization?.replace('Bearer ', '');
  requests.push([tenant, path, url.searchParams.get('operation'), req.method]);
  const owner = token === 'owner-' + tenant;
  const staff = token === 'staff-a' && tenant === 'a';
  const fallback = tenant === 'a' && ['mismatched', 'unknown-operation', 'appearance-only'].includes(token);
  if (!owner && !staff && !fallback) return send(403, {});
  if (path === '/access') {
    const operations = owner || token === 'mismatched' ? ['integrations.manage', 'billing.manage', 'orders.read', 'appearance.read']
      : token === 'unknown-operation' ? ['connectors.manage'] : token === 'appearance-only' ? ['appearance.read'] : ['orders.read'];
    const operation = url.searchParams.get('operation');
    if (operation && !operations.includes(operation) && !fallback) return send(403, {});
    return send(200, {
      tenant_id: token === 'mismatched' ? 'b' : tenant, name: 'Синтетический магазин ' + tenant,
      role: staff ? 'staff' : 'owner', operations,
      ...(tenant === 'a' ? { extension_compatibility: platform } : {}),
    });
  }
  switch (path) {
    case '/assistant': return send(200, { enabled: [], available: [], can_manage: false, can_ask: false });
    case '/assistant/mcp-grants':
    case '/orders': return send(200, []);
    case '/hosting': return send(200, { plan: 'free', orders_count: 0, agent_orders_count: 0, sku_count: 0 });
    case '/synchronizations': return send(200, { block: 'sync', records: [], one_c_configured: false });
    case '/payment-discrepancies': return send(200, { records: [], has_more: false });
    default: return send(404, {});
  }
});

const route = '/shops/a/integrations';
const repositories = {
  'connector.example': 'https://github.com/msrv-1sell/1sell-connector-template',
  'connector.cdek': 'https://github.com/msrv-1sell/1sell-connector-cdek',
  'connector.yookassa': 'https://github.com/msrv-1sell/1sell-connector-yookassa',
};
const paidSlugs = ['ozon', 'wildberries', 'yandex-market'];
await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const snapshot = join(appDirectory, 'src/app/integrations/registry.json');
  const expectedCatalog = parseRegistry(await readFile(snapshot));
  assert.equal(expectedCatalog.status, 'ready');
  const publicRepositoryCount = expectedCatalog.connectors.filter(card => card.repository).length;
  const errors = [];
  const catalogRequests = [];
  page.on('request', request => {
    if (/^https:\/\/gitsell\.(?:ru|tech)\//.test(request.url())) catalogRequests.push(request.url());
  });
  const alerts = page.locator('main').getByRole('alert');
  page.on('pageerror', error => errors.push(error.message));
  await signIn('owner-a');
  await open('/shops/a');
  assert.equal(await page.getByRole('link', { name: 'Синхронизации', exact: true }).count(), 1);
  assert.equal(await page.getByRole('link', { name: 'Тариф SaaS', exact: true }).count(), Number(!onPrem));
  if (!onPrem) {
    await page.getByRole('link', { name: 'Тариф SaaS', exact: true }).click();
    assert.equal(await page.locator('#hosting').getByText(/лимит неизвестен/).count(), 2);
    await page.getByRole('link', { name: 'Обзор', exact: true }).click();
  }
  assert.equal(await alerts.count(), 0);
  await page.getByRole('link', { name: 'Интеграции', exact: true }).click();
  await page.waitForURL('**' + route);
  await page.getByRole('heading', { name: 'Интеграции', exact: true }).waitFor();
  const cards = page.getByRole('article');
  const connector = id => page.locator(`article[aria-labelledby="${id}"]`);
  const checkPublicRepositories = async label => {
    for (const [id, url] of Object.entries(repositories)) {
      const link = connector(id).getByRole('link', { name: label, exact: true });
      assert.equal(await link.getAttribute('href'), url);
      assert.equal(await link.getAttribute('rel'), 'noreferrer');
    }
    assert.equal(await cards.getByRole('link', { name: label, exact: true }).count(), publicRepositoryCount);
  };
  const checkPending = async locale => {
    const oneC = connector('connector.1c');
    const text = await oneC.innerText();
    assert.match(text, locale === 'ru' ? /Лицензия пока не определена/ : /License pending/);
    assert.doesNotMatch(text, /Открытый код|Open source|GitSell|Скачать|Купить|Download|Buy/);
    assert.equal(await oneC.getByRole('link').count(), 0);
    assert.equal(await oneC.getByRole('button').count(), 0);
    assert.equal(await oneC.getByText(locale === 'ru' ? 'Версия профиля' : 'Profile version', { exact: true }).count(), 1);
  };
  const checkPurchaseLinks = async locale => {
    const label = locale === 'ru' ? 'Условия и покупка на GitSell.ru' : 'Terms and purchase on GitSell.ru';
    for (const slug of paidSlugs) {
      const card = connector(`connector.${slug}`);
      await card.getByText(locale === 'ru' ? 'Платный коннектор' : 'Paid connector', { exact: false }).waitFor();
      await card.getByText(locale === 'ru' ? 'Подключение доступно только для 1sell на своём сервере.' :
        'Connectors can be set up only on self-hosted 1sell.', { exact: false }).waitFor();
      assert.equal(await card.getByText('0.2.3', { exact: true }).count(), 1);
      const purchase = card.getByRole('link', { name: label, exact: true });
      assert.equal(await purchase.getAttribute('href'), `https://gitsell.ru/msrv-1sell/1sell-connector-${slug}`);
      assert.equal(await purchase.getAttribute('rel'), 'noreferrer');
      assert.equal(await card.locator('form, button').count(), 0);
    }
    assert.equal(await cards.getByRole('link', { name: label, exact: true }).count(), 3);
  };

  for (const [width, height, screenshot] of [[1440, 900, process.argv[2]], [390, 844, process.argv[3]]]) {
    await page.setViewportSize({ width, height });
    await open(route);
    assert.equal(await cards.count(), expectedCatalog.connectors.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const ozon = page.getByRole('article', { name: 'Ozon', exact: true });
    assert.match(await ozon.innerText(), /Платный коннектор[\s\S]*Core HTTP API >=0\.1\.37 <0\.2\.0 · Connector API 1/);
    assert.match(await ozon.innerText(), /Коммерческая[\s\S]*GitSell[\s\S]*Сверка статусов заказов/);
    assert.match(await ozon.innerText(), /readwrite[\s\S]*connector:ozon-sandbox/);
    assert.doesNotMatch(await ozon.innerText(), /Неизвестное право/);
    const oneC = page.getByRole('article', { name: '1С', exact: true });
    assert.match(await oneC.innerText(), /Выгрузка каталога[\s\S]*Выгрузка остатков[\s\S]*Выгрузка цен/);
    assert.doesNotMatch(await oneC.innerText(), /Импорт заказов|GitSell|Неизвестное право/);
    await checkPending('ru');
    await checkPublicRepositories('Репозиторий');
    await checkPurchaseLinks('ru');
    assert.equal(await cards.getByRole('button').count(), 0);
    if (width === 390) {
      const code = cards.locator('code').filter({ hasText: /^connector:wildberries-sandbox$/ });
      assert.equal(await code.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      }), 1);
    }
    if (screenshot) await page.screenshot({ path: screenshot, fullPage: true, style: 'nextjs-portal { display: none; }' });
    await open(route + '?lang=en');
    await checkPending('en');
    await checkPublicRepositories('Repository');
    await checkPurchaseLinks('en');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width === 390 && process.argv[4]) {
      await page.screenshot({ path: process.argv[4], fullPage: true, style: 'nextjs-portal { display: none; }' });
    }
    await open(route);

    const form = page.locator('form[method="get"]');
    await form.locator('select[name="country"]').selectOption('RU');
    await form.locator('select[name="category"]').selectOption('marketplace');
    await form.locator('input[name="q"]').fill('ЯНДЕКС');
    await form.locator('select[name="lang"]').selectOption('en');
    await Promise.all([
      page.waitForURL(url => url.searchParams.get('lang') === 'en'),
      form.getByRole('button', { name: 'Показать', exact: true }).click(),
    ]);
    assert.equal(await page.getByRole('heading', { name: 'Integrations', exact: true }).count(), 1);
    assert.equal(await cards.count(), 1);
    assert.equal(await page.getByRole('article', { name: 'Yandex Market', exact: true }).count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  await open(route + '?country=DE&compatible=1&lang=en');
  assert.equal(await cards.count(), 1);
  assert.match(await connector('connector.example').innerText(), /Versions are compatible/);
  assert.match(await page.locator('main').innerText(), /Core HTTP API 0\.1\.45 · Connector API 1/);
  if (onPrem) {
    assert.match(await connector('connector.example').innerText(), /Review the publisher’s instructions/);
    assert.equal(await page.getByRole('link', { name: 'Storefront catalog' }).getAttribute('href'), '/shops/a/appearance?lang=en');
    for (const [label, url] of [
      ['1sell · GitSell.ru', 'https://gitsell.ru/platform/1sell'], ['1sell · GitSell.tech', 'https://gitsell.tech/platform/1sell'],
      ['Russian catalog', 'https://gitsell.ru/?platform=1sell'], ['International catalog', 'https://gitsell.tech/catalog/?platform=1sell'],
    ]) assert.equal(await page.getByRole('link', { name: label, exact: true }).getAttribute('href'), url);
    assert.deepEqual(catalogRequests, []);
    const failed = page.waitForEvent('requestfailed', { predicate: request => request.url() === 'https://gitsell.tech/platform/1sell' });
    await page.getByRole('link', { name: '1sell · GitSell.tech' }).click();
    await failed;
    await open(route + '?country=DE&compatible=1&lang=en');
    assert.equal(await cards.count(), 1);
  }
  await open(route + '?country=US');
  assert.equal(await cards.count(), 1);
  await open(route + '?country=US&category=marketplace');
  assert.equal(await page.getByText('По заданным фильтрам ничего не найдено.', { exact: true }).count(), 1);
  assert.deepEqual(catalogRequests, onPrem ? ['https://gitsell.tech/platform/1sell'] : []);

  await open('/shops/a/payment-discrepancies');
  assert.equal(await page.getByText('Открытых расхождений нет.', { exact: true }).count(), 1);
  await open('/shops/b/integrations');
  assert.match(await alerts.innerText(), /Доступ запрещён/);
  assert.equal(await page.getByRole('article').count(), 0);
  await signIn('owner-b');
  await open('/shops/b/integrations');
  assert.equal(await page.getByText('Синтетический магазин b', { exact: true }).count(), 1);
  assert.match(await cards.first().innerText(), /Совместимость не подтверждена/);
  await open('/shops/b/integrations?compatible=1');
  assert.equal(await cards.count(), 0);

  await signIn('staff-a');
  await open('/shops/a');
  assert.equal(await page.getByRole('link', { name: 'Интеграции', exact: true }).count(), 0);
  for (const token of ['staff-a', 'mismatched', 'unknown-operation']) {
    await signIn(token);
    await open(route);
    assert.match(await alerts.innerText(), /Доступ запрещён/);
    assert.equal(await page.getByRole('article').count(), 0);
  }
  await signIn('appearance-only');
  await open(route + '?center=1');
  await page.getByRole('heading', { name: 'Центр расширений', exact: true }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Условия и покупка на GitSell.ru', exact: true }).count(), 0);
  await signIn('');
  const before = requests.length;
  await open(route);
  assert.match(await alerts.innerText(), /Войдите снова/);
  assert.equal(requests.length, before);

  await signIn('owner-a');
  const deliveryPath = join(appDirectory, 'src/app/integrations/delivery.json');
  const deliveryBytes = await readFile(deliveryPath);
  const substituted = JSON.parse(deliveryBytes);
  substituted.connectors['connector.ozon'].listings.ru = 'https://gitsell.ru/msrv-1sell/1sell-connector-wildberries';
  await writeFile(deliveryPath, JSON.stringify(substituted));
  await open(route + '?center=1');
  const ozon = connector('connector.ozon');
  assert.equal(await ozon.getByRole('link', { name: 'Условия и покупка на GitSell.ru', exact: true }).count(), 0);
  assert.equal(await cards.getByRole('link', { name: 'Условия и покупка на GitSell.ru', exact: true }).count(), 2);
  const closed = JSON.parse(deliveryBytes);
  for (const slug of paidSlugs) closed.connectors[`connector.${slug}`].state = 'sales_closed';
  await writeFile(deliveryPath, JSON.stringify(closed));
  for (const [locale, state, purchase, listing] of [
    ['ru', 'Продажи закрыты', 'Условия и покупка на GitSell.ru', 'Карточка GitSell.ru'],
    ['en', 'Sales closed', 'Terms and purchase on GitSell.ru', 'GitSell.ru listing'],
  ]) {
    await open(route + '?center=1&lang=' + locale);
    assert.equal(await cards.getByText(state, { exact: false }).count(), 3);
    assert.equal(await cards.getByRole('link', { name: purchase, exact: true }).count(), 0);
    assert.equal(await cards.getByRole('link', { name: listing, exact: true }).count(), 3);
  }
  await writeFile(deliveryPath, deliveryBytes);
  const data = JSON.parse(await readFile(snapshot, 'utf8'));
  const legacy = { ...data.connectors.find(item => item.id === 'connector.1c'), license: { type: 'open-source' },
    repository: 'https://github.com/example/legacy-profile' };
  await writeFile(snapshot, JSON.stringify({ schema_version: 1, connectors: [legacy] }));
  await open(route);
  await checkPending('ru');
  await open(route + '?lang=en');
  await checkPending('en');

  const external = { ...data.connectors.find(item => item.id === 'connector.example'), name: { en: 'English-only connector' },
    permissions: ['readwrite', 'connector:future', 'future.read'], repository: 'https://github.com/example/public-repo' };
  const future = { ...external, id: 'connector.future-version', name: { en: 'Future connector' },
    compatibility: { ...external.compatibility, core: '^0.2.0' } };
  await writeFile(snapshot, JSON.stringify({ schema_version: 1, connectors: [external, future] }));
  await open(route);
  const card = page.getByRole('article', { name: 'English-only connector', exact: true });
  assert.equal(await card.getByRole('heading').getAttribute('lang'), 'en');
  assert.doesNotMatch(await card.innerText(), /connector:future · Неизвестное право/);
  assert.match(await card.innerText(), /future.read · Неизвестное право/);
  assert.equal(await card.getByRole('link', { name: 'Репозиторий' }).getAttribute('href'), external.repository);
  assert.match(await connector(future.id).innerText(), /Версии несовместимы/);
  await open(route + '?compatible=1');
  assert.equal(await cards.count(), 1);
  assert.equal(await connector(future.id).count(), 0);

  for (const [content, message] of [
    ['{"schema_version":7,"connectors":[]}', /версия реестра интеграций не поддерживается/],
    ['{corrupt', /Каталог интеграций временно недоступен/],
  ]) {
    await writeFile(snapshot, content);
    await open(route);
    assert.match(await alerts.innerText(), message);
    assert.equal(await page.getByRole('article').count(), 0);
  }
  await rm(snapshot);
  await open(route);
  assert.match(await alerts.innerText(), /Каталог интеграций временно недоступен/);
  assert.equal(await page.getByRole('article').count(), 0);
  assert.ok(requests.some(([, path, operation]) => path === '/access' && operation === 'integrations.manage'));
  assert.ok(requests.every(([, , , method]) => method === 'GET'));
  assert.deepEqual(errors, []);
  console.log('Chromium: RU/EN at 1440 and 390 px, three paid links, closed fallback, pending license, filters and role boundaries passed');
});
