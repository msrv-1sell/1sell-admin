import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const profile = process.argv[2] ?? 'saas';
const visualDir = process.argv[3];
assert.ok(['saas', 'off', 'on-prem', 'connectors'].includes(profile));
process.env.INTEGRATION_ACCESS_MODE = profile === 'on-prem' ? 'on-prem' : 'saas';
process.env.SAAS_EXTENSION_ENROLLMENT_ENABLED = profile === 'off' ? '0' : '1';
process.env.SAAS_EXTENSION_STUDIO_TEST_ENABLED = profile === 'connectors' ? '0' : '1';

const studioProduct = 'storefront.studio-pro';
const ozonProduct = 'connector.ozon';
const studio = { id: 'studio-pro', version: '1.0.0', publisher: '1sell', name: { en: 'Studio Pro', ru: 'Студия Про' },
  description: { en: 'Synthetic', ru: 'Синтетическая витрина' }, countries: [], languages: ['ru', 'en'], license: 'commercial',
  kind: 'template', distribution: 'commercial', compatibility: 'appearance-v1',
  preset: { theme: 'soft', accent: '#a0432f', layout: 'editorial' } };
const calls = [];
const assignments = [];
let coreEnabled = true;
let failValidation = false;
let studioRuntimeReady = false;
let purchaseDeadline = 'verified';
let ownerRevision = 1;
const iso = time => new Date(time).toISOString().slice(0, -1) + '000Z';
const privateSentinel = 'SYNTHETIC-CORRELATION-DO-NOT-SHOW';

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture.invalid');
  const json = (status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const match = /^(\/internal\/v1|\/api\/v1)\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  if (!match) return json(404);
  const [, prefix, tenant, route] = match;
  const session = req.headers.authorization?.replace(/^Bearer /, '');
  const isOwner = session?.startsWith('owner');
  const ownerId = session === 'owner-b' ? 'b' : 'a';
  const staff = session === 'staff';
  const hasShop = isOwner || (staff && tenant === 'a');
  if (!hasShop) return json(403);
  const permissions = ['integrations.manage', 'appearance.read', ...(session === 'owner-reader' ? [] : ['appearance.write'])];
  if (route === '/access') {
    const operation = url.searchParams.get('operation');
    if (operation && !permissions.includes(operation)) return json(403);
    return json(200, { tenant_id: tenant, name: 'Тестовый магазин ' + tenant, role: staff ? 'staff' : 'owner', operations: permissions,
      extension_compatibility: { core: '0.1.45', connector_api: '1', appearance: 'appearance-v1' } });
  }
  if (route === '/appearance') return json(200, { draft: null, draft_version: null, published: null, published_version: null, history: [] });
  if (route === '/appearance/storefronts') return json(200, { schema_version: 1, items: [{ ...studio, selectable: studioRuntimeReady }] });
  if (prefix !== '/internal/v1' || !route.startsWith('/extension-enrollments/') || req.method !== 'POST') return json(404);

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const operation = route.split('/').at(-1);
  calls.push({ tenant, session, operation, body });
  if (!coreEnabled) return json(404, { error: { code: 'extension_enrollment_disabled', details: privateSentinel } });
  if (!isOwner) return json(403);
  if (operation === 'start') {
    if (failValidation) return json(503);
    const attempt = { tenant, session, ownerId, ownerRevision, productId: body.product_id, assignment_id: crypto.randomUUID(),
      expires_at: iso(Date.now() + 15 * 60_000), code: '1sell-saas-v1:' + (assignments.length + 1).toString(16).padStart(64, '0'),
      purchaseExpires: iso(Date.now() + 30 * 24 * 60 * 60_000), status: 'pending', bought: false, bound: false };
    assignments.push(attempt);
    return json(201, { assignment_id: attempt.assignment_id, expires_at: attempt.expires_at, code: attempt.code, verifier: privateSentinel });
  }
  const shopAssignments = assignments.filter(value => value.tenant === tenant && value.ownerId === ownerId && value.ownerRevision === ownerRevision);
  const attempt = body.assignment_id ? shopAssignments.findLast(value => value.session === session &&
    value.assignment_id === body.assignment_id && value.productId === body.expected_product_id) :
    shopAssignments.findLast(value => value.productId === body.product_id && value.bound && value.status === 'confirmed') ??
    shopAssignments.findLast(value => value.productId === body.product_id && (value.bound || value.session === session));
  if (!attempt) return json(404);
  if (failValidation) return json(503);
  if (operation === 'confirm' && attempt.bought && attempt.status === 'pending') {
    attempt.status = 'confirmed';
    attempt.bound = true;
  }
  const expiresAt = attempt.status !== 'confirmed' || purchaseDeadline === 'legacy' ? attempt.expires_at :
    purchaseDeadline === 'missing' ? null : attempt.purchaseExpires;
  return json(200, { assignment_id: attempt.assignment_id, status: attempt.status, expires_at: expiresAt,
    issuance_ready: false, code: privateSentinel, purchase_ref: privateSentinel });
});

await withLocalBrowser(stub, async ({ page, open: visit, signIn }) => {
  const open = path => visit(path, { waitUntil: 'domcontentloaded' });
  const root = '/shops/a/integrations';
  const route = (product, locale = 'ru', tenant = 'a') => `/shops/${tenant}/integrations/connect/${product}?lang=${locale}`;
  const request = (product, tenant = 'a') => new URL(`/shops/${tenant}/integrations/connect/${product}/request`, page.url()).href;
  const post = (body, product = ozonProduct, tenant = 'a', trusted = true) => page.request.post(request(product, tenant), {
    data: body, headers: trusted ? { Origin: new URL(page.url()).origin, 'X-Requested-With': 'seller-cabinet' } : undefined,
  });
  const connect = locale => locale === 'ru' ? 'Подключить в 1sell' : 'Connect in 1sell';
  const codeField = page.locator('.extension-enrollment-code textarea');
  const button = name => page.getByRole('button', { name, exact: true });
  const status = text => page.getByRole('status').getByText(text, { exact: false });
  const capture = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (visualDir) await page.screenshot({ path: join(visualDir, name + '.png'), style: 'nextjs-portal { display: none; }' });
  };
  const errors = [];
  const crossOrigin = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).hostname === 'gitsell.ru') crossOrigin.push(request.url()); });
  await signIn('owner-a');
  await open(root + '?center=1');
  const studioCard = page.getByRole('article', { name: 'Студия Про', exact: true });
  if (profile === 'off' || profile === 'on-prem') {
    assert.equal(await page.getByRole('link', { name: connect('ru'), exact: true }).count(), 0);
    assert.equal((await open(route(ozonProduct))).status(), 404);
    assert.equal((await post({ operation: 'start' })).status(), 404);
    assert.equal(calls.length, 0);
    console.log(`Chromium ${profile}: enrollment routes and entry points closed`);
    return;
  }
  if (profile === 'connectors') {
    await page.getByRole('article', { name: 'Ozon', exact: true }).getByRole('link', { name: connect('ru') }).waitFor();
    assert.equal(await studioCard.getByRole('link', { name: connect('ru') }).count(), 0);
    assert.equal((await open(route(studioProduct))).status(), 404);
    assert.equal((await post({ operation: 'start' }, studioProduct)).status(), 404);
    assert.equal(calls.length, 0);
    console.log('Chromium: Studio Pro remains hidden without the synthetic flag');
    return;
  }

  await page.setViewportSize({ width: 390, height: 900 });
  const ozon = page.getByRole('article', { name: 'Ozon', exact: true });
  assert.equal(await page.getByRole('link', { name: connect('ru'), exact: true }).count(), 4);
  assert.equal(await studioCard.getByRole('link', { name: /покупка|GitSell/i }).count(), 0);
  const initialStatus = page.waitForResponse(response => response.url().endsWith('/connect/connector.ozon/request'));
  await ozon.getByRole('link', { name: connect('ru') }).click();
  await initialStatus;
  await button('Получить одноразовый код').waitFor();
  await page.getByText(/^Получите код для этого магазина/).waitFor();
  const beforeOrigin = calls.length;
  assert.equal((await post({ operation: 'start' }, ozonProduct, 'a', false)).status(), 403);
  assert.equal(calls.length, beforeOrigin);
  coreEnabled = false;
  await button('Получить одноразовый код').click();
  await page.locator('main').getByRole('alert').getByText('Привязка подписок сейчас выключена.').waitFor();
  assert.equal(await codeField.count(), 0);
  assert.equal(await button('Получить одноразовый код').count(), 0);
  await open(route(ozonProduct, 'en'));
  await page.locator('main').getByRole('alert').getByText('Subscription linking is currently disabled.').waitFor();
  assert.equal(await button('Get a one-time code').count(), 0);
  const disabled = await post({ operation: 'status' });
  assert.deepEqual(await disabled.json(), { error: 404, reason: 'disabled' });
  coreEnabled = true;
  await page.getByRole('link', { name: 'Back to extension center' }).click();
  const backToShop = page.locator('nav a[href="/shops/a?lang=en"]');
  await backToShop.click();
  await page.waitForURL('**/shops/a?lang=en');
  await page.getByRole('link', { name: 'My shops', exact: true }).waitFor();
  await open(route(ozonProduct));
  const produced = page.waitForResponse(item => item.url() === request(ozonProduct) && item.ok());
  await button('Получить одноразовый код').click();
  const response = await produced;
  const first = assignments.at(-1);
  assert.equal(response.headers()['cache-control'], 'private, no-store');
  assert.deepEqual(Object.keys(await response.json()).sort(), ['assignment_id', 'code', 'expires_at']);
  await codeField.waitFor();
  assert.equal(await codeField.inputValue(), first.code);
  assert.ok(await codeField.evaluate(field => field.scrollHeight <= field.clientHeight + 1));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await button('Скопировать код').click();
  await status('Код скопирован.').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), first.code);
  const subscriptions = page.getByRole('link', { name: 'Мои подписки на GitSell.ru' });
  assert.equal(await subscriptions.getAttribute('href'), 'https://gitsell.ru/account?tab=subscriptions');
  assert.equal(await subscriptions.getAttribute('rel'), 'noopener noreferrer');
  assert.doesNotMatch(page.url(), /1sell-saas-v1|assignment/);
  assert.ok(await page.evaluate(() => !JSON.stringify([localStorage, sessionStorage]).includes('1sell-saas-v1')));
  await capture('connector-code-390');

  const otherProduct = 'connector.wildberries';
  const otherStart = await post({ operation: 'start' }, otherProduct);
  assert.equal(otherStart.status(), 200);
  const otherAttempt = assignments.at(-1);
  otherAttempt.bought = true;
  for (const operation of ['status', 'confirm']) {
    assert.equal((await post({ operation, assignment_id: otherAttempt.assignment_id })).status(), 404);
    assert.deepEqual(calls.at(-1).body, { assignment_id: otherAttempt.assignment_id, expected_product_id: ozonProduct });
  }
  assert.equal(otherAttempt.status, 'pending');

  await button('Проверить подключение').click();
  await status('Ожидаем подтверждения подписки').waitFor();
  await open(route(ozonProduct, 'ru', 'b'));
  await button('Получить одноразовый код').waitFor();
  assert.equal(await codeField.count(), 0);
  assert.equal((await post({ operation: 'confirm', assignment_id: first.assignment_id }, ozonProduct, 'b')).status(), 404);
  await signIn('owner-new-session');
  await open(route(ozonProduct));
  assert.equal(await codeField.count(), 0);
  assert.equal((await post({ operation: 'status', assignment_id: first.assignment_id })).status(), 404);
  await signIn('owner-a');
  await open(route(ozonProduct));
  await status('Ожидаем подтверждения подписки').waitFor();
  assert.equal(await codeField.count(), 0);
  assert.deepEqual(calls.at(-1).body, { product_id: ozonProduct });
  first.bought = true;
  await button('Проверить подключение').click();
  await status('Привязка подписки подтверждена.').waitFor();
  await page.getByText('Обмен с площадкой настраивается и запускается отдельно.').waitFor();
  assert.equal(await page.getByText(/^Получите код для этого магазина/).count(), 0);
  assert.equal(await subscriptions.count(), 0);
  assert.equal(await button('Получить одноразовый код').count(), 0);
  assert.equal(await button('Проверить подключение').count(), 0);
  await button('Обновить статус').focus();
  assert.ok(await button('Обновить статус').evaluate(node => node === document.activeElement && node.classList.contains('shop-secondary')));
  await capture('connector-confirmed-390');
  assert.equal(await page.getByText('Подписка действует до', { exact: false }).locator('time').getAttribute('datetime'), first.purchaseExpires);
  const repeat = await post({ operation: 'confirm', assignment_id: first.assignment_id });
  assert.equal((await repeat.json()).status, 'confirmed');

  await page.clock.install({ time: new Date() });
  await page.clock.fastForward(930_000);
  await signIn('owner-new-session');
  await open(route(ozonProduct));
  await status('Привязка подписки подтверждена.').waitFor();
  assert.equal(await codeField.count(), 0);
  assert.equal(await page.locator('time').getAttribute('datetime'), first.purchaseExpires);
  assert.equal((await post({ operation: 'status', assignment_id: first.assignment_id })).status(), 404);
  assert.equal((await post({ operation: 'confirm', assignment_id: first.assignment_id })).status(), 404);
  failValidation = true;
  assert.equal((await post({ operation: 'start' })).status(), 503);
  failValidation = false;
  for (const deadline of ['missing', 'legacy', 'verified']) {
    purchaseDeadline = deadline;
    await button('Обновить статус').click();
    await status('Привязка подписки подтверждена.').waitFor();
    assert.deepEqual(calls.at(-1).body, { product_id: ozonProduct });
    assert.equal(await page.locator('time').count(), Number(deadline === 'verified'));
  }
  first.status = 'revoked';
  await button('Обновить статус').click();
  await status('Доступ к расширению отозван.').waitFor();
  assert.doesNotMatch(await page.content(), /SYNTHETIC-CORRELATION-DO-NOT-SHOW/);
  await signIn('owner-a');
  await page.clock.setSystemTime(new Date());

  await open('/shops/a/appearance?lang=en');
  const appearanceStudio = page.getByRole('article', { name: 'Studio Pro', exact: true });
  const entry = appearanceStudio.getByRole('link', { name: connect('en') });
  await entry.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await entry.click();
  await page.getByText('Studio Pro test connection using a synthetic subscription.').waitFor();
  assert.equal(await page.getByRole('link', { name: /purchase|buy/i }).count(), 0);
  await button('Get a one-time code').click();
  await codeField.waitFor();
  const studioAttempt = assignments.at(-1);
  assert.equal(studioAttempt.productId, studioProduct);
  failValidation = true;
  await button('Verify connection').click();
  await page.locator('main').getByRole('alert').getByText('Connection is currently unavailable.').waitFor();
  assert.equal(await codeField.count(), 0);
  failValidation = false;
  studioAttempt.bought = true;
  await button('Verify connection').click();
  await status('The subscription link is verified.').waitFor();
  await page.getByText('A separate check is required before the extension can run.').waitFor();
  assert.equal(await page.getByText(/^Get a code for this shop/).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'My subscriptions on GitSell.ru' }).count(), 0);
  assert.equal(await button('Verify connection').count(), 0);
  await button('Refresh status').waitFor();
  await capture('studio-confirmed-1440');
  await open('/shops/a/appearance?lang=en');
  await appearanceStudio.getByText('Preview only.', { exact: false }).waitFor();
  studioRuntimeReady = true;
  await open('/shops/a/appearance?lang=en');
  await appearanceStudio.getByText('Access confirmed for this shop', { exact: true }).waitFor();
  studioAttempt.status = 'revoked';
  studioRuntimeReady = false;
  await page.setViewportSize({ width: 390, height: 900 });
  await open(route(studioProduct));
  await status('Доступ к расширению отозван.').waitFor();

  await signIn('owner-reader');
  await open(root + '?center=1');
  assert.equal(await studioCard.getByRole('link', { name: connect('ru') }).count(), 0);
  const beforePermissions = calls.length;
  assert.equal((await post({ operation: 'start' }, studioProduct)).status(), 403);
  await signIn('staff');
  await open(root + '?center=1');
  assert.equal(await page.getByRole('link', { name: connect('ru'), exact: true }).count(), 0);
  await open(route(studioProduct));
  await page.locator('main').getByRole('alert').getByText('Для подключения нужны права владельца этого магазина.').waitFor();
  assert.equal((await post({ operation: 'start' }, studioProduct)).status(), 403);
  assert.equal(calls.length, beforePermissions);

  await signIn('owner-a');
  await open(route(studioProduct, 'en'));
  await status('Access to the extension has been revoked.').waitFor();
  await button('Get a new code').click();
  await codeField.waitFor();
  await page.clock.fastForward(901_000);
  await status('The one-time code expired.').waitFor();
  assert.equal(await codeField.count(), 0);
  await page.clock.setSystemTime(new Date());
  const beforeTransfer = await post({ operation: 'confirm', assignment_id: otherAttempt.assignment_id }, otherProduct);
  assert.equal((await beforeTransfer.json()).status, 'confirmed');
  await open(route(otherProduct));
  await status('Привязка подписки подтверждена.').waitFor();
  for (const [revision, account] of [[2, 'owner-b'], [3, 'owner-a']]) {
    ownerRevision = revision;
    await signIn(account);
    await open(route(otherProduct));
    await button('Получить одноразовый код').waitFor();
    assert.equal(await codeField.count(), 0);
    assert.equal((await post({ operation: 'status', assignment_id: otherAttempt.assignment_id }, otherProduct)).status(), 404);
  }
  assert.deepEqual(crossOrigin, []);
  assert.deepEqual(errors, []);
  console.log('Chromium 390/1440: owner-only connector and Studio enrollment, no URL or storage secrets, expiry, retry, receipt revocation and shop/session isolation');
});
