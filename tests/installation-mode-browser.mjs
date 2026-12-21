import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { withLocalBrowser } from './local-browser.mjs';

const seller = '/api/v1/seller';
const base = seller + '/shops/default';
const shop = { tenant_id: 'default', name: 'Пробный магазин', role: 'owner',
  operations: ['billing.manage', 'catalog.read', 'catalog.write', 'integrations.manage', 'orders.read'] };
const product = { external_id: 'first', title: 'Первый товар', offer: { sku: 'SKU-1', price: '125.50', stock: 3 } };
const calls = [];
let items;

function core() {
  return createServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    calls.push(`${req.method} ${path}`);
    function send(data, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (path === '/api/v1/meta/auth-config') return send({ auth_mode: 'password' });
    if (path === '/api/v1/auth/login') return send({ access_token: 'fixture-owner', expires_in: 300 });
    if (path === seller + '/onboarding') return send({ domain: 'shops.example.invalid' });
    if (req.headers.authorization !== 'Bearer fixture-owner') return send({}, 403);
    if (path === seller + '/shops') return send([shop]);
    if (path === base + '/access') return send(shop);
    if (path === base + '/catalog') {
      if (req.method === 'PUT') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (JSON.stringify(body) !== JSON.stringify(product)) return send({}, 422);
        items = [{ ...body, id: 'item-1', min_price: body.offer.price }];
        return send(items[0]);
      }
      return send(items);
    }
    if (path === base + '/assistant') return send({ enabled: ['orders'], available: ['orders'], can_manage: true, can_ask: false });
    if ([base + '/assistant/mcp-grants', base + '/catalog/categories', base + '/orders'].includes(path)) return send([]);
    if (path === base + '/synchronizations') return send({ records: [], one_c_configured: false });
    if (path === base + '/hosting') return send({}, 503);
    return send({}, 404);
  });
}

process.env.SAAS_LEGAL_MODE = 'pilot';
for (const mode of ['on-prem', 'saas']) {
  process.env.INTEGRATION_ACCESS_MODE = mode;
  calls.length = 0;
  items = [];
  await withLocalBrowser(core(), async ({ page, open }) => {
    await open('/');
    const login = page.locator('form').filter({ has: page.locator('input[name="credential"][type="password"]') });
    await login.locator('input[name="email"]').fill('owner@example.invalid');
    await login.locator('input[name="credential"]').fill('fixture-password');
    await login.getByRole('button', { name: 'Войти по паролю' }).click();
    await page.waitForURL('**/shops/default');
    await page.getByRole('heading', { name: shop.name }).waitFor();
    await page.getByRole('link', { name: 'Журнал расхождений платежей и возвратов' }).waitFor();
    await page.getByRole('link', { name: 'Интеграции' }).waitFor();
    await page.getByRole('link', { name: 'Помощник продавца', exact: true }).click();
    const localAssistant = page.locator('#seller-assistant');
    await localAssistant.getByText('Доступ ИИ', { exact: true }).waitFor();
    if (mode === 'on-prem') {
      assert.equal(await page.locator('#hosting').count(), 0);
      assert.equal(await page.getByRole('link', { name: 'Тариф SaaS' }).count(), 0);
      assert.doesNotMatch(await localAssistant.textContent(), /seller\.1sell\.ru|Подключение MCP|Токены MCP/);
      await page.locator('a[href="#catalog"]').filter({ hasText: /^Каталог$/ }).click();
      const catalog = page.locator('#catalog');
      await catalog.getByText('На этой странице нет товаров.').waitFor();
      await catalog.getByText('Добавить товар или обновить по внешнему ID').click();
      await catalog.getByLabel('Внешний ID', { exact: true }).fill(product.external_id);
      await catalog.getByLabel('Название', { exact: true }).fill(product.title);
      await catalog.getByLabel('SKU', { exact: true }).fill(product.offer.sku);
      await catalog.getByLabel('Цена в рублях').fill(product.offer.price);
      await catalog.getByLabel('Остаток, шт.').fill(String(product.offer.stock));
      await catalog.getByRole('button', { name: 'Сохранить товар' }).click();
      await catalog.getByRole('rowheader', { name: product.title }).waitFor();
      assert.equal(calls.filter(call => call === 'PUT ' + base + '/catalog').length, 1);
    } else {
      await page.getByRole('link', { name: 'Тариф SaaS' }).click();
      await page.locator('#hosting').getByRole('alert').getByText('Сервис временно недоступен.').waitFor();
      await page.getByRole('link', { name: 'Помощник продавца', exact: true }).click();
      await localAssistant.getByText('Подключение MCP', { exact: true }).click();
      await localAssistant.getByText('https://seller.1sell.ru/mcp', { exact: true }).waitFor();
      await localAssistant.getByRole('button', { name: 'Выдать токен MCP' }).waitFor();
    }
    await open('/');
    await page.getByRole('heading', { name: 'Ваши магазины' }).waitFor();
    assert.equal(await page.getByText('Один магазин на тарифе Free на учётную запись.').count(), Number(mode === 'saas'));
    for (const path of [seller + '/onboarding', base + '/hosting', base + '/assistant/mcp-grants']) {
      assert.equal(calls.includes('GET ' + path), mode === 'saas');
    }
    console.log(`Chromium: ${mode} authentication, operator features and shop management passed`);
  });
}
