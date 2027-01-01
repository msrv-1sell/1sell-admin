import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { connectorDelivery, parseDeliverySnapshot, parseRegistry } from '../src/app/integrations/registry.ts';
import { withLocalBrowser } from './local-browser.mjs';

const requests = [];
let oldCore = false;
const carrierOrderId = 'order-' + 'abcdef0123456789'.repeat(4).slice(0, 58);
const paid = { id: carrierOrderId, channel: 'web', status: 'paid', total: '1500.00', currency: 'RUB',
  created_at: null, payment_status: 'succeeded', guest_email: null, guest_phone: null, items: [] };
const carrierItems = [
  { offer_id: 'pack-1', sku: 'A'.repeat(50), title: 'Тестовый товар с длинным названием', qty: '2', price: '125.25' },
  { offer_id: 'pack-2', sku: null, title: null, qty: '1', price: null },
];
const carrier = { method: 'carrier', address: { display: 'Тестовый пункт, 15' }, fee: '260.25',
  provider: 'cdek', pickup_point_code: 'TEST-POINT-15' };
const courier = { method: 'carrier', address: { display: 'Курьерская доставка' }, fee: '345.50',
  provider: 'cdek', pickup_point_code: null };
const unexpectedCourierAddress = 'Синтетический домашний адрес, который надо скрыть';
const stub = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) {
    requests.push({ method: req.method, path: url.pathname });
    return send(404, {});
  }
  const [, tenant, path] = match;
  const token = req.headers.authorization?.replace('Bearer ', '');
  const owner = token === 'owner-' + tenant;
  const staff = token === 'staff-a' && tenant === 'a';
  requests.push({ method: req.method, tenant, path, operation: url.searchParams.get('operation') });
  if (!owner && !staff) return send(403, {});
  const operations = owner ? ['orders.read', 'orders.write', 'integrations.manage'] : ['orders.read'];
  if (path === '/access') {
    const operation = url.searchParams.get('operation');
    if (operation && !operations.includes(operation)) return send(403, {});
    return send(200, { tenant_id: tenant, name: 'Синтетический магазин ' + tenant,
      role: owner ? 'owner' : 'staff', operations });
  }
  if (path === '/checkout-providers') {
    if (!owner) return send(403, {});
    if (oldCore) return send(404, {});
    return send(200, { providers: tenant === 'a'
      ? [{ id: 'yookassa', status: 'test', ignored: 'SYNTHETIC_IGNORED_FIELD' },
        { id: 'cdek', status: 'misconfigured' }, { id: 'third-party', status: 'test' }]
      : [{ id: 'yookassa', status: 'disabled' }, { id: 'cdek', status: 'test' }] });
  }
  if (path === '/orders/detail') {
    if (tenant !== 'a') return send(404, {});
    const id = url.searchParams.get('order_id');
    if (id === paid.id) return send(200, { ...paid, shipping: carrier, items: carrierItems });
    if (id === 'carrier-door') return send(200, { ...paid, id, shipping: courier });
    if (id === 'carrier-door-unexpected-address') return send(200, { ...paid, id, shipping: {
      ...courier, address: { display: unexpectedCourierAddress }, pickup_point_code: undefined,
    } });
    if (id === 'old-pickup') return send(200, { ...paid, id, shipping: { method: 'pickup', address: 'Старый пункт', fee: '0.00' } });
    if (id === 'old-delivery') return send(200, { ...paid, id, shipping: { method: 'delivery', address: 'Старый адрес', fee: '80.50' } });
  }
  return send(404, {});
});

const path = '/shops/a/integrations';
await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const file = join(appDirectory, 'src/app/integrations/registry.json');
  const catalog = parseRegistry(await readFile(file));
  assert.equal(catalog.status, 'ready');
  const distribution = parseDeliverySnapshot(await readFile(join(appDirectory, 'src/app/integrations/delivery.json')));
  assert.ok(distribution);
  const javascriptErrors = [];
  const externalRequests = [];
  page.on('pageerror', error => javascriptErrors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') externalRequests.push(url.origin);
  });
  const capture = async name => {
    if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '.png'),
      fullPage: true, caret: 'initial', style: 'nextjs-portal { display: none; }' });
  };
  const withoutOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const lineCount = locator => locator.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  });
  const profiles = name => page.getByRole('region', { name, exact: true });
  const profileStates = async name => profiles(name).locator('dl').evaluate(list =>
    Object.fromEntries([...list.querySelectorAll('dt')].map(term => [term.textContent, term.nextElementSibling.textContent])));
  const delivery = page.getByRole('region', { name: 'Получение заказа', exact: true });

  await signIn('owner-a');
  for (const [width, height] of [[1200, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const lang of ['ru', 'en']) {
      const en = lang === 'en';
      const profileName = en ? 'Shop test profiles' : 'Тестовые профили магазина';
      const provider = en ? 'YooKassa' : 'ЮKassa';
      const ship = en ? 'CDEK' : 'СДЭК';
      await open(path + '?lang=' + lang);
      assert.deepEqual(await profileStates(profileName), en
        ? { YooKassa: 'Test profile configured', CDEK: 'Configuration needed' }
        : { ЮKassa: 'Настроен тестовый профиль', СДЭК: 'Требует настройки' });
      const payment = page.getByRole('article', { name: provider, exact: true });
      const shipping = page.getByRole('article', { name: ship, exact: true });
      assert.match(await payment.innerText(), en
        ? /Preview[\s\S]*Core adapter[\s\S]*Create payments[\s\S]*Refund payments[\s\S]*Cancel payments/
        : /Предпросмотр[\s\S]*Подключаемый адаптер Core[\s\S]*Создание платежей[\s\S]*Возврат платежей[\s\S]*Отмена платежей/);
      assert.match(await shipping.innerText(), en ? /Quote shipping[\s\S]*Pickup points/ : /Расчёт стоимости[\s\S]*Пункты выдачи/);
      assert.equal(await profiles(profileName).locator('input, button, a').count(), 0);
      for (const [card, id] of [[payment, 'connector.yookassa'], [shipping, 'connector.cdek']]) {
        const connector = catalog.connectors.find(item => item.id === id);
        const release = connectorDelivery(distribution, connector);
        assert.equal(await card.locator('input, button').count(), 0);
        const links = await card.locator('a').evaluateAll(items => items.map(link => link.getAttribute('href')));
        assert.deepEqual(links.sort(), [connector.repository, ...Object.values(release?.listings ?? {})].sort());
      }
      assert.doesNotMatch(await page.content(), /SYNTHETIC_IGNORED_FIELD|third-party/);
      await withoutOverflow();
      const category = en ? 'shipping' : 'payments';
      await open(path + '?lang=' + lang + '&category=' + category);
      assert.equal(await page.getByRole('article').count(), catalog.connectors.filter(card => card.category === category).length);
      await capture('profiles-' + lang + '-' + width);
    }
  }

  for (const [width, height] of [[1200, 900], [390, 844], [320, 844]]) {
    await page.setViewportSize({ width, height });
    await open('/shops/a/order?id=' + carrierOrderId);
    const heading = page.getByRole('heading', { name: 'Заказ ' + carrierOrderId, exact: true });
    assert.equal(await heading.count(), 1);
    const table = page.getByRole('table', { name: 'Состав заказа', exact: true });
    const list = page.getByRole('list', { name: 'Состав заказа', exact: true });
    if (width === 1200) {
      assert.equal(await list.count(), 0);
      assert.deepEqual(await table.getByRole('columnheader').allTextContents(), ['Товар', 'SKU', 'Количество', 'Цена за единицу']);
      assert.equal(await table.getByRole('row').count(), 3);
    } else {
      assert.equal(await table.count(), 0);
      assert.ok(await lineCount(heading.locator('.order-number')) <= 2);
      const positions = list.getByRole('listitem');
      assert.equal(await positions.count(), 2);
      assert.deepEqual(await positions.first().locator('dt').allTextContents(), ['SKU', 'Количество', 'Цена за единицу']);
      assert.equal(await lineCount(positions.first().getByText('SKU', { exact: true })), 1);
      assert.equal(await lineCount(positions.first().getByText('Количество', { exact: true })), 1);
      assert.match(await positions.first().innerText(), /A{50}[\s\S]*125,25\s*₽/);
      assert.deepEqual(await positions.last().locator('dd').allTextContents(), ['pack-2', '1', '—']);
    }
    assert.match(await delivery.innerText(), /СДЭК · тестовый профиль[\s\S]*Тестовый пункт, 15[\s\S]*TEST-POINT-15[\s\S]*260,25\s*₽/);
    assert.equal(await delivery.locator('button, input').count(), 0);
    await withoutOverflow();
    await capture('carrier-order-' + width);
  }

  for (const [width, height] of [[1200, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await open('/shops/a/order?id=carrier-door');
    const text = await delivery.innerText();
    assert.match(text, /Способ получения\s+Курьерская доставка СДЭК · тестовый профиль[\s\S]*345,50\s*₽/);
    assert.doesNotMatch(text, /ПВЗ|пункт[а ]+выдачи|^Адрес$/im);
    await withoutOverflow();
    await capture('carrier-door-' + width);
  }
  await open('/shops/a/order?id=carrier-door-unexpected-address');
  assert.match(await delivery.innerText(), /Курьерская доставка СДЭК/);
  assert.doesNotMatch(await page.content(), /Синтетический домашний адрес/);

  for (const [id, method, address] of [
    ['old-pickup', 'Самовывоз', 'Старый пункт'],
    ['old-delivery', 'Доставка', 'Старый адрес'],
  ]) {
    await open('/shops/a/order?id=' + id);
    assert.equal(await delivery.getByText(method, { exact: true }).count(), 1);
    assert.equal(await delivery.getByText(address, { exact: true }).count(), 1);
    assert.doesNotMatch(await delivery.innerText(), /СДЭК|Код пункта выдачи/);
  }

  oldCore = true;
  await open(path);
  assert.deepEqual(await profileStates('Тестовые профили магазина'), { ЮKassa: 'Статус неизвестен', СДЭК: 'Статус неизвестен' });
  assert.equal(await page.getByRole('article').count(), catalog.connectors.length);

  oldCore = false;
  const registry = JSON.parse(await readFile(file, 'utf8'));
  const target = registry.connectors.find(item => item.id === 'connector.cdek');
  target.name = { en: 'Forged shipping name', ru: 'Подменённое название' };
  target.status = 'available';
  await writeFile(file, JSON.stringify(registry));
  await open(path);
  assert.equal(await page.getByRole('article', { name: 'Подменённое название', exact: true }).count(), 1);
  assert.deepEqual(await profileStates('Тестовые профили магазина'),
    { ЮKassa: 'Настроен тестовый профиль', СДЭК: 'Требует настройки' });

  const blockedRequest = async (token, tenant) => {
    await signIn(token);
    const before = requests.length;
    await open('/shops/' + tenant + '/integrations');
    assert.equal(await page.locator('main').getByRole('alert').count(), 1);
    assert.equal(await profiles('Тестовые профили магазина').count(), 0);
    assert.equal(await page.getByRole('article').count(), 0);
    assert.ok(!requests.slice(before).some(request => request.path.startsWith('/checkout-providers')));
  };
  await blockedRequest('owner-a', 'b');
  await blockedRequest('staff-a', 'a');
  await open('/shops/a/order?id=' + carrierOrderId);
  assert.match(await delivery.innerText(), /СДЭК/);
  await blockedRequest('', 'a');
  await signIn('owner-b');
  await open('/shops/b/integrations');
  assert.deepEqual(await profileStates('Тестовые профили магазина'), { ЮKassa: 'Выключен', СДЭК: 'Настроен тестовый профиль' });

  assert.ok(requests.some(req => req.path === '/access' && req.operation === 'integrations.manage'));
  assert.ok(requests.some(req => req.path === '/checkout-providers'));
  const fiscalReads = [carrierOrderId, 'carrier-door', 'carrier-door-unexpected-address', 'old-delivery', 'old-pickup']
    .map(id => '/internal/v1/seller/shops/a/orders/' + id + '/fiscal-refunds');
  const allowedReads = ['/access', '/checkout-providers', '/checkout-providers/yookassa', '/checkout-providers/cdek',
    '/orders/detail', '/orders/shipment', ...fiscalReads];
  assert.ok(requests.every(req => req.method === 'GET' && allowedReads.includes(req.path)));
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(javascriptErrors, []);
  console.log('Chromium: test profiles, carrier order at 320/390/1200, RU/EN, isolation, legacy Core and forged card passed');
});
