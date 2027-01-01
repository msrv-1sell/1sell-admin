import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parseRegistry } from '../src/app/integrations/registry.ts';
import { withLocalBrowser } from './local-browser.mjs';

const SENTINEL = 'SYNTHETIC_NEVER_RETURN_';
const version = ordinal => `ff055ddb-2d38-47cc-a932-${String(ordinal).padStart(12, '0')}`;
const initial = provider => ({ provider, source: 'none', status: 'disabled', version: null, can_manage: true, settings: null });
const profiles = Object.fromEntries(['a', 'b'].map(tenant => [tenant, { yookassa: initial('yookassa'), cdek: initial('cdek') }]));
const mutations = [];
let revision = 0;
let oldCore = false;
let checkStatus = 'format_only';
let revoke = false;
const book = { 'owner-a': ['a', ['integrations.manage', 'catalog.read']], 'owner-b': ['b', ['integrations.manage']],
  'manager-a': ['a', ['integrations.manage']], 'staff-a': ['a', ['orders.read']] };
const stub = createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const url = new URL(req.url, 'http://127.0.0.1');
  const shop = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  if (!shop) return send(404, {});
  const [, tenant, route] = shop;
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return send(401, {});
  const actor = book[token];
  if (actor?.[0] !== tenant) return send(403, {});
  const permissions = revoke && token === 'owner-a' ? ['catalog.read'] : actor[1];
  if (route === '/access') {
    if (!permissions.includes(url.searchParams.get('operation'))) return send(403, {});
    return send(200, { tenant_id: tenant, name: 'Синтетический магазин ' + tenant,
      role: token.startsWith('owner') ? 'owner' : 'staff', operations: permissions });
  }
  if (route === '/catalog' || route === '/catalog/detail') {
    if (!permissions.includes('catalog.read')) return send(403, {});
    if (route === '/catalog') {
      assert.equal(url.searchParams.get('q'), 'SKU-017');
      return send(200, [{ external_id: 'pack-product', title: 'Синтетическая сумка' }]);
    }
    assert.equal(url.searchParams.get('external_id'), 'pack-product');
    return send(200, { variants: [{ id: 'offer-017', sku: 'SKU-017' }], next_offset: null });
  }
  if (!permissions.includes('integrations.manage')) return send(403, {});
  if (route === '/checkout-providers') return send(200, { providers: Object.values(profiles[tenant]).map(item => ({
    id: item.provider, status: item.status,
  })) });
  const path = /^\/checkout-providers\/(yookassa|cdek)(?:\/(check|disable))?$/.exec(route);
  if (!path || oldCore) return send(404, {});
  const [, provider, action] = path;
  const stored = profiles[tenant][provider];
  if (req.method === 'GET') return send(200, { ...stored, credentials: { secret_key: SENTINEL + 'FROM_CORE' } });
  const buffers = [];
  for await (const chunk of req) buffers.push(chunk);
  const raw = Buffer.concat(buffers).toString();
  const body = raw ? JSON.parse(raw) : null;
  mutations.push({ method: req.method, provider, action, body, tenant });
  if (body && body.expected_version !== stored.version) return send(409, { message: SENTINEL + 'CONFLICT' });
  if (action === 'check') return send(200, { ...stored, check: { status: checkStatus, raw: SENTINEL + 'DIAG' } });
  if (action === 'disable') {
    profiles[tenant][provider] = { ...stored, status: 'disabled', version: version(++revision) };
    return send(200, profiles[tenant][provider]);
  }
  assert.equal(req.method, 'PUT');
  if (Object.values(body.credentials).some(key => key.endsWith('REJECT'))) {
    return send(422, { error: { code: 'checkout_provider_invalid_input', message: SENTINEL + 'ERR',
      details: { errors: [{ loc: ['body', 'credentials', 'secret_key'], type: 'string_too_short' }] } } });
  }
  if (Object.values(body.credentials).some(key => key.endsWith('ECHO'))) {
    return send(422, { detail: [{ loc: ['body', 'credentials', 'secret_key'], type: 'string_too_short',
      input: SENTINEL + 'ECHO', ctx: { error: SENTINEL + 'CONTEXT' } }] });
  }
  profiles[tenant][provider] = { ...stored, source: 'seller', status: 'test', version: version(++revision), settings: body.settings };
  return send(200, { ...profiles[tenant][provider], credentials: body.credentials });
});

await withLocalBrowser(stub, async ({ page, open, signIn, appDirectory }) => {
  const registry = parseRegistry(await readFile(join(appDirectory, 'src/app/integrations/registry.json')));
  assert.equal(registry.status, 'ready');
  const noSecrets = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    const request = response.request();
    assert.doesNotMatch(request.url(), new RegExp(SENTINEL));
    const checkedSeparately = response.status() === 422 &&
      new URL(request.url()).pathname === '/shops/a/integrations/providers/yookassa/profile';
    if (!checkedSeparately && ['document', 'fetch', 'xhr'].includes(request.resourceType()) &&
        response.status() >= 200 && response.status() < 500) {
      noSecrets.push(response.text().then(text => !text.includes(SENTINEL), () => true));
    }
  });
  const profile = (provider, locale = 'ru', tenant = 'a') => `/shops/${tenant}/integrations/providers/${provider}?lang=${locale}`;
  const api = (provider, tenant = 'a') => `/shops/${tenant}/integrations/providers/${provider}/profile`;
  const button = name => page.getByRole('button', { name, exact: true });
  const input = name => page.getByLabel(name, { exact: true });
  const choice = name => page.getByRole('combobox', { name, exact: true });
  const alert = text => page.getByRole('alert').filter({ hasText: text });
  const status = text => page.getByRole('status').filter({ hasText: text });
  const snapshot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '.png'), fullPage: true,
      caret: 'initial', style: 'nextjs-portal { display: none; }' });
  };
  const visibleFocus = async field => {
    await field.focus();
    assert.ok(await field.evaluate(element => document.activeElement === element &&
      getComputedStyle(element).outlineStyle === 'solid' && parseFloat(getComputedStyle(element).outlineWidth) >= 2));
  };
  const send = (provider, tenant, origin, data) => page.request.post(new URL(api(provider, tenant), page.url()).href, { data,
    headers: { origin, 'X-Requested-With': 'seller-cabinet' } });
  const verifyNoKeyPersistence = () => page.evaluate(marker => ![document.documentElement.outerHTML, location.href,
    JSON.stringify(history.state), JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
    .some(source => source?.includes(marker)), SENTINEL);

  await signIn('owner-a');
  await page.setViewportSize({ width: 390, height: 844 });
  await open('/shops/a/integrations');
  assert.equal(await page.getByRole('article').count(), registry.connectors.length);
  assert.equal(await page.getByRole('link', { name: 'Настроить профиль', exact: true }).count(), 2);
  assert.match(await page.getByRole('article', { name: '1С', exact: true }).innerText(), /HTTPS.*write/);
  await snapshot('catalog-ru-390');
  await page.getByRole('article', { name: 'ЮKassa', exact: true }).getByRole('link', { name: 'Настроить профиль' }).click();
  await page.waitForURL(/\/providers\/yookassa/, { waitUntil: 'networkidle' });
  await input('ID магазина ЮKassa').fill('123');
  await input('Передавать данные для чека').check();
  await choice('Код ставки НДС товара').selectOption('1');
  await choice('Код ставки НДС доставки').selectOption('2');
  await input('Секретный ключ').fill(SENTINEL + 'FIRST');
  assert.equal(await input('Секретный ключ').getAttribute('name'), null);
  await button('Проверить введённые данные').click();
  await status('Формат проверен.').waitFor();
  assert.equal(await input('Секретный ключ').inputValue(), '');
  assert.equal(profiles.a.yookassa.settings, null);
  assert.deepEqual(mutations.at(-1), { method: 'POST', provider: 'yookassa', action: 'check', tenant: 'a',
    body: { expected_version: null, settings: { shop_id: '123', receipt: { mode: 'with_payment', vat_code: 1,
      payment_subject: 'commodity', payment_mode: 'full_payment', delivery_vat_code: 2 } }, credentials: { secret_key: SENTINEL + 'FIRST' } } });
  for (const rejected of ['REJECT', 'ECHO']) {
    await input('Секретный ключ').fill(SENTINEL + rejected);
    const failure = page.waitForResponse(response => response.status() === 422 &&
      new URL(response.url()).pathname === api('yookassa') && response.request().method() === 'POST');
    await button('Сохранить тестовый профиль').click();
    const response = await failure;
    assert.equal(response.headers()['cache-control'], 'private, no-store');
    await alert('Проверьте настройки').waitFor();
    assert.equal(await input('Секретный ключ').inputValue(), '');
    assert.equal(profiles.a.yookassa.settings, null);
    assert.ok(await verifyNoKeyPersistence());
    const direct = await send('yookassa', 'a', new URL(page.url()).origin, { operation: 'save', ...mutations.at(-1).body });
    assert.equal(direct.status(), 422);
    assert.deepEqual(await direct.json(), { error: 422 });
  }
  await input('Секретный ключ').fill(SENTINEL + 'SAVE');
  await button('Сохранить тестовый профиль').click();
  await status('Тестовый профиль сохранён.').waitFor();
  assert.equal(await input('ID магазина ЮKassa').inputValue(), '123');
  checkStatus = 'verified';
  await button('Проверить сохранённый профиль').click();
  await status('Провайдер подтвердил тестовое подключение.').waitFor();
  assert.equal(mutations.at(-1).body, null);
  profiles.a.yookassa.version = version(99);
  const writes = mutations.length;
  await input('Секретный ключ').fill(SENTINEL + 'STALE');
  await button('Сохранить настройки и ключи').click();
  await alert('Профиль изменился').waitFor();
  assert.equal(mutations.length, writes);
  assert.equal(await input('Секретный ключ').inputValue(), '');
  await button('Загрузить текущие настройки').click();
  await input('Секретный ключ').fill(SENTINEL + 'ROTATE');
  await button('Сохранить настройки и ключи').click();
  await status('Тестовый профиль сохранён.').waitFor();
  assert.deepEqual(mutations.at(-1).body.credentials, { secret_key: SENTINEL + 'ROTATE' });
  assert.equal(mutations.at(-1).body.expected_version, version(99));
  assert.ok(await verifyNoKeyPersistence());

  await page.setViewportSize({ width: 1200, height: 900 });
  await open(profile('yookassa', 'en'));
  assert.equal(await input('YooKassa shop ID').inputValue(), '123');
  assert.equal(await page.getByText('Managed by the seller.', { exact: true }).count(), 1);
  const colors = async control => control.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.color, style.backgroundColor, style.borderColor];
  });
  const save = button('Save settings and credentials');
  assert.notDeepEqual(await colors(save), await colors(button('Check saved profile')));
  assert.notDeepEqual(await colors(button('Disable profile')), await colors(button('Check saved profile')));
  await visibleFocus(input('YooKassa shop ID'));
  await snapshot('yookassa-en-1200');
  await button('Disable profile').click();
  await button('Cancel').click();
  assert.equal(profiles.a.yookassa.status, 'test');
  await button('Disable profile').click();
  await button('Confirm disabling').click();
  await status('Test profile disabled.').waitFor();
  assert.deepEqual(Object.keys(mutations.at(-1).body), ['expected_version']);
  assert.equal(profiles.a.yookassa.status, 'disabled');

  await page.setViewportSize({ width: 390, height: 844 });
  await open(profile('cdek'));
  assert.equal(await page.getByText('Профиль ещё не создан.', { exact: true }).count(), 1);
  await input('Код города отправления СДЭК').fill('270');
  const tariffs = await choice('Тариф СДЭК').locator('option').allTextContents();
  assert.deepEqual(tariffs, ['136 · Склад → ПВЗ', '138 · Дверь → ПВЗ']);
  await choice('Тариф СДЭК').selectOption('136');
  await input('Код города СДЭК').fill('44');
  await input('Название города').fill('Москва');
  await button('Добавить город').click();
  await input('Код города СДЭК').last().fill('137');
  await input('Название города').last().fill('Санкт-Петербург');
  await input('Поиск по SKU или названию товара').fill('SKU-017');
  await button('Найти товар').click();
  await button('Синтетическая сумка').click();
  await button('SKU-017 · Добавить упаковку').click();
  await input('Вес, г').fill('500');
  await input('Длина, см').fill('20');
  await input('Ширина, см').fill('15');
  await input('Высота, см').fill('10');
  await visibleFocus(input('Высота, см'));
  await snapshot('cdek-ru-390');
  await input('Учётный ID СДЭК').fill(SENTINEL + 'CDEK_ID');
  await input('Секретный ключ СДЭК').fill(SENTINEL + 'CDEK_KEY');
  await button('Сохранить тестовый профиль').click();
  await status('Тестовый профиль сохранён.').waitFor();
  assert.deepEqual(mutations.at(-1).body.settings, { origin_city_code: 270, tariff_code: 136,
    cities: [{ code: 44, name: 'Москва' }, { code: 137, name: 'Санкт-Петербург' }],
    packages: { 'offer-017': { weight: 500, length: 20, width: 15, height: 10 } } });
  checkStatus = 'unavailable';
  await button('Проверить сохранённый профиль').click();
  await alert('Проверка у провайдера временно недоступна.').waitFor();
  assert.equal(profiles.a.cdek.status, 'test');
  assert.equal(await input('Секретный ключ СДЭК').inputValue(), '');
  assert.ok(await verifyNoKeyPersistence());
  const origin = new URL(page.url()).origin;
  const before = mutations.length;
  assert.equal((await send('cdek', 'a', 'https://other.invalid', {})).status(), 403);
  assert.equal((await send('cdek', 'b', origin, {})).status(), 403);
  assert.equal(mutations.length, before);

  revoke = true;
  await button('Проверить сохранённый профиль').click();
  await alert('Доступ запрещён.').waitFor();
  assert.equal(await input('Название города').count(), 0);
  assert.equal(mutations.length, before);
  revoke = false;
  await signIn('staff-a');
  await open(profile('cdek'));
  await alert('Доступ запрещён.').waitFor();
  assert.equal(await button('Сохранить тестовый профиль').count(), 0);
  await signIn('manager-a');
  await open(profile('cdek'));
  assert.equal(await input('Поиск по SKU или названию товара').count(), 0);
  assert.equal(await button('Сохранить настройки и ключи').count(), 1);
  await signIn('owner-b');
  await open(profile('cdek', 'en', 'b'));
  assert.equal(await input('CDEK origin city code').inputValue(), '');
  await open(profile('cdek', 'en', 'a'));
  await alert('Access denied.').waitFor();
  await signIn('owner-a');
  oldCore = true;
  await open('/shops/a/integrations?lang=en');
  assert.equal(await page.getByRole('article').count(), registry.connectors.length);
  assert.equal(await page.getByRole('link', { name: 'Configure profile' }).count(), 0);
  await open(profile('cdek', 'en'));
  await alert('This Core version does not support profile management.').waitFor();
  assert.ok((await Promise.all(noSecrets)).every(Boolean));
  assert.deepEqual(errors, []);
  console.log('Chromium: catalog cards, RU/EN profiles, SKU lookup, credentials, check levels, rotation, version conflict, disable, 390/1200, two shops, revocation and Core 0.1.39 passed');
});
