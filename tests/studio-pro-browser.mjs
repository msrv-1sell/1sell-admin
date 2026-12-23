import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';
import { reverseKeys, studioDesign } from './studio-pro-fixture.mjs';

const profile = process.argv[2] ?? 'saas';
const visualDir = process.argv[3];
const releaseHistory = process.env.STUDIO_RELEASE_HISTORY_TEST === '1';
const actualPolicies = process.env.STUDIO_POLICY_FIXTURE
  ? JSON.parse(await readFile(process.env.STUDIO_POLICY_FIXTURE, 'utf8')) : undefined;
assert.ok(['saas', 'off', 'on-prem', 'private'].includes(profile));
process.env.INTEGRATION_ACCESS_MODE = profile === 'on-prem' ? 'on-prem' : 'saas';
process.env.STUDIO_PRO_UI_ENABLED = profile === 'off' ? '0' : '1';
process.env.STUDIO_PRO_LINKING_ENABLED = profile === 'on-prem' ? '1' : '0';
process.env.STUDIO_PRO_PURCHASE_ENABLED = '1';
process.env.STUDIO_PRO_RU_LISTING_URL = 'https://gitsell.ru.evil.invalid/not-approved';
const products = {
  a: [{ id: 'mug-a', title: 'Чашка из синтетического каталога', extra: 'private-test-field' },
    { id: 'plate-a', title: 'Тарелка из синтетического каталога' }],
  b: [{ id: 'mug-b', title: 'Товар другого магазина' }],
};
let draft = null;
const atelier = { id: 'atelier-paper', version: '1.0.0', publisher: 'Atelier Demo',
  name: { ru: 'Бумажное ателье', en: 'Atelier Paper' }, description: { ru: 'Демо', en: 'Demo' },
  countries: [], languages: ['ru', 'en'], license: 'MIT', kind: 'template', distribution: 'community',
  compatibility: 'appearance-v1', preset: { theme: 'soft', accent: '#9a3412', layout: 'editorial' } };
const studio = { ...atelier, id: 'studio-pro', publisher: 'ООО «Манжела»', license: 'Commercial', distribution: 'commercial',
  name: { ru: 'Студия Про', en: 'Studio Pro' } };
const initialPublication = profile === 'saas' ? { version: crypto.randomUUID(), template: atelier, design: null } : null;
const oldPublication = { version: crypto.randomUUID(), published_at: '2026-12-20T00:00:00Z' };
let published = initialPublication;
let prior = null;
let coreMode = 'normal';
let ownerCanWrite = true;
let providerCalls = 0;
let licenseStatus = profile === 'saas' ? 'confirmed' : 'unavailable';
let annualLicense = false;
let registration;
let mediaOrigin = null;
let historyMode = 'online';
let ownerChanged = false;
const unavailableRevision = { version: crypto.randomUUID(), design: studioDesign, release: '2.3.0' };
const archivedRevisions = [];
const history = () => releaseHistory ? [published, ...archivedRevisions, unavailableRevision] : [published, prior];
const deadline = offset => new Date(Date.now() + offset).toISOString();
const license = () => licenseStatus === 'unavailable' ? null : {
  status: licenseStatus, kind: licenseStatus === 'display_grace' || annualLicense ? 'term' : 'perpetual',
  display_allowed: licenseStatus !== 'revoked', publish_allowed: licenseStatus === 'confirmed',
  access_ends_at: licenseStatus === 'display_grace' ? deadline(-1000) : annualLicense ? deadline(120000) : null,
  display_until: licenseStatus === 'display_grace' ? deadline(120000) : annualLicense ? deadline(14 * 86400000) : null,
  updates_until: deadline(-1000), confirmation_expires_at: licenseStatus === 'revoked' ? null : deadline(60000),
  version: '1.0.0',
};
const calls = [];
const permissions = () => ['appearance.read', 'catalog.read', ...(ownerCanWrite ? ['appearance.write', 'appearance.publish'] : [])];
const shops = { a: 'Мастерская А', b: 'Мастерская Б' };
const defaultAppearance = { theme: 'classic', accent: '#2563eb', brand: null, headline: null, description: null,
  logo_url: null, cover_url: null, navigation: [] };
const releaseWire = () => {
  const revoked = historyMode === 'revoked';
  const continuity = historyMode === 'continuity';
  const proved = { ...license(), version: '2.4.0', status: revoked ? 'revoked' : 'confirmed',
    display_allowed: !revoked, publish_allowed: !revoked, ...(continuity && {
      source: 'continuity', confirmation_expires_at: null, updates_until: null,
    }) };
  if (historyMode === 'legacy') return { license: null, can_publish: false };
  const canPublish = Boolean(!revoked && published?.design);
  return { license: null, can_publish: canPublish,
    current_release_version: '2.5.0', publish_release_version: canPublish ? '2.4.0' : null,
    published_license: published?.design ? proved : null };
};
const fixtureState = () => ({ draft_version: draft?.version ?? null, draft: draft?.design ?? null,
  published_version: published?.version ?? null, published: published?.design ?? null,
  history: [...history().filter(Boolean).map(({ version, design, template, release }) => ({ version, published_at: '2026-12-22T00:00:00Z',
    storefront_id: design ? 'studio-pro' : template?.id ?? null,
    storefront_version: design ? release ?? '1.0.0' : template?.version ?? null,
    ...(releaseHistory && historyMode !== 'legacy' && { can_restore: release === '2.4.0' && historyMode !== 'revoked' }),
  })), oldPublication],
  can_publish: ownerCanWrite && licenseStatus !== 'display_grace' && licenseStatus !== 'revoked' &&
    (profile !== 'on-prem' || licenseStatus === 'confirmed'),
  can_restore_standard: Boolean(published), can_attach_license: profile === 'on-prem', license: license(),
  ...(releaseHistory && releaseWire()) });
const allProducts = design => new Set([design.hero.product_id, ...design.catalog.featured_product_ids,
  ...design.collections.flatMap(group => group.product_ids)]);
const suggested = { ...studioDesign, hero: { ...studioDesign.hero,
  title: { ru: 'Сделано вручную для вашего дома', en: 'Made by hand for your home' } } };

const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture.invalid');
  const json = (status, data = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reverseKeys(data)));
  };
  const path = /^(\/internal\/v1|\/api\/v1)\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  if (!path) return json(404);
  const [, prefix, tenant, route] = path;
  const session = req.headers.authorization;
  const staff = session === 'Bearer staff-a';
  const owner = session === 'Bearer owner';
  if (ownerChanged || (!owner && (!staff || tenant !== 'a'))) return json(403);
  if (route === '/access') {
    const operation = url.searchParams.get('operation');
    if (operation && !permissions().includes(operation)) return json(403);
    return json(200, { tenant_id: tenant, name: shops[tenant], role: staff ? 'staff' : 'owner', operations: permissions() });
  }
  if (route === '/appearance') return json(200, {
    ...(tenant === 'a' ? fixtureState() : { published_version: null, history: [] }),
    published: tenant === 'a' && published ? { ...defaultAppearance, storefront_id: published.design ? 'studio-pro' : published.template?.id ?? null,
      storefront_version: published.design ? published.release ?? '1.0.0' : published.template?.version ?? null } : null,
    draft: mediaOrigin ? { ...defaultAppearance, brand: shops[tenant], logo_url: '/media/owner-logo.png' } : null,
    media_origin: mediaOrigin,
  });
  if (route === '/appearance/storefront-policies') {
    if (actualPolicies) return json(200, actualPolicies);
    const policy = ({ id, version }, pair) => ({ id, version,
      saas: true, self_hosted: true, ai_ready: true, verified: false, storage: 'core_only',
      additional_data: pair, on_switch: pair, on_expiry: pair, retention: pair, export_instructions: pair,
    });
    return json(200, { schema_version: 1, items: [
      policy(atelier, { ru: 'Условия Ателье 1.0.0', en: 'Atelier policy 1.0.0' }),
      policy(studio, { ru: 'Условия Studio 1.0.0', en: 'Studio policy 1.0.0' }),
    ] });
  }
  if (route === '/appearance/storefronts') return json(200, { schema_version: 1, items: [atelier, studio] });
  if (route === '/catalog') return json(200, products[tenant]);
  if (prefix !== '/internal/v1' || !route.startsWith('/studio-design')) return json(404);
  const op = route.slice('/studio-design'.length);
  let body;
  if (req.method !== 'GET') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
  }
  calls.push({ tenant, op, body, method: req.method });
  if (coreMode === 'old') return json(404);
  if (staff) return json(403);
  if (op === '/products') return json(200, { products: products[tenant] });
  if (op === '') return json(200, tenant === 'a' ? fixtureState() :
    { draft: null, draft_version: null, published: null, published_version: null, history: [], can_publish: false });
  if (op === '/preview' && !body) return tenant === 'a' ? json(200, { design: studioDesign, products: products.a }) : json(404);
  if (op === '/preview') {
    const ids = allProducts(body.design);
    const matches = products[tenant].filter(item => ids.has(item.id));
    return ids.size === matches.length ? json(200, { design: body.design, products: matches }) : json(422);
  }
  if (tenant !== 'a') return json(403);
  if (op === '/validate') return body.draft_version === draft?.version && draft ?
    json(200, { valid: true, draft_version: draft.version }) : json(409);
  if (!ownerCanWrite) return json(403);
  if (op === '/license/start') {
    registration = { assignment_id: crypto.randomUUID(), code: '1sell-onprem-release-v1:' + 'b'.repeat(64), expires_at: deadline(14 * 60_000) };
    return json(201, registration);
  }
  if (op === '/license/confirm') {
    if (body.assignment_id !== registration?.assignment_id) return json(404);
    if (licenseStatus !== 'confirmed') return json(409);
    return json(200, fixtureState());
  }
  if (op === '/suggest') {
    if (coreMode === 'unavailable-model') return json(403);
    if (body.expected_draft_version !== (draft?.version ?? null)) return json(409);
    providerCalls++;
    return json(200, { design: suggested, key: 'must-not-reach-browser' });
  }
  if (op === '/draft') {
    if (body.expected_draft_version !== (draft?.version ?? null)) return json(409);
    if ([...allProducts(body.design)].some(id => !products.a.some(item => item.id === id))) return json(422);
    draft = { version: crypto.randomUUID(), design: body.design };
    return json(200, fixtureState());
  }
  if (body.expected_published_version !== (published?.version ?? null)) return json(409);
  if (body.confirmed !== true) return json(422);
  if (coreMode === 'expired' && (op === '/publish' || body.target_version)) {
    return json(422, { detail: { code: 'appearance_storefront_unavailable' } });
  }
  if (op === '/publish') {
    if (body.draft_version !== draft?.version || !draft) return json(409);
    if (releaseHistory && (historyMode === 'revoked' || body.expected_storefront_version !== '2.4.0')) return json(422);
    prior = published;
    if (releaseHistory) archivedRevisions.unshift(published);
    published = { version: crypto.randomUUID(), design: draft.design, ...(releaseHistory && { release: '2.4.0' }) };
    return json(200, fixtureState());
  }
  if (op === '/restore') {
    const selected = history().find(item => item?.version === body.target_version);
    if (!selected && body.target_version !== null) return json(404);
    if (releaseHistory && selected && (historyMode === 'revoked' || selected.release !== '2.4.0')) return json(422);
    prior = published;
    if (releaseHistory) archivedRevisions.unshift(published);
    published = { version: crypto.randomUUID(), design: selected?.design ?? null, release: selected?.release };
    return json(200, fixtureState());
  }
  return json(404);
});

await withLocalBrowser(stub, async ({ page, open: visit, signIn }) => {
  page.setDefaultTimeout(30_000);
  const root = '/shops/a/appearance/studio-pro';
  const button = name => page.getByRole('button', { name, exact: true });
  const review = submit => button('Review consequences · ' + submit).click();
  const confirmReplacement = () => page.getByLabel('Saving replaces the current Studio Pro draft.', { exact: false }).check();
  const download = async (label, filename) => {
    const pending = page.waitForEvent('download');
    await button(label).click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), filename);
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };
  const open = path => visit(path, { waitUntil: 'domcontentloaded' });
  const errors = [];
  const external = [];
  page.on('pageerror', err => { errors.push(err.message); console.error('Chromium page error', err.message); });
  page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:')) external.push(request.url()); });
  const capture = async name => {
    const overflow = await page.evaluate(() => {
      if (document.documentElement.scrollWidth <= innerWidth) return [];
      return [...document.querySelectorAll('main *')].filter(node => node.getBoundingClientRect().right > innerWidth + 1)
        .slice(0, 10).map(node => [node.nodeName, typeof node.className === 'string' ? node.className : '']);
    });
    assert.deepEqual(overflow, [], 'horizontal overflow at ' + name);
    if (visualDir) await page.screenshot({ path: join(visualDir, name + '.png'), style: 'nextjs-portal { display: none; }' });
  };

  assert.equal((await open(root)).status(), 404);
  await signIn('owner');
  if (releaseHistory) {
    const original = { version: crypto.randomUUID(), design: studioDesign, release: '2.4.0' };
    archivedRevisions.push(original);
    published = { version: crypto.randomUUID(), design: suggested, release: '2.4.0' };
    draft = { version: crypto.randomUUID(), design: suggested };
    licenseStatus = 'confirmed';
    const en = root + '?lang=en';
    const restore = 'Restore a previous appearance';
    const confirmRestore = () => page.getByLabel('I confirm restoring this version for customers');
    const historyChoices = () => page.locator('#studio-restore').locator('..').getByRole('combobox');
    const option = version => historyChoices().locator('option[value="' + version + '"]');
    const writes = () => calls.filter(call => call.op === '/restore' || call.op === '/publish');
    const atHistory = url => url.pathname + url.search + url.hash === en + '#studio-restore';

    await open('/shops/a/appearance?lang=en');
    const shortcut = page.getByRole('link', { name: 'Restore a revision in Studio Pro', exact: true });
    await shortcut.waitFor();
    assert.equal(await page.locator('option[value="' + original.version + '"]').count(), 0);
    await shortcut.click();
    await page.waitForURL(atHistory, { waitUntil: 'domcontentloaded' });
    for (const [locale, rights, unavailable, warning] of [
      ['ru', 'Право на показ', 'Право на последний выпуск для этого магазина не подтверждено.', 'Что изменится при смене витрины'],
      ['en', 'Display rights', 'Rights to the latest release have yet to be verified for this shop.', 'What changes when you switch storefronts'],
    ]) {
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        await open(root + '?lang=' + locale);
        const status = page.getByRole('region', { name: rights });
        await status.getByText('2.4.0', { exact: true }).waitFor();
        await status.getByText('2.5.0', { exact: true }).waitFor();
        await status.getByText(unavailable, { exact: true }).waitFor();
        if (locale === 'ru' && width === 390) {
          assert.ok(await status.getByText('Выпуск публикации', { exact: true }).evaluate(node => {
            const text = node.firstChild;
            const word = 'публикации';
            const start = node.textContent.indexOf(word);
            const range = document.createRange();
            range.setStart(text, start);
            range.setEnd(text, start + word.length);
            return range.getClientRects().length === 1;
          }));
        }
        await status.evaluate(node => node.scrollIntoView({ block: 'start' }));
        await capture('release-rights-' + locale + '-' + width);
        assert.ok(await option(unavailableRevision.version).isDisabled());
        await historyChoices().selectOption(original.version);
        const reviewButton = page.locator('#studio-restore').locator('..').getByRole('button', { name: locale === 'ru'
          ? 'Проверить последствия · Вернуться к предыдущему оформлению' : 'Review consequences · ' + restore });
        await reviewButton.and(page.locator(':enabled')).waitFor();
        await reviewButton.press('Enter');
        const title = page.getByRole('heading', { name: warning, exact: true, level: 3 });
        await title.waitFor();
        await page.waitForFunction(text => document.activeElement?.textContent === text, warning);
        await capture('release-restore-' + locale + '-' + width);
        assert.equal(writes().length, 0);
      }
    }

    await confirmRestore().check();
    await historyChoices().selectOption('default');
    await review(restore);
    assert.ok(!(await confirmRestore().isChecked()));
    await historyChoices().selectOption(original.version);
    await review(restore);
    await confirmRestore().check();
    const previous = published;
    published = { ...published, version: crypto.randomUUID() };
    await button(restore).click();
    await page.getByText(/Refresh the page and review the draft again/).waitFor();
    assert.equal(writes().length, 0);
    assert.deepEqual(published.design, previous.design);

    await open(en);
    await historyChoices().selectOption(original.version);
    await review(restore);
    await confirmRestore().check();
    ownerChanged = true;
    await button(restore).click();
    await page.getByText('This action is currently unavailable for this shop.', { exact: true }).waitFor();
    assert.equal(writes().length, 0);
    ownerChanged = false;

    await open(en);
    await historyChoices().selectOption(original.version);
    await review(restore);
    await confirmRestore().check();
    historyMode = 'revoked';
    await button(restore).click();
    await page.getByText('This action is currently unavailable for this shop.', { exact: true }).waitFor();
    assert.equal(writes().length, 0);
    await open(en);
    assert.ok(await option(original.version).isDisabled());
    await page.getByText('The refund ended display rights for this version.', { exact: true }).waitFor();

    historyMode = 'legacy';
    await open(en);
    assert.ok(await option(original.version).isDisabled());
    assert.equal(await page.getByText('Latest release', { exact: true }).count(), 0);
    await open('/shops/b/appearance/studio-pro?lang=en');
    assert.equal(await page.locator('option[value="' + original.version + '"]').count(), 0);
    await signIn('staff-a');
    assert.equal((await open(en)).status(), 404);
    await signIn('owner');

    historyMode = profile === 'on-prem' ? 'continuity' : 'online';
    await open(en);
    if (profile === 'on-prem') await page.getByText('Display and publishing are verified for this release on your installation.',
      { exact: true }).waitFor();
    await historyChoices().selectOption('default');
    await review(restore);
    await confirmRestore().check();
    await button(restore).click();
    await page.getByText('Previous appearance restored.', { exact: true }).waitFor();
    assert.equal(writes()[0].body.target_version, null);
    assert.equal(published.design, null);

    await open('/shops/a/appearance?lang=en');
    await shortcut.click();
    await page.waitForURL(atHistory, { waitUntil: 'domcontentloaded' });
    await page.getByText('Rights to the latest release have yet to be verified for this shop.', { exact: true }).waitFor();
    assert.equal(await button('Review consequences · Publish draft').count(), 0);
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.locator('#studio-restore').evaluate(node => node.scrollIntoView({ block: 'start' }));
      await capture('release-recover-from-standard-' + width);
    }
    await historyChoices().selectOption(original.version);
    await review(restore);
    await confirmRestore().check();
    await button(restore).click();
    const restored = page.getByText('Previous appearance restored.', { exact: true });
    await restored.waitFor();
    assert.equal(writes()[1].body.target_version, original.version);
    assert.deepEqual(published.design, studioDesign);
    assert.equal(published.release, '2.4.0');
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await restored.evaluate(node => node.scrollIntoView({ block: 'center' }));
      await capture('release-restored-' + width);
    }
    await review('Publish draft');
    await page.getByLabel('I confirm publishing this draft for customers').check();
    await button('Publish draft').click();
    await page.getByText('Appearance published.', { exact: true }).waitFor();
    assert.equal(writes()[2].body.expected_storefront_version, '2.4.0');
    assert.deepEqual(published.design, suggested);
    assert.equal(published.release, '2.4.0');
    assert.ok(await option(original.version).count());
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('Studio release history: confirmed 2.4 and unavailable 2.5, scoped restore, version-bound publish, conflict, refund, owner and legacy API · ' + profile);
    return;
  }
  if (profile === 'private') {
    mediaOrigin = 'https://studio-media.fixture.invalid'; // The fixture route below replaces this distinct origin.
    products.a[0].primary_image_url = '/media/owner-product.png';
    await page.route(mediaOrigin + '/media/owner-*.png', route => route.fulfill({ contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aIZ8AAAAASUVORK5CYII=', 'base64') }));
    await open(root + '?lang=en');
  } else {
    await open('/shops/a/appearance?lang=en');
  }
  if (profile === 'off') {
    assert.equal(await page.getByRole('link', { name: 'Preview with shop data' }).count(), 0);
    assert.equal((await open(root)).status(), 404);
    assert.equal(calls.length, 0);
    console.log('Studio flag off: no link or endpoint requests');
    return;
  }
  if (profile !== 'private') await page.getByRole('link', { name: 'Preview with shop data' }).click();
  await page.getByRole('heading', { name: 'Studio Pro', exact: true, level: 1 }).waitFor();
  await page.getByText('Ceramics for everyday living', { exact: true }).waitFor();
  if (profile === 'private') {
    const preview = page.locator('[data-studio-full-preview]').first();
    await preview.locator('.studio-product-card').first().waitFor();
    for (const [selector, name] of [['.studio-brand img', 'owner-logo'], ['.studio-hero-image img', 'owner-product']]) {
      const photo = preview.locator(selector).first();
      assert.equal(await photo.getAttribute('src'), mediaOrigin + '/media/' + name + '.png');
      await page.waitForFunction(({ selector }) => {
        const image = document.querySelector(selector);
        return image?.complete && image.naturalWidth > 0;
      }, { selector });
    }
    assert.equal(await preview.locator('.studio-cart-toggle').count(), 0);
    assert.equal(await preview.locator('a[href="/checkout"]').count(), 0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await preview.scrollIntoViewIfNeeded();
    await capture('private-en-preview-1440');
    await preview.locator('a[href="/product/mug-a"]').first().click();
    assert.ok(new URL(page.url()).pathname.endsWith('/studio-pro'));
    await preview.locator('.studio-back').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await preview.locator('.studio-back').click();
    await preview.locator('.studio-product-card').first().waitFor();
    await preview.locator('button.studio-language').click();
    await preview.locator('button.studio-search-toggle[aria-label="Поиск"]').waitFor();
    await open(root + '?lang=ru');
    await preview.locator('.studio-product-card').first().waitFor();
    await preview.scrollIntoViewIfNeeded();
    await capture('private-ru-preview-390');
    assert.deepEqual(errors, []);
    assert.ok(external.every(url => [mediaOrigin + '/media/owner-logo.png', mediaOrigin + '/media/owner-product.png'].includes(url)));
    assert.ok(calls.every(call => !['/suggest','/draft','/publish','/restore'].includes(call.op)));
    console.log('Private Studio renderer: actual package, real fixture catalog, in-preview navigation, no cart or checkout');
    return;
  }
  await page.getByText('Чашка из синтетического каталога', { exact: true }).first().waitFor();
  assert.equal(await page.locator('a[href*="gitsell.ru"]').count(), 0);
  assert.equal(await page.getByText('private-test-field').count(), 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture('en-preview-1440');
  await page.getByRole('heading', { name: 'Terms and prices in Russia' }).scrollIntoViewIfNeeded();
  await page.getByText('6,990 ₽', { exact: true }).waitFor();
  await capture('en-terms-1440');
  if (profile === 'on-prem') {
    await page.getByText('For a self-hosted shop', { exact: false }).waitFor();
    await button('Get a one-time code').click();
    const code = page.getByLabel('Linking code', { exact: true });
    assert.match(await code.inputValue(), /^1sell-onprem-release-v1:[a-f0-9]{64}$/);
    assert.ok(!page.url().includes('release-v1'));
    const subscriptions = page.getByRole('link', { name: 'My subscriptions on GitSell.ru' });
    assert.equal(await subscriptions.getAttribute('href'), 'https://gitsell.ru/account?tab=subscriptions');
    assert.equal(await subscriptions.getAttribute('target'), '_blank');
    await page.getByLabel('I confirm linking this purchase to this shop').check();
    await button('Check and confirm').click();
    await page.getByText('The link has yet to be verified.', { exact: false }).waitFor();
    licenseStatus = 'confirmed';
    await page.getByLabel('I confirm linking this purchase to this shop').check();
    await button('Check and confirm').click();
    await page.getByText('Perpetual use of the purchased version', { exact: true }).waitFor();
    await page.getByText('The update period has ended.', { exact: false }).waitFor();
    annualLicense = true;
    await open(root + '?lang=en');
    await page.getByText('Display until', { exact: true }).waitFor();
    await page.getByText('Grace period ends', { exact: true }).waitFor();
    annualLicense = false;
    assert.equal(await code.count(), 0);
    licenseStatus = 'display_grace';
    await open(root + '?lang=en');
    await page.getByText('Display grace period for the already published storefront', { exact: true }).waitFor();
    await page.getByText('Grace period ends', { exact: true }).waitFor();
    assert.equal(await button('Get a one-time code').count(), 0);
    licenseStatus = 'revoked';
    await open(root + '?lang=en');
    await page.getByText('The refund ended display rights for this version.', { exact: true }).waitFor();
    assert.equal(await button('Publish draft').count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('On-prem Studio linking: separate release code, pending and confirmed, update expiry, grace and refund');
    return;
  }
  await page.getByRole('link', { name: 'Русский', exact: true }).click();
  await page.getByRole('heading', { name: 'Студия Про' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('ru-preview-390');
  await page.setViewportSize({ width: 320, height: 740 });
  await capture('ru-preview-320');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(calls.some(call => call.op === '/products'));
  assert.equal(await page.locator('#studio-goal').count(), 1);
  await page.locator('#studio-goal').fill('Suggest a suitable heading');

  await button('Подготовить и скопировать задание').click();
  const task = JSON.parse(await page.locator('#studio-task').inputValue());
  assert.equal(task.output_schema, 'studio-design-v1');
  assert.deepEqual(task.products.map(item => item.id), ['mug-a', 'plate-a']);
  assert.ok(task.products.every(item => Object.keys(item).length === 2));
  assert.equal(providerCalls, 0);

  const ai = page.getByRole('region', { name: 'Предложить изменения с ИИ' });
  await ai.getByLabel('Что изменить').fill('Измените заголовок вручную');
  await ai.getByRole('button', { name: 'Предложить изменения с ИИ' }).click();
  assert.equal(providerCalls, 0);
  await ai.getByRole('checkbox').check();
  await ai.getByRole('button', { name: 'Предложить изменения с ИИ' }).click();
  await ai.getByRole('heading', { name: 'Предпросмотр предложения ИИ' }).waitFor();
  assert.equal(providerCalls, 1);
  assert.equal(draft, null);
  assert.equal(published, initialPublication);
  assert.equal(await page.getByText('must-not-reach-browser').count(), 0);
  await ai.getByRole('heading', { name: 'Предпросмотр предложения ИИ' }).scrollIntoViewIfNeeded();
  await capture('ru-ai-candidate-390');
  await ai.getByRole('button', { name: 'Сохранить результат в черновик' }).click();
  await button('Проверить черновик').waitFor();
  assert.deepEqual(draft.design, suggested);
  assert.equal(published, initialPublication);

  await open(root + '?lang=en');
  assert.deepEqual(await download('Download draft settings', 'studio-draft.json'), suggested);
  await button('Validate draft').click();
  await page.getByText('Draft passed validation.', { exact: true }).waitFor();
  const summary = page.locator('.storefront-review');
  for (const [locale, before, after, submit, afterGrace] of [
    ['en', 'Atelier Paper · 1.0.0', 'Studio Pro · 1.0.0', 'Publish draft',
      'Then the standard storefront takes over, and the design and draft are kept.'],
    ['ru', 'Бумажное ателье · 1.0.0', 'Студия Про · 1.0.0', 'Опубликовать черновик',
      'Затем включится базовая витрина, а дизайн и черновик сохранятся.'],
  ]) {
    if (locale === 'ru') await open(root + '?lang=ru');
    await button((locale === 'en' ? 'Review consequences' : 'Проверить последствия') + ' · ' + submit).click();
    const selection = summary.locator('.storefront-review-selection');
    await selection.getByText(before, { exact: true }).waitFor();
    await selection.getByText(after, { exact: true }).waitFor();
    await summary.locator('.storefront-review-summary p').filter({ hasText: afterGrace }).waitFor();
    const retention = actualPolicies?.items.find(item => item.id === 'studio-pro' && item.version === '1.0.0')?.retention[locale]
      ?? (locale === 'ru' ? 'Условия Studio 1.0.0' : 'Studio policy 1.0.0');
    const publisherLabel = locale === 'ru' ? 'Сведения поставщика' : 'Information from the publisher';
    const studioPolicy = summary.getByRole('region', { name: after });
    await studioPolicy.getByText(retention, { exact: true }).waitFor();
    await studioPolicy.getByText(publisherLabel + ' · ' + studio.publisher, { exact: true }).waitFor();
    assert.equal(await studioPolicy.locator('.storefront-policy-verified').count(), 0);
    const atelierPolicy = summary.getByRole('region', { name: before });
    await atelierPolicy.getByText(publisherLabel + ' · Atelier Demo', { exact: true }).waitFor();
    assert.equal(await atelierPolicy.locator('.storefront-policy-verified').count(), 0);
    assert.ok(await summary.locator('details').evaluateAll(nodes => nodes.every(node => !node.open)));
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await summary.locator('h3').evaluate(node => node.scrollIntoView({ block: 'start' }));
      const firstScreen = await summary.locator('.storefront-review-summary').evaluate(node => {
        const blocks = [...node.querySelectorAll('dt')];
        const details = [...node.querySelectorAll('dd p')];
        return [...blocks, ...details].every(item => {
          const rect = item.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= innerHeight;
        });
      });
      assert.ok(firstScreen, 'The names, key risks and copies should fit on the first screen at ' + width + ' ' + locale);
      await capture('atelier-to-studio-' + locale + '-' + width);
      await summary.locator('.storefront-policy-sources').evaluate(node => node.scrollIntoView({ block: 'center' }));
      await capture('atelier-to-studio-sources-' + locale + '-' + width);
    }
    await button(locale === 'ru' ? 'Отменить' : 'Cancel').click();
    assert.ok(calls.every(call => call.op !== '/publish'));
  }
  await open(root + '?lang=en');
  await review('Publish draft');
  await button('Cancel').click();
  assert.ok(calls.every(call => call.op !== '/publish'));
  await review('Publish draft');
  await button('Publish draft').click();
  assert.equal(published, initialPublication);
  await page.getByLabel('I confirm publishing this draft for customers').check();
  coreMode = 'expired';
  await button('Publish draft').click();
  await page.getByText('Publishing rights for this version are unavailable.', { exact: false }).waitFor();
  assert.equal(published, initialPublication);
  coreMode = 'normal';
  await page.getByLabel('I confirm publishing this draft for customers').check();
  await button('Publish draft').click();
  await page.getByText('Appearance published.', { exact: true }).waitFor();
  assert.deepEqual(published.design, suggested);

  assert.deepEqual(await download('Download published settings', 'studio-published.json'), suggested);
  const history = page.getByLabel('Version to restore');
  assert.match(await history.locator('option[value="' + initialPublication.version + '"]').textContent(), /Atelier Paper · 1\.0\.0/);
  assert.match(await history.locator('option[value="' + oldPublication.version + '"]').textContent(), /Storefront for this revision is unknown/);
  await history.selectOption('default');
  await review('Restore a previous appearance');
  await page.getByText(/Reset hides the current logo, navigation, copy and colours/).waitFor();
  await page.getByLabel('I confirm restoring this version for customers').check();
  await button('Restore a previous appearance').click();
  await page.getByText('Previous appearance restored.', { exact: true }).waitFor();
  assert.equal(published.design, null);

  await open(root + '?lang=en');
  const otherDesign = { ...studioDesign, hero: { ...studioDesign.hero, product_id: 'mug-b' } };
  await page.getByLabel('Design JSON').fill(JSON.stringify(otherDesign));
  await confirmReplacement();
  await page.getByRole('link', { name: 'Русский', exact: true }).click();
  await page.getByRole('heading', { name: 'Студия Про', exact: true }).waitFor();
  assert.equal(await page.getByLabel('JSON оформления').inputValue(), JSON.stringify(otherDesign));
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await page.getByRole('heading', { name: 'Studio Pro', exact: true }).waitFor();
  await confirmReplacement();
  await page.getByLabel('Design JSON').fill(JSON.stringify(otherDesign) + ' ');
  assert.ok(!(await page.getByLabel('Saving replaces the current Studio Pro draft.', { exact: false }).isChecked()));
  await confirmReplacement();
  await button('Save result as a draft').click();
  await page.getByText('Check the design schema, JSON size, and product IDs for this shop.', { exact: true }).waitFor();
  assert.deepEqual(draft.design, suggested);
  await page.getByLabel('Design JSON').fill(JSON.stringify(studioDesign));
  draft.version = crypto.randomUUID();
  await confirmReplacement();
  await button('Save result as a draft').click();
  await page.getByText('Refresh the page and review the draft again.', { exact: false }).waitFor();

  await open(root + '?lang=en');
  ownerCanWrite = false;
  await page.getByLabel('Design JSON').fill(JSON.stringify(studioDesign));
  await confirmReplacement();
  await button('Save result as a draft').click();
  await page.getByText('This action is currently unavailable for this shop.', { exact: true }).waitFor();
  ownerCanWrite = true;

  coreMode = 'unavailable-model';
  await open(root + '?lang=en');
  const aiEnglish = page.getByRole('region', { name: 'Suggest changes with AI' });
  await aiEnglish.getByLabel('Requested changes', { exact: true }).fill('Change accent colour');
  await aiEnglish.getByRole('checkbox').check();
  await aiEnglish.getByRole('button', { name: 'Suggest changes with AI' }).click();
  await aiEnglish.getByText('AI did not return a usable suggestion.', { exact: false }).waitFor();
  assert.equal(providerCalls, 1);
  await open(root + '?lang=en');
  await open('/shops/b/appearance/studio-pro?lang=en');
  await page.getByText('Товар другого магазина', { exact: true }).waitFor();
  assert.equal(await page.getByText('Чашка из синтетического каталога', { exact: true }).count(), 0);
  await signIn('staff-a');
  assert.equal((await open(root)).status(), 404);
  assert.equal((await open('/shops/b/appearance/studio-pro')).status(), 404);
  await signIn('owner');
  coreMode = 'old';
  await open(root + '?lang=en');
  await page.getByText('Saving drafts is currently unavailable.', { exact: true }).waitFor();
  assert.equal(await button('Publish draft').count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.ok(calls.every(call => !JSON.stringify(call).includes('private-test-field')));
  console.log('Studio Chromium: owner, second shop, staff, schema/JSONB, preview, agent, suggestion, stale revision, publish/restore, old Core');
});
