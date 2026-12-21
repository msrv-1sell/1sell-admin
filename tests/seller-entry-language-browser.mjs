import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const scenario = process.argv[2] ?? 'pilot';
assert.ok(['pilot', 'required', 'closed'].includes(scenario));
const required = scenario !== 'pilot';
const approved = scenario === 'required';
const ownerEmail = 'owner@example.invalid';
const goodPassword = 'synthetic-password';
const goodCode = '0123';
const documents = Object.fromEntries(['offer', 'processing', 'tariffs', 'privacy', 'ai']
  .map(id => [id, 'https://docs.example.invalid/' + id]));
const manifest = { version: 'TEST-074', sha256: '0'.repeat(64), party: 'Синтетический продавец',
  slug: 'fixture-shop', hostname: 'fixture-shop.example.invalid', documents };
const shop = { tenant_id: 'a', name: 'Синтетический магазин', role: 'owner', operations: ['billing.manage'] };
const second = { tenant_id: 'b', name: 'Другой магазин', role: 'staff', operations: [] };
const calls = [];
let ownersShops = [shop, second];
let codeUnavailable = false;
let codeRequested = false;

process.env.INTEGRATION_ACCESS_MODE = 'saas';
process.env.SAAS_LEGAL_MODE = required ? 'required' : 'pilot';
if (approved) process.env.SELLER_LEGAL_NOTICES = JSON.stringify({ approved: true, version: manifest.version, ...documents });
else delete process.env.SELLER_LEGAL_NOTICES;

const stub = createServer(async (req, res) => {
  const request = new URL(req.url, 'http://127.0.0.1');
  const path = request.pathname.replace(/^\/api\/v1/, '');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const data = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
  const owner = req.headers.authorization === 'Bearer synthetic-owner';
  calls.push({ path, method: req.method, keys: Object.keys(data ?? {}).sort(), query: request.search });
  const reply = (status, json) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(json));
  };
  if (path === '/meta/auth-config') return reply(200, { auth_mode: scenario === 'closed' ? 'otp' : 'otp+password' });
  if (path === '/seller/onboarding') return reply(200, { domain: 'example.invalid' });
  if (path === '/seller/onboarding/legal' && owner && approved) return reply(200, { required: true, eligible: true, ...manifest });
  if (path === '/seller/shops') return owner ? reply(200, ownersShops) : reply(401, {});
  if (path === '/seller/shops/a/access') return owner ? reply(200, shop) : reply(401, {});
  if (path === '/seller/shops/b/access') return reply(403, {});
  if (path === '/seller/shops/a/hosting' && owner) {
    return reply(200, { plan: 'free', orders_count: 0, agent_orders_count: 0, sku_count: 0, period_end: null });
  }
  if ((!required && path === '/auth/signup') || (required && path === '/internal/v1/seller/login-code')) {
    if (codeUnavailable) return reply(503, { details: 'HIDDEN_DIAGNOSTIC' });
    if (data.email === ownerEmail) codeRequested = true;
    return reply(required ? 202 : 200, { status: 'accepted' });
  }
  if (path === '/auth/login') {
    if (data.email !== ownerEmail || data.password !== goodPassword) return reply(401, { details: 'HIDDEN_DIAGNOSTIC' });
    return reply(200, { access_token: 'synthetic-owner', expires_in: 300 });
  }
  if (path === '/internal/v1/seller/login' && required) {
    if (!codeRequested || data.email !== ownerEmail || data.otp_code !== goodCode) return reply(401, { details: 'HIDDEN_DIAGNOSTIC' });
    return reply(200, { access_token: 'synthetic-owner', expires_in: 300 });
  }
  return reply(404, {});
});

await withLocalBrowser(stub, async ({ page, open }) => {
  const visit = path => open(path, { waitUntil: 'load' });
  const main = page.getByRole('main');
  const button = name => main.getByRole('button', { name, exact: true });
  const choose = lang => main.getByRole('link', { name: lang === 'en' ? 'English' : 'Русский', exact: true });
  const text = value => main.getByText(value, { exact: true });
  const requests = [];
  const pageErrors = [];
  page.on('request', request => requests.push(request.url()));
  page.on('pageerror', error => pageErrors.push(error.message));
  const selectLanguage = async lang => {
    await choose(lang).click();
    await page.waitForURL(url => url.searchParams.get('lang') === lang);
    assert.equal(await main.getAttribute('lang'), lang);
    assert.equal(await choose(lang).getAttribute('aria-current'), 'page');
  };
  const capture = async name => {
    if (process.argv[3]) await page.screenshot({ path: join(process.argv[3], `${scenario}-${name}.png`),
      style: 'nextjs-portal { display: none; }' });
  };
  await visit('/');
  await main.getByRole('heading', { name: 'Кабинет продавца 1sell', exact: true }).waitFor();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const lang of ['en', 'ru']) {
      await selectLanguage(lang);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await capture(`entry-${lang}-${width}`);
    }
  }

  await selectLanguage('en');
  const requested = required ? 'Request a sign-in code' : 'Request code';
  const emailForm = button(requested).locator('xpath=ancestor::form');
  const codeFailure = 'The service is temporarily unavailable.';
  const loginFailure = 'Sign in again or check your sign-in details.';
  codeUnavailable = true;
  await emailForm.getByLabel('Email', { exact: true }).fill(ownerEmail);
  await button(requested).click();
  await text(codeFailure).waitFor();
  await selectLanguage('ru');
  assert.equal(await text(codeFailure).count(), 0);
  const ruRequest = required ? 'Запросить код для входа' : 'Запросить код';
  await button(ruRequest).locator('xpath=ancestor::form').getByLabel('Почта', { exact: true }).fill(ownerEmail);
  await button(ruRequest).click();
  await text('Сервис временно недоступен.').waitFor();
  await selectLanguage('en');
  assert.equal(await text('Сервис временно недоступен.').count(), 0);
  assert.equal(await text(codeFailure).count(), 0);
  codeUnavailable = false;
  await emailForm.getByLabel('Email', { exact: true }).fill(ownerEmail);
  await button(requested).click();
  await text(required ? 'If sign-in by code is available for this address, you will receive an email.' :
    'Code requested. Check your email.').waitFor();

  const signIn = async (lang, good) => {
    const byCode = scenario === 'closed';
    const name = lang === 'en' ? (byCode ? 'Sign in with a code' : 'Sign in with password') :
      (byCode ? 'Войти по коду' : 'Войти по паролю');
    const form = button(name).locator('xpath=ancestor::form');
    await form.getByLabel(lang === 'en' ? 'Email' : 'Почта', { exact: true }).fill(ownerEmail);
    await form.locator('[name=credential]').fill(byCode ? (good ? goodCode : '9999') : (good ? goodPassword : 'wrong-password'));
    await button(name).click();
  };
  await signIn('en', false);
  await text(loginFailure).waitFor();
  await selectLanguage('ru');
  assert.equal(await text(loginFailure).count(), 0);
  await signIn('ru', false);
  await text('Войдите снова или проверьте данные для входа.').waitFor();
  await selectLanguage('en');
  assert.equal(await text('Войдите снова или проверьте данные для входа.').count(), 0);
  assert.equal(await text(loginFailure).count(), 0);
  await signIn('en', true);
  await main.getByRole('heading', { name: 'Your shops' }).waitFor();
  assert.equal(new URL(page.url()).search, '?lang=en');
  const shopLink = main.getByRole('link', { name: shop.name, exact: true });
  assert.equal(await shopLink.getAttribute('href'), '/shops/a?lang=en');
  await main.getByText(/ · Owner$/).waitFor();
  if (approved) {
    const links = main.getByRole('navigation', { name: '1sell service documents' });
    await links.getByText('Revision ' + manifest.version).waitFor();
    assert.deepEqual(await links.getByRole('link').evaluateAll(elements => elements.map(link => link.href).sort()),
      Object.values(documents).sort());
    const confirmations = main.getByRole('group', { name: 'Two confirmations for onboarding' });
    await confirmations.waitFor();
    for (const check of await confirmations.getByRole('checkbox').all()) assert.equal(await check.isChecked(), false);
    await text(manifest.party).waitFor();
    assert.ok(await button('Request a shop creation code').isDisabled());
  }
  if (scenario === 'closed') {
    assert.equal(await button('Request a shop creation code').count(), 0);
    assert.equal(await main.getByText('Register', { exact: true }).count(), 0);
  }
  await main.getByRole('link', { name: second.name, exact: true }).click();
  await main.getByRole('alert').getByText('Access denied.', { exact: true }).waitFor();
  await main.getByRole('link', { name: 'Shops and sign-in' }).click();
  await shopLink.click();
  await page.waitForURL('**/shops/a?lang=en');
  await main.getByRole('link', { name: 'My shops' }).click();
  await page.waitForURL(url => url.pathname === '/' && url.search === '?lang=en');
  await button('Sign out').click();
  await button(requested).waitFor();
  assert.equal(new URL(page.url()).search, '?lang=en');

  ownersShops = [shop];
  await signIn('en', true);
  await page.waitForURL('**/shops/a?lang=en');
  await button('Sign out').click();
  await button(requested).waitFor();
  assert.equal(new URL(page.url()).search, '?lang=en');
  await visit('/?lang=de');
  await main.getByRole('heading', { name: 'Кабинет продавца 1sell', exact: true }).waitFor();

  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.path), [
    ...Array(3).fill(required ? '/internal/v1/seller/login-code' : '/auth/signup'),
    ...Array(4).fill(scenario === 'closed' ? '/internal/v1/seller/login' : '/auth/login'),
  ]);
  assert.ok(calls.filter(call => call.method === 'POST').every(call =>
    !call.query && call.keys.every(key => ['email', 'otp_code', 'password'].includes(key))));
  assert.ok(requests.every(url => !url.includes(ownerEmail) && !url.includes('credential=') && !url.includes('display_language=')));
  assert.doesNotMatch(await main.innerText(), /HIDDEN_DIAGNOSTIC/);
  assert.deepEqual(pageErrors, []);
  console.log(`Chromium 320/390/1440 ${scenario}: language switching, response reset, shop redirects, sign-out and auth contract passed`);
});
