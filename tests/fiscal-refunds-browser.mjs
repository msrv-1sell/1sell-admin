import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

process.env.INTEGRATION_ACCESS_MODE = 'saas';
const orderId = 'synthetic-order';
const paymentId = 'pi_synthetic';
const sentinel = 'SYNTHETIC_IGNORED_CONTACT@example.test';
const metadata = { customer: { email: sentinel }, raw_receipt: { email: sentinel }, provider_payload: { email: sentinel } };
const base = '/internal/v1/seller/shops';
const detail = '/shops/a/order?id=' + orderId;
const bff = '/shops/a/order/fiscal-refunds?order_id=' + orderId;
const goods = { line_id: 'receipt-0', kind: 'item', description: 'Синтетический товар',
  paid_quantity: '1.000', available_quantity: '1.000', unit_amount: '1250.50' };
const delivery = { line_id: 'receipt-1', kind: 'delivery', description: 'Доставка',
  paid_quantity: '1.000', available_quantity: '1.000', unit_amount: '345.50' };
const actors = {
  'owner-a': { tenant: 'a', role: 'owner', operations: ['orders.read', 'orders.write'] },
  'owner-b': { tenant: 'b', role: 'owner', operations: ['orders.read', 'orders.write'] },
  'reader-a': { tenant: 'a', role: 'owner', operations: ['orders.read'] },
  'staff-a': { tenant: 'a', role: 'staff', operations: ['orders.read', 'orders.write'] },
};
const order = { id: orderId, status: 'paid', channel: 'web', payment_status: 'succeeded', total: '1596.00', currency: 'RUB',
  created_at: null, guest_email: null, guest_phone: null, shipping: null, items: [] };
let mode = 'ready';
let failureAfter202 = true;
const calls = [];
const refunds = new Map();

const stub = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://fixture.invalid');
  const json = (status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const error = (status, code) => json(status, { detail: { code, input: sentinel } });
  const actor = actors[req.headers.authorization?.replace('Bearer ', '')];
  const access = /^\/api\/v1\/seller\/shops\/(a|b)\/access$/.exec(pathname);
  if (access) {
    if (!actor || actor.tenant !== access[1] ||
        (searchParams.has('operation') && !actor.operations.includes(searchParams.get('operation')))) return error(403, 'seller_membership_required');
    return json(200, { tenant_id: actor.tenant, name: 'Пробный магазин', role: actor.role, operations: actor.operations });
  }
  if (pathname === '/api/v1/seller/shops/a/orders/detail') {
    return searchParams.get('order_id') === orderId ? json(200, order) : error(404, 'seller_order_not_found');
  }
  if (!pathname.startsWith(base)) return error(404, 'not_found');
  const call = { method: req.method, query: searchParams.toString() };
  calls.push(call);
  if (pathname !== base + '/a/orders/' + orderId + '/fiscal-refunds' || actor?.tenant !== 'a') return error(404, 'fiscal_refund_not_found');
  if (actor.role !== 'owner') return error(403, 'fiscal_refund_forbidden');
  if (mode === 'legacy') return error(404, 'not_found');
  if (mode === 'disabled') return error(404, 'fiscal_refund_not_found');
  if (req.method === 'GET') {
    const current = [...refunds.values()];
    return json(200, {
      payment_id: paymentId, currency: 'RUB', can_create: mode !== 'old' && current.length < 2,
      block_reason: mode === 'old' ? 'fiscal_refund_snapshot_unavailable' : null,
      lines: mode === 'old' ? [] : [goods, delivery].map(line => ({
        ...line, available_quantity: current.some(refund => refund.lines[0].line_id === line.line_id) ? '0.000' : '1.000', ...metadata,
      })),
      refunds: current, ...metadata,
    });
  }
  if (!actor.operations.includes('orders.write')) return error(403, 'fiscal_refund_forbidden');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  call.key = req.headers['idempotency-key'];
  call.body = body;
  if (body.payment_id !== paymentId) return error(404, 'fiscal_refund_not_found');
  if (mode === 'conflict') return error(409, 'fiscal_refund_line_unavailable');
  const prior = refunds.get(call.key);
  if (prior) {
    assert.deepEqual(body.lines, prior.lines.map(({ line_id, quantity }) => ({ line_id, quantity })));
    if (failureAfter202) {
      failureAfter202 = false;
      return error(502, sentinel);
    }
    prior.status = 'succeeded';
    prior.receipt_registration = 'pending';
    return json(201, prior);
  }
  assert.ok(call.key);
  assert.deepEqual(Object.keys(body), ['payment_id', 'lines']);
  const [picked] = body.lines;
  assert.equal(body.lines.length, 1);
  assert.ok([goods.line_id, delivery.line_id].includes(picked.line_id));
  assert.equal(picked.quantity, '1.000');
  const amount = picked.line_id === goods.line_id ? goods.unit_amount : delivery.unit_amount;
  const refund = { id: 'pr_synthetic_' + refunds.size, payment_id: paymentId, currency: 'RUB', amount,
    status: 'created', receipt_registration: null,
    lines: [{ ...picked, amount }], ...metadata };
  refunds.set(call.key, refund);
  return json(202, refund);
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const panel = page.locator('.fiscal-refunds');
  const posts = () => calls.filter(call => call.method === 'POST');
  const review = text => panel.getByRole('heading', { name: text, exact: true });
  const action = text => panel.getByRole('button', { name: text, exact: true });
  const text = label => panel.getByText(label, { exact: true });
  const screenshot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.argv[2]) await panel.screenshot({ path: join(process.argv[2], name + '.png'), caret: 'initial', style: 'nextjs-portal { display: none; }' });
  };
  const api = (path, method, selection = { payment_id: paymentId, lines: [{ line_id: goods.line_id, quantity: '1.000' }] },
    signed = true) => page.evaluate(async ({ path, method, selection, signed }) => {
    const response = await fetch(path, {
      method,
      ...(method === 'POST' && {
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(),
          ...(signed && { 'X-Requested-With': 'seller-cabinet' }) },
        body: JSON.stringify(selection),
      }),
    });
    return { status: response.status, cache: response.headers.get('cache-control'), data: await response.json() };
  }, { path, method, selection, signed });

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn('owner-a');
  await open(detail);
  await panel.getByRole('heading', { name: 'Возвраты через ЮKassa' }).waitFor();
  assert.equal(posts().length, 0);
  assert.doesNotMatch(await page.content(), /SYNTHETIC_IGNORED_CONTACT/);
  const authorized = await api(bff, 'GET');
  assert.equal(authorized.status, 200);
  assert.equal(authorized.cache, 'private, no-store');
  assert.doesNotMatch(JSON.stringify(authorized.data), /SYNTHETIC_IGNORED_CONTACT|raw_receipt|provider_payload/);
  assert.equal((await api(bff, 'POST', undefined, false)).status, 403);
  assert.equal((await api(bff, 'POST', { payment_id: paymentId, lines: [], amount: '1.00' })).status, 422);
  assert.equal(posts().length, 0);

  const checkbox = panel.getByRole('checkbox', { name: /Синтетический товар/ });
  await checkbox.focus();
  await page.keyboard.press('Space');
  const quantity = panel.getByRole('textbox', { name: /Количество к возврату/ });
  await quantity.fill('0,5');
  await action('Проверить возврат').click();
  assert.equal(await review('Подтверждение возврата').evaluate(node => document.activeElement === node), true);
  await text(/625,25\s*₽/).first().waitFor();
  await quantity.fill('0,501');
  assert.equal(await action('Подтвердить возврат').count(), 0);
  await text('Проверьте количество. Оно должно быть в пределах остатка, а сумма — без долей копейки.').waitFor();
  await quantity.fill('1');
  await action('Проверить возврат').click();
  await screenshot('refund-review-ru-390');
  const first = page.waitForResponse(response => response.url().includes('fiscal-refunds') && response.status() === 202);
  await action('Подтвердить возврат').click();
  assert.doesNotMatch(await (await first).text(), /SYNTHETIC_IGNORED_CONTACT/);
  await text('Запрос создан').waitFor();
  await text('Нет данных').waitFor();
  await action('Повторить тот же запрос').waitFor();
  assert.equal(posts().length, 1);
  const accepted = posts()[0];
  await action('Обновить статус').click();
  assert.equal(posts().length, 1);
  await action('Повторить тот же запрос').click();
  await action('Повторить тот же запрос').click();
  await text('Возвращены').waitFor();
  await text('Регистрируется').waitFor();
  assert.equal(refunds.size, 1);
  assert.equal(posts().length, 3);
  assert.deepEqual(posts(), [accepted, accepted, accepted]);
  assert.equal(await action('Повторить тот же запрос').count(), 0);
  refunds.get(accepted.key).receipt_registration = 'succeeded';
  await action('Обновить статус').click();
  await text('Зарегистрирован').waitFor();
  assert.equal(posts().length, 3);
  await screenshot('refund-status-ru-390');

  await page.setViewportSize({ width: 1440, height: 900 });
  await open(detail + '&lang=en');
  const deliveryChoice = panel.getByRole('checkbox', { name: /Delivery/ });
  await deliveryChoice.check();
  await action('Review refund').click();
  await text(/345\.50/).last().waitFor();
  await screenshot('refund-review-en-1440');
  await action('Submit refund').focus();
  await page.keyboard.press('Enter');
  await action('Retry the same request').waitFor();
  assert.notEqual(posts()[3].key, accepted.key);
  assert.deepEqual(posts()[3].body.lines, [{ line_id: delivery.line_id, quantity: '1.000' }]);
  const deliveryRefund = refunds.get(posts()[3].key);
  deliveryRefund.status = 'succeeded';
  deliveryRefund.receipt_registration = 'canceled';
  await action('Refresh status').click();
  await text('Not registered').waitFor();
  assert.equal(await text('Refunded').count(), 2);
  assert.equal(await action('Retry the same request').count(), 0);
  assert.equal(posts().length, 4);
  await screenshot('refund-status-en-1440');

  mode = 'old';
  await open(detail);
  await text('Нет доступного снимка исходного чека для возврата по позициям.').waitFor();
  assert.equal(await panel.getByRole('checkbox').count(), 0);
  mode = 'legacy';
  await open(detail);
  assert.equal(await panel.count(), 0);
  assert.equal((await api(bff, 'GET')).status, 404);
  mode = 'disabled';
  await open(detail);
  assert.equal(await panel.count(), 0);
  assert.equal((await api(bff, 'GET')).status, 404);
  mode = 'ready';

  const swap = async token => {
    await page.context().clearCookies();
    if (token) await signIn(token);
    await open(detail);
  };
  const before = posts().length;
  await swap('staff-a');
  assert.equal(await panel.count(), 0);
  assert.equal((await api(bff, 'GET')).status, 403);
  assert.equal((await api(bff, 'POST')).status, 403);
  await swap('reader-a');
  await text('Возврат по позициям может оформить владелец магазина с правом изменения заказов.').waitFor();
  assert.equal((await api(bff, 'POST')).status, 403);
  assert.equal((await api(bff, 'GET')).data.lines.length, 0);
  await swap('owner-b');
  assert.equal(await panel.count(), 0);
  assert.equal((await api(bff, 'GET')).status, 404);
  assert.equal((await api(bff, 'POST')).status, 404);
  await swap(null);
  assert.equal((await api(bff, 'GET')).status, 401);
  assert.equal(posts().length, before);
  await swap('owner-a');
  assert.equal((await api(bff.replace(orderId, 'other-order'), 'GET')).status, 404);
  const mismatch = await api(bff, 'POST', { payment_id: 'other-payment', lines: accepted.body.lines });
  assert.equal(mismatch.status, 404);
  assert.doesNotMatch(JSON.stringify(mismatch.data), /SYNTHETIC_IGNORED_CONTACT/);
  mode = 'conflict';
  const conflict = await api(bff, 'POST');
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.data, { error: 409, code: 'fiscal_refund_line_unavailable' });
  assert.ok(calls.every(call => !call.query));
});

assert.equal(refunds.size, 2);
console.log('Fiscal refunds: Chromium 390/1440, exact amounts, 202 and lost response, same-key retry, independent receipt status, role and shop isolation.');
