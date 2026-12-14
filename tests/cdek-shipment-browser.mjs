import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const tracked = [];
const sentinel = 'SYNTHETIC_IGNORED_RECIPIENT_RECORD';
const order = 'fixture-paid-shipment';
const packageProfile = { origin_city_code: 270, tariff_code: 136, cities: [{ code: 44, name: 'Москва' }],
  packages: { 'offer-017': { weight: 500, length: 20, width: 15, height: 10 } } };
const productOrder = { id: order, channel: 'web', status: 'paid', total: '1596.00', currency: 'RUB',
  created_at: null, payment_status: 'succeeded', guest_email: null, guest_phone: null, items: [],
  shipping: { method: 'carrier', provider: 'cdek', address: { display: 'Синтетический пункт' }, fee: '345.50', pickup_point_code: 'MSK1' } };
let version = 'ff055ddb-2d38-47cc-a932-000000000001';
let profile = packageProfile;
let shipment = null;
let labelReads = 0;
let legacy = false;
const actors = { 'owner-a': ['a', ['orders.read', 'orders.write', 'integrations.manage']],
  'owner-b': ['b', ['orders.read', 'orders.write']], 'staff-a': ['a', ['orders.read']] };
const states = () => ({ ...shipment, recipient_address: sentinel, token: sentinel });

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const json = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return json(404, {});
  const [, shop, path] = match;
  const actor = actors[req.headers.authorization?.replace('Bearer ', '')];
  if (actor?.[0] !== shop) return json(403, {});
  const operations = actor[1];
  if (path === '/access') {
    if (!operations.includes(url.searchParams.get('operation'))) return json(403, {});
    return json(200, { name: 'Синтетический магазин ' + shop, role: operations.length > 1 ? 'owner' : 'staff', tenant_id: shop, operations });
  }
  if (path === '/orders/detail') {
    return shop === 'a' && url.searchParams.get('order_id') === order ? json(200, productOrder) : json(404, {});
  }
  if (path === '/checkout-providers/cdek') {
    if (!operations.includes('integrations.manage')) return json(403, {});
    if (legacy) return json(404, {});
    if (req.method === 'PUT') {
      const buffers = [];
      for await (const chunk of req) buffers.push(chunk);
      profile = JSON.parse(Buffer.concat(buffers).toString()).settings;
      version = 'ff055ddb-2d38-47cc-a932-000000000002';
    }
    return json(200, { provider: 'cdek', source: 'seller', can_manage: true, settings: profile, status: 'test', version });
  }
  if (!path.startsWith('/orders/shipment')) return json(404, {});
  tracked.push({ method: req.method, shop, path });
  if (legacy) return json(404, { error: { code: 'http_error' } });
  if (shop !== 'a' || url.searchParams.get('order_id') !== order) return json(404, { error: { code: 'shipment_not_found' } });
  if (req.method !== 'GET' || path.endsWith('/label')) {
    if (!operations.includes('orders.write')) return json(403, {});
  }
  if (path.endsWith('/shipment') && req.method === 'GET') {
    return shipment ? json(200, states()) : json(404, { error: { code: 'shipment_not_found' } });
  }
  if (path.endsWith('/shipment')) {
    assert.equal(shipment, null);
    shipment = { status: 'UNKNOWN', cdek_number: null, cancel_requested: false, label_requested: false };
    return json(200, states());
  }
  if (path.endsWith('/sync')) {
    shipment.status = shipment.cancel_requested ? 'REMOVED' : 'ACCEPTED';
    shipment.cdek_number = '1740000001';
    shipment.refund_review_required = true;
    return json(200, states());
  }
  if (path.endsWith('/cancel')) {
    shipment.status = 'CANCEL_PENDING';
    shipment.cancel_requested = true;
    return json(200, states());
  }
  if (req.method === 'POST' || labelReads++ === 0) {
    shipment.label_requested = true;
    res.writeHead(202, { 'Retry-After': '3' });
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="wrong.pdf"', 'X-Provider-Private': sentinel });
  res.end('%PDF-1.6\n% synthetic local fixture\n%%EOF');
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const detail = `/shops/a/order?id=${order}`;
  const route = `/shops/a/order/shipment?order_id=${order}`;
  const group = page.getByRole('region', { name: 'Отправление СДЭК' });
  const button = name => group.getByRole('button', { name, exact: true });
  const screenshot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '.png'), fullPage: true,
      caret: 'initial', style: 'nextjs-portal { display: none; }' });
  };
  await signIn('owner-a');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(detail);
  assert.equal(await button('Оформить отправление').count(), 1);
  assert.ok(tracked.some(req => req.method === 'GET'));
  assert.ok(tracked.every(req => req.method === 'GET'));
  await screenshot('shipment-create-390');
  await button('Оформить отправление').click();
  await group.getByText('Нужна сверка', { exact: true }).waitFor();
  assert.equal(await button('Оформить отправление').count(), 0);
  await button('Сверить статус').click();
  await group.getByText('1740000001', { exact: true }).waitFor();
  await group.getByText('По заказу есть возврат.', { exact: false }).waitFor();
  assert.equal(tracked.filter(req => req.method === 'POST' && req.path === '/orders/shipment').length, 1);
  assert.doesNotMatch(await page.content(), new RegExp(sentinel));
  await page.setViewportSize({ width: 1200, height: 900 });
  await screenshot('shipment-known-1200');

  await button('Запросить этикетку').click();
  await group.getByText('Этикетка формируется. Повторите скачивание через 3 с.').waitFor();
  const firstLabel = page.waitForResponse(response => response.url().includes('operation=label') && response.request().method() === 'GET');
  await button('Скачать PDF-этикетку').click();
  assert.equal((await firstLabel).status(), 202);
  const download = page.waitForEvent('download');
  const file = page.waitForResponse(response => response.url().includes('operation=label') && response.status() === 200);
  await button('Скачать PDF-этикетку').click();
  assert.equal((await download).suggestedFilename(), 'shipment-label.pdf');
  const label = await file;
  assert.equal(label.headers()['content-disposition'], 'attachment; filename="shipment-label.pdf"');
  assert.equal(label.headers()['cache-control'], 'private, no-store');
  assert.equal(label.headers()['x-content-type-options'], 'nosniff');
  assert.equal(label.headers()['x-provider-private'], undefined);

  const before = tracked.length;
  await button('Отменить отправление').click();
  await button('Закрыть').click();
  assert.equal(tracked.length, before);
  await button('Отменить отправление').click();
  await button('Подтвердить отмену').click();
  await group.getByText('Ожидает подтверждения отмены', { exact: true }).waitFor();
  await button('Сверить статус').click();
  await group.getByText('Отменено', { exact: true }).waitFor();
  await screenshot('shipment-cancelled-1200');

  await signIn('staff-a');
  await open(detail);
  assert.equal(await group.getByText('1740000001').count(), 1);
  assert.equal(await group.getByRole('button').count(), 0);
  const origin = new URL(page.url()).origin;
  const restrictedBefore = tracked.length;
  assert.equal((await page.request.get(origin + route + '&operation=label')).status(), 403);
  assert.equal((await page.request.post(origin + route + '&operation=cancel', { data: {},
    headers: { Origin: origin, 'X-Requested-With': 'seller-cabinet' } })).status(), 403);
  await signIn('owner-b');
  await open(detail);
  assert.equal(await group.count(), 0);
  assert.equal((await page.request.get(origin + route)).status(), 403);
  assert.equal(tracked.length, restrictedBefore);

  await signIn('owner-a');
  legacy = true;
  await open(detail);
  assert.equal(await group.count(), 0);
  assert.match(await page.getByRole('main').innerText(), /MSK1/);
  await open('/shops/a/integrations/providers/cdek');
  assert.equal(await page.getByText('Эта версия Core не поддерживает управление профилем.', { exact: false }).count(), 1);
  legacy = false;
  await page.setViewportSize({ width: 390, height: 844 });
  await open('/shops/a/integrations/providers/cdek');
  const select = name => page.getByRole('combobox', { name, exact: true });
  assert.equal(await select('Возможности профиля').inputValue(), 'quote');
  assert.deepEqual(await select('Тариф СДЭК').locator('option').allTextContents(), ['136 · Склад → ПВЗ', '138 · Дверь → ПВЗ']);
  await select('Возможности профиля').selectOption('dispatch');
  await select('Тариф СДЭК').selectOption('137');
  await page.getByLabel('Код пункта отправления СДЭК', { exact: true }).fill('SEND1');
  await page.getByLabel('Учётный ID СДЭК', { exact: true }).fill('fixture-user');
  await page.getByLabel('Секретный ключ СДЭК', { exact: true }).fill('fixture-key');
  await page.getByRole('button', { name: 'Сохранить настройки и ключи', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Тестовый профиль сохранён.' }).waitFor();
  assert.equal(profile.tariff_code, 137);
  assert.equal(profile.shipment_point, 'SEND1');
  await select('Тариф СДЭК').selectOption('139');
  await page.getByLabel('Адрес отправления', { exact: true }).fill('Синтетический адрес отправления');
  await screenshot('shipment-settings-390');
  await page.getByLabel('Учётный ID СДЭК', { exact: true }).fill('fixture-user');
  await page.getByLabel('Секретный ключ СДЭК', { exact: true }).fill('fixture-key');
  await page.getByRole('button', { name: 'Сохранить настройки и ключи', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Тестовый профиль сохранён.' }).waitFor();
  assert.equal(profile.origin_address, 'Синтетический адрес отправления');
  assert.ok(!('shipment_point' in profile));
  await select('Возможности профиля').selectOption('quote');
  assert.equal(await select('Тариф СДЭК').inputValue(), '138');
  await page.getByLabel('Учётный ID СДЭК', { exact: true }).fill('fixture-user');
  await page.getByLabel('Секретный ключ СДЭК', { exact: true }).fill('fixture-key');
  await page.getByRole('button', { name: 'Сохранить настройки и ключи', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Тестовый профиль сохранён.' }).waitFor();
  assert.equal(profile.tariff_code, 138);
  assert.ok(!('origin_address' in profile));
  assert.deepEqual(errors, []);
  console.log('Chromium: shipment creation, no duplicate, sync, PDF 202/200, cancellation, rights, 0.1.39 and CDEK quote/shipment modes passed');
});
