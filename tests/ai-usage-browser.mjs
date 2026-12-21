import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { withLocalBrowser } from './local-browser.mjs';

const priced = { tokens: '123', cost_microrubles: '17500', gitsell_credits: '7', unpriced_events: '0' };
const mixed = { ...priced, tokens: '140', unpriced_events: '1' };
const calls = [];
let usage;
let hostingStatus = 200;

const stub = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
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
  calls.push({ tenant, path, token, method: req.method });
  if (!owner && !staff) return send(403, {});
  if (path === '/access') {
    return send(200, { tenant_id: tenant, name: `Магазин ${tenant}`, role: owner ? 'owner' : 'staff',
      operations: owner ? ['billing.manage'] : [] });
  }
  if (path === '/assistant') return send(200, { enabled: [], available: [], can_manage: false, can_ask: false });
  if (path === '/assistant/mcp-grants') return send(200, []);
  if (path !== '/hosting' || req.method !== 'GET') return send(404, {});
  if (!owner) return send(403, {});
  if (hostingStatus !== 200) return send(hostingStatus, {});
  const invoice = { amount_kopecks: '150000', period_start: '2026-12-01T00:00:00Z', period_end: '2027-01-01T00:00:00Z' };
  return send(200, { plan: 'pro', orders_count: 70, agent_orders_count: 2, orders_limit: 1000, sku_count: 25,
    sku_limit: 500, period_end: invoice.period_end,
    ai_usage: tenant === 'a' ? usage : { tokens: '9', cost_microrubles: '1000001', gitsell_credits: '1', unpriced_events: '0' },
    assistant_budget: { limit: '10000', used: '140', reserved: '10', remaining: '9850' },
    pro_quote: invoice, invoices: [{ ...invoice, external_number: 'SaaS-test-1', plan: 'pro', period_status: 'active' }] });
});

await withLocalBrowser(stub, async ({ page, open: visit, signIn }) => {
  const open = path => visit(path, { waitUntil: 'load' });
  const hosting = page.locator('#hosting');
  const panel = hosting.getByRole('region', { name: 'Использование ИИ за месяц (UTC)' });
  const fields = async () => Object.fromEntries(await panel.locator('dl').evaluate(list =>
    [...list.querySelectorAll('dt')].map(term => [term.textContent, term.nextElementSibling.textContent.replace(/\s/g, ' ')])));
  const pricedFields = {
    'Учтено ИИ-токенов за месяц': '123', 'Учтено кредитов GitSell': '7', 'Расчётная стоимость использования': '0,0175 ₽',
  };
  const mixedFields = {
    ...pricedFields, 'Учтено ИИ-токенов за месяц': '140', 'Расчётная стоимость использования': 'Полная оценка недоступна',
    'Известная часть стоимости': '0,0175 ₽', 'События без оценки стоимости': '1',
  };
  const cases = [
    [{ tokens: '1234', cost_microrubles: '1500000' }, { 'Учтено ИИ-токенов за месяц': '1 234', 'Расходы на ИИ за месяц': '1,5 ₽' }],
    [priced, pricedFields],
    [{ ...priced, cost_microrubles: '0', unpriced_events: '1' }, {
      ...pricedFields, 'Расчётная стоимость использования': 'Полная оценка недоступна', 'События без оценки стоимости': '1',
    }],
    [{ ...priced, cost_microrubles: '0', gitsell_credits: '0' }, {
      ...pricedFields, 'Учтено кредитов GitSell': '0', 'Расчётная стоимость использования': '0 ₽',
    }],
    [mixed, mixedFields],
  ];

  await signIn('owner-a');
  for (const [width, height, screenshot] of [[1200, 900, process.argv[2]], [390, 844, process.argv[3]]]) {
    await page.setViewportSize({ width, height });
    for (const [fixture, expected] of cases) {
      usage = fixture;
      await open('/shops/a#hosting');
      assert.deepEqual(await fields(), expected);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.match(await hosting.getByRole('table', { name: 'Счета за SaaS' }).innerText(), /1\s500,00\s₽/);
    assert.equal(await panel.getByRole('button', { name: 'Выставить счёт за SaaS Pro' }).count(), 0);
    assert.equal(await hosting.getByRole('button', { name: 'Выставить счёт за SaaS Pro' }).count(), 1);
    assert.match(await hosting.getByRole('region', { name: 'Токены встроенного помощника' }).innerText(), /Месячный лимит UTC/);
    if (screenshot) await hosting.screenshot({ path: screenshot, style: 'nextjs-portal { display: none; }' });
  }

  usage = undefined;
  await open('/shops/a#hosting');
  assert.equal(await panel.count(), 0);
  assert.equal(await hosting.getByRole('heading', { name: 'Тариф SaaS' }).count(), 1);

  hostingStatus = 503;
  await open('/shops/a#hosting');
  assert.match(await hosting.getByRole('alert').innerText(), /Сервис временно недоступен/);
  assert.equal(await panel.count(), 0);
  hostingStatus = 200;
  await signIn('owner-b');
  await open('/shops/b#hosting');
  assert.deepEqual(await fields(), {
    'Учтено ИИ-токенов за месяц': '9', 'Учтено кредитов GitSell': '1', 'Расчётная стоимость использования': '1,000001 ₽',
  });
  await open('/shops/b?lang=en#hosting');
  const english = hosting.getByRole('region', { name: 'Monthly AI usage (UTC)' });
  assert.deepEqual(await english.locator('dl').evaluate(list => Object.fromEntries([...list.querySelectorAll('dt')]
    .map(term => [term.textContent, term.nextElementSibling.textContent]))), {
    'AI tokens recorded this month': '9', 'GitSell credits recorded': '1', 'Estimated usage cost': '1.000001 RUB',
  });

  await signIn('staff-a');
  const beforeDenied = calls.length;
  await open('/shops/a#hosting');
  assert.equal(await hosting.count(), 0);
  assert.ok(calls.slice(beforeDenied).every(call => call.path !== '/hosting'));
  assert.ok(calls.filter(call => call.path === '/hosting').every(call => call.method === 'GET'));
  console.log('Chromium: legacy, complete and partial estimates, two viewports, SaaS billing, shop isolation and staff denial passed');
});
