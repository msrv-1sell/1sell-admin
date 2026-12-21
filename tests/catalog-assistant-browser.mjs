import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { withLocalBrowser } from './local-browser.mjs';

const first = 'b'.repeat(64);
const second = 'c'.repeat(64);
const video = 'd'.repeat(64);
const webp = 'UklGRjADAABXRUJQVlA4ICQDAABQIACdASpAAbQAPrFYqU6nJSQiIpQ5COAWCWdu4XCA8GGXDom0TXbzOIv6jsY/zSZlUSWbDbYbbDbYbbDbYbbDbYbbDbYe0ZGueM3Syyqe0+r2Q1IrYmz8kpYpG2G2w2TnRYDRLf0wXuwjNCPWJYdjA1Grlof1LjEA8+JbWN0+a8HUqUh++ZOrgBpZwAvcFX4QFzZHOIn8RM1ZaRB+ohmEMpXfrqS4Dnog4eMbNp9DlTdwXuCo4wmvDggqmA/tyMENlT6sUS8Of9OEfJOljh97DbYbZmQdUnbTzxiKzjWA+rHUKWlWQXiUR6NsNthuGVXqPjmUcafqz9Wfqz9Wfqz9Wfqz9Wfqz9WfqiAA/v2ZoU7R+yrp39s31gCEuIAAOTq0hyLVFwrVl8mX5tgDAXWnxedDywu0p+t6b+K5dN46rj8DCZhSWI4HfRki5GWIB5Mb3HsWHGsJBWuxcXXtw6LBKEkxFvYT9/Lc2GlSNrZ9JgFyy7qfuGzRx+6OGLBA/HX7h9MzFtSkeUVGsjtEFkGvk6AeFXQGakK7J2D+pfq2+ygfLcAR6BF8kKnLBc/gp0JyA38gaKbKhDb/A5WNbp0P7QKFZ0EYEukup4vEMVJZhK4yYoGeesrp4HBoDrbdkSXjMTUROm+bk7VOtS8D44qHXfXI+s75mTADZRDdTZL/+rNcK0PnHUWlQLbsEndBAEENV4Q5OKfAl9ZcHpSp+XlhkBiAAhy4oCspB8bkODkKnMSXHXxeSH7xGeE8v82MtpHIxzScqAD/HnGy65m2lMG8tyuR9bIY94UDsfRa6E8X5p0s4+Fh0OtjI7YjCfOQQzk8zn5ACYC2Dc257GqBe0zCf44rPuEdrtMuAIfjiF38j2TuW2bGG16tBZMroP8Pa/3YxKdDIaJKQwrHhUNZmp5AOQppc4gWodJqY3O7qlzTrdfxj8GKOMTEvs6eg0E+sQ17mnZmvhRs4LNQovKEAWfoFT+IRGwFNUyHY/YNHb8rbC0ho9c8lyLcH81J/XAA7MMuefuE+5uvOerNp9pvPiDd3sQwXmQ9BEc2tgAAAAAAAAAAAAA=';
const externalId = 'FI/X 100';
const originalDescription = 'Горшок для рассады, 2 л';
const actions = ['content', 'analyze', 'generate', 'edit'];
const reservations = { content: '3000', analyze: '5000', generate: '11000', edit: '5000' };
const writes = [];
const calls = [];
const attempts = new Map();
const applied = new Map();
let providerCalls = 0;
let budget = 50000;
let sequence = 1;
let accessMode = 'ready';
let plan = 'pro';
let selfHosted = false;
let generationOnly = false;
let editAvailable = true;
let lostDraft = false;
let pendingDraft = false;
let lostApply = false;
let conflict = false;
let inputError;
let privacyBlocked = false;
let description = originalDescription;
let specifications = { 'Объём': '2 л', 'Цвет': 'Песочный' };
let photos = [{ id: first, kind: 'image', alt: 'Горшок на светлом фоне' }, { id: second, kind: 'image' }, { id: video, kind: 'video' }];
const version = () => sequence.toString(16).padStart(64, '0');
const availableActions = () => (generationOnly ? ['generate'] : actions)
  .filter(action => action !== 'generate' || selfHosted || plan !== 'free')
  .filter(action => action !== 'edit' || editAvailable);

const stub = createServer(async (req, res) => {
  const uri = new URL(req.url, 'http://127.0.0.1');
  const routeMatch = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(uri.pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!routeMatch) return send(404, {});
  const [, shop, route] = routeMatch;
  const token = req.headers.authorization;
  const owner = shop === 'a' && token === 'Bearer owner-a';
  const editor = shop === 'a' && token === 'Bearer editor-a';
  const reader = shop === 'a' && token === 'Bearer reader-a';
  const call = { shop, route, token, method: req.method };
  calls.push(call);
  if (!owner && !editor && !reader) return send(403, {});
  const operations = ['catalog.read', ...(reader ? [] : ['catalog.write']), ...(owner ? ['billing.manage'] : [])];
  if (route === '/access') {
    const operation = uri.searchParams.get('operation');
    return operation && !operations.includes(operation) ? send(403, {}) :
      send(200, { tenant_id: shop, name: 'Тестовый магазин', role: owner ? 'owner' : 'staff', operations });
  }
  if (route === '/catalog/detail' && uri.searchParams.get('external_id') === externalId) {
    const gallery = { version: version(), items: photos.map(photo => ({ ...photo,
      preview_url: photo.kind === 'image' ? 'http://127.0.0.1:' + stub.address().port + '/media/' + photo.id : null,
    })) };
    const emptySpecs = { version: 'a'.repeat(64), values: {} };
    return send(200, { external_id: externalId, title: 'Горшок «Терра»', description_md: description,
      specifications: { version: version(), values: specifications, manual: {} }, gallery,
      variants: [{ id: 'existing', sku: 'SKU-100', price: '570.00', currency: 'RUB', stock: '5',
        available: '5', gallery: { version: 'a'.repeat(64), items: [] }, specifications: emptySpecs }],
      next_offset: null });
  }
  if (route === '/hosting') return owner ? send(200, { assistant_budget: { remaining: String(budget) } }) : send(403, {});
  if (!route.startsWith('/catalog/assistant') || reader) return send(403, {});
  if (accessMode === 'old') return send(404, {});
  if (accessMode === 'denied') return send(403, {});
  if (route === '/catalog/assistant') {
    assert.equal(uri.searchParams.get('external_id'), externalId);
    const allowed = availableActions();
    return send(200, { version: version(), enabled: accessMode !== 'off' && allowed.length > 0, actions: allowed,
      photo_ids: [first, second], reservations: Object.fromEntries(allowed.map(action => [action, reservations[action]])),
      ignored_settings: 'private-model-secret' });
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  writes.push({ route, body });
  if (route === '/catalog/assistant/drafts') {
    if (inputError) return send(422, inputError);
    if (privacyBlocked) return send(422, { error: { code: 'catalog_ai_privacy_blocked', message: 'private refusal details' } });
    const prior = attempts.get(body.request_id);
    if (prior && pendingDraft) return send(409, { error: { code: 'catalog_ai_request_pending' } });
    if (prior) return send(200, prior);
    if (!availableActions().includes(body.action)) return send(403, {
      error: { code: 'catalog_ai_disabled', message: 'SYNTHETIC_403_DIAGNOSTIC' },
    });
    if (conflict || body.expected_version !== version()) return send(409, {});
    if (budget < Number(reservations[body.action])) return send(429, { detail: { credentials: 'private-model-secret' } });
    assert.ok(!Object.hasOwn(body, 'photo_url'));
    const isImage = ['generate', 'edit'].includes(body.action);
    if (isImage) assert.deepEqual(body.fields, []);
    const tokens = body.action === 'generate' ? '1325' : '123';
    const result = {
      draft_id: randomUUID(), external_id: externalId, version: version(), action: body.action,
      description: body.fields.includes('description') ? 'Предложенное описание товара' : null,
      specifications: body.fields.includes('specifications') ? [
        { name: 'объём', value: '2 литра' }, { name: 'Цвет', value: 'Песочный' },
      ] : [],
      photo_id: body.photo_id ?? null,
      alt: body.fields.includes('alt') ? 'Предложенная подпись фото' : null,
      image_base64: isImage ? webp : null, tokens, private_provider: 'private-provider-draft',
    };
    attempts.set(body.request_id, result);
    providerCalls++;
    budget -= Number(tokens);
    return lostDraft ? send(503, {}) : send(200, result);
  }
  const draftId = route.split('/').at(-2);
  const draft = [...attempts.values()].find(record => record.draft_id === draftId);
  if (!draft) return send(404, {});
  if (applied.has(draftId)) {
    assert.deepEqual(body, applied.get(draftId));
    return send(200, { applied: true });
  }
  if (body.expected_version !== version() || conflict) return send(409, {});
  assert.ok(!Object.hasOwn(body, 'image_base64'));
  if ('description' in body) description = body.description;
  if ('specifications' in body) specifications = { ...specifications, ...Object.fromEntries(body.specifications.map(pair => [pair.name, pair.value])) };
  if (body.add_image) photos = [...photos, { id: String(800 + sequence).padStart(64, '0'), kind: 'image', alt: body.alt }];
  else if ('alt' in body) photos = photos.map(item => item.id === draft.photo_id ? { ...item, alt: body.alt } : item);
  sequence++;
  applied.set(draftId, body);
  return lostApply ? send(503, {}) : send(200, { applied: true });
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const path = '/shops/a/product?' + new URLSearchParams({ external_id: externalId });
  const panel = page.locator('.catalog-ai');
  const review = panel.getByRole('form', { name: 'Черновик помощника' });
  const gallery = page.getByRole('group', { name: 'Галерея товара', exact: true });
  const manual = page.getByRole('group', { name: 'Характеристики товара', exact: true });
  const button = name => panel.getByRole('button', { name, exact: true });
  const choose = async action => panel.getByLabel('Действие помощника', { exact: true }).selectOption(action);
  const create = () => button('Подготовить черновик').click();
  const apply = () => button('Применить выбранное').click();
  const displayed = text => panel.getByText(text, { exact: true }).waitFor();
  const viewportSafe = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const capture = async name => {
    if (process.argv[2]) await panel.screenshot({ path: join(process.argv[2], name + '.png'),
      style: 'nextjs-portal { display: none; }' });
  };
  const start = () => page.getByText('Помощник для карточки', { exact: true }).click();
  await page.route('http://127.0.0.1:' + stub.address().port + '/media/**',
    route => route.fulfill({ contentType: 'image/webp', body: Buffer.from(webp, 'base64') }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await signIn('owner-a');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(path);
  await start();
  await viewportSafe();
  await displayed(/Общий остаток магазина/);
  await displayed(/Перед вызовом резервируется 3\s000 токенов/);
  await manual.getByRole('button', { name: 'Добавить характеристику' }).click();
  await manual.getByLabel('Название', { exact: true }).fill('Несохранённая правка');
  await manual.getByLabel('Значение', { exact: true }).fill('Ручное значение');
  await gallery.getByRole('button', { name: 'Сделать фото 2 основным' }).click();
  assert.equal(photos[0].id, first);
  lostDraft = true;
  await create();
  await displayed(/Результат обращения пока не подтверждён/);
  lostDraft = false;
  pendingDraft = true;
  await create();
  await displayed(/Запрос ещё выполняется/);
  pendingDraft = false;
  await create();
  await review.waitFor();
  assert.deepEqual(writes[0].body, writes[1].body);
  assert.deepEqual(writes[0].body, writes[2].body);
  assert.equal(providerCalls, 1);
  assert.equal(description, originalDescription);
  assert.equal(specifications['Объём'], '2 л');
  await review.getByRole('listitem').filter({ hasText: 'объём' }).getByText('Сейчас · 2 л', { exact: true }).waitFor();
  assert.match(await panel.innerText(), /49\s877 токенов[\s\S]*Фактический расход · 123 токенов/);
  assert.ok(await button('Применить выбранное').isDisabled());
  await capture('content-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await viewportSafe();
  await capture('content-390');
  await review.getByLabel('Применить описание', { exact: true }).check();
  await review.getByLabel('Предложенное описание', { exact: true }).fill('Сохранённое продавцом описание');
  lostApply = true;
  await apply();
  await displayed(/Не удалось подтвердить применение/);
  lostApply = false;
  await apply();
  await displayed('Выбранные изменения применены к карточке.');
  assert.equal(description, 'Сохранённое продавцом описание');
  assert.equal(specifications['Объём'], '2 л');
  assert.deepEqual(writes.at(-1).body, writes.at(-2).body);
  assert.deepEqual(Object.keys(writes.at(-1).body).sort(), ['description', 'expected_version']);
  assert.equal(providerCalls, 1);
  assert.equal(await manual.getByLabel('Название', { exact: true }).inputValue(), 'Несохранённая правка');
  assert.equal(await manual.getByLabel('Значение', { exact: true }).inputValue(), 'Ручное значение');

  await choose('analyze');
  assert.ok(await button('Подготовить черновик').isDisabled());
  await panel.getByRole('radio', { name: 'Фото 1', exact: true }).check();
  privacyBlocked = true;
  await create();
  await displayed(/Модель не вызвана, токены не списаны/);
  assert.equal(await review.count(), 0);
  assert.equal(providerCalls, 1);
  assert.doesNotMatch(await panel.innerText(), /private refusal details|Фактический расход ·/);
  privacyBlocked = false;
  await panel.getByLabel('Инструкция (необязательно)', { exact: true }).fill('Подпишите фотографию товара');
  await create();
  await review.waitFor();
  await displayed('Горшок на светлом фоне');
  assert.deepEqual(writes.at(-1).body.fields, ['alt']);
  assert.equal(writes.at(-1).body.photo_id, first);
  await review.getByLabel('Применить подпись к фото', { exact: true }).check();
  await review.getByLabel('Подпись к фото', { exact: true }).fill('Подпись продавца');
  await apply();
  await displayed('Выбранные изменения применены к карточке.');
  await gallery.getByText('Подпись продавца', { exact: true }).waitFor();
  assert.equal(await gallery.getByRole('img', { name: 'Подпись продавца', exact: true }).count(), 1);

  await choose('generate');
  assert.ok(await button('Подготовить черновик').isDisabled());
  await panel.getByLabel('Инструкция', { exact: true }).fill('Подготовьте иллюстрацию товара');
  await create();
  await review.waitFor();
  assert.deepEqual(writes.at(-1).body.fields, []);
  assert.ok(!Object.hasOwn(writes.at(-1).body, 'photo_id'));
  assert.equal(photos.length, 3);
  const preview = review.getByRole('img', { name: 'Сгенерированная иллюстрация' });
  await preview.waitFor();
  assert.match(await preview.getAttribute('src'), /^blob:/);
  await viewportSafe();
  await capture('image-390');
  await review.getByLabel('Добавить изображение в галерею', { exact: true }).check();
  await review.getByLabel('Подпись к фото', { exact: true }).fill('Иллюстрация «Терра»');
  await apply();
  await displayed('Выбранные изменения применены к карточке.');
  assert.deepEqual(writes.at(-1).body, { expected_version: writes.at(-2).body.expected_version, alt: 'Иллюстрация «Терра»', add_image: true });
  assert.equal(photos.length, 4);
  assert.equal(photos[0].id, first);
  await gallery.getByText('Иллюстрация «Терра»', { exact: true }).waitFor();
  assert.match(await gallery.getByRole('listitem').first().innerText(), /Основное фото/);
  assert.notEqual(await gallery.getByRole('img', { name: 'Подпись продавца' }).first().getAttribute('src'),
    await gallery.getByRole('listitem').first().getByRole('img').getAttribute('src'));

  await choose('edit');
  await panel.getByRole('radio', { name: 'Фото 2', exact: true }).check();
  await panel.getByLabel('Инструкция', { exact: true }).fill('Осветлите копию фото');
  await create();
  await review.getByRole('img', { name: 'Обработанная копия фото' }).waitFor();
  assert.deepEqual(writes.at(-1).body.fields, []);
  assert.equal(writes.at(-1).body.photo_id, second);
  await button('Отменить черновик').click();
  await displayed('Черновик отменён. Карточка не изменилась.');
  assert.equal(photos.length, 4);
  assert.equal(providerCalls, 4);
  assert.equal(applied.size, 3);
  assert.equal(await review.count(), 0);

  await choose('content');
  const advice = 'Сократите инструкцию. Название товара тоже входит в запрос.';
  const invalid = 'Проверьте выбранные поля, длину текста и фотографию.';
  for (const [payload, hint, expected] of [
    [{ error: { code: 'catalog_ai_invalid_input', message: 'SYNTHETIC_422_MESSAGE' } }, advice, { reason: 'shorten_instruction' }],
    [{ error: { code: 'validation_error', details: { errors: [{ loc: ['body', 'instruction'], type: 'string_too_long' }] } } },
      advice, { reason: 'shorten_instruction' }],
    [{ error: { code: 'catalog_ai_invalid_input', details: { errors: [{ loc: ['body', 'photo_id'], type: 'string_pattern_mismatch',
      input: 'SYNTHETIC_422_INPUT', ctx: { error: 'SYNTHETIC_422_CONTEXT' } }] } } }, invalid, {}],
  ]) {
    inputError = payload;
    const failed = page.waitForResponse(response => response.status() === 422 &&
      new URL(response.url()).pathname === '/shops/a/product/assistant' && response.request().method() === 'POST');
    await create();
    const response = await failed;
    assert.equal(response.headers()['cache-control'], 'private, no-store');
    assert.deepEqual(await response.json(), { error: 422, ...expected });
    await displayed(hint);
    assert.doesNotMatch(await page.content(), /SYNTHETIC_422_/);
  }
  inputError = undefined;
  conflict = true;
  await create();
  await displayed(/Обновите карточку перед повтором/);
  assert.equal(providerCalls, 4);
  conflict = false;
  await button('Обновить карточку').click();
  budget = 0;
  await create();
  await displayed(/Лимит ИИ исчерпан/);
  assert.ok(await manual.getByLabel('Значение', { exact: true }).isEnabled());
  assert.equal(providerCalls, 4);
  const forgedCount = writes.length;
  const forged = await page.evaluate(async () => (await fetch('/shops/a/product/assistant', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' },
    body: JSON.stringify({ external_id: 'any', expected_version: 'a'.repeat(64),
      request_id: '64db6960-a1b0-4b89-b0e6-97bdaad5f05d', action: 'analyze', instruction: '', fields: ['alt'],
      photo_id: 'https://other.invalid/img' }),
  })).status);
  assert.equal(forged, 400);
  assert.equal(writes.length, forgedCount);

  const actionPicker = panel.getByLabel('Действие помощника', { exact: true });
  const actionValues = () => actionPicker.locator('option').evaluateAll(options => options.map(option => option.value));
  const refreshProduct = async () => {
    const request = page.waitForResponse(response => response.request().headers().rsc === '1' &&
      new URL(response.url()).pathname === '/shops/a/product');
    await page.evaluate(() => window.next.router.refresh());
    assert.ok((await request).ok());
  };
  const prepareImage = async () => {
    await choose('generate');
    await panel.getByLabel('Инструкция', { exact: true }).fill('Подготовьте иллюстрацию товара');
  };
  budget = 550000;
  await open(path);
  await start();
  await prepareImage();
  plan = 'free';
  await refreshProduct();
  await actionPicker.locator('option[value="generate"]').waitFor({ state: 'detached' });
  assert.deepEqual(await actionValues(), ['', 'content', 'analyze', 'edit']);
  assert.equal(await actionPicker.inputValue(), '');
  assert.ok(await button('Подготовить черновик').isDisabled());
  assert.doesNotMatch(await panel.innerText(), /11\s000|по квитанции провайдера/);
  const beforeBlockedSubmit = writes.length;
  let cabinetPosts = 0;
  const countDraftPosts = request => {
    if (new URL(request.url()).pathname === '/shops/a/product/assistant' && request.method() === 'POST') cabinetPosts++;
  };
  page.on('request', countDraftPosts);
  await panel.locator('form').evaluate(form => form.requestSubmit());
  await page.evaluate(() => new Promise(requestAnimationFrame));
  page.off('request', countDraftPosts);
  assert.equal(cabinetPosts, 0);
  assert.equal(writes.length, beforeBlockedSubmit);
  await capture('free-actions-390');

  plan = 'enterprise';
  await refreshProduct();
  await actionPicker.locator('option[value="generate"]').waitFor({ state: 'attached' });
  assert.equal(await actionPicker.inputValue(), '');
  await prepareImage();
  plan = 'free';
  const rejected = page.waitForResponse(response => response.status() === 403 &&
    new URL(response.url()).pathname === '/shops/a/product/assistant');
  const callsBeforeDenial = providerCalls;
  await create();
  assert.deepEqual(await (await rejected).json(), { error: 403, reason: 'action_disabled' });
  await displayed('Создание иллюстраций по тексту сейчас недоступно для этого магазина.');
  await actionPicker.locator('option[value="generate"]').waitFor({ state: 'detached' });
  assert.equal(await actionPicker.inputValue(), '');
  assert.equal(providerCalls, callsBeforeDenial);
  assert.equal(budget, 550000);
  assert.doesNotMatch(await panel.innerText(), /SYNTHETIC_403_DIAGNOSTIC/);
  await choose('content');
  await create();
  await review.waitFor();
  await button('Отменить черновик').click();

  plan = 'pro';
  generationOnly = true;
  await open(path);
  await start();
  await prepareImage();
  await create();
  await review.getByRole('img', { name: 'Сгенерированная иллюстрация' }).waitFor();
  const beforeApply = providerCalls;
  plan = 'free';
  await refreshProduct();
  await panel.getByText(/Общий остаток магазина/).waitFor({ state: 'detached' });
  await review.getByLabel('Добавить изображение в галерею', { exact: true }).check();
  await apply();
  await displayed('Выбранные изменения применены к карточке.');
  assert.equal(providerCalls, beforeApply);
  assert.equal(photos.length, 5);

  generationOnly = false;
  await signIn('editor-a');
  await open(path);
  await start();
  assert.deepEqual(await actionValues(), ['content', 'analyze', 'edit']);
  const prepareEdit = async () => {
    await choose('edit');
    await panel.getByRole('radio', { name: 'Фото 1', exact: true }).check();
    await panel.getByLabel('Инструкция', { exact: true }).fill('Осветлите копию фото');
    await displayed(/Перед вызовом резервируется 5\s000 токенов/);
  };
  await prepareEdit();
  await create();
  await review.getByRole('img', { name: 'Обработанная копия фото' }).waitFor();
  assert.equal(writes.at(-1).body.action, 'edit');
  assert.equal(writes.at(-1).body.photo_id, first);
  await button('Отменить черновик').click();
  assert.doesNotMatch(await panel.innerText(), /Общий остаток магазина/);
  assert.equal(calls.filter(call => call.route === '/hosting' && call.token === 'Bearer editor-a').length, 0);
  assert.doesNotMatch(await page.content(), /private-model-secret|private-provider-draft/);

  await prepareEdit();
  editAvailable = false;
  const beforeEditDenial = providerCalls;
  const editRejected = page.waitForResponse(response => response.status() === 403 &&
    new URL(response.url()).pathname === '/shops/a/product/assistant');
  await create();
  assert.deepEqual(await (await editRejected).json(), { error: 403, reason: 'action_disabled' });
  await displayed('Обработка копии фото сейчас недоступна для этого магазина.');
  await actionPicker.locator('option[value="edit"]').waitFor({ state: 'detached' });
  assert.deepEqual(await actionValues(), ['', 'content', 'analyze']);
  assert.equal(providerCalls, beforeEditDenial);
  await choose('content');
  await create();
  await review.waitFor();
  await button('Отменить черновик').click();
  editAvailable = true;

  budget = 2999;
  await open(path + '&lang=en');
  const chooseEnglish = panel.getByLabel('Assistant action', { exact: true });
  const createEnglish = () => button('Create draft').click();
  const englishReview = panel.getByRole('form', { name: 'Assistant draft' });
  await page.getByText('Product assistant', { exact: true }).click();
  assert.equal(await panel.getAttribute('lang'), 'en');
  assert.deepEqual(await chooseEnglish.locator('option').evaluateAll(options => options.map(option => option.value)),
    actions.filter(action => action !== 'generate'));
  assert.equal(await chooseEnglish.locator('option[value="content"]').textContent(), 'Description and specifications');
  await displayed(/This request reserves 3,000 tokens before it runs/);
  const beforeThreshold = providerCalls;
  await createEnglish();
  await displayed(/The AI limit is exhausted/);
  assert.equal(providerCalls, beforeThreshold);
  const requestIdAtThreshold = writes.at(-1).body.request_id;
  budget = 3000;
  await createEnglish();
  await englishReview.getByRole('heading', { name: 'Suggested specifications' }).waitFor();
  await englishReview.getByLabel('Suggested description').waitFor();
  await englishReview.getByText(/Actual usage/).waitFor();
  assert.equal(writes.at(-1).body.request_id, requestIdAtThreshold);
  assert.equal(providerCalls, beforeThreshold + 1);
  assert.equal(budget, 2877);
  assert.ok(await manual.getByRole('button', { name: 'Добавить характеристику' }).isEnabled());
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await viewportSafe();
    await capture('assistant-en-' + width);
  }

  selfHosted = true;
  await open(path);
  await start();
  assert.deepEqual(await actionValues(), actions);
  selfHosted = false;
  await signIn('reader-a');
  await open(path);
  assert.equal(await panel.count(), 0);
  await open('/shops/b/product?' + new URLSearchParams({ external_id: externalId }));
  await page.getByRole('alert').getByText('Доступ запрещён.').waitFor();
  assert.doesNotMatch(await page.content(), /Сохранённое продавцом описание/);
  await signIn('owner-a');
  accessMode = 'denied';
  await open(path);
  await page.getByText(/Доступ к блоку каталога выдаёт владелец/).waitFor();
  accessMode = 'off';
  await open(path);
  await start();
  await displayed(/Помощник сейчас недоступен/);
  accessMode = 'old';
  await open(path);
  assert.equal(await panel.count(), 0);
  assert.equal(await manual.getByRole('button', { name: 'Добавить характеристику' }).count(), 1);
  assert.deepEqual(errors, []);
  console.log('Chromium: Free, Pro, Enterprise, self-hosted, stale actions and 403, paid draft apply, all four catalog actions, reserve thresholds, retries, permissions, manual edits and legacy Core passed');
});
