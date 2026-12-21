import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const start = '2027-01-31T12:30:00Z';
const monthly = { amount_kopecks: '269000', period_start: start, period_end: '2027-02-28T12:30:00Z' };
const annual = { amount_kopecks: '2690000', period_start: start, period_end: '2028-01-31T12:30:00Z' };
const offers = [
  { code: 'ai-500k', tokens: '500000', amount_kopecks: '29000' },
  { code: 'ai-2m', tokens: '2000000', amount_kopecks: '99000' },
  { code: 'ai-10m', tokens: '10000000', amount_kopecks: '399000' },
];
const packHistory = [{ ...offers[0], id: randomUUID(), external_number: 'AI-FIXTURE-PAID', status: 'paid', paid_at: '2026-12-13T04:05:00Z' }];
const subscriptionHistory = [{
  ...monthly, external_number: 'PRO-FIXTURE-A', plan: 'pro', period_status: 'scheduled',
}];
const recorded = new Map();
const calls = [];
let currentOffers = offers;
let proMonthly = monthly;
let proAnnual = annual;
let old = false;
let hostingStatus = 200;
let remaining = '510000';
let includedRemaining = '10000';
let packRemaining = '500000';
let failAfterCreate = false;
let proConflict = false;
const memberOperations = ['billing.manage', 'catalog.read', 'catalog.write', 'appearance.read'];

function details() {
  const amount = BigInt(remaining);
  return {
    included_limit: '50000', included_remaining: includedRemaining, pack_remaining: packRemaining, reservation_tokens: '3000',
    estimate_tokens: '1000', estimated_requests: (amount < 3000n ? 0n : 1n + (amount - 3000n) / 1000n).toString(),
  };
}

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, route] = match;
  const auth = req.headers.authorization;
  const owner = auth === 'Bearer owner-' + tenant;
  const staff = tenant === 'a' && auth === 'Bearer staff-a';
  const viewer = tenant === 'a' && auth === 'Bearer viewer-a';
  const call = { tenant, route, method: req.method };
  calls.push(call);
  if (!owner && !staff && !viewer) return send(403, {});
  if (route === '/access') return send(200, {
    tenant_id: tenant, name: 'Магазин ' + tenant, role: owner ? 'owner' : 'staff',
    operations: owner ? memberOperations : viewer ? ['billing.manage'] : ['catalog.read'],
  });
  if (route === '/assistant') return send(200, { enabled: [], available: [], can_manage: false, can_ask: false });
  if (route === '/catalog' || route === '/catalog/categories') return send(200, []);
  if (route === '/hosting' && req.method === 'GET') {
    if (staff) return send(403, {});
    if (hostingStatus !== 200) return send(hostingStatus, {});
    const other = tenant === 'b';
    const base = {
      plan: 'free', orders_count: other ? 4 : 240, agent_orders_count: other ? 0 : 7, orders_limit: other ? 100 : 300,
      sku_count: other ? 20 : 3000, sku_limit: other ? 1000 : 3000, period_end: null,
      ai_usage: { tokens: '39000', cost_microrubles: '17500', gitsell_credits: '7', unpriced_events: '0' },
      assistant_budget: { limit: '50000', used: '39000', reserved: '1000', remaining: other ? '10000' : remaining },
      pro_quote: other ? null : proMonthly, invoices: other ? [] : subscriptionHistory,
    };
    if (old) return send(200, base);
    return send(200, { ...base, pro_annual_quote: other ? null : proAnnual,
      assistant_details: other ? { ...details(), included_remaining: '10000', pack_remaining: '0', estimated_requests: '8' } : details(),
      ai_pack_offers: other ? [] : currentOffers, ai_pack_invoices: other ? [] : [...recorded.values(), ...packHistory],
    });
  }
  if (!owner || req.method !== 'POST') return send(403, {});
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  call.body = body;
  if (route === '/hosting/invoices') {
    if (proConflict || ![proMonthly, proAnnual].some(quote => quote &&
      Object.keys(quote).length === Object.keys(body).length && Object.keys(quote).every(key => body[key] === quote[key]))) return send(409, {});
    return send(201, { ...body, external_number: 'PRO-NEW', plan: 'pro', period_status: 'unpaid' });
  }
  if (route === '/hosting/ai-pack-invoices') {
    assert.deepEqual(Object.keys(body).sort(), ['amount_kopecks', 'code', 'request_id', 'tokens']);
    assert.match(body.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const offer = currentOffers.find(offer => offer.code === body.code && offer.tokens === body.tokens && offer.amount_kopecks === body.amount_kopecks);
    if (!offer) return send(409, {});
    let invoice = recorded.get(body.request_id);
    if (!invoice) {
      invoice = { ...offer, id: randomUUID(), external_number: 'AI-NEW-' + (recorded.size + 1), status: 'issued', paid_at: null };
      recorded.set(body.request_id, invoice);
      if (failAfterCreate) return send(503, {});
    }
    return send(201, invoice);
  }
  return send(404, {});
});

await withLocalBrowser(stub, async ({ page, open: visit, signIn }) => {
  const open = path => visit(path, { waitUntil: 'load' });
  const hosting = page.locator('#hosting');
  const budget = hosting.getByRole('region', { name: 'Токены встроенного помощника' });
  const comparison = hosting.getByRole('region', { name: 'Сравнение тарифов' });
  const packs = hosting.getByRole('region', { name: 'Пакеты ИИ', exact: true });
  const packList = packs.getByRole('list', { name: 'Счета за пакеты ИИ' });
  const button = name => hosting.getByRole('button', { name, exact: true });
  const show = text => hosting.getByText(text, { exact: true }).waitFor();
  const intact = async locator => assert.ok(await locator.evaluateAll(nodes => nodes.length && nodes.every(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length === 1;
  })));
  const capture = async name => {
    if (process.argv[2]) await hosting.screenshot({ path: join(process.argv[2], name + '.png'),
      style: 'nextjs-portal { display: none; }' });
  };
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await signIn('owner-a');
  for (const [width, height] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await open('/shops/a#hosting');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const plan of ['Free', 'Pro', 'Enterprise']) await comparison.getByRole('heading', { name: plan, exact: true }).waitFor();
    const free = comparison.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Free', exact: true }) });
    await free.getByText(/Создание иллюстраций по тексту недоступно даже с пакетами ИИ/).waitFor();
    await free.getByText(/Описание и характеристики, анализ фото и обработка копии фото/).waitFor();
    assert.equal(await comparison.getByText(/Создание иллюстраций по тексту недоступно/).count(), 1);
    assert.match(await comparison.innerText(), /1\s000[\s\S]*100[\s\S]*50\s000[\s\S]*100\s000[\s\S]*5\s000[\s\S]*1\s000\s000/);
    assert.match(await hosting.innerText(), /Достигнуто 80% лимита/);
    assert.match(await hosting.innerText(), /Лимит достигнут/);
    assert.match(await hosting.innerText(), /2\s690\s*₽[\s\S]*26\s900\s*₽[\s\S]*Экономия 5\s380\s*₽/);
    assert.match(await budget.innerText(), /510\s000 токенов[\s\S]*≈ 508[\s\S]*50\s000[\s\S]*10\s000[\s\S]*500\s000/);
    assert.match(await budget.innerText(), /задействовано 80%[\s\S]*3\s000 токенов[\s\S]*1\s000 токенов[\s\S]*в 00:00 UTC/);
    assert.match(await packs.innerText(), /500\s000 токенов[\s\S]*290\s*₽[\s\S]*2\s000\s000 токенов[\s\S]*990\s*₽[\s\S]*10\s000\s000 токенов[\s\S]*3\s990\s*₽/);
    assert.equal(await hosting.getByRole('region', { name: 'Использование ИИ за месяц (UTC)' }).getByRole('button').count(), 0);
    assert.equal(await button('Выставить счёт за SaaS Pro').count(), 1);
    assert.equal(await button('Выставить счёт за Pro на год').count(), 1);
    await intact(hosting.getByRole('table', { name: 'Счета за SaaS' }).getByRole('columnheader', { name: 'План', exact: true }));
    await intact(hosting.getByRole('table', { name: 'Счета за SaaS' }).locator('tbody .hosting-amount'));
    if (width === 390) {
      assert.equal(await packs.getByRole('table').count(), 0);
      const card = packList.getByRole('listitem').filter({ hasText: 'AI-FIXTURE-PAID' });
      assert.match(await card.innerText(), /Оплачен[\s\S]*500\s000[\s\S]*290,00\s*₽/);
      await intact(card.locator('.hosting-pack-number strong, dd:not(:has(span, time)), .hosting-amount, time'));
    } else assert.equal(await packs.getByRole('table').count(), 1);
    const menu = page.locator('.shop-menu-toggle');
    if (await menu.isVisible()) await menu.click();
    await page.getByRole('link', { name: 'Оформление витрины', exact: true }).waitFor();
    if (await menu.isVisible()) await menu.click();
    await capture('hosting-' + width);
  }

  failAfterCreate = true;
  const firstPack = button(/^Выставить счёт на 500\s000 токенов$/);
  await firstPack.click();
  await show('Сервис временно недоступен.');
  assert.equal(recorded.size, 1);
  failAfterCreate = false;
  await firstPack.click();
  await show('Счёт AI-NEW-1 выставлен и ожидает оплаты.');
  const packCalls = () => calls.filter(call => call.route === '/hosting/ai-pack-invoices' && call.body).map(call => call.body);
  assert.deepEqual(packCalls()[0], packCalls()[1]);
  assert.equal(recorded.size, 1);
  await packList.getByRole('listitem').filter({ hasText: /AI-NEW-1.*Ожидает оплаты/ }).waitFor();
  assert.equal(await button('Выставить счёт за SaaS Pro').count(), 1);
  assert.equal(await button('Выставить счёт за Pro на год').count(), 1);
  await button(/^Подготовить ещё один счёт на 500\s000 токенов$/).click();
  await firstPack.click();
  await show('Счёт AI-NEW-2 выставлен и ожидает оплаты.');
  assert.notEqual(packCalls()[1].request_id, packCalls()[2].request_id);

  await button('Выставить счёт за Pro на год').click();
  await show('Счёт за SaaS выставлен.');
  assert.deepEqual(calls.filter(call => call.route === '/hosting/invoices').at(-1).body, annual);
  proConflict = true;
  await button('Выставить счёт за SaaS Pro').click();
  await show('Условия изменились. Обновите страницу и проверьте сумму и период.');
  assert.deepEqual(calls.filter(call => call.route === '/hosting/invoices').at(-1).body, monthly);
  proConflict = false;

  currentOffers = [];
  proMonthly = null;
  proAnnual = null;
  subscriptionHistory.unshift({ ...annual, period_end: new Date(Date.now() + 86400000 * 365).toISOString(),
    external_number: 'PRO-PENDING', plan: 'pro', period_status: 'unpaid' });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open('/shops/a#hosting');
    const pro = hosting.getByRole('region', { name: 'Счёт за Pro', exact: true });
    await pro.getByRole('status').filter({ hasText: /Счёт PRO-PENDING на 26\s900,00\s*₽ ожидает оплаты/ }).waitFor();
    assert.doesNotMatch(await pro.innerText(), /нет доступного предложения/);
    assert.equal(await button('Выставить счёт за SaaS Pro').count(), 0);
    assert.equal(await button('Выставить счёт за Pro на год').count(), 0);
    await intact(hosting.getByRole('table', { name: 'Счета за SaaS' }).getByRole('columnheader', { name: 'План', exact: true }));
    await intact(hosting.getByRole('table', { name: 'Счета за SaaS' }).locator('tbody .hosting-amount'));
    await capture('hosting-pending-' + width);
  }
  subscriptionHistory.shift();
  proAnnual = annual;
  proMonthly = null;
  await open('/shops/a#hosting');
  await show('Новые пакеты сейчас недоступны.');
  assert.equal(await firstPack.count(), 0);
  await packList.getByRole('listitem').filter({ hasText: /AI-FIXTURE-PAID.*Оплачен/ }).waitFor();
  assert.equal(await button('Выставить счёт за SaaS Pro').count(), 0);
  assert.equal(await button('Выставить счёт за Pro на год').count(), 1);
  assert.doesNotMatch(await hosting.innerText(), /Экономия/);
  assert.match(await budget.innerText(), /Осталось в пакетах\s+500\s000/);
  await capture('hosting-packs-disabled-390');

  remaining = includedRemaining;
  await open('/shops/a#hosting');
  assert.match(await budget.innerText(), /10\s000 токенов[\s\S]*≈ 8[\s\S]*Осталось в пакетах\s+500\s000/);
  assert.match(await budget.innerText(), /не входят в доступный остаток.*сверке резервов по прежнему лимиту/);
  await capture('hosting-pack-restricted-390');

  proMonthly = monthly;
  proAnnual = null;
  packRemaining = '0';
  for (const [amount, expected] of [['0', '0'], ['2999', '0'], ['3000', '≈ 1'], ['3999', '≈ 1'], ['4000', '≈ 2']]) {
    remaining = amount;
    includedRemaining = amount;
    await open('/shops/a#hosting');
    assert.equal(await budget.getByText('Оценка числа обращений', { exact: true }).locator('xpath=following-sibling::dd').innerText(), expected);
    assert.equal(await button('Выставить счёт за SaaS Pro').count(), 1);
    assert.equal(await button('Выставить счёт за Pro на год').count(), 0);
    assert.equal(await page.locator('#catalog button').filter({ hasText: 'Сохранить товар' }).count(), 1);
    if (amount === '2999') await show('Остатка не хватает для нового обращения.');
  }

  currentOffers = [{ code: 'alternative', tokens: '432100', amount_kopecks: '12001' }];
  await open('/shops/a#hosting');
  assert.match(await packs.innerText(), /432\s100 токенов[\s\S]*120,01\s*₽/);
  assert.equal(await firstPack.count(), 0);
  currentOffers = [];
  await button(/^Выставить счёт на 432\s100 токенов$/).click();
  await show('Предложение изменилось или этот запрос уже использован для другого счёта. Обновите страницу.');
  assert.equal(recorded.size, 2);

  old = true;
  await open('/shops/a#hosting');
  assert.match(await budget.innerText(), /Месячный лимит UTC[\s\S]*50\s000/);
  assert.equal(await budget.getByText('Оценка числа обращений', { exact: true }).locator('xpath=following-sibling::dd').innerText(), '≈ 2');
  assert.equal(await packs.count(), 0);
  assert.equal(await button('Выставить счёт за SaaS Pro').count(), 1);
  old = false;
  hostingStatus = 503;
  await open('/shops/a#hosting');
  await hosting.getByRole('alert').getByText('Сервис временно недоступен.').waitFor();
  assert.equal(await budget.count(), 0);
  if (await page.locator('.shop-menu-toggle').isVisible()) await page.locator('.shop-menu-toggle').click();
  await page.locator('.shop-navigation a[href="#catalog"]').click();
  await page.getByText('Добавить товар или обновить по внешнему ID', { exact: true }).click();
  assert.ok(await page.getByRole('button', { name: 'Сохранить товар', exact: true }).isEnabled());
  hostingStatus = 200;
  currentOffers = offers;
  await signIn('viewer-a');
  await open('/shops/a#hosting');
  assert.equal(await hosting.count(), 1);
  assert.equal(await button('Выставить счёт за SaaS Pro').count(), 0);
  assert.equal(await firstPack.count(), 0);
  await signIn('staff-a');
  await open('/shops/a#hosting');
  assert.equal(await hosting.count(), 0);
  await open('/shops/b#hosting');
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  await signIn('owner-b');
  await open('/shops/b#hosting');
  assert.doesNotMatch(await hosting.innerText(), /AI-FIXTURE-PAID|PRO-FIXTURE-A|AI-NEW-/);
  assert.doesNotMatch(await hosting.innerText(), /26\s900\s*₽|2\s690\s*₽/);
  await signIn('owner-a');
  proAnnual = annual;
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open('/shops/a?lang=en#hosting');
    assert.equal(await hosting.getAttribute('lang'), 'en');
    await hosting.getByRole('heading', { name: 'SaaS plan', exact: true }).waitFor();
    await hosting.getByRole('region', { name: 'Assistant tokens' }).getByText('Estimated requests', { exact: true }).waitFor();
    await hosting.getByRole('region', { name: 'Compare plans' }).getByText(/Generating illustrations from text is unavailable even with AI packs/).waitFor();
    await hosting.getByRole('region', { name: 'AI token packs', exact: true }).getByRole('heading', { name: '500,000 tokens' }).waitFor();
    assert.match(await hosting.innerText(), /2,690\s+RUB[\s\S]*26,900\s+RUB/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('hosting-en-' + width);
  }
  await button('Issue an annual Pro invoice').click();
  await show('The SaaS invoice has been issued.');
  assert.deepEqual(calls.filter(call => call.route === '/hosting/invoices').at(-1).body, annual);
  await button('Issue an invoice for 500,000 tokens').click();
  await show('Invoice AI-NEW-3 has been issued and is awaiting payment.');
  assert.deepEqual(pageErrors, []);
  console.log('Chromium: tariff comparison, exact offers and estimates, boundaries, independent subscriptions, pack retries, history, old Core and tenant boundaries passed');
});
