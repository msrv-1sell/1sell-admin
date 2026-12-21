import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const requests = [];
let approval = ['example', 'custom-north'];
const item = (id, channel, currency) => ({ id, channel, currency, status: 'paid', total: '1250.50',
  created_at: '2026-12-13T04:00:00Z' });
const rows = {
  a: [item('example-a', 'example', 'EUR'), item('north-a', 'custom-north', null),
    item('builtin-a', 'ozon-sandbox', 'RUB'), item('spoof-a', 'manifest-only', 'USD')],
  b: [item('market-b', 'partner-b', 'GBP'), item('example-b-not-approved', 'example', 'EUR')],
};

const stub = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const route = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const respond = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!route) return respond(404, {});
  const [, tenant, path] = route;
  const token = req.headers.authorization?.replace('Bearer ', '');
  const owner = token === 'owner-' + tenant;
  const staff = token === 'staff-a' && tenant === 'a';
  requests.push({ tenant, path, method: req.method, channel: url.searchParams.get('channel'), token });
  if (!owner && !staff) return respond(403, {});
  const operations = owner ? ['orders.read', 'orders.write', 'data.export', 'integrations.manage', 'catalog.read'] : ['orders.read'];
  if (path === '/access') {
    const operation = url.searchParams.get('operation');
    if (operation && !operations.includes(operation)) return respond(403, {});
    return respond(200, {
      tenant_id: tenant, name: 'Магазин ' + tenant, role: owner ? 'owner' : 'staff', operations,
      ...(owner && (!operation || operation === 'orders.read')
        ? { order_read_channels: tenant === 'a' ? approval : ['partner-b'] } : {}),
    });
  }
  const channel = url.searchParams.get('channel');
  const selection = rows[tenant].filter(row => !channel || row.channel === channel);
  switch (path) {
    // Includes deliberately unauthorized rows to test the cabinet boundary during rollout.
    case '/orders': return respond(200, selection);
    case '/orders/export': return respond(200, { orders: selection, next_offset: null });
    case '/orders/detail': {
      const row = rows[tenant].find(row => row.id === url.searchParams.get('order_id'));
      return row ? respond(200, { ...row, items: [], payment_status: null, shipping: null }) : respond(404, {});
    }
    case '/assistant': return respond(200, { enabled: ['orders', 'sync', 'catalog'], available: ['orders', 'sync', 'catalog'],
      can_manage: false, can_ask: false });
    case '/assistant/mcp-grants':
    case '/catalog':
    case '/catalog/categories': return respond(200, []);
    case '/synchronizations': return respond(200, { block: 'sync', records: [], one_c_configured: false });
    case '/assistant/report/orders': return respond(200, { block: 'orders', records: rows[tenant] });
    default: return respond(404, {});
  }
});

await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const options = path => page.locator(path + ' option').evaluateAll(elements => elements.map(element => [element.value, element.textContent]));
  const orders = page.locator('#orders');
  const summaries = orders.locator('summary');
  const externalPrice = /1\s250,50\s*€/;
  const extract = async path => page.evaluate(async path => {
    const response = await fetch(path);
    return { status: response.status, data: await response.json() };
  }, path);
  const snapshot = join(appDirectory, 'src/app/integrations/registry.json');
  const registry = JSON.parse(await readFile(snapshot, 'utf8'));
  const example = registry.connectors.find(item => item.id === 'connector.example');
  registry.connectors.push({ ...example, id: 'connector.forged', name: { en: 'Forged channel' },
    permissions: ['connector:manifest-only'] });
  registry.connectors.push({ ...example, id: 'connector.no-import', name: { en: 'Wrong name' },
    permissions: ['connector:custom-north'], capabilities: ['catalog.export'] });
  await writeFile(snapshot, JSON.stringify(registry));

  await signIn('owner-a');
  await open('/shops/a?channel=example#orders');
  const picker = 'select[name="channel"]';
  const labels = Object.fromEntries(await options('#orders ' + picker));
  assert.equal(labels.example, example.name.ru);
  assert.equal(labels['custom-north'], 'custom-north');
  assert.equal(labels['manifest-only'], undefined);
  assert.equal(labels['ozon-sandbox'], 'Ozon · песочница');
  assert.equal(await summaries.count(), 1);
  assert.match(await summaries.first().innerText(), externalPrice);
  await summaries.first().click();
  assert.equal(await orders.getByRole('button', { name: /Отметить/ }).count(), 0);
  assert.ok((await options('select[name="sync_channel"]')).every(([value]) => value !== 'example' && value !== 'custom-north'));
  await orders.getByRole('link', { name: 'Открыть заказ', exact: true }).click();
  await page.waitForURL(url => url.pathname.endsWith('/order') && url.searchParams.get('channel') === 'example');
  const detail = page.locator('main');
  assert.match(await detail.innerText(), externalPrice);
  assert.equal(await detail.getByRole('button', { name: /Отметить/ }).count(), 0);
  assert.equal(await detail.getByRole('link', { name: 'Детали сверки заказа' }).count(), 0);
  await detail.getByRole('link', { name: 'К заказам' }).click();
  await page.waitForURL(url => url.pathname === '/shops/a' && url.searchParams.get('channel') === 'example');

  const exported = await extract('/shops/a/export?channel=example&include_items=true');
  assert.equal(exported.status, 200);
  assert.deepEqual(exported.data.orders.map(order => [order.id, order.currency]), [['example-a', 'EUR']]);
  const allExported = await extract('/shops/a/export?include_items=true');
  assert.equal(allExported.status, 200);
  assert.deepEqual(allExported.data.orders.map(order => order.id), ['example-a', 'north-a', 'builtin-a']);
  assert.ok(requests.some(req => req.path === '/orders/export' && req.channel === 'example'));
  const unapproved = requests.length;
  assert.equal((await extract('/shops/a/export?channel=manifest-only')).status, 403);
  assert.equal((await extract('/shops/a/export?channel=example&channel=web')).status, 403);
  assert.ok(requests.slice(unapproved).every(req => req.path !== '/orders/export'));

  await open('/shops/a?channel=custom-north#orders');
  assert.match(await summaries.first().innerText(), /1\s250,50/);
  assert.doesNotMatch(await summaries.first().innerText(), /₽|€/);
  await open('/shops/a/order?id=north-a&channel=custom-north');
  assert.match(await detail.innerText(), /custom-north[\s\S]*1\s250,50/);
  assert.doesNotMatch(await detail.innerText(), /₽|€/);
  assert.equal((await extract('/shops/a/export?channel=custom-north')).data.orders[0].currency, null);

  await open('/shops/a#seller-assistant');
  const assistant = page.getByRole('region', { name: 'Помощник продавца' });
  await assistant.getByRole('button', { name: 'Показать данные', exact: true }).click();
  const report = assistant.getByRole('region', { name: 'Отчёт · Заказы', exact: true });
  await report.waitFor();
  assert.match(await report.getByRole('row', { name: /example-a/ }).innerText(), externalPrice);
  assert.match(await report.getByRole('row', { name: /north-a/ }).innerText(), /custom-north[\s\S]*1\s250,50/);
  assert.doesNotMatch(await report.getByRole('row', { name: /north-a/ }).innerText(), /₽|€/);
  assert.equal(await report.getByRole('row', { name: /spoof-a/ }).count(), 0);
  assert.equal(await report.getByRole('button').count(), 0);

  approval = ['custom-north'];
  const refreshed = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname === '/shops/a');
  await assistant.getByRole('button', { name: 'Показать данные', exact: true }).click();
  await refreshed;
  await report.getByRole('row', { name: /north-a/ }).waitFor();
  assert.equal(await report.getByRole('row', { name: /example-a/ }).count(), 0);
  const revoked = requests.length;
  await open('/shops/a?channel=example#orders');
  assert.match(await orders.getByRole('alert').innerText(), /Канал заказов недоступен/);
  assert.equal(await summaries.count(), 0);
  assert.ok(requests.slice(revoked).every(req => req.path !== '/orders'));
  assert.equal((await extract('/shops/a/export?channel=example')).status, 403);
  await orders.getByRole('link', { name: 'Сбросить фильтр каналов' }).click();
  await page.waitForURL(url => url.searchParams.get('channel') === '');
  await summaries.filter({ hasText: 'builtin-a' }).waitFor();
  assert.equal(await summaries.filter({ hasText: 'example-a' }).count(), 0);
  assert.equal(await summaries.filter({ hasText: 'spoof-a' }).count(), 0);
  await open('/shops/a/order?id=example-a');
  assert.match(await detail.getByRole('alert').innerText(), /Доступ запрещён/);
  assert.equal(await detail.getByRole('heading', { name: 'Заказ example-a' }).count(), 0);

  await open('/shops/b?channel=partner-b#orders');
  assert.match(await detail.getByRole('alert').innerText(), /Доступ запрещён/);
  await signIn('owner-b');
  await open('/shops/b?channel=partner-b#orders');
  assert.match(await summaries.first().innerText(), /market-b/);
  assert.equal(Object.fromEntries(await options('#orders ' + picker)).example, undefined);

  await signIn('staff-a');
  await open('/shops/a#orders');
  const staffLabels = Object.fromEntries(await options('#orders ' + picker));
  assert.equal(staffLabels['custom-north'], undefined);
  assert.equal(staffLabels['ozon-sandbox'], 'Ozon · песочница');
  await open('/shops/a?channel=custom-north#orders');
  assert.match(await orders.getByRole('alert').innerText(), /Канал заказов недоступен/);
  assert.ok(requests.every(req => req.method === 'GET' || req.path === '/assistant/report/orders'));
  assert.deepEqual(errors, []);
  console.log('Chromium: approved external channels, registry labels, exact filters, order/detail/export/report, currency, revocation and built-in isolation passed');
});
