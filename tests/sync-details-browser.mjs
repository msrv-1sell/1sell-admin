import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { withLocalBrowser } from './local-browser.mjs';

const sku = 'SKU+A/1';
const observed_at = '2026-12-13T04:00:00Z';
const records = {
  a: [
    { order_id: 'a-01', channel: 'ozon', sku, status: 'packed', observed_status: 'processing', observed_at, outcome: 'stale' },
    { order_id: 'a-02', channel: 'yandex-market-test', sku, status: 'shipped', observed_status: 'shipped', observed_at, outcome: 'updated' },
    { order_id: 'a-03', channel: 'ozon', sku: null, status: 'new', observed_status: null, observed_at: null, outcome: null },
  ],
  b: [{ order_id: 'b-01', channel: 'ozon', sku, status: 'packed', observed_status: 'packed', observed_at, outcome: 'unchanged' }],
};
const requests = [];
let enabled = ['sync', 'orders', 'catalog'];
let detailError = false;
function details(tenant, { order_id, sku, channel, limit = 10 }) {
  const matching = records[tenant].filter(row => (order_id ? row.order_id === order_id : row.sku === sku) &&
    (!channel || row.channel === channel));
  return { block: 'sync', detail: true, records: matching.slice(0, limit), has_more: matching.length > limit };
}

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, path] = match;
  const role = req.headers.authorization === 'Bearer owner' ? 'owner' : 'staff';
  const owner = role === 'owner';
  const operations = ['orders.read', 'catalog.read', ...(owner ? ['integrations.manage'] : [])];
  const available = enabled.filter(block => owner || block !== 'sync');
  const bodyChunks = [];
  for await (const chunk of req) bodyChunks.push(chunk);
  const body = bodyChunks.length ? JSON.parse(Buffer.concat(bodyChunks).toString()) : undefined;
  requests.push({ role, tenant, method: req.method, path, query: Object.fromEntries(url.searchParams), body });
  if (path === '/access') return send(200, { tenant_id: tenant, name: 'Магазин ' + tenant, role, operations });
  if (path === '/assistant') return send(200, { enabled, available, can_manage: false, can_ask: false, can_suggest_appearance: false });
  if (path === '/assistant/mcp-grants' || path === '/catalog' || path === '/catalog/categories' || path === '/orders') return send(200, []);
  if (path === '/orders/detail') {
    const order = records[tenant].find(row => row.order_id === url.searchParams.get('order_id'));
    if (!order) return send(404, {});
    return send(200, { id: order.order_id, channel: order.channel, status: order.status, total: '1000.00',
      currency: 'RUB', payment_status: null, created_at: null, guest_email: null, guest_phone: null, shipping: null, items: [] });
  }
  const summary = { block: 'sync', records: [], one_c_configured: false };
  if (path === '/synchronizations') return send(owner ? 200 : 403, owner ? summary : {});
  if (path === '/synchronizations/detail') return !owner ? send(403, {}) :
    detailError ? send(503, {}) : send(200, details(tenant, Object.fromEntries(url.searchParams)));
  if (path === '/assistant/report/sync' && !body.order_id && !body.sku) {
    return send(available.includes('sync') ? 200 : 403, available.includes('sync') ? summary : {});
  }
  if (path === '/assistant/report/sync' || path === '/assistant/ask') {
    if (!owner || !['sync', 'orders', 'catalog'].every(block => available.includes(block))) return send(403, {});
    if (path === '/assistant/ask' && body.text !== 'Сверка sku="' + sku + '"') return send(422, {});
    return send(200, details(tenant, path === '/assistant/ask' ? { sku } : body));
  }
  return send(404, {});
});

await withLocalBrowser(stub, async ({ page, signIn, open }) => {
  const dashboard = page.locator('#marketplace-imports');
  const assistant = page.locator('#seller-assistant');
  const table = scope => scope.getByRole('table', { name: 'Детали сверки заказов' });
  const shown = locator => locator.waitFor({ state: 'visible' });
  const hidden = locator => locator.waitFor({ state: 'hidden' });
  const rows = scope => table(scope).locator('tbody tr').allTextContents();
  const findDashboard = () => Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle' }),
    dashboard.getByRole('button', { name: 'Найти детали сверки' }).click(),
  ]);
  const askAssistant = () => assistant.getByRole('button', { name: 'Показать данные' }).click();

  await signIn('owner');
  await open('/shops/a/order?id=a-01');
  await page.getByRole('link', { name: 'Детали сверки заказа' }).click();
  await page.waitForLoadState('networkidle');
  await shown(table(dashboard));
  assert.equal(await dashboard.getByLabel('Номер заказа', { exact: true }).inputValue(), 'a-01');
  assert.match((await rows(dashboard))[0], /Упакован.*На сборке.*Устаревший статус пропущен/);
  assert.equal(await dashboard.locator('time[datetime="' + observed_at + '"]').count(), 1);
  assert.ok(requests.some(req => req.method === 'GET' && req.tenant === 'a' && req.path === '/synchronizations/detail' &&
    req.query.order_id === 'a-01' && req.query.channel === 'ozon'));
  await shown(dashboard.getByText('Обмен с 1С', { exact: true }));

  await dashboard.getByLabel('Искать по').selectOption('sku');
  await hidden(table(dashboard));
  await dashboard.getByLabel('SKU', { exact: true }).fill(sku);
  await dashboard.locator('select[name="sync_channel"]').selectOption('');
  await findDashboard();
  await shown(table(dashboard));
  const sharedSkuRows = await rows(dashboard);
  assert.equal(sharedSkuRows.length, 2);
  assert.match(sharedSkuRows[0], /a-01.*Ozon.*Устаревший статус пропущен/);
  assert.match(sharedSkuRows[1], /a-02.*Яндекс Маркет.*Отправлен.*Статус обновлён/);
  if (process.argv[2]) await dashboard.screenshot({ path: process.argv[2] });

  await assistant.getByLabel('Что показать').selectOption('sync_details');
  await assistant.getByLabel('Искать по').selectOption('sku');
  await assistant.getByLabel('SKU', { exact: true }).fill(sku);
  await askAssistant();
  await shown(table(assistant));
  assert.deepEqual(await rows(assistant), sharedSkuRows);
  assert.deepEqual(requests.findLast(req => req.path === '/assistant/report/sync').body, { sku, limit: 10 });
  await assistant.getByLabel('Что показать').selectOption('question');
  await hidden(table(assistant));
  await assistant.getByLabel('Запрос сверки').fill('Сверка sku="' + sku + '"');
  await askAssistant();
  await shown(table(assistant));
  assert.deepEqual(await rows(assistant), sharedSkuRows);
  assert.deepEqual(requests.findLast(req => req.path === '/assistant/ask').body, { text: 'Сверка sku="' + sku + '"' });

  await assistant.getByLabel('Что показать').selectOption('sync');
  await askAssistant();
  await shown(assistant.getByText('Обмен с 1С', { exact: true }));
  assert.deepEqual(requests.findLast(req => req.path === '/assistant/report/sync').body, { query: '' });
  await assistant.getByLabel('Что показать').selectOption('sync_details');
  await assistant.getByLabel('Номер заказа', { exact: true }).fill('a-01');
  await askAssistant();
  await shown(table(assistant));
  enabled = ['sync', 'orders'];
  assert.equal(await assistant.getByLabel('Номер заказа', { exact: true }).inputValue(), 'a-01');
  await Promise.all([page.waitForResponse(response => response.request().method() === 'POST'), askAssistant()]);
  assert.deepEqual(requests.at(-1).body, { order_id: 'a-01', limit: 10 });
  await shown(assistant.getByRole('alert').filter({ hasText: 'Доступ запрещён.' }));
  await hidden(table(assistant));
  enabled = ['sync', 'orders', 'catalog'];

  await dashboard.getByLabel('Строк в выборке').fill('1');
  await findDashboard();
  await shown(dashboard.getByText('Показана часть результатов.', { exact: false }));
  assert.equal((await rows(dashboard)).length, 1);
  await dashboard.locator('select[name="sync_channel"]').selectOption('yandex-market-test');
  await hidden(table(dashboard));
  await findDashboard();
  assert.match((await rows(dashboard))[0], /a-02/);
  assert.equal(await dashboard.getByText('Показана часть результатов.', { exact: false }).count(), 0);

  await open('/shops/a?order_id=a-03#marketplace-imports');
  await shown(dashboard.getByText('Данных о сверке пока нет'));
  assert.match((await rows(dashboard))[0], /a-03.*Новый.*—.*—/);
  detailError = true;
  await dashboard.getByLabel('Номер заказа', { exact: true }).fill('a-01');
  await findDashboard();
  await shown(dashboard.getByRole('alert').filter({ hasText: 'Сервис временно недоступен.' }));
  await hidden(table(dashboard));
  detailError = false;

  await open('/shops/b?order_id=a-01#marketplace-imports');
  await shown(dashboard.getByText('По этому фильтру заказы не найдены.'));
  await open('/shops/b?sku=' + encodeURIComponent(sku) + '#marketplace-imports');
  const otherShop = await rows(dashboard);
  assert.equal(otherShop.length, 1);
  assert.match(otherShop[0], /b-01.*Статус не изменился/);
  assert.doesNotMatch(otherShop[0], /a-01|a-02/);
  await signIn('staff');
  await open('/shops/a/order?id=a-01');
  await hidden(page.getByRole('link', { name: 'Детали сверки заказа' }));
  const beforeDenied = requests.length;
  await open('/shops/a?order_id=a-01#marketplace-imports');
  await shown(dashboard.getByRole('alert').filter({ hasText: 'Доступ запрещён.' }));
  await hidden(table(dashboard));
  assert.ok(!requests.slice(beforeDenied).some(req => req.path === '/synchronizations/detail'));
  assert.equal(await assistant.getByRole('option', { name: 'Детали сверки заказов', exact: true }).count(), 0);
  console.log('Chromium: dashboard, order link, assistant report and ask, filter, limit, missing data, errors, revocation and shop isolation passed');
});
