import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const mode = process.argv[2] ?? 'approved';
const documentOrigin = 'https://docs.fixture.invalid';
const settings = { approved: true, version: 'RU-' + 'П'.repeat(61),
  privacy: documentOrigin + '/privacy', offer: documentOrigin + '/offer', processing: documentOrigin + '/processing',
  tariffs: documentOrigin + '/tariffs', ai: documentOrigin + '/ai' };

switch (mode) {
  case 'approved': process.env.SELLER_LEGAL_NOTICES = JSON.stringify(settings); break;
  case 'invalid': process.env.SELLER_LEGAL_NOTICES = JSON.stringify({ ...settings, ai: 'http://docs.fixture.invalid/ai' }); break;
  case 'absent': delete process.env.SELLER_LEGAL_NOTICES; break;
  default: throw new Error('Unknown fixture mode');
}

const version = 'a'.repeat(64);
const shop = { tenant_id: 'a', name: 'Тестовый магазин', role: 'owner', operations: ['catalog.read', 'catalog.write'] };
const stub = createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname.replace(/^\/api\/v1/, '');
  const send = (data, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  if (path === '/meta/auth-config') return send({ auth_mode: 'otp+password' });
  if (path === '/seller/onboarding') return send({ domain: 'stores.fixture.invalid' });
  if (path === '/seller/shops') return send([shop]);
  if (path === '/seller/shops/a/access') return send(shop);
  if (path === '/seller/shops/a/catalog/detail') return send({
    external_id: 'sku', title: 'Синтетический товар', description_md: null, specifications: { version, values: {}, manual: {} },
    gallery: { version, items: [] }, variants: [], next_offset: null,
  });
  if (path === '/seller/shops/a/catalog/assistant') return send({
    version, enabled: true, actions: ['content'], reservations: { content: '3000' }, photo_ids: [],
  });
  return send({}, 404);
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const approved = mode === 'approved';
  await page.setViewportSize({ width: 390, height: 844 });
  let documentRequests = 0;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(documentOrigin + '/**', route => {
    documentRequests++;
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Синтетический документ</h1>' });
  });
  const capture = async name => {
    if (process.argv[3]) await page.screenshot({ path: join(process.argv[3], name + '.png') });
  };
  const documents = page.getByRole('navigation', { name: 'Документы сервиса 1sell' });
  const expectDocuments = async () => {
    assert.equal(await documents.count(), approved ? 1 : 0);
    if (approved) {
      await documents.getByText('Редакция ' + settings.version, { exact: true }).waitFor();
      const versionLines = await documents.locator('.seller-legal-version').evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
      assert.ok(versionLines > 1);
      const links = await documents.getByRole('link').evaluateAll(nodes =>
        nodes.map(node => ({ href: node.href, rel: node.rel })));
      assert.deepEqual(links, [settings.privacy, settings.offer, settings.processing, settings.tariffs, settings.ai]
        .map(href => ({ href, rel: 'noreferrer' })));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const expectServerMarkup = async () => {
    const response = await page.request.get(page.url());
    assert.equal(response.status(), 200);
    const html = await response.text();
    assert.equal(html.includes('<a href="' + settings.privacy + '" rel="noreferrer">'), approved);
    assert.equal(html.includes('class="seller-legal-version"'), approved);
    assert.equal(html.includes(settings.version), approved);
    assert.equal(html.includes('SELLER_LEGAL_NOTICES'), false);
  };
  await open('/');
  await expectServerMarkup();
  await page.getByRole('button', { name: 'Войти по коду', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Войти по паролю', exact: true }).waitFor();
  await expectDocuments();
  await page.getByText('Зарегистрироваться', { exact: true }).click();
  await page.getByRole('button', { name: 'Создать учётную запись', exact: true }).waitFor();
  assert.equal(await page.getByRole('checkbox').count(), 0);
  if (approved) {
    assert.ok(await documents.evaluate(nav => [...document.querySelectorAll('input[type=email], input[type=password]')]
      .every(input => nav.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING && !input.value)));
    const privacy = documents.getByRole('link', { name: 'Политика конфиденциальности' });
    await privacy.focus();
    await privacy.hover();
    assert.equal(documentRequests, 0);
    await capture('legal-before-login-390');
    await privacy.click();
    await page.waitForURL(settings.privacy);
    await page.getByRole('heading', { name: 'Синтетический документ' }).waitFor();
    assert.equal(documentRequests, 1);
  }

  await signIn('owner-a');
  await open('/shops/a/product?external_id=sku');
  await expectServerMarkup();
  await page.getByRole('heading', { name: 'Синтетический товар' }).waitFor();
  await expectDocuments();
  await page.getByText('Помощник для карточки', { exact: true }).click();
  const submit = page.getByRole('button', { name: 'Подготовить черновик', exact: true });
  const warning = /могут передаваться модели без маскирования\. Не вводите личные данные/;
  await page.getByText(warning).waitFor();
  assert.match(await submit.getAttribute('aria-describedby').then(id => page.evaluate(id =>
    document.getElementById(id).textContent, id)), warning);
  assert.equal(documentRequests, approved ? 1 : 0);
  assert.deepEqual(errors, []);
  if (approved) await capture('legal-product-390');
  console.log(`Chromium 390px: ${mode} runtime notices, SSR, authentication forms, cabinet, AI warning and user-triggered links passed`);
});
