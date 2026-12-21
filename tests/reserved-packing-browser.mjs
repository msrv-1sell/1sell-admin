import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const mode = process.argv[2];
assert.ok(['on-prem', 'saas'].includes(mode));
process.env.INTEGRATION_ACCESS_MODE = mode;

const seller = '/api/v1/seller/shops';
const allOperations = ['orders.read', 'orders.write'];
let operations = allOperations;
let reserveUntil = new Date(Date.now() + 600_000).toISOString().replace(/Z$/, '+00:00');
let eligibility = 200;
let wireResponse;
let stock = 4;
let orderStatus = 'new';
const calls = [];

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture.invalid');
  const { pathname, searchParams } = url;
  const call = { method: req.method, pathname, query: [...searchParams] };
  calls.push(call);
  function json(status, data = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(status === 204 ? undefined : JSON.stringify(data));
  }
  const operation = searchParams.get('operation');
  const orderId = searchParams.get('order_id');
  if (req.headers.authorization !== 'Bearer seller-a' || !pathname.startsWith(`${seller}/default/`)) return json(403);
  const route = pathname.slice(`${seller}/default`.length);
  if (route === '/access') {
    if (operation && !operations.includes(operation)) return json(403);
    return json(200, { tenant_id: 'default', name: 'Тестовый магазин', role: 'owner', operations });
  }
  if (route === '/orders/detail') {
    if (!operations.includes('orders.read')) return json(403);
    if (!['reserved', 'foreign', 'market', 'legacy', 'paid'].includes(orderId) || orderId === 'foreign') return json(404);
    return json(200, {
      id: orderId, status: orderId === 'reserved' ? orderStatus : orderId === 'paid' ? 'paid' : 'new',
      channel: orderId === 'market' ? 'ozon' : 'web', payment_status: orderId === 'paid' ? 'succeeded' : null,
      total: '12.50', currency: 'RUB', created_at: null, shipping: null, guest_email: null, guest_phone: null,
      items: [{ offer_id: 'offer-1', sku: 'demo-sku', title: 'Пробный товар', qty: '1', price: '12.50' }],
    });
  }
  if (route === '/orders/packing-eligibility') {
    if (req.method !== 'GET' || !allOperations.every(permission => operations.includes(permission))) return json(403);
    if (orderId !== 'reserved' || orderStatus !== 'new') return json(404);
    return json(eligibility, wireResponse ?? { can_pack: true, expires_at: reserveUntil });
  }
  if (route === '/orders/reserved/fulfillment' && req.method === 'PATCH') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    call.body = JSON.parse(Buffer.concat(chunks).toString());
    if (!allOperations.every(permission => operations.includes(permission))) return json(403);
    if (orderStatus === 'packed') return json(200, { status: orderStatus });
    if (orderStatus !== 'new' || Date.parse(reserveUntil) <= Date.now()) return json(409);
    stock -= 1;
    orderStatus = 'packed';
    return json(200, { status: orderStatus });
  }
  return json(404);
});

const eligibilityCalls = () => calls.filter(call => call.pathname.endsWith('/orders/packing-eligibility'));
const fulfillmentCalls = () => calls.filter(call => call.method === 'PATCH');

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const card = (id, shop = 'default') => open(`/shops/${shop}/order?id=${id}`);
  const pack = page.getByRole('button', { name: 'Подтвердить упаковку', exact: true });
  const existingPack = page.getByRole('button', { name: 'Отметить «Упакован»', exact: true });

  await signIn('seller-a');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await card('reserved');
    await page.getByRole('heading', { name: 'Заказ reserved' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await existingPack.count(), 0);
    if (mode === 'on-prem') {
      await pack.waitFor();
      assert.equal(await page.locator(`time[datetime="${reserveUntil}"]`).count(), 1);
      await page.getByText('Резерв действует до', { exact: false }).getByText(/UTC$/).waitFor();
      await page.getByText('Подтверждение упаковки спишет товар со склада один раз. Оплата учитывается отдельно.').waitFor();
      if (process.argv[3]) await page.screenshot({ path: join(process.argv[3], `packing-${width}.png`),
        style: 'nextjs-portal { display: none; }' });
    } else assert.equal(await pack.count(), 0);
  }
  assert.equal(fulfillmentCalls().length, 0);
  const snapshots = eligibilityCalls().length;
  assert.equal(snapshots, mode === 'on-prem' ? 2 : 0);

  await card('paid');
  await existingPack.waitFor();
  await page.locator('dd').getByText('Оплачен', { exact: true }).last().waitFor();
  await card('market');
  await existingPack.waitFor();
  assert.equal(await pack.count(), 0);
  await card('foreign');
  await page.getByRole('alert').getByText('Запись не найдена.').waitFor();
  await card('reserved', 'b');
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  assert.equal(await pack.count(), 0);
  assert.equal(eligibilityCalls().length, snapshots);

  if (mode === 'saas') {
    assert.deepEqual(errors, []);
    console.log('Chromium SaaS 390/1440: no eligibility reads, regular web and marketplace fulfillment preserved');
    return;
  }

  await card('legacy');
  await page.getByRole('heading', { name: 'Заказ legacy' }).waitFor();
  assert.equal(await pack.count(), 0);
  for (const status of [403, 404, 503]) {
    eligibility = status;
    await card('reserved');
    await page.getByRole('heading', { name: 'Заказ reserved' }).waitFor();
    assert.equal(await page.locator('main').getByRole('alert').count(), 0);
    assert.equal(await pack.count(), 0);
  }
  eligibility = 200;
  for (const response of [
    { can_pack: false, expires_at: reserveUntil },
    { can_pack: 'true', expires_at: reserveUntil },
    { can_pack: true },
    { can_pack: true, expires_at: '2099-02-30T00:00:00Z' },
    { can_pack: true, expires_at: '2020-01-01T00:00:00+00:00' },
  ]) {
    wireResponse = response;
    await card('reserved');
    assert.equal(await pack.count(), 0);
  }
  wireResponse = undefined;

  await card('reserved');
  await pack.waitFor();
  operations = ['orders.read'];
  await pack.click();
  await page.getByRole('status').getByText('Доступ запрещён.').waitFor();
  assert.equal(fulfillmentCalls().length, 0);
  const beforeReadOnly = eligibilityCalls().length;
  await card('reserved');
  assert.equal(await pack.count(), 0);
  assert.equal(eligibilityCalls().length, beforeReadOnly);

  operations = ['orders.write'];
  await card('reserved');
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  assert.equal(eligibilityCalls().length, beforeReadOnly);
  operations = allOperations;

  await card('reserved');
  await pack.waitFor();
  const originalDeadline = reserveUntil;
  reserveUntil = '2020-01-01T00:00:00Z';
  await pack.click();
  await page.getByRole('status').getByText('Действие недоступно в текущем состоянии.').waitFor();
  assert.equal(stock, 4);
  reserveUntil = originalDeadline;

  await page.clock.install({ time: new Date() });
  await card('reserved');
  await pack.waitFor();
  await page.clock.fastForward(Date.parse(reserveUntil) - Date.now() + 1000);
  await page.getByRole('status').getByText('Срок резерва истёк. Обновите карточку заказа.').waitFor();
  assert.equal(await pack.count(), 0);
  await page.clock.setSystemTime(new Date());

  reserveUntil = new Date(Date.now() + 600_000).toISOString();
  await card('reserved');
  const secondTab = await page.context().newPage();
  await secondTab.goto(page.url(), { waitUntil: 'networkidle' });
  const secondPack = secondTab.getByRole('button', { name: 'Подтвердить упаковку', exact: true });
  await secondPack.waitFor();
  await pack.click();
  await page.getByRole('definition').getByText('Упакован', { exact: true }).waitFor();
  assert.equal(await pack.count(), 0);
  assert.equal(await page.locator('dt').filter({ hasText: /^Оплата$/ }).count(), 0);
  await secondPack.click();
  await secondTab.getByRole('definition').getByText('Упакован', { exact: true }).waitFor();
  assert.equal(await secondPack.count(), 0);
  await secondTab.close();
  assert.equal(stock, 3);
  assert.deepEqual(fulfillmentCalls().map(call => call.body), Array.from({ length: 3 }, () => ({ status: 'packed' })));
  const afterPack = eligibilityCalls().length;
  await card('reserved');
  assert.equal(await pack.count(), 0);
  assert.equal(eligibilityCalls().length, afterPack);
  assert.ok(eligibilityCalls().every(call => call.method === 'GET' && call.query.length === 1 && call.query[0][0] === 'order_id'));
  assert.deepEqual(errors, []);
  console.log('Chromium on-prem 390/1440: confirmed reservation, expiry, rights, foreign shops and orders, stale PATCH, one successful manual fulfillment');
});
