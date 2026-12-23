import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withLocalBrowser } from './local-browser.mjs';

const cards = [
  ['starter-basic', 'Базовая витрина', 'Starter Basic', '1sell', 'builtin', 'standard', '#2563eb'],
  ['atelier-paper', 'Бумажное ателье', 'Atelier Paper', 'Atelier Demo', 'community', 'editorial', '#9A3412'],
  ['studio-pro', 'Студия Про', 'Studio Pro', 'ООО «Манжела»', 'commercial', 'editorial', '#4338ca'],
  ['independent-demo', 'Независимая витрина', 'Independent Demo', 'Independent Demo', 'community'],
  ['future-layout', 'Будущая витрина', 'Future Layout', 'Future Demo', 'community', 'editorial', '#334455'],
].map(([id, ru, en, publisher, distribution, layout, accent]) => ({
  id, version: '1.0.0', publisher, name: { ru, en }, description: id === 'studio-pro' ? {
    ru: 'Журнальная компоновка с акцентом индиго. Платный шаблон доступен только для просмотра.',
    en: 'An editorial layout with an indigo accent. This paid template is available for preview only.',
  } : { ru: 'Описание витрины', en: 'Storefront description' },
  countries: id === 'future-layout' ? ['US'] : [], languages: ['ru', 'en'],
  license: distribution === 'commercial' ? 'Commercial' : 'MIT', kind: layout ? 'template' : 'standalone', distribution,
  compatibility: id === 'future-layout' ? 'appearance-v2' : 'appearance-v1',
  preset: layout ? { theme: id === 'atelier-paper' ? 'soft' : 'classic', accent, layout } : null,
}));
const [starter, atelier, studio, independent] = cards;
const platform = { core: '0.1.45', connector_api: '1', appearance: 'appearance-v1' };
const onPrem = process.env.INTEGRATION_ACCESS_MODE === 'on-prem';
let licensed = false;
let installedStudio = studio;
let reportVersions = true;
let policyMode = 'ready';
let policyRevision = 'A';
let publicationCalls = 0;
const textPair = (ru, en) => ({ ru, en });
const policy = (id, version, overrides = {}) => ({ id, version, saas: true, self_hosted: true, ai_ready: false,
  verified: id === 'starter-basic', storage: 'core_only',
  additional_data: textPair('Тестовые настройки', 'Fixture settings'),
  on_switch: textPair('Порядок смены ' + policyRevision, 'Switch policy ' + policyRevision),
  on_expiry: textPair('Срок закончился', 'Fixture expiry'),
  retention: textPair('Оператор, 21 день', 'Hosting operator, 21 days'),
  export_instructions: textPair('Скачайте файл у оператора', 'Download from the operator'), ...overrides });

const seed = {
  theme: 'classic', accent: '#2667bb', brand: 'Лавка Чайка', headline: 'Посуда ручной работы', description: 'Коллекция для дома',
  logo_url: '/media/a/logo.png', cover_url: '/media/a/cover.png', navigation: [{ target: 'catalog', label: 'Вся посуда' }],
};
const baseline = randomUUID();
const shops = {
  a: { name: 'Чайка', draft: null, draft_version: null, published: seed, published_version: baseline, history: [{ version: baseline, settings: seed }] },
  b: { name: 'Другой магазин', draft: null, draft_version: null, published: null, published_version: null, history: [] },
};
let catalogMode = 'ready';
let conflict = false;
let saves = 0;
const savedRequests = [];
const operations = ['appearance.read', 'appearance.write', 'appearance.publish'];
const initialSettings = () => ({ ...seed, brand: null, headline: null, description: null, logo_url: null, cover_url: null, navigation: [] });
const stub = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(url.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, path] = match;
  const shop = shops[tenant];
  const owner = req.headers.authorization === 'Bearer owner-' + tenant;
  const reader = tenant === 'a' && req.headers.authorization === 'Bearer reader';
  if (!owner && !reader) return send(403, {});
  if (path === '/access') return send(200, {
    tenant_id: tenant, name: shop.name, role: owner ? 'owner' : 'staff', operations: owner ? operations : ['appearance.read'],
    ...(reportVersions ? { extension_compatibility: platform } : {}),
  });
  if (path === '/appearance/storefronts') {
    if (catalogMode === 'old') return send(404, {});
    if (catalogMode === 'error') return send(503, {});
    if (catalogMode === 'empty') return send(200, { schema_version: 1, items: [] });
    if (catalogMode === 'unsupported') return send(200, { schema_version: 2, items: cards });
    const items = (catalogMode === 'removed' ? cards.filter(card => card !== atelier) : cards)
      .map(card => onPrem && card === studio ? { ...installedStudio, selectable: licensed && tenant === 'a' } : card);
    return send(200, { schema_version: 1, items });
  }
  if (path === '/appearance/storefront-policies') {
    if (policyMode === 'error') return send(503, {});
    if (policyMode === 'old') return send(404, {});
    return send(200, { schema_version: 1, items: [
      policy(starter.id, starter.version), policy(atelier.id, atelier.version),
      policy(studio.id, '1.0.0', { additional_data: textPair('Старая версия', 'Old Studio version') }),
      policy(studio.id, '1.1.0', { additional_data: textPair('Новая версия', 'Exact new Studio version') }),
      policy(independent.id, '0.9.0', { storage: 'unknown', saas: false,
        retention: textPair('Срок хранения 0.9.0 неизвестен', 'Retention for 0.9.0 is unknown'),
        export_instructions: textPair('Выгрузка 0.9.0 неизвестна', 'Export for 0.9.0 is unknown') }),
      policy(independent.id, independent.version, { storage: 'external', saas: false }),
    ] });
  }
  const state = () => ({ ...shop, history: shop.history.map(({ version, settings }) => ({ version,
    published_at: '2026-12-14T05:30:00Z', ...(policyMode === 'old' ? {} : {
      storefront_id: settings.storefront_id ?? null, storefront_version: settings.storefront_version ?? null,
    }),
  })),
    media_origin: 'http://127.0.0.1:' + stub.address().port });
  if (path === '/appearance') return send(200, state());
  if (!owner || req.method === 'GET') return send(403, {});
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (path === '/appearance/draft') {
    const { expected_draft_version, settings } = body;
    if (conflict || expected_draft_version !== shop.draft_version) return send(409, {});
    assert.ok(!Object.hasOwn(settings, 'layout'));
    if (settings.storefront_id || settings.storefront_version) {
      const card = (settings.storefront_id === studio.id ? [installedStudio] : cards)
        .find(card => card.id === settings.storefront_id && card.version === settings.storefront_version);
      if (!card || card.kind === 'standalone' || card.compatibility !== 'appearance-v1' ||
          (card.distribution === 'commercial' && !(onPrem && licensed && tenant === 'a'))) {
        return send(422, { error: { code: 'appearance_storefront_unavailable' } });
      }
      assert.ok(settings.theme && settings.accent);
    } else if (Object.hasOwn(settings, 'storefront_id')) {
      assert.equal(settings.storefront_id, null);
      assert.equal(settings.storefront_version, null);
    } else assert.ok(!Object.hasOwn(settings, 'storefront_version'));
    saves += 1;
    savedRequests.push(structuredClone(settings));
    shop.draft = settings;
    shop.draft_version = randomUUID();
    return send(200, state());
  }
  if (path === '/appearance/publish' || path === '/appearance/restore') {
    publicationCalls++;
    if (body.expected_published_version !== shop.published_version || !body.confirmed) return send(409, {});
    if (path.endsWith('/publish') && body.draft_version !== shop.draft_version) return send(409, {});
    if (path.endsWith('/publish') && shop.draft?.storefront_id === studio.id && (!licensed || tenant !== 'a')) {
      return send(422, { error: { code: 'appearance_storefront_unavailable' } });
    }
    shop.published = path.endsWith('/publish') ? shop.draft : body.target_version
      ? shop.history.find(item => item.version === body.target_version).settings : initialSettings();
    shop.published_version = randomUUID();
    shop.history.unshift({ version: shop.published_version, settings: shop.published });
    return send(200, state());
  }
  return send(404, {});
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cover = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="340"><rect width="600" height="340" fill="#e1cfb8"/><circle cx="300" cy="170" r="95" fill="#a66446"/></svg>';
  await page.route('http://127.0.0.1:' + stub.address().port + '/media/**',
    route => route.fulfill({ contentType: 'image/svg+xml', body: cover }));
  const path = '/shops/a/appearance';
  const button = name => page.getByRole('button', { name, exact: true });
  const label = name => page.getByLabel(name, { exact: true });
  const visible = locator => locator.waitFor({ state: 'visible' });
  const text = value => page.getByText(value, { exact: true });
  const dialog = page.getByRole('dialog');
  const review = submit => button('Review consequences · ' + submit).click();
  const confirmDraft = () => label('I reviewed the consequences for the selected storefront').check();
  const withoutOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const intactTerms = async term => {
    const terms = page.locator('.storefront-card dt').filter({ hasText: new RegExp('^' + term + '$') });
    assert.equal(await terms.count(), cards.length);
    assert.ok(await terms.evaluateAll(nodes => nodes.every(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getClientRects().length === 1;
    })));
  };
  const capture = async (name, fullPage = true) => {
    if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], name + '.png'), fullPage,
      style: 'nextjs-portal { display: none; }' });
  };
  await signIn('owner-a');
  const previewScripts = url => url.hostname === '127.0.0.1' && url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js');
  for (const [locale, heading, previewLabel, close] of [
    ['ru', 'Каталог витрин', 'Предпросмотр', 'Закрыть предпросмотр'],
    ['en', 'Storefront catalog', 'Preview', 'Close preview'],
  ]) {
    const starterPreview = button(previewLabel + ' · ' + starter.name[locale]);
    const atelierPreview = button(previewLabel + ' · ' + atelier.name[locale]);
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const scriptDelay of [150, 600]) {
        const scripts = Promise.withResolvers();
        const holdScripts = async route => {
          await scripts.promise;
          await route.continue();
        };
        await page.route(previewScripts, holdScripts);
        try {
          await open(path + '?lang=' + locale, { waitUntil: 'commit' });
          await visible(page.getByRole('main').getByRole('heading', { name: heading }));
          await withoutOverflow();
          assert.ok(await starterPreview.isDisabled(), 'The server-rendered preview must wait for hydration');
          await delay(scriptDelay);
        } finally {
          scripts.resolve();
          await page.unroute(previewScripts, holdScripts);
        }
        await visible(starterPreview.and(page.locator(':enabled')));
        await starterPreview.press('Enter');
        await visible(dialog.getByRole('heading', { name: starter.name[locale], exact: true }));
        const starterPolicy = dialog.getByRole('region', { name: starter.name[locale] + ' · 1.0.0' });
        await visible(starterPolicy.getByText(locale === 'ru' ? 'Сведения поставщика · 1sell' : 'Information from the publisher · 1sell'));
        await visible(starterPolicy.getByText(locale === 'ru' ? 'Сведения проверены 1sell' : 'Verified by 1sell', { exact: true }));
        await capture(`hydrated-${locale}-${width}-${scriptDelay}-keyboard`, false);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await starterPreview.click();
        await visible(dialog.getByRole('heading', { name: starter.name[locale], exact: true }));

        // Close and reopen in the same task so the native close event is still queued.
        await page.evaluate(async ({ closeLabel, nextLabel }) => {
          const modal = document.querySelector('.storefront-dialog');
          const closeButton = [...modal.querySelectorAll('button')].find(item => item.textContent === closeLabel);
          const nextButton = [...document.querySelectorAll('.storefront-card button')].find(item => item.ariaLabel === nextLabel);
          const closed = new Promise(resolve => modal.addEventListener('close', resolve, { once: true }));
          closeButton.click();
          nextButton.click();
          await closed;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, { closeLabel: close, nextLabel: previewLabel + ' · ' + atelier.name[locale] });
        assert.ok(await dialog.getByRole('heading', { name: atelier.name[locale], exact: true }).isVisible(),
          'The queued close event must leave the next preview open');
        await visible(dialog.getByText(seed.headline, { exact: true }));
        await capture(`hydrated-${locale}-${width}-${scriptDelay}-next-card`, false);
        await button(close).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    }
  }
  console.log('Chromium: hydration delay 150/600 ms, Enter, click and queued close, RU/EN at 390/1440 passed');
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await open(path);
    await visible(page.getByRole('heading', { name: 'Каталог витрин' }));
    assert.equal(await page.getByRole('article').count(), cards.length);
    await withoutOverflow();
    await intactTerms('Совместимость');
    await capture('gallery-ru-' + width);
    await button('Предпросмотр · ' + atelier.name.ru).click();
    await visible(dialog.getByText(seed.headline, { exact: true }));
    assert.equal(await dialog.locator('[data-layout=editorial] img').count(), 2);
    await dialog.getByRole('button', { name: 'Телефон', exact: true }).click();
    assert.equal(await dialog.locator('.appearance-preview-mobile').count(), 1);
    await withoutOverflow();
    await capture('editorial-ru-' + width, false);
    await button('Закрыть предпросмотр').click();
  }
  assert.equal(saves, 0);
  await page.setViewportSize({ width: 320, height: 800 });
  await intactTerms('Совместимость');
  await withoutOverflow();
  await capture('gallery-ru-320');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Язык интерфейса · English' }).click();
  await visible(page.getByRole('heading', { name: 'Storefront catalog' }));
  await intactTerms('Compatibility');
  await capture('gallery-en-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await withoutOverflow();
  await capture('gallery-en-1440');
  await page.setViewportSize({ width: 320, height: 800 });
  await intactTerms('Compatibility');
  await withoutOverflow();
  await capture('gallery-en-320');
  await page.setViewportSize({ width: 390, height: 844 });
  await label('Search by name or publisher').fill('Atelier Demo');
  assert.equal(await page.getByRole('article').count(), 1);
  await label('Storefront type').selectOption('standalone');
  await visible(text('No storefronts match these filters.'));
  await button('Clear filters').click();
  await label('Availability terms').selectOption('commercial');
  assert.equal(await page.getByRole('article').count(), 1);
  await button('Preview · Studio Pro').click();
  await visible(dialog.getByText(/Core has not confirmed/));
  assert.equal(await button('Choose for draft').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await button('Clear filters').click();
  await label('Country').selectOption('US');
  assert.equal(await page.getByRole('article').count(), cards.length);
  await label('Compatible versions only').check();
  assert.equal(await page.getByRole('article').count(), cards.length - 1);
  await label('Compatible versions only').uncheck();
  await button('Preview · Future Layout').click();
  await visible(dialog.getByText(/version is incompatible/));
  await visible(dialog.locator('.storefront-review-summary').getByText(/whether data outside 1sell will be kept/));
  assert.equal(await button('Choose for draft').count(), 0);
  await button('Close preview').click();
  shops.a.published = { ...seed, storefront_id: independent.id, storefront_version: '0.9.0' };
  for (const { locale, preview, source, unknownPublisher, unknownFields, risk, externalFields, extra, detailsLabel } of [
    { locale: 'ru', preview: 'Предпросмотр', source: 'Сведения поставщика', unknownPublisher: 'Имя поставщика этой версии неизвестно',
      unknownFields: ['Срок хранения 0.9.0 неизвестен', 'Выгрузка 0.9.0 неизвестна', 'Неизвестно'],
      risk: 'Сохранность данных вне 1sell неизвестна. Перед сменой уточните у поставщика, как сделать копию.',
      externalFields: ['Внешнее хранилище', 'Оператор, 21 день', 'Порядок смены A', 'Скачайте файл у оператора'],
      extra: 'Тестовые настройки', detailsLabel: 'Подробности декларации' },
    { locale: 'en', preview: 'Preview', source: 'Information from the publisher', unknownPublisher: 'Publisher name for this version is unknown',
      unknownFields: ['Retention for 0.9.0 is unknown', 'Export for 0.9.0 is unknown', 'Unknown'],
      risk: 'It is unknown whether data outside 1sell will be kept. Ask the publisher how to make a copy before switching.',
      externalFields: ['External storage', 'Hosting operator, 21 days', 'Switch policy A', 'Download from the operator'],
      extra: 'Fixture settings', detailsLabel: 'Declaration details' },
  ]) {
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await open(path + '?lang=' + locale);
      const opener = button(preview + ' · ' + independent.name[locale]);
      await visible(opener.and(page.locator(':enabled')));
      await opener.press('Enter');
      const older = dialog.getByRole('region', { name: independent.name[locale] + ' · 0.9.0' });
      const current = dialog.getByRole('region', { name: independent.name[locale] + ' · 1.0.0' });
      await visible(older.getByText(source + ' · ' + unknownPublisher, { exact: true }));
      for (const field of unknownFields) await visible(older.getByText(field, { exact: true }));
      await visible(dialog.locator('.storefront-review-summary').getByText(risk, { exact: true }));
      assert.equal(await dialog.getByText(risk, { exact: true }).count(), 1);
      await visible(current.getByText(source + ' · ' + independent.publisher, { exact: true }));
      for (const field of externalFields) {
        await visible(current.getByText(field, { exact: true }));
        assert.equal(await current.getByText(field, { exact: true }).count(), 1);
      }
      assert.equal(await dialog.locator('.storefront-policy-verified').count(), 0);
      assert.equal(await dialog.getByRole('button', { name: /Choose for draft|Выбрать для черновика/ }).count(), 0);
      await withoutOverflow();
      await current.locator('.storefront-policy-publisher').evaluate(element => element.scrollIntoView({ block: 'center' }));
      await capture('source-external-' + locale + '-' + width, false);
      const disclosure = current.locator('summary').filter({ hasText: detailsLabel });
      await disclosure.press('Enter');
      await visible(current.getByText(extra, { exact: true }));
      await disclosure.press('Enter');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }
  }
  shops.a.published = seed;
  await open(path + '?lang=en');

  const headline = label('Homepage headline');
  await headline.fill('Новая коллекция');
  await page.getByRole('link', { name: 'Interface language · Русский' }).click();
  await page.getByRole('heading', { name: 'Каталог витрин' }).waitFor();
  await page.getByRole('link', { name: 'Язык интерфейса · English' }).click();
  assert.equal(await headline.inputValue(), 'Новая коллекция');
  await button('Preview · Atelier Paper').click();
  await visible(dialog.getByText('Новая коллекция', { exact: true }));
  await button('Choose for draft').click();
  await visible(text(/edit the theme and accent before saving/));
  await page.waitForFunction(() => document.activeElement?.id === 'appearance-settings-title');
  assert.equal(await headline.inputValue(), 'Новая коллекция');
  assert.equal(await label('Theme').inputValue(), 'soft');
  assert.equal(await label('Accent color').inputValue(), '#9a3412');
  await label('Theme').selectOption('classic');
  await label('Accent color').fill('#224466');
  await button('Save draft').click();
  assert.equal(saves, 0);
  const reviewCheck = label('I reviewed the consequences for the selected storefront');
  await reviewCheck.check();
  await label('Shop name').fill(seed.brand + ' ');
  assert.ok(!(await reviewCheck.isChecked()));
  await label('Shop name').fill(seed.brand);
  await reviewCheck.check();
  await label('Accent color').fill('#335577');
  assert.ok(!(await reviewCheck.isChecked()));
  await label('Accent color').fill('#224466');
  await reviewCheck.check();
  await label('Remove logo').check();
  assert.ok(!(await reviewCheck.isChecked()));
  await label('Remove logo').uncheck();
  await confirmDraft();
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.storefront_id, atelier.id);
  assert.equal(shops.a.draft.storefront_version, atelier.version);
  assert.equal(shops.a.draft.theme, 'classic');
  assert.equal(shops.a.draft.accent, '#224466');
  for (const key of ['brand', 'description', 'logo_url', 'cover_url', 'navigation']) assert.deepEqual(shops.a.draft[key], seed[key]);
  assert.equal(shops.a.draft.headline, 'Новая коллекция');
  assert.equal(shops.a.published_version, baseline);
  await label('Accent color').fill('#335577');
  conflict = true;
  await button('Save draft').click();
  await visible(text(/appearance version has changed/));
  assert.equal(await label('Accent color').inputValue(), '#335577');
  conflict = false;
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.accent, '#335577');
  assert.equal(shops.a.draft.theme, 'classic');
  await review('Publish draft');
  const details = page.locator('.storefront-review details').first();
  assert.ok(!(await details.evaluate(element => element.open)));
  await visible(page.getByRole('region', { name: 'Atelier Paper · 1.0.0' })
    .getByText('Information from the publisher · Atelier Demo', { exact: true }));
  await button('Cancel').click();
  assert.equal(publicationCalls, 0);
  await review('Publish draft');
  await label('I reviewed this version in the preview').check();
  policyRevision = 'B';
  await button('Publish draft').click();
  await visible(text(/appearance version has changed/));
  assert.equal(publicationCalls, 0);
  await open(path + '?lang=en');
  await review('Publish draft');
  assert.ok(!(await label('I reviewed this version in the preview').isChecked()));
  await details.locator('summary').click();
  await visible(text('Switch policy B'));
  await label('I reviewed this version in the preview').check();
  await capture('policy-publish-en-390', false);
  await button('Publish draft').click();
  await visible(text('Appearance published.'));
  assert.equal(shops.a.published.storefront_id, atelier.id);
  assert.equal(shops.b.published, null);
  const history = label('Version to restore');
  assert.match(await history.locator('option[value="' + baseline + '"]').textContent(), /Standard storefront/);
  await history.selectOption(baseline);
  await review('Restore appearance');
  await label('Replace the current storefront appearance').check();
  await label('Version to restore').selectOption('default');
  assert.equal(await label('Replace the current storefront appearance').count(), 0);
  await review('Restore appearance');
  await visible(text(/Reset hides the current logo, navigation, copy and colours/));
  assert.ok(!(await label('Replace the current storefront appearance').isChecked()));
  await button('Cancel').click();
  assert.equal(publicationCalls, 1);
  await label('Version to restore').selectOption(baseline);
  await review('Restore appearance');
  await label('Replace the current storefront appearance').check();
  await button('Restore appearance').click();
  await visible(text('Appearance restored.'));
  assert.deepEqual(shops.a.published, seed);
  assert.match(await history.locator('option', { hasText: 'Atelier Paper' }).textContent(), /Atelier Paper · 1\.0\.0/);
  const oldPolicyMode = policyMode;
  policyMode = 'old';
  await open(path + '?lang=en');
  assert.ok(await history.locator('option', { hasText: 'Storefront for this revision is unknown' }).count() >= 1);
  policyMode = oldPolicyMode;

  catalogMode = 'removed';
  await open(path + '?lang=en');
  await visible(text(/saved template version is unavailable/).first());
  assert.ok(await button('Save draft').isDisabled());
  assert.equal(await page.getByRole('group', { name: 'Storefront preview' }).getAttribute('data-layout'), 'standard');
  await button('Preview · Starter Basic').click();
  await button('Choose for draft').click();
  await confirmDraft();
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.equal(shops.a.draft.storefront_id, starter.id);
  assert.equal(savedRequests.at(-1).accent, '#2563eb');
  assert.equal(savedRequests.at(-1).theme, 'classic');
  assert.equal(shops.a.draft.brand, seed.brand);

  if (onPrem) {
    assert.equal(await page.getByRole('link', { name: '1sell · GitSell.tech', exact: true }).getAttribute('href'),
      'https://gitsell.tech/platform/1sell');
    catalogMode = 'ready';
    licensed = true;
    for (const version of ['1.0.0', '1.1.0']) {
      installedStudio = { ...studio, version };
      for (const [locale, notice] of [['ru', 'Доступ подтверждён для этого магазина'], ['en', 'Access confirmed for this shop']]) {
        await open(path + '?lang=' + locale);
        const card = page.getByRole('article', { name: studio.name[locale], exact: true });
        await visible(card.getByText(notice, { exact: true }));
        assert.equal(await card.getByText(version, { exact: true }).count(), 1);
        assert.equal(await card.getByText(studio.description[locale], { exact: true }).count(), 0);
      }
    }
    await button('Preview · Studio Pro').click();
    await visible(dialog.getByText('Access confirmed for this shop'));
    await button('Choose for draft').click();
    await label('Accent color').fill('#457789');
    await confirmDraft();
    await button('Save draft').click();
    await visible(text('Draft saved.'));
    await review('Publish draft');
    await page.locator('.storefront-review details summary[aria-label*="Studio Pro · 1.1.0"]').click();
    await visible(text('Exact new Studio version'));
    assert.equal(await text('Old Studio version').count(), 0);
    await label('I reviewed this version in the preview').check();
    await button('Publish draft').click();
    await visible(text('Appearance published.'));
    const licensedSettings = structuredClone(shops.a.published);
    assert.equal(licensedSettings.storefront_id, studio.id);
    assert.equal(licensedSettings.storefront_version, '1.1.0');
    assert.equal(licensedSettings.accent, '#457789');
    assert.deepEqual(licensedSettings.navigation, seed.navigation);

    await signIn('reader');
    await open(path + '?lang=en');
    await button('Preview · Studio Pro').click();
    await visible(dialog.getByText('Access confirmed for this shop'));
    assert.equal(await button('Choose for draft').count(), 0);
    await signIn('owner-b');
    await open('/shops/b/appearance?lang=en');
    await visible(page.getByRole('article', { name: studio.name.en }).getByText(studio.description.en));
    await button('Preview · Studio Pro').click();
    await visible(dialog.getByText(/Core has not confirmed/));
    assert.equal(await button('Choose for draft').count(), 0);
    assert.doesNotMatch(await page.content(), /Лавка Чайка/);

    await signIn('owner-a');
    await open(path + '?lang=en');
    await label('Accent color').fill('#345678');
    const previousSaves = saves;
    licensed = false;
    await button('Save draft').click();
    await visible(text(/saved template version is unavailable/).first());
    assert.equal(saves, previousSaves);
    assert.deepEqual(shops.a.published, licensedSettings);
    await open(path + '?lang=en');
    await visible(text(/published template is unavailable/));
    assert.equal(await page.getByRole('group', { name: 'Storefront preview' }).getAttribute('data-layout'), 'standard');
    assert.ok(await button('Save draft').isDisabled());
    await button('Use standard layout').click();
    await button('Use standard layout').click();
    await confirmDraft();
    await button('Save draft').click();
    await visible(text('Draft saved.'));
    assert.equal(shops.a.draft.storefront_id, null);
    assert.equal(shops.a.draft.storefront_version, null);
    const { storefront_id, storefront_version, ...customization } = licensedSettings;
    assert.deepEqual(shops.a.draft, { ...customization, storefront_id: null, storefront_version: null });
    assert.deepEqual(shops.a.published, licensedSettings);
  }

  await signIn('reader');
  await open(path + '?lang=en');
  await visible(text(/need appearance editing access/));
  await button('Preview · Starter Basic').click();
  assert.equal(await button('Choose for draft').count(), 0);
  assert.equal(await button('Publish draft').count(), 0);
  await open('/shops/b/appearance');
  await visible(page.getByRole('alert').getByText('Доступ запрещён.'));
  assert.doesNotMatch(await page.content(), /Лавка Чайка/);
  await signIn('owner-b');
  for (const [mode, message] of [
    ['old', /Core version does not support/], ['error', /catalog is temporarily unavailable/],
    ['empty', /no storefronts in the catalog yet/], ['unsupported', /catalog version is unsupported/],
  ]) {
    catalogMode = mode;
    await open('/shops/b/appearance?lang=en');
    await visible(text(message));
    assert.equal(await page.getByRole('article').count(), 0);
    assert.doesNotMatch(await page.content(), /Лавка Чайка/);
  }
  catalogMode = 'ready';
  reportVersions = false;
  await open('/shops/b/appearance?lang=en');
  await visible(text('Core did not report its appearance version.'));
  await label('Compatible versions only').check();
  await visible(text('No storefronts match these filters.'));
  await label('Compatible versions only').uncheck();
  await button('Preview · Starter Basic').click();
  await visible(button('Choose for draft'));
  await button('Close preview').click();
  policyMode = 'error';
  await open('/shops/b/appearance?lang=en');
  await button('Preview · Starter Basic').click();
  await visible(text(/storefront policy is currently unavailable/));
  await visible(dialog.locator('.storefront-review-summary').getByText(/whether data outside 1sell will be kept/));
  assert.equal(await dialog.locator('.storefront-policy-publisher, .storefront-policy-verified').count(), 0);
  await button('Close preview').click();
  policyMode = 'old';
  catalogMode = 'old';
  await open('/shops/b/appearance?lang=en');
  await label('Shop name').fill('Legacy shop');
  await button('Save draft').click();
  await visible(text('Draft saved.'));
  assert.ok(!Object.hasOwn(shops.b.draft, 'storefront_id'));
  assert.deepEqual(errors, []);
  console.log('Chromium: storefront gallery, RU/EN, desktop/phone, filtering, preview, draft, publish, rollback, access and older Core passed');
});
