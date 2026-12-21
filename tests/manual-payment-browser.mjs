import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const mode = process.argv[2];
const visuals = process.argv[3];
assert.ok(['on-prem', 'saas'].includes(mode));
process.env.INTEGRATION_ACCESS_MODE = mode;

const base = '/api/v1/seller/shops';
const settingsRoute = '/checkout/manual-payment-settings';
const confirmRight = 'orders.manual_payment.confirm';
const allRights = ['sale.manage', 'orders.read', 'orders.write'];
const future = new Date(Date.now() + 7200_000).toISOString().replace(/Z$/, '+00:00');
const past = '2000-01-01T00:00:00+00:00';
const instructions = 'SYNTHETIC TRANSFER <b>REFERENCE</b>';
let ownerMayConfirm = true;
let configStatus = 200;
let featureEnabled = true;
let loseConfirmationResponse = false;
let settings = { version: 1, on_receipt: { enabled: true, reserve_hours: 24 },
  bank_transfer: { enabled: false, reserve_hours: 72, instructions: null, require_confirmation_before_packing: true } };
let stock = 12;
const calls = [];

function fixture(method, hours, rule, expiry = future) {
  return { orderStatus: 'new', payment: { method, settings_version: 1, reserve_hours: hours,
    reserve_until: expiry, reservation_state: 'active', status: 'pending', require_confirmation_before_packing: rule,
    amount: '19.99', currency: 'RUB', confirmed_at: null } };
}
const orders = new Map([
  ['receipt', fixture('on_receipt', 24, false)],
  ['transfer', fixture('bank_transfer', 72, true)],
  ['flex', fixture('bank_transfer', 72, false)],
  ['expired', fixture('bank_transfer', 72, true, past)],
  ['legacy', { orderStatus: 'new' }],
  ['packed', fixture('on_receipt', 24, false, past)],
]);
orders.get('packed').orderStatus = 'packed';
orders.get('packed').payment.reservation_state = 'consumed';
const receipt = orders.get('receipt');
const transfer = orders.get('transfer');
const flex = orders.get('flex');
const conflict = (res, code) => res(409, { error: { code } });

const stub = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://fixture.invalid');
  const call = { path: pathname, method: req.method, query: Object.fromEntries(searchParams) };
  calls.push(call);
  const json = (status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const match = new RegExp(`^${base}/(default|other)(/.*)$`).exec(pathname);
  if (!match) return json(404);
  const [, shop, route] = match;
  const owner = req.headers.authorization === 'Bearer synthetic-owner';
  const staff = req.headers.authorization === 'Bearer synthetic-staff';
  if (!owner && !staff) return json(403);
  const rights = owner ? allRights : ['orders.read', 'sale.manage'];
  const canAccessConfirmation = owner && ownerMayConfirm;
  const body = async () => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    call.body = JSON.parse(Buffer.concat(chunks).toString());
    return call.body;
  };
  if (route === '/access') {
    const operation = searchParams.get('operation');
    if (operation && !rights.includes(operation)) return json(403);
    return json(200, { tenant_id: shop, name: shop === 'default' ? 'Пробный магазин' : 'Другой магазин',
      role: owner ? 'owner' : 'staff', operations: rights });
  }
  if (route === '/sale-terms') return json(200, { version: null, settings: null });
  if (route === '/orders') return json(200, []);
  if (route === settingsRoute) {
    if (shop !== 'default' || !featureEnabled) return json(404);
    if (!owner || !rights.includes('sale.manage')) return json(403);
    if (configStatus !== 200 || req.method === 'GET') return json(configStatus, configStatus === 200 ? settings : undefined);
    const { expected_version, ...update } = await body();
    if (expected_version !== settings.version) return conflict(json, 'manual_payment_settings_changed');
    const { version, ...previous } = settings;
    const changed = JSON.stringify(previous) !== JSON.stringify(update);
    if (changed) settings = { version: version + 1, ...update };
    return json(200, settings);
  }
  const orderRoute = /^\/orders\/([^/]+)\/(manual-payment(?:\/confirm)?|fulfillment)$/.exec(route);
  const orderId = orderRoute?.[1] ?? searchParams.get('order_id');
  const order = shop === 'default' && orders.get(orderId);
  const payment = order?.payment;
  const state = payment?.reservation_state === 'active' && payment.status === 'pending' && Date.parse(payment.reserve_until) <= Date.now()
    ? 'expired' : payment?.reservation_state;
  const canConfirm = payment?.status === 'pending' && (state === 'active' || state === 'consumed');
  const canPack = order?.orderStatus === 'new' && (!payment || (state === 'active' &&
    (!payment.require_confirmation_before_packing || payment.status === 'confirmed')));
  const orderResponse = () => ({ order_id: orderId, can_confirm: canAccessConfirmation && canConfirm,
    capabilities: { [confirmRight]: canAccessConfirmation }, manual_payment: {
    ...payment, reservation_state: state, instructions, initiator: 'UNEXPECTED_PRIVATE_FIELD',
  } });
  if (route === '/orders/detail') {
    if (!order) return json(404);
    return json(200, { id: orderId, status: order.orderStatus, channel: 'web', payment_status: null, total: '19.99', currency: 'RUB',
      created_at: null, shipping: null, guest_email: null, guest_phone: null, items: [] });
  }
  if (route === '/orders/packing-eligibility') {
    return featureEnabled && canPack ? json(200, { can_pack: true,
      expires_at: payment?.status === 'confirmed' ? null : payment?.reserve_until ?? future }) : json(404);
  }
  if (orderRoute?.[2] === 'manual-payment') {
    if (!featureEnabled || !payment) return json(404);
    if (!rights.includes('orders.read')) return json(403);
    return json(200, orderResponse());
  }
  if (orderRoute?.[2] === 'manual-payment/confirm') {
    if (!featureEnabled || !payment) return json(404);
    const sent = await body();
    call.key = req.headers['idempotency-key'];
    if (!canAccessConfirmation) return json(403);
    if (sent.amount !== payment.amount || sent.currency !== payment.currency) return conflict(json, 'manual_payment_amount_mismatch');
    if (payment.status === 'confirmed') {
      if (call.key !== order.confirmationKey) return conflict(json, 'manual_payment_already_confirmed');
    } else {
      if (!canConfirm) return conflict(json, 'manual_payment_not_confirmable');
      payment.status = 'confirmed';
      payment.confirmed_at = new Date().toISOString();
      order.confirmationKey = call.key;
    }
    if (loseConfirmationResponse) {
      loseConfirmationResponse = false;
      return json(503);
    }
    return json(200, { ...orderResponse(), can_confirm: false });
  }
  if (orderRoute?.[2] === 'fulfillment') {
    if (!order) return json(404);
    if (!rights.includes('orders.write')) return json(403);
    const sent = await body();
    if (sent.status !== 'packed' || (!canPack && order.orderStatus !== 'packed')) return conflict(json, 'seller_fulfillment_transition_conflict');
    if (order.orderStatus !== 'packed') {
      stock -= 1;
      order.orderStatus = 'packed';
      if (payment) payment.reservation_state = 'consumed';
    }
    return json(200, { status: order.orderStatus });
  }
  return json(404);
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const setup = '/shops/default?step=checkout#first-steps';
  const config = '/shops/default?step=checkout#manual-payment-settings';
  const order = id => `/shops/default/order?id=${id}`;
  const settingsForm = page.locator('#manual-payment-settings');
  const hours = (kind, form = settingsForm) => form.getByLabel(`Срок резерва при ${kind}, ч`, { exact: true });
  const settingsButton = form => form.getByRole('button', { name: 'Сохранить способы оплаты' });
  const save = () => settingsButton(settingsForm).click();
  const confirm = (tab = page) => tab.getByRole('button', { name: 'Подтвердить получение оплаты', exact: true });
  const disclosure = (tab = page) => tab.getByText('Подтвердить поступление оплаты', { exact: true });
  const ready = async (tab = page) => {
    await disclosure(tab).click();
    await tab.getByLabel('Я сверил поступление всей суммы по этому заказу').check();
  };
  const pack = page.getByRole('button', { name: 'Подтвердить упаковку', exact: true });
  const section = page.getByRole('region', { name: 'Оплата заказа', exact: true });
  const puts = () => calls.filter(call => call.method === 'PUT' && call.path.endsWith(settingsRoute));
  const confirmations = () => calls.filter(call => call.path.endsWith('/manual-payment/confirm'));
  const writes = () => calls.filter(call => call.method !== 'GET');
  const capture = name => visuals && page.screenshot({ path: join(visuals, name + '.png'), style: 'nextjs-portal { display: none; }' });
  const visit = path => open(path, { waitUntil: 'domcontentloaded' });

  await signIn('synthetic-owner');
  if (mode === 'saas') {
    await visit(setup);
    await page.getByRole('heading', { name: 'Мастер запуска' }).waitFor();
    assert.equal(await settingsForm.count(), 0);
    await visit(order('transfer'));
    await page.getByRole('heading', { name: 'Заказ transfer', exact: true }).waitFor();
    assert.equal(await section.count(), 0);
    assert.equal(await pack.count(), 0);
    assert.ok(calls.every(call => !/manual-payment|packing-eligibility/.test(call.path)));
    assert.deepEqual(errors, []);
    console.log('Chromium SaaS: existing UI, no manual payment or reservation eligibility requests');
    return;
  }

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await visit(setup);
    await page.getByText('Оплата при получении · резерв 24 ч', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Настроить оплату и резерв' }).click();
    await settingsForm.getByRole('heading', { name: 'Способы оплаты и срок резерва' }).waitFor();
    assert.equal(await hours('получении').inputValue(), '24');
    assert.equal(await hours('переводе').inputValue(), '72');
    assert.equal(await settingsForm.getByLabel('Разрешить перевод по реквизитам').isChecked(), false);
    assert.equal(await settingsForm.getByLabel('Требовать подтверждение оплаты перед упаковкой').isChecked(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(`settings-${width}`);
    await page.getByRole('link', { name: 'Вернуться к шагу мастера', exact: true }).click();
    await page.getByText('Оплата при получении · резерв 24 ч', { exact: true }).waitFor();
  }
  assert.equal(writes().length, 0);

  await open(config);
  const olderTab = await page.context().newPage();
  await olderTab.goto(page.url(), { waitUntil: 'networkidle' });
  const olderForm = olderTab.locator('#manual-payment-settings');
  await settingsForm.getByLabel('Разрешить оплату при получении').uncheck();
  await save();
  await settingsForm.getByRole('alert').getByText('Включите хотя бы один способ оплаты.').waitFor();
  await settingsForm.getByLabel('Разрешить перевод по реквизитам').check();
  await save();
  await settingsForm.getByRole('alert').getByText('Добавьте инструкцию для оплаты переводом.').waitFor();
  assert.equal(puts().length, 0);
  await hours('получении').fill('1');
  await hours('переводе').fill('720');
  await settingsForm.getByLabel('Инструкция для оплаты переводом').fill(instructions);
  await save();
  await settingsForm.getByRole('status').getByText('Способы оплаты сохранены.').waitFor();
  assert.deepEqual(puts()[0].body, { expected_version: 1, on_receipt: { enabled: false, reserve_hours: 1 },
    bank_transfer: { enabled: true, reserve_hours: 720, instructions, require_confirmation_before_packing: true } });
  assert.doesNotMatch(page.url(), /instructions|SYNTHETIC/i);
  assert.equal(settings.version, 2);
  await hours('получении', olderForm).fill('18');
  await settingsButton(olderForm).click();
  await olderForm.getByRole('alert').getByText(/Настройки изменились в другом окне/).waitFor();
  assert.equal(await hours('получении', olderForm).inputValue(), '18');
  assert.equal(settings.version, 2);
  await olderForm.getByRole('button', { name: 'Загрузить действующие настройки' }).click();
  await olderForm.getByLabel('Разрешить перевод по реквизитам').waitFor();
  assert.equal(await hours('переводе', olderForm).inputValue(), '720');
  await olderTab.close();

  configStatus = 503;
  await open(config);
  await settingsForm.getByRole('alert').getByText(/Не удалось загрузить настройки оплаты/).waitFor();
  assert.equal(await settingsButton(settingsForm).count(), 0);
  await visit(order('transfer'));
  await section.getByText('Перевод по реквизитам', { exact: true }).waitFor();
  assert.equal(await section.locator('time').getAttribute('datetime'), future);
  assert.match(await section.innerText(), /72 ч/);
  assert.equal(await pack.count(), 0);
  assert.doesNotMatch(await page.content(), /SYNTHETIC TRANSFER|UNEXPECTED_PRIVATE_FIELD/);
  configStatus = 200;
  featureEnabled = false;
  await visit(config);
  assert.equal(await settingsForm.count(), 0);
  await visit(order('transfer'));
  assert.equal(await section.count(), 0);
  featureEnabled = true;

  await signIn('synthetic-staff');
  const staffProbe = calls.length;
  await visit(config);
  assert.equal(await settingsForm.count(), 0);
  assert.ok(calls.slice(staffProbe).every(call => !call.path.endsWith(settingsRoute)));
  await visit(order('transfer'));
  await section.getByText('Перевод по реквизитам', { exact: true }).waitFor();
  assert.equal(await disclosure().count(), 0);
  await signIn('synthetic-owner');
  await visit('/shops/other/order?id=transfer');
  await page.locator('main').getByRole('alert').getByText('Запись не найдена.').waitFor();
  assert.equal(await section.count(), 0);
  await visit(order('expired'));
  await section.getByText('Срок резерва истёк', { exact: true }).waitFor();
  assert.equal(await disclosure().count(), 0);
  assert.equal(await pack.count(), 0);
  await visit(order('legacy'));
  await pack.waitFor();
  assert.equal(await section.count(), 0);

  await open(order('transfer'));
  await ready();
  ownerMayConfirm = false;
  await confirm().click();
  await section.getByRole('status').getByText('Доступ запрещён.').waitFor();
  assert.equal(confirmations().length, 1);
  assert.equal(transfer.payment.status, 'pending');
  await open(order('transfer'));
  assert.equal(await disclosure().count(), 0);
  ownerMayConfirm = true;
  await open(order('transfer'));
  await ready();

  const staleTab = await page.context().newPage();
  await staleTab.goto(page.url(), { waitUntil: 'networkidle' });
  await ready(staleTab);
  loseConfirmationResponse = true;
  await page.getByLabel('Я сверил поступление всей суммы по этому заказу').check();
  assert.match(await section.innerText(), /К получению по заказу\s+19,99\s+₽/);
  await capture('confirm-transfer');
  await confirm().click();
  await section.getByRole('status').getByText('Сервис временно недоступен.').waitFor();
  const confirmedAt = transfer.payment.confirmed_at;
  assert.ok(confirmedAt);
  assert.equal(stock, 12);
  ownerMayConfirm = false;
  await page.getByLabel('Я сверил поступление всей суммы по этому заказу').check();
  await confirm().click();
  await section.getByRole('status').getByText('Доступ запрещён.').waitFor();
  assert.equal(transfer.payment.confirmed_at, confirmedAt);
  ownerMayConfirm = true;
  await page.getByLabel('Я сверил поступление всей суммы по этому заказу').check();
  await confirm().click();
  await section.getByText('Подтверждено продавцом', { exact: true }).waitFor();
  const attempts = confirmations().slice(1);
  assert.equal(attempts.length, 3);
  assert.match(attempts[0].key, /^[0-9a-f-]{36}$/);
  assert.ok(attempts.every(call => call.key === attempts[0].key));
  assert.deepEqual(attempts.map(call => call.body), Array.from({ length: 3 }, () => ({ amount: '19.99', currency: 'RUB' })));
  assert.equal(transfer.payment.confirmed_at, confirmedAt);
  assert.equal(stock, 12);
  await confirm(staleTab).click();
  await staleTab.getByRole('region', { name: 'Оплата заказа' }).getByRole('status').getByText(/Поступление уже подтверждено/).waitFor();
  assert.notEqual(confirmations().at(-1).key, attempts[0].key);
  await staleTab.close();
  await pack.click();
  await section.getByText('Товар списан при упаковке', { exact: true }).waitFor();
  assert.equal(stock, 11);
  assert.equal(transfer.payment.confirmed_at, confirmedAt);

  for (const [id, state] of [['receipt', receipt], ['flex', flex]]) {
    await open(order(id));
    await pack.click();
    await section.getByText('Товар списан при упаковке', { exact: true }).waitFor();
    assert.equal(state.payment.status, 'pending');
  }
  assert.equal(stock, 9);
  await open(order('packed'));
  await ready();
  await confirm().click();
  await section.getByText('Подтверждено продавцом', { exact: true }).waitFor();
  assert.equal(stock, 9);
  assert.deepEqual(calls.filter(call => call.path.endsWith('/fulfillment')).map(call => call.body),
    Array.from({ length: 3 }, () => ({ status: 'packed' })));
  assert.deepEqual(errors, []);
  console.log('Chromium on-prem: settings, setup return, conflict, unavailable settings, immutable snapshot, owner permissions, expiry, idempotent confirmation and packing');
});
