import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const requests = [];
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
  const fallback = tenant === 'a' && ['mismatched', 'unknown-operation'].includes(token);
  if (!owner && !staff && !fallback) return send(403, {});
  if (path === '/access') {
    const operations = owner || token === 'mismatched' ? ['integrations.manage', 'billing.manage', 'orders.read']
      : token === 'unknown-operation' ? ['connectors.manage'] : ['orders.read'];
    const operation = url.searchParams.get('operation');
    if (operation && !operations.includes(operation) && !fallback) return send(403, {});
    return send(200, {
      tenant_id: token === 'mismatched' ? 'b' : tenant, name: 'Синтетический магазин ' + tenant,
      role: staff ? 'staff' : 'owner', operations,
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
await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const errors = [];
  const alerts = page.locator('main').getByRole('alert');
  page.on('pageerror', error => errors.push(error.message));
  await signIn('owner-a');
  await open('/shops/a');
  assert.equal(await page.getByRole('heading', { name: 'Синхронизации', exact: true }).count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'Тариф SaaS', exact: true }).count(), 1);
  assert.equal(await page.locator('#hosting').getByText(/лимит неизвестен/).count(), 2);
  assert.equal(await alerts.count(), 0);
  await page.getByRole('link', { name: 'Интеграции', exact: true }).click();
  await page.waitForURL('**' + route);
  await page.getByRole('heading', { name: 'Интеграции', exact: true }).waitFor();

  for (const [width, height, screenshot] of [[1200, 900, process.argv[2]], [390, 844, process.argv[3]]]) {
    await page.setViewportSize({ width, height });
    await open(route);
    const cards = page.getByRole('article');
    assert.equal(await cards.count(), 7);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const ozon = page.getByRole('article', { name: 'Ozon', exact: true });
    assert.match(await ozon.innerText(), /Предпросмотр[\s\S]*Core HTTP API >=0\.1\.37 <0\.2\.0 · Connector API 1/);
    assert.match(await ozon.innerText(), /Коммерческая[\s\S]*GitSell[\s\S]*Сверка статусов заказов/);
    assert.match(await ozon.innerText(), /readwrite[\s\S]*connector:ozon-sandbox/);
    assert.doesNotMatch(await ozon.innerText(), /Неизвестное право/);
    const oneC = page.getByRole('article', { name: '1С', exact: true });
    assert.match(await oneC.innerText(), /Открытый код[\s\S]*Выгрузка каталога[\s\S]*Выгрузка остатков[\s\S]*Выгрузка цен/);
    assert.doesNotMatch(await oneC.innerText(), /Импорт заказов|GitSell|Неизвестное право/);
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

  await open(route + '?country=US');
  assert.equal(await page.getByRole('article').count(), 1);
  await open(route + '?country=US&category=marketplace');
  assert.equal(await page.getByText('По заданным фильтрам ничего не найдено.', { exact: true }).count(), 1);

  await open('/shops/a/payment-discrepancies');
  assert.equal(await page.getByText('Открытых расхождений нет.', { exact: true }).count(), 1);
  await open('/shops/b/integrations');
  assert.match(await alerts.innerText(), /Доступ запрещён/);
  assert.equal(await page.getByRole('article').count(), 0);
  await signIn('owner-b');
  await open('/shops/b/integrations');
  assert.equal(await page.getByText('Синтетический магазин b', { exact: true }).count(), 1);

  await signIn('staff-a');
  await open('/shops/a');
  assert.equal(await page.getByRole('link', { name: 'Интеграции', exact: true }).count(), 0);
  for (const token of ['staff-a', 'mismatched', 'unknown-operation']) {
    await signIn(token);
    await open(route);
    assert.match(await alerts.innerText(), /Доступ запрещён/);
    assert.equal(await page.getByRole('article').count(), 0);
  }
  await signIn('');
  const before = requests.length;
  await open(route);
  assert.match(await alerts.innerText(), /Войдите снова/);
  assert.equal(requests.length, before);

  await signIn('owner-a');
  const snapshot = join(appDirectory, 'src/app/integrations/registry.json');
  const data = JSON.parse(await readFile(snapshot, 'utf8'));
  const external = { ...data.connectors.find(item => item.id === 'connector.example'), name: { en: 'English-only connector' },
    permissions: ['readwrite', 'connector:future', 'future.read'], repository: 'https://github.com/example/public-repo' };
  await writeFile(snapshot, JSON.stringify({ schema_version: 1, connectors: [external] }));
  await open(route);
  const card = page.getByRole('article', { name: 'English-only connector', exact: true });
  assert.equal(await card.getByRole('heading').getAttribute('lang'), 'en');
  assert.doesNotMatch(await card.innerText(), /connector:future · Неизвестное право/);
  assert.match(await card.innerText(), /future.read · Неизвестное право/);
  assert.equal(await card.getByRole('link', { name: 'Репозиторий' }).getAttribute('href'), external.repository);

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
  console.log('Chromium: integrations at 1200 and 390 px, filters, EN fallback, shop access, invalid registry and existing sections passed');
});
