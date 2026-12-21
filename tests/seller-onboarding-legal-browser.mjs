import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const scenario = process.argv[2] ?? 'required';
const otpOnly = scenario === 'existing-otp';
const approvedEnrollment = scenario === 'approved-enrollment';
const base = '/seller/onboarding';
const loginCodePath = '/internal/v1/seller/login-code';
const existingLoginPath = '/internal/v1/seller/login';
const ownerEmail = 'owner@example.invalid';
const loginCode = '0123';
const enrollmentCode = '0456';
const invitedStaffCode = '0789';
const firstOwner = 'first-owner@example.invalid';
const invitedStaff = 'invited-staff@example.invalid';
const invitation = 'i'.repeat(43);
const documents = Object.fromEntries(['offer', 'processing', 'tariffs', 'privacy', 'ai']
  .map(id => [id, 'https://docs.example.invalid/' + id]));
const version = 'TEST-A';
const manifest = { version, sha256: 'a'.repeat(64), slug: 'fixture-shop', hostname: 'fixture-shop.stores.example.invalid',
  party: 'Синтетическая организация', documents };
const shop = { tenant_id: 'a', name: 'Тестовый магазин', role: 'owner',
  operations: ['catalog.read', 'catalog.write', 'billing.manage', 'staff.manage', 'orders.read', 'data.export'] };
const published = { approved: true, version, ...documents };
const calls = [];
let revision = manifest;
let domain = 'stores.example.invalid';
let noAdmission = false;
let oldCore = false;
let codeDenied = false;
let nextConflict = false;
let receipt;
let boundCode;
let stores = 0;
const restoredCode = '012345';
const authEndpoint = path => path.startsWith('/auth/') || path === loginCodePath || path === existingLoginPath;
const contact = 'https://operator.example.invalid/appeal';
let restrictionStatus = 200;
let restrictionActive = true;
let loginCodeRequested = false;
let coreAllowsEnrollment = false;
let enrollmentEmail;
let invitationAccepted = false;
let hasMcpGrant = true;
let paidStatus = 404;
const missingOffer = { status: 'missing', reason: 'seller_paid_offer_missing', version: null,
  amount_kopecks: null, currency: null, period_start: null, period_end: null, valid_until: null };
const checkedOffer = { status: 'verified', reason: null, version: 'OFFER-A-' + 'A'.repeat(120), amount_kopecks: '269000',
  currency: 'RUB', period_start: '2099-01-01T00:00:00Z', period_end: '2099-02-01T00:00:00Z',
  valid_until: '2099-01-15T00:00:00Z', private_url: 'https://private.example.invalid' };
let paidOffers = { pro: checkedOffer, enterprise: { ...checkedOffer, version: 'ENTERPRISE-A', amount_kopecks: '800000' } };
const otherOffer = { ...checkedOffer, version: 'ENTERPRISE-B' };
delete process.env.INTEGRATION_ACCESS_MODE;
delete process.env.SELLER_LEGAL_CONTACT_URL;
process.env.SAAS_LEGAL_MODE = scenario === 'pilot' ? 'pilot' : scenario === 'unknown' ? 'unexpected' : 'required';
if (scenario === 'invalid') process.env.SELLER_LEGAL_NOTICES = JSON.stringify({ ...published, version: 'ru-2026-12-15.2' });
else if (scenario === 'unknown') process.env.SELLER_LEGAL_NOTICES = JSON.stringify(published);
else if (scenario === 'required' || scenario === 'operator' || approvedEnrollment) process.env.SELLER_LEGAL_NOTICES = JSON.stringify(published);
else delete process.env.SELLER_LEGAL_NOTICES;
if (scenario === 'operator') process.env.SELLER_LEGAL_CONTACT_URL = contact;

const stub = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname.replace(/^\/api\/v1/, '');
  const token = req.headers.authorization;
  const owner = token === 'Bearer owner-a';
  const method = req.method;
  const reply = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  const parts = [];
  for await (const part of req) parts.push(part);
  const body = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined;
  calls.push({ path, method, body, token });
  if (path === '/meta/auth-config') return reply(200, { auth_mode: otpOnly || approvedEnrollment ? 'otp' : 'otp+password' });
  if (path === loginCodePath) {
    assert.equal(method, 'POST');
    assert.equal(token, undefined);
    assert.deepEqual(Object.keys(body), ['email']);
    if (body.email === ownerEmail) loginCodeRequested = true;
    return reply(202, { status: 'accepted' });
  }
  if (path === existingLoginPath) {
    assert.equal(method, 'POST');
    assert.equal(token, undefined);
    assert.deepEqual(Object.keys(body), ['email', 'otp_code']);
    if (!loginCodeRequested || body.email !== ownerEmail || body.otp_code !== loginCode) return reply(401, {});
    return reply(200, { access_token: 'owner-a', expires_in: 300 });
  }
  if (path === '/auth/signup' && approvedEnrollment) {
    if (coreAllowsEnrollment && [firstOwner, invitedStaff].includes(body.email)) enrollmentEmail = body.email;
    return reply(200, { status: 'ok' });
  }
  if (path === '/auth/login') {
    if (approvedEnrollment) {
      const code = body.email === invitedStaff ? invitedStaffCode : enrollmentCode;
      if (!coreAllowsEnrollment || body.email !== enrollmentEmail || body.otp_code !== code) return reply(401, {});
      enrollmentEmail = undefined;
      return reply(200, { access_token: body.email === firstOwner ? 'owner-a' : 'invited-staff', expires_in: 300 });
    }
    return reply(200, { access_token: 'owner-a', expires_in: 300 });
  }
  if (path === base) return reply(200, { domain });
  if (path === '/seller/shops') {
    if (token === 'Bearer invited-staff' && invitationAccepted) return reply(200, [{ ...shop, role: 'staff' }]);
    return reply(200, owner && (receipt || otpOnly) ? [shop] : []);
  }
  if (path === base + '/legal') {
    if (!token) return reply(401, {});
    if (oldCore) return reply(404, {});
    if (!owner || noAdmission) return reply(200, { required: true, eligible: false, receipt: null });
    return reply(200, receipt ? { required: true, eligible: false, receipt } : { required: true, eligible: true, ...revision });
  }
  if (path === base + '/code' || path === base + '/shop') {
    if (!owner) return reply(403, { error: { code: 'seller_legal_unavailable' } });
    const expected = { version: revision.version, sha256: revision.sha256, accept_offer: true, accept_processing: true };
    if (scenario === 'pilot') {
      assert.equal(body?.legal, undefined);
      if (path.endsWith('/code')) return reply(202, { status: 'queued' });
      assert.equal(body.code, '0123');
    } else {
      assert.deepEqual(body.legal, expected);
      if (codeDenied) return reply(403, { error: { code: 'seller_legal_unavailable', message: 'HIDDEN_DIAGNOSTIC' } });
      if (nextConflict) return reply(409, { error: { code: 'seller_legal_changed', message: 'HIDDEN_DIAGNOSTIC' } });
      if (path.endsWith('/code')) {
        boundCode = { revision: revision.sha256, code: restoredCode };
        return reply(202, { status: 'queued' });
      }
      if (!receipt && (boundCode?.revision !== revision.sha256 || body.code !== boundCode.code)) {
        return reply(422, { error: { code: 'seller_verification_code_invalid' } });
      }
    }
    if (!receipt) {
      assert.equal(body.slug, manifest.slug);
      stores++;
      receipt = { ...revision, tenant_id: shop.tenant_id, accepted_at: '2026-12-15T00:00:00Z' };
    }
    return reply(201, shop);
  }
  if (path === '/seller/shops/a/access') {
    if (otpOnly && req.url.includes('operation=data.export') && !owner) return reply(403, {});
    return token ? reply(200, owner ? shop : { ...shop, role: 'staff' }) : reply(401, {});
  }
  if (path === '/seller/shops/a/invitations/accept' && token === 'Bearer invited-staff' && body.token === invitation) {
    invitationAccepted = true;
    return reply(200, { ...shop, role: 'staff' });
  }
  if (path === '/seller/shops/a/orders/export') return reply(owner ? 200 : 403, {
    orders: [{ id: 'existing-fixture-order', channel: 'web' }], next_offset: null,
  });
  if (path === '/seller/shops/b/access') return scenario === 'operator' && token === 'Bearer owner-b'
    ? reply(200, { tenant_id: 'b', name: 'Другой магазин', role: 'owner', operations: ['billing.manage'] })
    : reply(403, {});
  if (path === '/seller/shops/a/hosting/legal') return owner && method === 'GET'
    ? reply(paidStatus, paidOffers) : reply(403, {});
  if (path === '/seller/shops/b/hosting/legal') return token === 'Bearer owner-b' && method === 'GET'
    ? reply(200, { pro: missingOffer, enterprise: otherOffer }) : reply(403, {});
  if (path === '/seller/shops/a/legal/restriction') {
    if (!owner) return reply(403, {});
    return reply(restrictionStatus, restrictionActive ?
      { restricted: true, scope: 'store', reason: 'content_review', decided_at: '2026-12-15T00:00:00Z',
        review_at: '2026-12-16T01:00:00Z', claimant: 'HIDDEN_CLAIMANT' } :
      { restricted: false, scope: null, reason: null, decided_at: null, review_at: null });
  }
  if (path === '/seller/shops/a/catalog/detail') return reply(200, { external_id: 'sku', title: 'Тестовый товар',
    description_md: null, specifications: { version: 'a'.repeat(64), values: {}, manual: {} },
    gallery: { version: 'b'.repeat(64), items: [] }, variants: [], next_offset: null });
  if (scenario === 'operator' && path === '/seller/shops/a/assistant') return reply(200, {
    enabled: ['orders'], available: ['orders'], can_manage: owner, can_ask: false, can_suggest_appearance: false,
  });
  if (scenario === 'operator' && path === '/seller/shops/a/assistant/mcp-grants' && method === 'GET') {
    return reply(200, owner && hasMcpGrant ?
      [{ id: '5e879e91-f579-49ca-a19b-ec92218b4b06', blocks: ['orders'], expires_at: '2026-12-15T08:00:00Z' }] : []);
  }
  if (scenario === 'operator' && path.startsWith('/seller/shops/a/assistant/mcp-grants/') && method === 'DELETE') {
    hasMcpGrant = false;
    return reply(204);
  }
  if (path === '/seller/shops/b/hosting') return reply(200, {
    plan: 'free', sku_count: 0, sku_limit: 1000, orders_count: 0, orders_limit: 100,
    agent_orders_count: 0, invoices: [],
  });
  if (path.endsWith('/hosting')) return reply(200, {
    plan: 'free', sku_count: 0, sku_limit: 1000, orders_count: 0, orders_limit: 100, agent_orders_count: 0,
    pro_quote: { amount_kopecks: '269000', period_start: '2027-01-31T12:30:00Z', period_end: '2027-02-28T12:30:00Z' },
    invoices: [
      { plan: 'pro', external_number: 'HISTORY-FIXTURE', amount_kopecks: '269000', period_start: '2026-01-01T00:00:00Z',
        period_end: '2026-02-01T00:00:00Z', period_status: 'expired' },
      { plan: 'pro', external_number: 'PENDING-FIXTURE', amount_kopecks: '269000', period_start: '2099-01-01T00:00:00Z',
        period_end: '2099-02-01T00:00:00Z', period_status: 'unpaid' },
    ],
    ai_pack_offers: [{ code: 'ai-500k', tokens: '500000', amount_kopecks: '29000' }],
    ai_pack_invoices: [{ id: '60d86c87-7509-4bb5-b00f-fab31bc5655f', code: 'ai-500k', tokens: '500000',
      amount_kopecks: '29000', external_number: 'PACK-HISTORY-FIXTURE', status: 'paid', paid_at: '2026-12-15T00:00:00Z' }],
  });
  if (path.endsWith('/catalog') || path.endsWith('/catalog/categories')) return reply(200, []);
  return reply(404, {});
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const body = page.locator('body');
  const attach = (label, exact = true) => page.getByText(label, { exact }).waitFor();
  const button = name => page.getByRole('button', { name, exact: true });
  const screenshot = name => process.argv[3] && page.screenshot({ path: join(process.argv[3], name + '.png') });
  const submit = name => button(name).click();
  const invite = page.getByText('Доступ запрещён.', { exact: true });
  await page.setViewportSize({ width: 390, height: 900 });
  if (scenario !== 'operator') await open('/');
  if (otpOnly) {
    const requestCode = button('Запросить код для входа');
    const notice = 'Если для этого адреса доступен вход по коду, письмо придёт на почту.';
    for (const email of ['unknown@example.invalid', ownerEmail]) {
      await requestCode.waitFor();
      assert.equal(await button('Войти по паролю').count(), 0);
      assert.equal(await page.getByText('Зарегистрироваться', { exact: true }).count(), 0);
      assert.equal(await page.getByText('Регистрация и первый вход по коду').count(), 0);
      await page.getByLabel('Почта', { exact: true }).first().fill(email);
      await requestCode.click();
      await attach(notice);
      if (email !== ownerEmail) await open('/');
    }
    await page.getByLabel('Почта', { exact: true }).last().fill(ownerEmail);
    await page.getByLabel('Код', { exact: true }).fill(enrollmentCode);
    await submit('Войти по коду');
    await attach('Войдите снова или проверьте данные для входа.');
    await page.getByLabel('Почта', { exact: true }).last().fill(ownerEmail);
    await page.getByLabel('Код', { exact: true }).fill(loginCode);
    await submit('Войти по коду');
    await page.waitForURL('**/shops/a');
    const orderExport = () => page.evaluate(async () => {
      const response = await fetch('/shops/a/export');
      return [response.status, await response.json()];
    });
    const [status, payload] = await orderExport();
    assert.equal(status, 200);
    assert.deepEqual(payload.orders.map(order => order.id), ['existing-fixture-order']);
    await submit('Выйти');
    await requestCode.waitFor();
    assert.equal((await orderExport())[0], 401);
    assert.deepEqual(calls.filter(call => authEndpoint(call.path)).map(call => call.path),
      [loginCodePath, loginCodePath, existingLoginPath, existingLoginPath]);
    assert.ok(!calls.some(call => call.method === 'POST' && call.path.startsWith(base)));
    console.log('Chromium 390: existing OTP-only owner signs in with registration closed, exports an earlier order and loses access at logout');
    return;
  }
  if (approvedEnrollment) {
    const section = page.locator('details').filter({ hasText: 'Регистрация и первый вход по коду' });
    const openEnrollment = () => section.locator('summary').click();
    const requestCode = button('Запросить код для первого входа');
    const begin = button('Продолжить первый вход');
    const requestEnrollment = async email => {
      await section.getByLabel('Почта', { exact: true }).first().fill(email);
      await requestCode.click();
      await attach('Если первый вход для этого адреса доступен, письмо с кодом придёт на почту.');
    };
    const completeEnrollment = async (email, code = enrollmentCode) => {
      await section.getByLabel('Почта', { exact: true }).last().fill(email);
      await section.getByLabel('Код для первого входа', { exact: true }).fill(code);
      await begin.click();
    };
    await openEnrollment();
    await requestEnrollment(firstOwner);
    await completeEnrollment(firstOwner);
    await attach('Войдите снова или проверьте данные для входа.');
    assert.equal(await button('Выйти').count(), 0);
    assert.deepEqual(calls.filter(call => authEndpoint(call.path)).map(call => call.path), ['/auth/signup', '/auth/login']);

    coreAllowsEnrollment = true;
    await open('/');
    await openEnrollment();
    await requestEnrollment(firstOwner);
    await completeEnrollment(firstOwner);
    await button('Получить код для создания магазина').waitFor();
    await submit('Выйти');
    await button('Войти по коду').waitFor();

    await openEnrollment();
    await requestEnrollment(invitedStaff);
    await completeEnrollment(invitedStaff, invitedStaffCode);
    await page.getByLabel('Идентификатор магазина').fill('a');
    await page.getByLabel('Токен приглашения').fill(invitation);
    await submit('Принять');
    await page.waitForURL('**/shops/a');
    assert.equal(invitationAccepted, true);
    assert.deepEqual(calls.filter(call => authEndpoint(call.path)).map(call => call.path),
      ['/auth/signup', '/auth/login', '/auth/signup', '/auth/login', '/auth/signup', '/auth/login']);
    assert.ok(calls.filter(call => call.path === '/auth/signup').every(call => Object.keys(call.body).join() === 'email'));
    console.log('Chromium 390: first-owner and invited-staff enrollment, no session on Core refusal, no use of seller-only login routes');
    return;
  }
  if (scenario !== 'operator') await button('Войти по паролю').waitFor();
  if (scenario === 'invalid' || scenario === 'unknown') {
    assert.equal(await button('Запросить код').count(), 0);
    assert.equal(await button('Запросить код для входа').count(), scenario === 'invalid' ? 1 : 0);
    assert.equal(await page.getByText('Зарегистрироваться', { exact: true }).count(), 0);
    if (scenario === 'invalid') assert.equal(await page.getByRole('navigation', { name: 'Документы сервиса 1sell' }).count(), 0);
    await page.getByLabel('Почта', { exact: true }).last().fill('fixture@example.invalid');
    await page.getByLabel('Пароль', { exact: true }).fill('synthetic-password');
    await submit('Войти по паролю');
    await button('Выйти').waitFor();
    await attach('Подключение магазина сейчас недоступно.', false);
    assert.equal(await button('Получить код для создания магазина').count(), 0);
    assert.deepEqual(calls.filter(call => authEndpoint(call.path)).map(call => call.path), ['/auth/login']);
    await open('/shops/a/product?external_id=sku');
    await attach('В строгом режиме ИИ в карточке товара доступен только после отдельного допуска.', false);
    const direct = await page.evaluate(async () => (await fetch('/shops/a/product/assistant', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' }, body: '{}',
    })).status);
    assert.equal(direct, 403);
    assert.ok(!calls.some(call => call.path.includes('/catalog/assistant')));
    await open('/');
    await submit('Выйти');
    await button('Войти по паролю').waitFor();
    console.log(`Chromium: ${scenario} closes registration and catalog AI, preserving permitted sign-in and logout`);
    return;
  }

  await signIn('owner-a');
  if (scenario !== 'operator') await open('/');
  if (scenario === 'operator') {
    page.setDefaultTimeout(45_000);
    const visit = async path => {
      const options = { waitUntil: 'domcontentloaded', timeout: 90_000 };
      const response = await open(path, options);
      // Re-read the server fixtures if the browser only changed the fragment.
      if (!response) await page.reload(options);
    };
    const show = async id => {
      await page.locator('.shop-menu[data-shop-ready]').waitFor();
      if (await page.locator('.shop-menu-toggle').isVisible()) await page.locator('.shop-menu-toggle').click();
      await page.locator(`.shop-navigation a[href="#${id}"]`).click();
    };
    let operatorRequests = 0;
    await page.route(contact, route => {
      operatorRequests++;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Тестовый канал оператора</h1>' });
    });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await visit('/shops/a#seller-service-rights');
      await attach('Действует ограничение магазина');
      await attach('Проверка материалов магазина');
      assert.equal(await page.locator('#seller-service-rights time').count(), 2);
      assert.equal(await page.getByRole('link', { name: 'Открыть доступную выгрузку заказов' }).getAttribute('href'), '#orders');
      const link = page.getByRole('link', { name: 'свяжитесь с оператором по закрытому каналу' });
      assert.equal(await link.getAttribute('href'), contact);
      assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
      await link.hover();
      assert.equal(operatorRequests, 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.doesNotMatch(await body.innerText(), /HIDDEN_CLAIMANT/);
      await show('hosting');
      const hosting = page.locator('#hosting');
      await hosting.getByText('Статус подписанного предложения недоступен.').waitFor();
      await show('seller-assistant');
      assert.equal(await page.getByText('Подключение MCP', { exact: true }).count(), 0);
      await page.getByText('Токены MCP', { exact: true }).click();
      await button('Отозвать токен MCP').waitFor();
      assert.equal(await button('Выдать токен MCP').count(), 0);
      await show('hosting');
      await hosting.getByText('Оформление новых счетов отключено.', { exact: false }).waitFor();
      await hosting.getByText('Если платёж по старому счёту уже отправлен, сообщите оператору номер счёта для ручной сверки.').waitFor();
      const historicalInvoice = hosting.getByRole('link', { name: 'PENDING-FIXTURE' });
      assert.equal(await historicalInvoice.getAttribute('href'), '#hosting-invoices');
      assert.match(await historicalInvoice.locator('..').innerText(), /числится неоплаченным/);
      assert.ok(await hosting.getByText('HISTORY-FIXTURE', { exact: true }).count());
      assert.ok(await hosting.getByText('PACK-HISTORY-FIXTURE', { exact: true }).count());
      assert.equal(await hosting.getByRole('button', { name: /выставить счёт|выставить счёт за пакет/i }).count(), 0);
      await screenshot('legal-restriction-billing-' + width);
    }
    restrictionStatus = 404;
    await visit('/shops/a#seller-service-rights');
    await attach('Не удалось загрузить сведения об ограничениях.', false);
    assert.doesNotMatch(await body.innerText(), /Действует ограничение магазина|действующего ограничения нет/);
    restrictionStatus = 200;
    restrictionActive = false;
    await visit('/shops/a#seller-service-rights');
    await attach('По данным сервиса действующего ограничения нет.');
    await show('hosting');
    const paidCheck = page.getByRole('region', { name: 'Проверка условий Pro и Enterprise' });
    const proCheck = paidCheck.getByRole('article', { name: 'Pro', exact: true });
    const enterpriseCheck = paidCheck.getByRole('article', { name: 'Enterprise', exact: true });
    const refresh = paidCheck.getByRole('button', { name: 'Обновить статус' });
    paidStatus = 200;
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await refresh.click();
      await proCheck.getByText(checkedOffer.version, { exact: true }).waitFor();
      await enterpriseCheck.getByText('ENTERPRISE-A', { exact: true }).waitFor();
      await proCheck.getByText('Проверка действует до (UTC)').waitFor();
      assert.equal(await proCheck.locator('time[datetime]').count(), 3);
      assert.ok(await proCheck.getByText(/2\s690,00\s₽/).count());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.doesNotMatch(await paidCheck.innerText(), /private\.example/);
      assert.equal(await paidCheck.getByRole('button').count(), 1);
      const hosting = page.locator('#hosting');
      await hosting.getByText('Оформление новых счетов отключено.', { exact: false }).waitFor();
      assert.equal(await hosting.getByRole('button', { name: /выставить счёт|активировать тариф/i }).count(), 0);
      if (process.argv[3]) await paidCheck.screenshot({ path: join(process.argv[3], `paid-offer-reviewed-${width}.png`) });
    }
    paidOffers = {
      pro: { ...checkedOffer, status: 'stale', reason: 'seller_paid_offer_changed', valid_until: null },
      enterprise: { ...paidOffers.enterprise, status: 'stale', reason: 'seller_paid_authority_changed', valid_until: null },
    };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await proCheck.getByText(/Условия предложения изменились/).waitFor();
    await enterpriseCheck.getByText(/повторная проверка условий и допуска магазина/).waitFor();
    assert.equal(await paidCheck.locator('time').count(), 0);
    assert.doesNotMatch(await paidCheck.innerText(), /OFFER-A|ENTERPRISE-A/);

    paidOffers = { pro: { ...checkedOffer, valid_until: null }, enterprise: missingOffer };
    await refresh.click();
    await proCheck.getByText('Статус проверки недоступен.').waitFor();
    await enterpriseCheck.getByText('Нет подтверждённого предложения для этого тарифа.').waitFor();
    assert.doesNotMatch(await paidCheck.innerText(), /OFFER-A/);

    const foreign = await page.request.get(new URL('/shops/b/hosting/legal', page.url()).href);
    assert.equal(foreign.status(), 403);
    await signIn('owner-b');
    await visit('/shops/b#hosting');
    await enterpriseCheck.getByText('ENTERPRISE-B', { exact: true }).waitFor();
    assert.doesNotMatch(await paidCheck.innerText(), /OFFER-A|ENTERPRISE-A/);
    assert.equal(await page.locator('#hosting').getByText('HISTORY-FIXTURE', { exact: true }).count(), 0);
    await signIn('owner-a');
    await visit('/shops/a#hosting');
    await proCheck.getByText('Статус проверки недоступен.').waitFor();
    assert.doesNotMatch(await paidCheck.innerText(), /ENTERPRISE-B/);
    await show('seller-assistant');
    await page.getByText('Подключение MCP', { exact: true }).click();
    const issue = button('Выдать токен MCP');
    await issue.waitFor();
    await issue.locator('xpath=ancestor::form').getByRole('checkbox', { name: 'Заказы' }).check();
    restrictionActive = true;
    await issue.click();
    await issue.locator('xpath=ancestor::form').getByRole('status').getByText('Доступ запрещён.').waitFor();
    assert.ok(!calls.some(call => call.method === 'POST' && call.path.endsWith('/assistant/mcp-grants')));
    await visit('/shops/a#hosting');
    await proCheck.getByText('Статус проверки недоступен.').waitFor();
    await show('seller-assistant');
    await page.getByText('Токены MCP', { exact: true }).click();
    await submit('Отозвать токен MCP');
    await page.getByText('Токены MCP', { exact: true }).waitFor({ state: 'detached' });
    assert.ok(calls.some(call => call.method === 'DELETE' && call.path.includes('/assistant/mcp-grants/')));
    const reads = calls.filter(call => call.path.endsWith('/legal/restriction')).length;
    const billingReads = calls.filter(call => call.path.endsWith('/hosting/legal')).length;
    await signIn('staff-a');
    await visit('/shops/a#hosting');
    assert.equal(calls.filter(call => call.path.endsWith('/legal/restriction')).length, reads);
    assert.equal(await paidCheck.count(), 0);
    assert.equal((await page.request.get(new URL('/shops/a/hosting/legal', page.url()).href)).status(), 403);
    assert.equal(calls.filter(call => call.path.endsWith('/hosting/legal')).length, billingReads);
    assert.doesNotMatch(await body.innerText(), /Действует ограничение магазина|действующего ограничения нет/);
    await visit('/shops/b');
    await invite.waitFor();
    assert.equal(await page.locator('#seller-service-rights').count(), 0);

    await page.clock.install({ time: new Date() });
    paidOffers = { pro: { ...checkedOffer, valid_until: new Date(Date.now() + 45_000).toISOString() }, enterprise: missingOffer };
    await signIn('owner-a');
    await visit('/shops/a#hosting');
    await proCheck.getByText(checkedOffer.version, { exact: true }).waitFor();
    paidStatus = 503;
    await page.clock.fastForward(46_000);
    await paidCheck.getByRole('alert').getByText(/Не удалось получить статус проверки/).waitFor();
    assert.doesNotMatch(await paidCheck.innerText(), /OFFER-A|Подписанное предложение сверено/);
    assert.ok(await page.locator('#hosting').getByText('HISTORY-FIXTURE', { exact: true }).count());

    assert.equal(operatorRequests, 0);
    assert.ok(!calls.some(call => call.method === 'POST' && call.path.includes('/hosting/')));
    console.log('Chromium 390/1440: paid offer status, stale terms, authority, expiry, old Core, two shops, staff denial, invoice history and seller restriction');
    return;
  }
  if (scenario === 'pilot') {
    await submit('Получить код для создания магазина');
    await attach('Запрос принят.', false);
    await page.getByLabel('Название магазина', { exact: true }).fill(shop.name);
    await page.getByLabel('Имя поддомена', { exact: false }).fill(manifest.slug);
    await page.getByLabel('Код для создания магазина', { exact: true }).fill('0123');
    await submit('Создать магазин');
    await page.waitForURL('**/shops/a');
    assert.equal(stores, 1);
    console.log('Chromium: pilot preserves bodyless code request and four digits');
    return;
  }

  const offer = page.getByRole('checkbox', { name: 'Принимаю договор и тариф выбранного магазина от имени продавца', exact: true });
  const processing = page.getByRole('checkbox', { name: 'Даю поручение на обработку персональных данных в указанном объёме от имени продавца', exact: true });
  const codeButton = button('Получить код для создания магазина');
  const createButton = button('Создать магазин');
  const title = page.getByLabel('Название магазина', { exact: true });
  const code = page.getByLabel('Шестизначный код для создания магазина', { exact: true });
  const checkBoth = async () => { await offer.check(); await processing.check(); };
  const submitNew = async value => {
    await title.fill(shop.name);
    await code.fill(value);
    assert.ok(await page.getByRole('form', { name: 'Подключение магазина' }).evaluate(form => form.checkValidity()));
    await createButton.click();
  };
  await attach(manifest.party);
  await attach(manifest.hostname);
  await attach('Free · 0 ₽');
  assert.equal(await offer.isChecked(), false);
  assert.equal(await processing.isChecked(), false);
  assert.ok(await codeButton.isDisabled());
  await offer.check();
  assert.ok(await codeButton.isDisabled());
  assert.ok(await createButton.isDisabled());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot('legal-onboarding-390');
  await checkBoth();
  await codeButton.click();
  await attach('Запрос принят.', false);
  assert.equal(await offer.isChecked(), true);
  assert.equal(await processing.isChecked(), true);
  assert.equal(await createButton.isEnabled(), true);
  const codeRequest = calls.find(call => call.path === base + '/code');
  assert.deepEqual(codeRequest.body, { legal: { version, sha256: manifest.sha256, accept_offer: true, accept_processing: true } });

  revision = { ...manifest, version: 'TEST-B', sha256: 'b'.repeat(64) };
  await submitNew(restoredCode);
  await attach('Редакция или условия подключения изменились.', false);
  assert.ok(!calls.some(call => call.path === base + '/shop'));
  assert.equal(await offer.count(), 0);
  assert.equal(await processing.count(), 0);
  await page.getByRole('link', { name: 'Загрузить актуальные условия' }).click();
  await attach('Подключение магазина сейчас недоступно.', false);
  assert.doesNotMatch(await body.innerText(), /TEST-B/);

  revision = manifest;
  await open('/');
  await checkBoth();
  domain = 'other.example.invalid';
  revision = { ...manifest, sha256: 'c'.repeat(64), hostname: `${manifest.slug}.${domain}` };
  await submitNew(restoredCode);
  await attach('Редакция или условия подключения изменились.', false);
  assert.ok(!calls.some(call => call.path === base + '/shop'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open('/');
  await attach(revision.hostname);
  assert.equal(await offer.isChecked(), false);
  assert.equal(await processing.isChecked(), false);
  await checkBoth();
  await submitNew(restoredCode);
  await attach('Если он выдан для других условий', false);
  assert.equal(stores, 0);
  codeDenied = true;
  await codeButton.click();
  await attach('Подключение магазина сейчас недоступно.', false);
  assert.doesNotMatch(await body.innerText(), /HIDDEN_DIAGNOSTIC/);
  codeDenied = false;
  await open('/');
  await checkBoth();
  nextConflict = true;
  await codeButton.click();
  await attach('Редакция или условия подключения изменились.', false);
  nextConflict = false;
  assert.equal(await offer.count(), 0);
  await open('/');
  await checkBoth();
  await codeButton.click();
  await attach('Запрос принят.', false);
  assert.equal(await offer.isChecked(), true);
  assert.equal(await processing.isChecked(), true);
  const replay = await page.context().newPage();
  await replay.goto(new URL('/', page.url()).href);
  for (const confirmation of await replay.getByRole('checkbox').all()) await confirmation.check();
  await replay.getByLabel('Название магазина', { exact: true }).fill(shop.name);
  await replay.getByLabel('Шестизначный код для создания магазина', { exact: true }).fill(restoredCode);
  await submitNew(restoredCode);
  await page.waitForURL('**/shops/a');
  await replay.getByRole('button', { name: 'Создать магазин', exact: true }).click();
  await replay.waitForURL('**/shops/a');
  await replay.close();
  assert.equal(calls.findLast(call => call.path === base + '/shop').body.code, restoredCode);
  assert.equal(stores, 1);
  await page.getByRole('link', { name: 'Квитанция подключения', exact: true }).click();
  await page.getByRole('heading', { name: 'Квитанция подключения магазина', exact: true }).waitFor();
  assert.match(await body.innerText(), /15 декабря 2026.*UTC/);
  await attach(revision.hostname);
  assert.doesNotMatch(await body.innerText(), /012345|HIDDEN_DIAGNOSTIC/);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await button('Печать квитанции').isVisible(), false);
  assert.equal(await page.locator('.seller-legal-footer').isVisible(), false);
  await screenshot('legal-receipt-print-1440');
  await page.emulateMedia({ media: 'screen' });
  await signIn('owner-new-session');
  assert.equal((await open('/shops/a/legal-receipt')).status(), 404);
  assert.doesNotMatch(await body.innerText(), /Синтетическая организация/);
  await open('/shops/b');
  await invite.waitFor();
  assert.doesNotMatch(await body.innerText(), /Синтетическая организация/);
  await signIn('owner-a');
  noAdmission = true;
  await open('/');
  await attach('Подключение магазина сейчас недоступно.', false);
  oldCore = true;
  await open('/');
  assert.equal(await codeButton.count(), 0);
  oldCore = false;
  noAdmission = false;
  domain = 'stores.example.invalid';
  await open('/shops/a/legal-receipt');
  await attach(manifest.party);
  await attach(revision.hostname);
  console.log('Chromium: required 390/1440, separate confirmations, stale A→B, denied code, conflict, leading zero, prior OTP, receipt and print isolation');
});
