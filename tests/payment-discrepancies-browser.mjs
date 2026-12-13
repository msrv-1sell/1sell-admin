import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { withLocalBrowser } from './local-browser.mjs';

const firstSeen = '2026-12-13T04:00:00Z';
const orderId = 'a+ 1';
const records = {
  a: [
    { order_id: orderId, operation: 'payment', last_seen_at: '2026-12-13T04:10:00Z', resolved_at: null },
    { order_id: 'a-02', operation: 'refund', last_seen_at: '2026-12-13T04:05:00Z', resolved_at: null },
    { order_id: orderId, operation: 'refund', last_seen_at: '2026-12-13T04:02:00Z', resolved_at: '2026-12-13T04:07:00Z' },
  ],
  b: [{ order_id: 'b-01', operation: 'payment', last_seen_at: '2026-12-13T04:04:00Z', resolved_at: null }],
};
const requests = [];
let journalStatus = 200;

const stub = createServer((req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, path] = match;
  const token = req.headers.authorization?.replace('Bearer ', '');
  const owner = token === `owner-${tenant}`;
  const staff = token === 'staff-a' && tenant === 'a';
  const operations = owner ? ['orders.read', 'billing.manage'] : ['orders.read'];
  requests.push({ token, tenant, path, method: req.method, query: Object.fromEntries(searchParams) });
  if (!owner && !staff) return send(403, {});
  if (path === '/access') {
    const operation = searchParams.get('operation');
    if (operation && !operations.includes(operation)) return send(403, {});
    return send(200, { tenant_id: tenant, name: `Магазин ${tenant}`, role: owner ? 'owner' : 'staff', operations });
  }
  if (path === '/assistant') return send(200, { enabled: [], available: [], can_manage: false, can_ask: false });
  if (path === '/assistant/mcp-grants' || path === '/orders') return send(200, []);
  if (path === '/hosting') return send(200, { plan: 'free', orders_count: 0, agent_orders_count: 0, orders_limit: 100,
    sku_count: 0, sku_limit: 100, period_end: null });
  if (path === '/orders/detail' && records[tenant].some(row => row.order_id === searchParams.get('order_id'))) {
    return send(200, { id: searchParams.get('order_id'), channel: 'web', status: 'paid', total: '1000.00',
      currency: 'RUB', payment_status: 'succeeded', created_at: null, guest_email: null, guest_phone: null, shipping: null, items: [] });
  }
  if (path !== '/payment-discrepancies' || req.method !== 'GET') return send(404, {});
  if (!owner) return send(403, {});
  if (journalStatus !== 200) return send(journalStatus, {});
  const state = searchParams.get('state');
  const order = searchParams.get('order_id');
  const limit = Number(searchParams.get('limit'));
  const matching = records[tenant].filter(row => Boolean(row.resolved_at) === (state === 'resolved') &&
    (!order || row.order_id === order));
  return send(200, { records: matching.slice(0, limit).map(row => ({ ...row, reason: 'invalid_response', first_seen_at: firstSeen,
    provider_id: 'private-provider-identifier', payload: 'private-provider-payload', buyer_email: 'private-buyer-contact' })),
    has_more: matching.length > limit });
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const main = page.locator('main');
  const table = main.getByRole('table');
  const title = 'Журнал расхождений платежей и возвратов';
  const journal = tenant => `/shops/${tenant}/payment-discrepancies`;
  const rows = () => table.locator('tbody tr').allTextContents();
  const shown = locator => locator.waitFor({ state: 'visible' });
  const hidden = locator => locator.waitFor({ state: 'hidden' });
  const submit = () => Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle' }),
    main.getByRole('button', { name: 'Показать', exact: true }).click(),
  ]);
  const alert = text => main.getByRole('alert').filter({ hasText: text });
  const filterOrder = main.getByLabel('Номер заказа', { exact: true });
  const filterState = main.locator('select[name="state"]');

  await signIn('owner-a');
  await open('/shops/a');
  await main.getByRole('link', { name: title }).click();
  await page.waitForURL('**/payment-discrepancies', { waitUntil: 'networkidle' });
  await shown(main.getByRole('heading', { name: 'Открытые расхождения' }));
  assert.deepEqual(requests.findLast(req => req.path === '/payment-discrepancies').query, { state: 'open', limit: '20' });
  assert.deepEqual(await table.getByRole('rowheader').allTextContents(), [orderId, 'a-02']);
  assert.match((await rows())[0], /Оплата.*Не удалось сопоставить ответ.*04:00:00.*04:10:00/);
  assert.match((await rows())[1], /Возврат.*Не удалось сопоставить ответ/);
  assert.doesNotMatch(await page.content(), /private-provider|private-buyer/);
  if (process.argv[2]) await main.screenshot({ path: process.argv[2] });

  await table.getByRole('link', { name: orderId }).click();
  await shown(main.getByRole('heading', { name: `Заказ ${orderId}` }));
  assert.match(await main.innerText(), /Оплата\s+Оплачен/);

  await open(journal('a'));
  await filterState.selectOption('resolved');
  await hidden(table);
  await filterOrder.fill(orderId);
  await submit();
  assert.deepEqual(requests.findLast(req => req.path === '/payment-discrepancies').query, { state: 'resolved', limit: '20', order_id: orderId });
  await shown(main.getByRole('heading', { name: 'Устранённые расхождения' }));
  assert.match((await rows())[0], /Возврат.*04:07:00/);
  await filterOrder.fill('a+');
  await hidden(table);
  await submit();
  await shown(main.getByText('По этому заказу нет устранённых расхождений.'));

  await filterState.selectOption('open');
  await filterOrder.fill('');
  await main.getByLabel('Строк в списке').fill('1');
  await submit();
  await shown(main.getByText('Достигнут лимит выборки (1).', { exact: false }));
  assert.equal((await rows()).length, 1);

  const beforeRetry = records.a[0].last_seen_at;
  records.a[0].last_seen_at = '2026-12-13T04:11:00Z';
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal((await rows()).length, 1);
  assert.equal(await table.locator(`time[datetime="${beforeRetry}"]`).count(), 0);
  assert.equal(await table.locator('time[datetime="2026-12-13T04:11:00Z"]').count(), 1);

  journalStatus = 503;
  await page.reload({ waitUntil: 'networkidle' });
  await shown(alert('Сервис временно недоступен.'));
  await hidden(table);
  journalStatus = 403;
  await open(journal('a'));
  await shown(alert('Доступ запрещён.'));
  await hidden(table);
  await hidden(filterOrder);
  journalStatus = 200;

  await open(journal('b'));
  await shown(alert('Доступ запрещён.'));
  await hidden(table);
  await signIn('owner-b');
  await open(journal('b'));
  assert.deepEqual(await table.getByRole('rowheader').allTextContents(), ['b-01']);
  assert.doesNotMatch(await main.innerText(), /a\+ 1|a-02/);
  await open(journal('b') + '?state=resolved');
  await shown(main.getByText('Устранённых расхождений пока нет.'));

  await signIn('staff-a');
  await open('/shops/a');
  await hidden(main.getByRole('link', { name: title }));
  const beforeDenied = requests.length;
  for (const token of ['staff-a', 'buyer-a', 'synthetic-mcp']) {
    await signIn(token);
    await open(journal('a'));
    await shown(alert('Доступ запрещён.'));
    await hidden(table);
  }
  assert.ok(requests.slice(beforeDenied).every(req => req.path === '/access'));
  assert.ok(requests.filter(req => req.path === '/payment-discrepancies').every(req => req.method === 'GET'));
  console.log('Chromium: owner journal, filters, order link, open and resolved states, limit, refresh, errors and access passed');
});
