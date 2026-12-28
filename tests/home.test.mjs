import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createElement, useState } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

async function load(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(name => {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  }, exports);
  return exports;
}

const form = fields => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

const orderChannels = await load('../src/app/order-channels.ts', {});
const orderStatus = await load('../src/app/order-status.ts', {});
const syncDetailData = await load('../src/app/sync-detail-data.ts', { './order-channels': orderChannels });
const agentPanelData = await load('../src/app/agent-panel-data.ts', {});
const utcWireDate = await load('../src/app/utc-wire-date.ts', {});
const language = await load('../src/app/seller-language.ts', {});

test('seller product preview renders only Core HTML and keeps Markdown as text for older responses', async () => {
  const { ProductDescription } = await load('../src/app/shops/[tenant]/product/product-description.tsx', {
    'react/jsx-runtime': jsxRuntime, '../../../seller-language': language,
  });
  const preview = props => renderToStaticMarkup(createElement(ProductDescription, { language: 'ru', ...props }));
  const markdown = '**Clay** <widget>raw</widget>';
  const html = '<p><strong>Clay</strong> raw</p>';
  const formatted = preview({ markdown, html });
  assert.ok(formatted.includes(html));
  assert.match(formatted, /<details><summary>Исходный Markdown<\/summary>/);
  assert.ok(formatted.includes('**Clay** &lt;widget&gt;raw&lt;/widget&gt;'));
  assert.doesNotMatch(formatted, /<widget>/);
  assert.match(preview({ markdown, html, language: 'en' }), /<summary>Markdown source<\/summary>/);
  assert.equal(preview({ markdown }), '<p class="product-description">**Clay** &lt;widget&gt;raw&lt;/widget&gt;</p>');
  assert.equal(preview({ markdown: null, html: null }), '');
  assert.equal(preview({ markdown: '  ' }), '');
});

test('seller language links preserve destination parameters and fragments', () => {
  assert.equal(language.sellerLanguagePath('/shops/a?catalog=50#catalog', 'en'), '/shops/a?catalog=50&lang=en#catalog');
  assert.equal(language.sellerLanguagePath('/shops/a?lang=en&catalog=50#catalog', 'ru'), '/shops/a?lang=ru&catalog=50#catalog');
  assert.equal(language.sellerLanguagePath('/shops/a?catalog=50#catalog', 'ru'), '/shops/a?catalog=50#catalog');
  assert.equal(language.sellerLanguage(['en', 'ru']), 'ru');
});
const manualPaymentData = await load('../src/app/manual-payment-data.ts', { './utc-wire-date': utcWireDate });
const enrollment = await load('../src/app/integrations/extension-enrollment.ts', { '../utc-wire-date': utcWireDate });

test('Studio separates the acquired release, latest release, and exact restore permissions', async () => {
  const { readStudioState, canRestoreStudioRevision, studioPublishRelease } = await load('../src/app/studio-pro-data.ts', {
    './studio-design': await load('../src/app/studio-design.ts', {}), './utc-wire-date': utcWireDate,
    './storefront-policies': await load('../src/app/storefront-policies.ts', {}),
  });
  const previous = 'c3debe18-3ffe-404c-aa32-46ae54d5afce';
  const current = 'bc220b3e-0e91-4ed1-8daf-3830d0e35af9';
  const row = { version: previous, published_at: '2030-01-01T00:00:00Z' };
  const license = { status: 'confirmed', kind: 'perpetual', display_allowed: true, publish_allowed: true,
    access_ends_at: null, display_until: null, updates_until: null, confirmation_expires_at: '2030-01-01T00:00:00Z', version: '2.4.0' };
  const base = { draft_version: null, draft: null, published_version: current, published: null,
    history: [row], can_publish: true, license };
  const ref = { kind: 'versioned', id: 'studio-pro', version: '2.4.0' };
  assert.equal(canRestoreStudioRevision(readStudioState(base), previous, ref), true);
  assert.equal(canRestoreStudioRevision(readStudioState(base), previous, { ...ref, version: '2.3.0' }), false);
  const studioRow = { ...row, storefront_id: 'studio-pro', storefront_version: '2.4.0', can_restore: true };
  const modern = { ...base, license: null, published_license: license, publish_release_version: '2.4.0',
    current_release_version: '2.5.0', history: [studioRow] };
  assert.equal(studioPublishRelease(readStudioState(modern)), '2.4.0');
  assert.equal(canRestoreStudioRevision(readStudioState(modern), previous, ref), true);
  assert.equal(canRestoreStudioRevision(readStudioState({ ...modern, history: [row] }), previous, ref), false);
  assert.equal(canRestoreStudioRevision(readStudioState({ ...modern, history: [studioRow, studioRow] }), previous, ref), false);
  assert.equal(canRestoreStudioRevision(readStudioState(modern), previous, { ...ref, version: '2.3.0' }), false);
  assert.equal(canRestoreStudioRevision(readStudioState(modern), current, ref), false);
  assert.equal(studioPublishRelease(readStudioState({ ...modern, publish_release_version: '2.5.0' })), null);
  const noDeadline = { ...license, confirmation_expires_at: null };
  const permanent = { ...modern, published_license: { ...noDeadline, source: 'continuity' } };
  assert.equal(studioPublishRelease(readStudioState({ ...modern, published_license: noDeadline }, true)), null);
  assert.equal(studioPublishRelease(readStudioState(permanent)), null);
  assert.equal(studioPublishRelease(readStudioState(permanent, true)), '2.4.0');
});

test('extension enrollment response exposes only the intended data to the owner', () => {
  const { projectEnrollmentStart, projectEnrollmentState, readEnrollmentRequest } = enrollment;
  const now = Date.parse('2030-01-01T00:00:00Z');
  const assignment_id = 'e8177695-bf23-4f90-bd7f-7cbd83a5ef89';
  const expires_at = '2030-01-01T00:15:00.000000Z';
  const code = '1sell-saas-v1:' + 'a'.repeat(64);
  const started = { assignment_id, expires_at, code };
  const privateFields = { purchase_ref: 'synthetic', owner_revision: 4, template_sha256: 'synthetic', bearer: 'discarded' };
  assert.deepEqual(projectEnrollmentStart({ ...started, ...privateFields }, now), started);
  assert.equal(projectEnrollmentStart({ ...started, code: code.toUpperCase() }, now), undefined);
  assert.equal(projectEnrollmentStart({ ...started, expires_at: '2030-01-01T00:15:00.001000Z' }, now), undefined);
  assert.equal(projectEnrollmentStart({ ...started, expires_at: '2030-01-01T00:15:00Z' }, now), undefined);
  assert.equal(projectEnrollmentStart(started, Date.parse(expires_at)), undefined);
  const status = { assignment_id, expires_at, status: 'confirmed', issuance_ready: false };
  assert.deepEqual(projectEnrollmentState({ ...status, code, ...privateFields }, assignment_id), status);
  assert.deepEqual(projectEnrollmentState({ ...status, expires_at: null }, assignment_id), { ...status, expires_at: null });
  const unavailable = { ...status, status: 'unavailable', expires_at: null };
  assert.deepEqual(projectEnrollmentState(unavailable, assignment_id), unavailable);
  assert.equal(projectEnrollmentState({ ...status, status: 'pending', expires_at: null }, assignment_id), undefined);
  assert.equal(projectEnrollmentState({ ...status, issuance_ready: true }), undefined);
  assert.equal(projectEnrollmentState(status, 'different-id'), undefined);
  assert.deepEqual(readEnrollmentRequest({ operation: 'status' }), { operation: 'status' });
  assert.deepEqual(readEnrollmentRequest({ operation: 'confirm', assignment_id }), { operation: 'confirm', assignmentId: assignment_id });
  assert.equal(readEnrollmentRequest({ operation: 'confirm' }), undefined);
  assert.equal(readEnrollmentRequest({ operation: 'status', assignment_id, product_id: 'connector.ozon' }), undefined);
  assert.equal(readEnrollmentRequest({ operation: 'start', code }), undefined);
});

test('seller BFF enforces the shop boundary and minimizes PSP and export requests', async t => {
  const calls = [];
  let reply;
  let cookie;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname + new URL(url).search;
    assert.equal(options.cache, 'no-store');
    calls.push([options.method, path, options.body, options.headers.get('Authorization')]);
    return reply(path);
  });
  const previous = process.env.CORE_BASE_URL;
  process.env.CORE_BASE_URL = 'https://core.example';
  t.after(() => {
    if (previous === undefined) delete process.env.CORE_BASE_URL;
    else process.env.CORE_BASE_URL = previous;
  });

  const headers = { cookies: async () => ({
    get: () => cookie && { value: cookie.value },
    set: (name, value, options) => { cookie = { name, value, options }; },
  }) };
  const core = await load('../src/app/core.ts', {
    './seller-language': language,
    'next/headers': headers,
    './order-channels': orderChannels,
    './order-status': orderStatus,
  });
  const legalConfig = await load('../src/app/seller-legal-config.ts', {});
  const legalData = await load('../src/app/seller-onboarding-legal-data.ts', { './seller-legal-config': legalConfig });
  const legal = await load('../src/app/seller-onboarding-legal.ts', {
    './core': core, './seller-legal-config': legalConfig, './seller-onboarding-legal-data': legalData,
  });
  const installationMode = await load('../src/app/installation-mode.ts', {});
  const storefrontPolicies = await load('../src/app/storefront-policies.ts', {});
  const storefrontReview = await load('../src/app/storefront-review-server.ts', {
    './core': core, './storefront-policies': storefrontPolicies, 'node:crypto': { createHash },
  });
  const actions = await load('../src/app/actions.ts', {
    './seller-language': language,
    './core': core,
    './installation-mode': installationMode,
    './order-channels': orderChannels,
    './catalog-media': await load('../src/app/catalog-media.ts', {}),
    './agent-panel-data': agentPanelData,
    './appearance-data': await load('../src/app/appearance-data.ts', {}),
    './appearance-copy': await load('../src/app/appearance-copy.ts', {}),
    './storefront-catalog': await load('../src/app/storefront-catalog.ts', {}),
    './storefront-policies': storefrontPolicies,
    './storefront-review-server': storefrontReview,
    './studio-pro-copy': await load('../src/app/studio-pro-copy.ts', {}),
    './studio-pro-server': { studioProEnabled: () => process.env.STUDIO_PRO_UI_ENABLED === '1' },
    './hosting-data': await load('../src/app/hosting-data.ts', {}),
    './sync-detail-data': syncDetailData,
    './seller-onboarding-legal': legal,
    './seller-onboarding-legal-data': legalData,
    'next/headers': headers,
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect(path) { throw new Error(`redirect ${path}`); } },
  });
  const download = await load('../src/app/shops/[tenant]/export/route.ts', {
    '../../../core': core, '../../../order-channels': orderChannels,
  });
  const prefix = '/api/v1/seller/shops';
  const shop = { tenant_id: 'a', name: 'A', role: 'owner' };

  reply = path => {
    if (path === '/api/v1/auth/login') {
      return Response.json({ access_token: 'synthetic', expires_in: 90, refresh_token: 'discarded' });
    }
    if (path === prefix) return Response.json([shop]);
    return new Response(null, { status: 403 });
  };

  const credentials = form({ email: 'owner@example.com', mode: 'password', credential: 'synthetic' });
  assert.equal((await actions.login({}, credentials)).message, 'Доступ запрещён.');
  assert.equal(cookie, undefined);
  assert.deepEqual(calls.map(call => call[1]), ['/api/v1/auth/login', prefix, `${prefix}/a/access`]);

  reply = path => {
    if (path === `${prefix}/a/access`) return Response.json(shop);
    if (path === `${prefix}/a/access?operation=catalog.write`) return Response.json(shop);
    if (path === `${prefix}/a/catalog`) return Response.json({});
    if (path === `${prefix}/a/catalog/variant?external_id=item&offer_id=offer-id`
      || path === `${prefix}/a/catalog/variant?external_id=item`) return Response.json({});
    if (path === `${prefix}/a/catalog/variant/attributes?external_id=item&offer_id=offer-id`
      || path === `${prefix}/a/catalog/variant/photo?external_id=item&offer_id=offer-id`) return Response.json({});
    if (path === `${prefix}/a/catalog/specifications?external_id=item`
      || path === `${prefix}/a/catalog/variant/specifications?external_id=item&offer_id=offer-id`) {
      return Response.json({ version: 'b'.repeat(64), values: { material: ['Лён 70%', 'Хлопок 30%'] } });
    }
    if (path === `${prefix}/a/catalog/variant/gallery/photos?external_id=item&offer_id=offer-id`
      || path === `${prefix}/a/catalog/variant/gallery?external_id=item&offer_id=offer-id`
      || path === `${prefix}/a/catalog/variant/gallery/videos?external_id=item&offer_id=offer-id`
      || path === `${prefix}/a/catalog/gallery/videos?external_id=item`
      || path === `${prefix}/a/catalog/gallery/photos?external_id=item` || path === `${prefix}/a/catalog/gallery?external_id=item`) {
      return Response.json({ version: 'b'.repeat(64), photos: [], items: [] });
    }
    if (path === `${prefix}/a/catalog/photo`) return Response.json({ url: '/media/photo.webp' });
    if (path === `${prefix}/a/access?operation=integrations.manage`) return Response.json({ ...shop, operations: ['integrations.manage'] });
    if (path === `${prefix}/a/assistant`) return Response.json({ enabled: ['sync', 'sync_retry'] });
    if (path === `${prefix}/a/assistant/mcp-grants`) return Response.json({ token: 'synthetic-grant' });
    if (path === `${prefix}/a/access?operation=sale.manage`) return Response.json(shop);
    if (path === `${prefix}/a/access?operation=orders.write`) return Response.json(shop);
    if (path === `${prefix}/a/orders/a-order/fulfillment`) return new Response(null, { status: 204 });
    if (path === `${prefix}/a/assistant/report/sync` || path === `${prefix}/a/assistant/ask`) {
      const request = JSON.parse(calls.at(-1)[2]);
      if (request.query === '') return Response.json({ block: 'sync', records: [], one_c_configured: false });
      return Response.json({ block: 'sync', detail: true, records: [{ order_id: 'a-order', channel: 'ozon', sku: 'SKU-1',
        status: 'packed', observed_status: 'processing', observed_at: '2026-12-13T04:00:00Z', outcome: 'stale', raw: 'discarded' }], has_more: false });
    }
    if (path === `${prefix}/a/sale-terms`) return Response.json({ version: 'v2' });
    if (path === `${prefix}/a/payment-profile/check`) return Response.json({ provider: 'dev' });
    if (path === `${prefix}/a/access?operation=data.export`) return Response.json(shop);
    if (path === `${prefix}/a/orders/export?limit=50&offset=0`) return Response.json({ orders: [{ id: 'a-order' }], next_offset: null });
    if (path === `${prefix}/a/orders/export?limit=50&offset=50&channel=ozon`) {
      return Response.json({ orders: [{ id: 'ozon-order' }], next_offset: null });
    }
    if (path === `${prefix}/a/orders/export?limit=50&offset=50&channel=ozon&include_items=true`) {
      return Response.json({ orders: [{ id: 'ozon-order', items: [{ sku: 'KIT-42', qty: '1.250' }] }], next_offset: null });
    }
    if (path.startsWith(`${prefix}/b/`)) return new Response(null, { status: 403 });
    if (path === prefix) return Response.json([shop]);
    return Response.json({ access_token: 'synthetic', expires_in: 90 });
  };

  await assert.rejects(actions.login({}, credentials), /redirect \/shops\/a/);
  assert.equal(cookie.value, 'synthetic');
  assert.equal(cookie.options.httpOnly, true);
  assert.equal(cookie.options.maxAge, 90);

  const update = form({ external_id: 'item', title: 'new title' });
  assert.equal((await actions.changeShop('b', 'product', {}, update)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);

  assert.equal((await actions.changeShop('a', 'product', {}, update)).message, 'Изменения сохранены.');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), { external_id: 'item', title: 'new title' });
  const variant = form({ external_id: 'item', title: 'new title', sku: 'SHOP-SKU', price: '2490,50', stock: '0' });
  assert.equal((await actions.changeShop('a', 'product', {}, variant)).message, 'Изменения сохранены.');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), {
    external_id: 'item', title: 'new title', offer: { sku: 'SHOP-SKU', price: '2490.50', stock: 0 },
  });
  variant.delete('stock');
  assert.equal((await actions.changeShop('a', 'product', {}, variant)).message, 'Проверьте введённые данные.');
  assert.equal(calls.at(-1)[1], `${prefix}/a/access?operation=catalog.write`);

  const variantEdit = form({ external_id: 'item', offer_id: 'offer-id', sku: 'discarded', price: '15,10', stock: '0' });
  assert.equal((await actions.changeShop('b', 'variant', {}, variantEdit)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);
  assert.equal((await actions.changeShop('a', 'variant', {}, variantEdit)).message, 'Изменения сохранены.');
  assert.deepEqual(calls.at(-1).slice(0, 3), [
    'PATCH', `${prefix}/a/catalog/variant?external_id=item&offer_id=offer-id`, JSON.stringify({ price: '15.10', stock: 0 }),
  ]);
  variantEdit.delete('offer_id');
  assert.equal((await actions.changeShop('a', 'variant', {}, variantEdit)).message, 'Изменения сохранены.');
  assert.deepEqual(calls.at(-1).slice(0, 3), [
    'PUT', `${prefix}/a/catalog/variant?external_id=item`, JSON.stringify({ sku: 'discarded', price: '15.10', stock: 0 }),
  ]);

  const attributes = form({ external_id: 'item', offer_id: 'offer-id', color: ' Бордовый ', size: '', price: '9999' });
  assert.equal((await actions.changeShop('b', 'variant-attributes', {}, attributes)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);
  assert.equal((await actions.changeShop('a', 'variant-attributes', {}, attributes)).message, 'Характеристики сохранены.');
  assert.deepEqual(calls.at(-1).slice(0, 3), [
    'PATCH', `${prefix}/a/catalog/variant/attributes?external_id=item&offer_id=offer-id`,
    JSON.stringify({ color: 'Бордовый', size: null }),
  ]);
  attributes.set('saved_color', 'Бордовый');
  attributes.set('saved_size', 'XL');
  assert.equal((await actions.changeShop('a', 'variant-attributes', {}, attributes)).message, 'Характеристики сохранены.');
  assert.deepEqual(JSON.parse(calls.at(-1)[2]), { size: null });

  const photo = new File(['synthetic'], 'photo.png', { type: 'image/png' });
  const upload = form({ external_id: 'item', photo, unrelated: 'discarded' });
  assert.equal((await actions.changeShop('b', 'photo', {}, upload)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=catalog.write`);
  assert.equal((await actions.changeShop('a', 'photo', {}, upload)).message, 'Обложка сохранена.');
  const [method, path, body, authorization] = calls.at(-1);
  assert.deepEqual([method, path, authorization], ['POST', `${prefix}/a/catalog/photo`, 'Bearer synthetic']);
  assert.deepEqual([...body.keys()], ['external_id', 'photo']);
  assert.equal(body.get('photo').name, 'photo.png');

  upload.set('offer_id', 'offer-id');
  assert.equal((await actions.changeShop('a', 'variant-photo', {}, upload)).message, 'Фото варианта сохранено.');
  const variantPhoto = calls.at(-1);
  assert.deepEqual(variantPhoto.slice(0, 2), ['POST', `${prefix}/a/catalog/variant/photo?external_id=item&offer_id=offer-id`]);
  assert.deepEqual([...variantPhoto[2].keys()], ['photo']);

  assert.ok((await actions.changeShop('a', 'variant-gallery-upload', {}, upload)).gallery);
  assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', `${prefix}/a/catalog/variant/gallery/photos?external_id=item&offer_id=offer-id`]);
  const reorder = form({ external_id: 'item', offer_id: 'offer-id', version: 'b'.repeat(64) });
  reorder.append('media_id', 'a'.repeat(64));
  reorder.append('media_id', 'c'.repeat(64));
  assert.ok((await actions.changeShop('a', 'variant-gallery-save', {}, reorder)).gallery);
  assert.deepEqual(calls.at(-1).slice(0, 3), [
    'PATCH', `${prefix}/a/catalog/variant/gallery?external_id=item&offer_id=offer-id`,
    JSON.stringify({ expected_version: 'b'.repeat(64), media_ids: ['a'.repeat(64), 'c'.repeat(64)] }),
  ]);
  assert.ok((await actions.changeShop('a', 'product-gallery-upload', {}, upload)).gallery);
  assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', `${prefix}/a/catalog/gallery/photos?external_id=item`]);
  assert.ok((await actions.changeShop('a', 'product-gallery-save', {}, reorder)).gallery);
  assert.deepEqual(calls.at(-1).slice(0, 3), [
    'PATCH', `${prefix}/a/catalog/gallery?external_id=item`,
    JSON.stringify({ expected_version: 'b'.repeat(64), media_ids: ['a'.repeat(64), 'c'.repeat(64)] }),
  ]);
  const clip = form({ external_id: 'item', offer_id: 'offer-id' });
  clip.set('video', new File(['synthetic'], 'clip.mp4', { type: 'video/mp4' }));
  for (const [action, endpoint] of [
    ['product-gallery-upload', `${prefix}/a/catalog/gallery/videos?external_id=item`],
    ['variant-gallery-upload', `${prefix}/a/catalog/variant/gallery/videos?external_id=item&offer_id=offer-id`],
  ]) {
    assert.ok((await actions.changeShop('a', action, {}, clip)).gallery);
    const [method, path, body] = calls.at(-1);
    assert.deepEqual([method, path, ...body.keys()], ['POST', endpoint, 'video']);
  }
  const specification = form({ external_id: 'item', offer_id: 'offer-id', version: 'b'.repeat(64),
    operation: 'edit', name: 'material', value: JSON.stringify(['Лён 70%', 'Хлопок 30%']) });
  for (const [action, endpoint] of [
    ['product-specifications', `${prefix}/a/catalog/specifications?external_id=item`],
    ['variant-specifications', `${prefix}/a/catalog/variant/specifications?external_id=item&offer_id=offer-id`],
  ]) {
    assert.ok((await actions.changeShop('a', action, {}, specification)).specifications);
    const [method, path, body] = calls.at(-1);
    assert.deepEqual([method, path], ['PATCH', endpoint]);
    assert.deepEqual(JSON.parse(body), { expected_version: 'b'.repeat(64), operation: 'edit',
      name: 'material', value: ['Лён 70%', 'Хлопок 30%'] });
    const restore = form({ external_id: 'item', offer_id: 'offer-id', version: 'b'.repeat(64),
      operation: 'restore', name: 'material' });
    assert.equal((await actions.changeShop('a', action, {}, restore)).message, 'Возвращено значение из импорта.');
    const [restoreMethod, restorePath, restoreBody] = calls.at(-1);
    assert.deepEqual([restoreMethod, restorePath], ['PATCH', endpoint]);
    assert.deepEqual(JSON.parse(restoreBody), { expected_version: 'b'.repeat(64), operation: 'restore',
      name: 'material', value: null });
  }

  const terms = form({
    version: 'v1', seller_name: 'Тестовый продавец', inn: '7700000000', registration_number: '1000000000000',
    seller_address: 'Улица, 1', seller_email: 'seller@example.com', offer_url: 'https://example.com/offer',
    payment_url: 'https://example.com/payment', delivery_url: 'https://example.com/delivery',
    returns_url: 'https://example.com/returns', delivery_enabled: 'on', delivery_fee: '250,50',
    delivery_description: 'По городу', pickup_enabled: 'on', pickup_address: 'Пункт выдачи, 2',
  });
  assert.equal((await actions.changeShop('b', 'sale', {}, terms)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=sale.manage`);
  assert.equal((await actions.changeShop('a', 'sale', {}, terms)).message, 'Условия продажи опубликованы.');
  const [saleMethod, salePath, saleBody, saleAuth] = calls.at(-1);
  assert.deepEqual([saleMethod, salePath, saleAuth], ['PUT', `${prefix}/a/sale-terms`, 'Bearer synthetic']);
  const { expected_version, settings } = JSON.parse(saleBody);
  assert.equal(expected_version, 'v1');
  assert.equal(settings.documents.offer, 'https://example.com/offer');
  assert.deepEqual(settings.shipping, { delivery: { fee: '250.50', description: 'По городу' }, pickup: 'Пункт выдачи, 2' });

  const wrongProfile = form({ profile: 'unrecognized' });
  assert.equal((await actions.changeShop('a', 'psp', {}, wrongProfile)).message, 'Проверьте введённые данные.');
  assert.equal(calls.at(-1)[1], `${prefix}/a/access?operation=integrations.manage`);

  const profile = form({ profile: 'configured-test', secret: 'must never be forwarded' });
  assert.deepEqual(await actions.changeShop('a', 'psp', {}, profile), { message: 'dev' });
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/payment-profile/check`, undefined, 'Bearer synthetic']);

  const fulfillment = form({ order: 'a-order', status: 'packed' });
  assert.equal((await actions.changeShop('b', 'fulfillment', {}, fulfillment)).message, 'Доступ запрещён.');
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=orders.write`);
  assert.equal((await actions.changeShop('a', 'fulfillment', {}, fulfillment)).message, 'Изменения сохранены.');
  assert.deepEqual(calls.slice(-2), [
    ['GET', `${prefix}/a/access?operation=orders.write`, undefined, 'Bearer synthetic'],
    ['PATCH', `${prefix}/a/orders/a-order/fulfillment`, JSON.stringify({ status: 'packed' }), 'Bearer synthetic'],
  ]);

  const detail = await actions.requestAgentReport('a', {}, form({ block: 'sync_details', sku: ' SKU-1 ',
    sync_channel: 'ozon-sandbox', sync_limit: '20' }));
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/assistant/report/sync`,
    JSON.stringify({ sku: ' SKU-1 ', channel: 'ozon-sandbox', limit: 20 }), 'Bearer synthetic']);
  assert.deepEqual(detail.agentReport, { block: 'sync', detail: true, records: [{ order_id: 'a-order', channel: 'ozon',
    sku: 'SKU-1', status: 'packed', observed_status: 'processing', observed_at: '2026-12-13T04:00:00Z', outcome: 'stale' }], has_more: false });
  assert.deepEqual(await actions.requestAgentReport('a', {}, form({ block: 'question', query: 'Сверка sku=" SKU-1 "' })), detail);
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/assistant/ask`, JSON.stringify({ text: 'Сверка sku=" SKU-1 "' }), 'Bearer synthetic']);
  assert.deepEqual((await actions.requestAgentReport('a', {}, form({ block: 'sync' }))).agentReport,
    { block: 'sync', records: [], one_c_configured: false });
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/assistant/report/sync`, JSON.stringify({ query: '' }), 'Bearer synthetic']);
  const retryOnly = form({ blocks: 'sync_retry' });
  const beforeRetryConfiguration = calls.length;
  for (const operation of ['settings', 'issue']) {
    assert.match((await actions.changeAgentAccess('a', operation, {}, retryOnly)).message, /выберите также/);
  }
  assert.equal((await actions.requestAgentReport('a', {}, form({ block: 'sync_retry' }))).message, 'Проверьте введённые данные.');
  assert.equal(calls.length, beforeRetryConfiguration);
  retryOnly.append('blocks', 'sync');
  assert.equal((await actions.changeAgentAccess('a', 'settings', {}, retryOnly)).message, 'Настройки доступа сохранены для кабинета и MCP.');
  assert.deepEqual(calls.at(-1), ['PUT', `${prefix}/a/assistant`, JSON.stringify({ blocks: ['sync_retry', 'sync'] }), 'Bearer synthetic']);
  assert.equal((await actions.changeAgentAccess('a', 'issue', {}, retryOnly)).secret, 'synthetic-grant');
  assert.deepEqual(calls.at(-1), ['POST', `${prefix}/a/assistant/mcp-grants`, JSON.stringify({ blocks: ['sync_retry', 'sync'] }), 'Bearer synthetic']);
  assert.deepEqual(await actions.requestAgentReport('b', detail, form({ block: 'sync_details', order_id: 'a-order' })),
    { message: 'Доступ запрещён.' });
  const beforeInvalid = calls.length;
  const repeated = form({ block: 'sync_details', order_id: 'a-order' });
  repeated.append('order_id', 'b-order');
  for (const invalid of [repeated, form({ block: 'sync_details', order_id: 'a-order', sku: 'SKU-1' })]) {
    assert.deepEqual(await actions.requestAgentReport('a', detail, invalid), { message: 'Проверьте введённые данные.' });
  }
  assert.equal(calls.length, beforeInvalid);

  const request = new Request('https://cabinet.example/shops/a/export');
  const exported = await download.GET(request, { params: Promise.resolve({ tenant: 'a' }) });
  assert.match(exported.headers.get('Content-Disposition'), /^attachment/);
  assert.equal(exported.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await exported.json(), { orders: [{ id: 'a-order' }], next_offset: null });
  const filtered = await download.GET(new Request('https://cabinet.example/shops/a/export?offset=50&channel=ozon'),
    { params: Promise.resolve({ tenant: 'a' }) });
  assert.deepEqual(await filtered.json(), { orders: [{ id: 'ozon-order' }], next_offset: null });
  const withItems = await download.GET(new Request('https://cabinet.example/shops/a/export?offset=50&channel=ozon&include_items=true'),
    { params: Promise.resolve({ tenant: 'a' }) });
  assert.deepEqual((await withItems.json()).orders[0].items, [{ sku: 'KIT-42', qty: '1.250' }]);

  const denied = await download.GET(request, { params: Promise.resolve({ tenant: 'b' }) });
  assert.equal(denied.status, 403);
  assert.equal(calls.at(-1)[1], `${prefix}/b/access?operation=data.export`);

  await t.test('strict onboarding binds both actions to the displayed package and hostname', async task => {
    const config = ['SAAS_LEGAL_MODE', 'SELLER_LEGAL_NOTICES', 'INTEGRATION_ACCESS_MODE'];
    const old = config.map(key => process.env[key]);
    task.after(() => config.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key];
      else process.env[key] = old[index];
    }));
    process.env.SAAS_LEGAL_MODE = 'required';
    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    delete process.env.SELLER_LEGAL_NOTICES;
    const prefix = '/api/v1/seller/onboarding';
    const documents = Object.fromEntries(['offer', 'processing', 'tariffs', 'privacy', 'ai']
      .map(key => [key, 'https://docs.example.invalid/' + key]));
    const manifest = { version: 'test-a', sha256: 'a'.repeat(64), slug: 'fixture-shop', hostname: 'fixture-shop.stores.example.invalid',
      party: 'Синтетический продавец', documents };
    const transfer = form({ legal_version: manifest.version, legal_sha256: manifest.sha256, slug: manifest.slug,
      legal_hostname: manifest.hostname, accept_offer: 'true', accept_processing: 'true', name: 'test', code: '012345' });
    const before = calls.length;
    assert.match((await actions.registerSeller({}, credentials)).message, /Регистрация недоступна/);
    assert.match((await actions.emailCode('confirm', {}, credentials)).message, /кода недоступны/);
    assert.equal((await actions.requestShopCode({}, transfer)).legalReload, true);
    assert.equal((await actions.createShop({}, transfer)).legalReload, true);
    assert.equal(calls.length, before);

    process.env.SELLER_LEGAL_NOTICES = JSON.stringify({ approved: true, version: manifest.version, ...documents });
    let active = manifest;
    let domain = 'stores.example.invalid';
    let status = 200;
    reply = path => {
      if (path === prefix + '/legal') return Response.json({ required: true, eligible: true, ...active }, { status });
      if (path === prefix) return Response.json({ domain });
      if (path === prefix + '/code') return Response.json({ status: 'queued' }, { status: 202 });
      if (path === prefix + '/shop') return Response.json(shop, { status: 201 });
      throw new Error('unexpected path ' + path);
    };
    transfer.append('accept_offer', 'true');
    assert.match((await actions.requestShopCode({}, transfer)).message, /обе отдельные отметки/);
    assert.match((await actions.createShop({}, transfer)).message, /обе отдельные отметки/);
    assert.equal(calls.length, before);
    transfer.set('accept_offer', 'true');
    domain = 'other.example.invalid';
    assert.match((await actions.requestShopCode({}, transfer)).message, /условия подключения изменились/);
    domain = 'stores.example.invalid';
    active = { ...manifest, documents: { ...documents, ai: 'https://docs.example.invalid/different' } };
    assert.equal((await actions.createShop({}, transfer)).message, legalData.legalUnavailable);
    active = { ...manifest, hostname: 'fixture-shop.other.example.invalid', sha256: 'b'.repeat(64) };
    assert.equal((await actions.createShop({}, transfer)).message, legalData.legalChanged);
    assert.ok(!calls.slice(before).some(call => call[1] === prefix + '/shop' || call[1] === prefix + '/code'));

    active = manifest;
    transfer.set('code', '0123');
    assert.match((await actions.createShop({}, transfer)).message, /шестизначный код/);
    status = 404;
    assert.equal((await actions.requestShopCode({}, transfer)).message, legalData.legalUnavailable);
    status = 200;
    assert.match((await actions.requestShopCode({}, transfer)).message, /Запрос принят/);
    const acceptance = { version: manifest.version, sha256: manifest.sha256, accept_offer: true, accept_processing: true };
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { legal: acceptance });
    transfer.set('code', '012345');
    await assert.rejects(actions.createShop({}, transfer), /redirect \/shops\/a/);
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { name: 'test', slug: manifest.slug, code: '012345', legal: acceptance });
    transfer.set('display_language', 'en');
    assert.equal((await actions.requestShopCode({}, transfer)).message, 'Request accepted. Check your account email.');
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { legal: acceptance });
    await assert.rejects(actions.createShop({}, transfer), /redirect \/shops\/a\?lang=en$/);
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { name: 'test', slug: manifest.slug, code: '012345', legal: acceptance });

    reply = path => {
      if (path === prefix) return Response.json({ domain });
      assert.equal(path, '/api/v1/auth/register');
      return Response.json({ access_token: 'synthetic', expires_in: 300 });
    };
    const newSeller = { email: 'new-seller@example.invalid', password: 'synthetic-password' };
    await assert.rejects(actions.registerSeller({}, form(newSeller)), /redirect \/$/);
    assert.deepEqual(calls.at(-1), ['POST', '/api/v1/auth/register', JSON.stringify(newSeller), null]);
    await assert.rejects(actions.registerSeller({}, form({ ...newSeller, display_language: 'en' })), /redirect \/\?lang=en$/);
    assert.deepEqual(calls.at(-1), ['POST', '/api/v1/auth/register', JSON.stringify(newSeller), null]);
  });

  await t.test('OTP sign-in uses the internal seller route in required and preserves the pilot and Community flows', async task => {
    const config = ['SAAS_LEGAL_MODE', 'SELLER_LEGAL_NOTICES', 'INTEGRATION_ACCESS_MODE'];
    const old = config.map(key => process.env[key]);
    task.after(() => config.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key];
      else process.env[key] = old[index];
    }));
    process.env.SAAS_LEGAL_MODE = 'required';
    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    delete process.env.SELLER_LEGAL_NOTICES;
    const internal = '/internal/v1/seller/login-code';
    const internalLogin = '/internal/v1/seller/login';
    const before = calls.length;
    let status = 202;
    reply = path => {
      assert.equal(path, internal);
      return Response.json({ status: 'accepted' }, { status });
    };
    const results = [];
    for (const email of ['owner@example.invalid', 'unknown@example.invalid']) {
      results.push(await actions.emailCode('send', {}, form({ email, ignored: 'unused' })));
      assert.deepEqual(calls.at(-1), ['POST', internal, JSON.stringify({ email }), null]);
    }
    assert.deepEqual(results[0], results[1]);
    assert.match(results[0].message, /Если для этого адреса/);
    const documents = Object.fromEntries(['offer', 'processing', 'tariffs', 'privacy', 'ai']
      .map(key => [key, 'https://docs.example.invalid/' + key]));
    process.env.SELLER_LEGAL_NOTICES = JSON.stringify({ approved: true, version: 'test-a', ...documents });
    assert.deepEqual(await actions.emailCode('send', {}, form({ email: 'owner@example.invalid' })), results[0]);
    assert.deepEqual(calls.at(-1), ['POST', internal, JSON.stringify({ email: 'owner@example.invalid' }), null]);
    for (status of [404, 503]) {
      assert.equal((await actions.emailCode('send', {}, credentials)).message, 'Сервис временно недоступен.');
    }
    assert.deepEqual(calls.slice(before).map(call => call[1]), Array(5).fill(internal));
    process.env.SAAS_LEGAL_MODE = 'unexpected';
    assert.match((await actions.emailCode('send', {}, credentials)).message, /кода недоступны/);
    assert.equal(calls.length, before + 5);
    reply = path => {
      assert.equal(path, '/api/v1/auth/signup');
      return Response.json({ status: 'ok' });
    };
    process.env.SAAS_LEGAL_MODE = 'pilot';
    assert.match((await actions.emailCode('send', {}, credentials)).message, /Запрос кода принят/);
    process.env.SAAS_LEGAL_MODE = 'required';
    process.env.INTEGRATION_ACCESS_MODE = 'on-prem';
    assert.match((await actions.emailCode('send', {}, credentials)).message, /Запрос кода принят/);
    assert.deepEqual(calls.slice(-2).map(call => call[1]), Array(2).fill('/api/v1/auth/signup'));

    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    delete process.env.SELLER_LEGAL_NOTICES;
    const otp = form({ email: 'owner@example.invalid', mode: 'otp', credential: '0123' });
    const previousCookie = cookie;
    const expectedOtp = JSON.stringify({ email: 'owner@example.invalid', otp_code: '0123' });
    for (const [responseStatus, message] of [
      [404, 'Сервис временно недоступен.'], [401, 'Войдите снова или проверьте данные для входа.'],
    ]) {
      reply = path => {
        assert.equal(path, internalLogin);
        return new Response(null, { status: responseStatus });
      };
      assert.equal((await actions.login({}, otp)).message, message);
      assert.deepEqual(calls.at(-1), ['POST', internalLogin, expectedOtp, null]);
      assert.equal(cookie, previousCookie);
    }

    reply = path => {
      if (path === internalLogin) return Response.json({ access_token: 'existing-owner', expires_in: 300 });
      if (path === prefix) return Response.json([shop]);
      assert.equal(path, `${prefix}/a/access`);
      return Response.json(shop);
    };
    await assert.rejects(actions.login({}, otp), /redirect \/shops\/a$/);
    assert.deepEqual(calls.at(-3), ['POST', internalLogin, expectedOtp, null]);
    assert.equal(cookie.value, 'existing-owner');

    process.env.INTEGRATION_ACCESS_MODE = 'on-prem';
    reply = path => {
      if (path === '/api/v1/auth/login') return Response.json({ access_token: 'synthetic', expires_in: 300 });
      assert.equal(path, prefix);
      return Response.json([]);
    };
    await assert.rejects(actions.login({}, otp), /redirect \/$/);
    assert.deepEqual(calls.at(-2), ['POST', '/api/v1/auth/login', expectedOtp, null]);
  });

  await t.test('first OTP sign-in requires approved documents for both actions and respects a Core refusal', async task => {
    const config = ['SAAS_LEGAL_MODE', 'SELLER_LEGAL_NOTICES', 'INTEGRATION_ACCESS_MODE'];
    const old = config.map(key => process.env[key]);
    task.after(() => config.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key];
      else process.env[key] = old[index];
    }));
    process.env.SAAS_LEGAL_MODE = 'required';
    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    const email = 'first-seller@example.invalid';
    const credentials = form({ email, credential: '0456', mode: 'password' });
    const documents = Object.fromEntries(['offer', 'processing', 'tariffs', 'privacy', 'ai']
      .map(key => [key, 'https://docs.example.invalid/' + key]));
    const approved = JSON.stringify({ approved: true, version: 'test-a', ...documents });
    const before = calls.length;
    const previousCookie = cookie;
    let coreAllowsEnrollment = false;
    reply = path => {
      if (path === '/api/v1/auth/signup') return Response.json({ status: 'ok' });
      if (path === '/api/v1/auth/login') return coreAllowsEnrollment ?
        Response.json({ access_token: 'first-session', expires_in: 300 }) : new Response(null, { status: 401 });
      assert.equal(path, prefix);
      return Response.json([]);
    };
    delete process.env.SELLER_LEGAL_NOTICES;
    assert.match((await actions.emailCode('enroll', {}, credentials)).message, /Регистрация по коду недоступна/);
    assert.match((await actions.loginForEnrollment({}, credentials)).message, /Регистрация по коду недоступна/);
    assert.equal(calls.length, before);
    process.env.SELLER_LEGAL_NOTICES = approved;
    assert.match((await actions.emailCode('enroll', {}, credentials)).message, /Если первый вход/);
    assert.deepEqual(calls.at(-1), ['POST', '/api/v1/auth/signup', JSON.stringify({ email }), null]);
    assert.match((await actions.loginForEnrollment({}, credentials)).message, /проверьте данные/);
    assert.deepEqual(calls.at(-1), ['POST', '/api/v1/auth/login', JSON.stringify({ email, otp_code: '0456' }), null]);
    assert.equal(cookie, previousCookie);
    delete process.env.SELLER_LEGAL_NOTICES;
    assert.match((await actions.loginForEnrollment({}, credentials)).message, /Регистрация по коду недоступна/);
    assert.equal(calls.length, before + 2);
    process.env.SELLER_LEGAL_NOTICES = approved;
    coreAllowsEnrollment = true;
    await assert.rejects(actions.loginForEnrollment({}, credentials), /redirect \/$/);
    assert.equal(cookie.value, 'first-session');
    assert.deepEqual(calls.slice(before).map(call => call[1]),
      ['/api/v1/auth/signup', '/api/v1/auth/login', '/api/v1/auth/login', prefix]);
  });

  await t.test('a confirmed restriction blocks new MCP grants on a stale form and preserves revocation', async task => {
    const mode = process.env.SAAS_LEGAL_MODE;
    task.after(() => {
      if (mode === undefined) delete process.env.SAAS_LEGAL_MODE;
      else process.env.SAAS_LEGAL_MODE = mode;
    });
    process.env.SAAS_LEGAL_MODE = 'required';
    const base = `${prefix}/a`;
    const grant = '5e879e91-f579-49ca-a19b-ec92218b4b06';
    let restricted = true;
    let decisionVisible = true;
    reply = path => {
      if (path === base + '/legal/restriction') {
        if (!decisionVisible) return new Response(null, { status: 403 });
        return Response.json(restricted ?
          { restricted: true, scope: 'store', reason: 'policy_review', decided_at: '2026-01-01T10:00:00Z', review_at: '2026-01-02T10:00:00Z' } :
          { restricted: false, scope: null, reason: null, decided_at: null, review_at: null });
      }
      if (path === base + '/assistant/mcp-grants') return restricted ? new Response(null, { status: 403 }) :
        Response.json({ token: 'synthetic-grant' }, { status: 201 });
      if (path === base + '/assistant/mcp-grants/' + grant) return new Response(null, { status: 204 });
      throw new Error('unexpected path ' + path);
    };
    const before = calls.length;
    assert.deepEqual(await actions.changeAgentAccess('a', 'issue', {}, form({ blocks: 'orders' })), { message: 'Доступ запрещён.' });
    assert.deepEqual(calls.slice(before).map(call => call.slice(0, 2)), [['GET', base + '/legal/restriction']]);
    assert.equal((await actions.changeAgentAccess('a', 'revoke', {}, form({ grant }))).message, 'Доступ MCP отозван.');
    assert.deepEqual(calls.at(-1).slice(0, 2), ['DELETE', base + '/assistant/mcp-grants/' + grant]);
    decisionVisible = false;
    assert.deepEqual(await actions.changeAgentAccess('a', 'issue', {}, form({ blocks: 'orders' })), { message: 'Доступ запрещён.' });
    assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', base + '/assistant/mcp-grants']);
    decisionVisible = true;
    restricted = false;
    assert.equal((await actions.changeAgentAccess('a', 'issue', {}, form({ blocks: 'orders' }))).secret, 'synthetic-grant');
    assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', base + '/assistant/mcp-grants']);
  });

  await t.test('on-prem rejects stale SaaS forms before reaching Core and keeps store management', async task => {
    const config = ['INTEGRATION_ACCESS_MODE', 'SAAS_LEGAL_MODE'];
    const old = config.map(key => process.env[key]);
    task.after(() => config.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key];
      else process.env[key] = old[index];
    }));
    process.env.INTEGRATION_ACCESS_MODE = 'on-prem';
    process.env.SAAS_LEGAL_MODE = 'pilot';
    const base = `${prefix}/a`;
    const quote = form({ amount_kopecks: '269000', period_start: '2027-01-31T12:30:00Z', period_end: '2027-02-28T12:30:00Z' });
    const offer = { code: 'ai-500k', tokens: '500000', amount_kopecks: '29000' };
    const requestId = 'b79320d6-62cc-44e4-8e04-7939f7fe25b7';
    const denied = 'Доступ запрещён.';
    const assistant = await load('../src/app/catalog-assistant-server.ts', { './core': core,
      './installation-mode': installationMode, './catalog-assistant-data': await load('../src/app/catalog-assistant-data.ts', {}) });
    const start = calls.length;
    assert.equal(await assistant.readAssistantRemaining('a', 'synthetic', true), undefined);
    for (const [action, ...args] of [
      [actions.registerSeller, {}, credentials], [actions.requestShopCode, {}, form({})], [actions.createShop, {}, form({})],
      [actions.changeAgentAccess, 'a', 'issue', {}, form({ blocks: 'orders' })],
      [actions.changeAgentAccess, 'a', 'revoke', {}, form({ grant: requestId })],
      [actions.requestProInvoice, 'a', {}, quote],
    ]) assert.deepEqual(await action(...args), { message: denied });
    assert.deepEqual(await actions.requestAiPackInvoice('a', offer, requestId), { message: denied, issued: false });
    assert.equal(calls.length, start);

    reply = path => {
      if (path === base + '/assistant' || path === base + '/catalog') return Response.json({});
      if (path === base + '/access?operation=catalog.write') return Response.json(shop);
      if (path === base + '/hosting') return Response.json({ assistant_budget: { remaining: '123' } });
      if (path === base + '/access?operation=billing.manage') return Response.json({ ...shop, operations: ['billing.manage'] });
      if (path === base + '/hosting/invoices') return new Response(null, { status: 204 });
      throw new Error('unexpected path ' + path);
    };
    assert.equal((await actions.changeAgentAccess('a', 'settings', {}, form({ blocks: 'orders' }))).message,
      'Настройки доступа сохранены для кабинета.');
    await actions.changeShop('a', 'product', {}, form({ external_id: 'first', title: 'First item', sku: 'SKU-1', price: '1.50', stock: '2' }));
    assert.deepEqual(calls.at(-1).slice(0, 3), ['PUT', base + '/catalog', JSON.stringify({
      external_id: 'first', title: 'First item', offer: { sku: 'SKU-1', price: '1.50', stock: 2 },
    })]);
    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    assert.equal(await assistant.readAssistantRemaining('a', 'synthetic', true), '123');
    assert.equal((await actions.requestProInvoice('a', {}, quote)).message, 'Счёт за SaaS выставлен.');
    assert.deepEqual(calls.at(-1).slice(0, 2), ['POST', base + '/hosting/invoices']);
  });

  await t.test('standard storefront fallback clears both template fields and preserves appearance', async () => {
    const base = `${prefix}/a/appearance`;
    const fields = { theme: 'soft', accent: '#112233', brand: 'Brand', headline: 'Headline', description: 'Description',
      logo_url: '/media/a/logo.webp', cover_url: '/media/a/cover.webp', navigation_catalog: 'Browse' };
    const from = storefrontPolicies.exactStorefront('studio-pro', '1.0.0');
    const standard = storefrontPolicies.standardStorefront;
    const draft = { ...fields, storefront_id: 'studio-pro', storefront_version: '1.0.0' };
    const policy = { schema_version: 1, items: [] };
    const state = { draft, draft_version: null, published: null, published_version: null, history: [] };
    reply = path => {
      if (path === base) return Response.json(state);
      if (path === base + '/storefront-policies') return Response.json(policy);
      if (path === base + '/draft') return Response.json({});
      if (path === base + '/publish') return Response.json({ error: { code: 'appearance_storefront_unavailable',
        message: 'raw private details' } }, { status: 422 });
      throw new Error('unexpected path ' + path);
    };
    const before = calls.length;
    assert.match((await actions.changeAppearance('a', 'draft', 'en', {}, form({ ...fields, storefront_id: '' }))).message,
      /choose an available template/);
    assert.equal(calls.length, before);
    assert.deepEqual(await actions.changeAppearance('a', 'draft', 'en', {},
      form({ ...fields, storefront_id: '', storefront_version: '', confirmed: 'on', storefront_review:
        storefrontReview.storefrontReview('a', 'draft', [], from, standard, null, null).token })), { message: 'Draft saved.' });
    const { navigation_catalog, ...preserved } = fields;
    assert.deepEqual(JSON.parse(calls.at(-1)[2]), { expected_draft_version: null, settings: {
      ...preserved, storefront_id: null, storefront_version: null, navigation: [{ target: 'catalog', label: navigation_catalog }],
    } });
    const publishBefore = calls.filter(([, path]) => path === base + '/publish').length;
    assert.match((await actions.changeAppearance('a', 'publish', 'en', {}, form({ confirmed: 'on' }))).message,
      /appearance version has changed/);
    assert.equal(calls.filter(([, path]) => path === base + '/publish').length, publishBefore);
    assert.deepEqual(await actions.changeAppearance('a', 'publish', 'en', {}, form({ confirmed: 'on', storefront_review:
      storefrontReview.storefrontReview('a', 'publish', [], standard, from, null, null, null).token })),
      { message: 'The saved template version is unavailable. Choose another template to continue.' });
  });

  await t.test('required billing rejects old invoice submissions before sending any creation request', async task => {
    const old = process.env.SAAS_LEGAL_MODE;
    task.after(() => {
      if (old === undefined) delete process.env.SAAS_LEGAL_MODE;
      else process.env.SAAS_LEGAL_MODE = old;
    });
    process.env.SAAS_LEGAL_MODE = 'required';
    const tenant = 'a';
    reply = path => {
      assert.equal(path, `/api/v1/seller/shops/${tenant}/access?operation=billing.manage`);
      return Response.json({ tenant_id: tenant, role: 'owner', operations: ['billing.manage'] });
    };
    const start = calls.length;
    const quote = form({ amount_kopecks: '269000', period_start: '2027-01-31T12:30:00Z', period_end: '2027-02-28T12:30:00Z' });
    assert.equal((await actions.requestProInvoice(tenant, {}, quote)).message, legalData.paidInvoicesUnavailable);
    assert.deepEqual(await actions.requestAiPackInvoice(tenant, { code: 'ai-500k', tokens: '500000', amount_kopecks: '29000' },
      'b79320d6-62cc-44e4-8e04-7939f7fe25b7'), { message: legalData.paidInvoicesUnavailable, issued: false });
    assert.equal(calls.length, start + 2);
    assert.ok(calls.slice(start).every(([method]) => method === 'GET'));
  });

  await t.test('paid offer status is read only, private and scoped to the current owner and shop', async task => {
    const config = ['INTEGRATION_ACCESS_MODE', 'SAAS_LEGAL_MODE'];
    const previous = config.map(key => process.env[key]);
    task.after(() => config.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }));
    process.env.INTEGRATION_ACCESS_MODE = 'saas';
    process.env.SAAS_LEGAL_MODE = 'required';
    const hostingLegal = await load('../src/app/hosting-legal-data.ts', {
      './seller-legal-config': legalConfig, './utc-wire-date': utcWireDate, './seller-language': language,
    });
    const route = await load('../src/app/shops/[tenant]/hosting/legal/route.ts', {
      '../../../../seller-language': language,
      '../../../../core': core, '../../../../hosting-legal-data': hostingLegal,
      '../../../../installation-mode': installationMode, '../../../../seller-onboarding-legal': legal,
    });
    const access = tenant => `${prefix}/${tenant}/access?operation=billing.manage`;
    const status = tenant => `${prefix}/${tenant}/hosting/legal`;
    const missing = { status: 'missing', reason: 'seller_paid_offer_missing', valid_until: null };
    let currentCore = true;
    let tenantA = { ...shop, operations: ['billing.manage'] };
    reply = path => {
      if (path === access('a') && calls.at(-1)[3] === 'Bearer synthetic') return Response.json(tenantA);
      if (path === access('b') && calls.at(-1)[3] === 'Bearer other') return Response.json({ ...tenantA, tenant_id: 'b' });
      if (path === status('a') && currentCore) return Response.json({
        pro: { ...missing, diagnostics: 'discarded' }, enterprise: missing, tenant_notes: 'discarded',
      });
      if (path === status('b')) return Response.json({ pro: { ...missing, status: 'not_available' }, enterprise: missing });
      return Response.json({ diagnostic: 'discarded' }, { status: path === status('a') ? 404 : 403 });
    };
    const read = async (tenant, query = '') => {
      const request = new Request(`https://seller.example/shops/${tenant}/hosting/legal${query}`);
      const response = await route.GET(request, { params: Promise.resolve({ tenant }) });
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      return [response.status, await response.json()];
    };
    const savedCookie = cookie;
    task.after(() => { cookie = savedCookie; });
    cookie = undefined;
    const start = calls.length;
    assert.deepEqual(await read('a'), [401, { error: 401 }]);
    assert.equal(calls.length, start);
    cookie = { value: 'synthetic' };
    assert.deepEqual(await read('b'), [403, { error: 403 }]);
    assert.equal(calls.at(-1)[1], access('b'));
    for (const denied of [
      { ...tenantA, tenant_id: 'b' }, { ...tenantA, role: 'staff' }, { ...tenantA, operations: [] },
    ]) {
      tenantA = denied;
      assert.deepEqual(await read('a'), [403, { error: 403 }]);
      assert.equal(calls.at(-1)[1], access('a'));
    }
    tenantA = { ...shop, operations: ['billing.manage'] };
    const [ok, result] = await read('a');
    assert.equal(ok, 200);
    assert.deepEqual(Object.keys(result), ['pro', 'enterprise']);
    assert.deepEqual(Object.keys(result.pro), ['status', 'message']);
    assert.equal(calls.at(-1)[1], status('a'));
    assert.deepEqual((await read('a', '?lang=en'))[1].pro,
      { status: 'missing', message: 'There is no verified offer for this plan.' });
    assert.equal(calls.at(-1)[1], status('a'));
    currentCore = false;
    assert.deepEqual(await read('a'), [404, { error: 404 }]);
    cookie = { value: 'other' };
    assert.equal((await read('b'))[1].pro.status, 'not_available');
    assert.equal(calls.at(-1)[1], status('b'));
    const end = calls.length;
    process.env.SAAS_LEGAL_MODE = 'pilot';
    assert.deepEqual(await read('a'), [404, { error: 404 }]);
    process.env.SAAS_LEGAL_MODE = 'required';
    process.env.INTEGRATION_ACCESS_MODE = 'on-prem';
    assert.deepEqual(await read('a'), [404, { error: 404 }]);
    assert.equal(calls.length, end);
    assert.ok(calls.slice(start).every(([method, , body]) => method === 'GET' && body === undefined));
  });

  await t.test('profile reads only the current session, without query selectors or prefetch', async () => {
    const { default: ProfilePage } = await load('../src/app/me/page.tsx', {
      '../core': core, '../actions': actions, '../seller-language': language, 'react/jsx-runtime': jsxRuntime,
      'next/link': { default: ({ prefetch, ...props }) => {
        assert.equal(prefetch, false);
        return createElement('a', props);
      } },
    });
    const render = async (lang = 'ru') => renderToStaticMarkup(await ProfilePage({
      searchParams: Promise.resolve({ lang, tenant: 'another', id: '99', email: 'other@example.invalid' }),
    }));
    cookie = undefined;
    const start = calls.length;
    assert.match(await render('en'), /href="\/\?lang=en">Sign in</);
    assert.equal(calls.length, start);
    const profiles = [
      { email: 'first@example.invalid', is_confirmed: true },
      { email: 'second@example.invalid', is_confirmed: false },
    ];
    for (const [i, account] of profiles.entries()) {
      cookie = { value: 'session-value-' + i };
      reply = () => Response.json({ ...account, id: 76, extra: 'internal-data' });
      const html = await render(i ? 'en' : 'ru');
      assert.deepEqual(calls.at(-1), ['GET', '/api/v1/auth/me', undefined, 'Bearer ' + cookie.value]);
      assert.ok(html.includes(account.email) && !html.includes(profiles[1 - i].email));
      assert.ok(html.includes(i ? 'Email not verified' : 'Почта подтверждена'));
      assert.doesNotMatch(html, /internal-data|session-value|other@example/);
    }
    reply = () => Response.json({ email: profiles[0].email });
    assert.match(await render(), /Нет данных о подтверждении почты/);
    for (const [status, message] of [[401, 'Войти снова'], [403, 'Доступ запрещён.'], [500, 'Сервис временно недоступен.']]) {
      reply = () => Response.json(profiles[0], { status });
      const denied = await render();
      assert.ok(denied.includes(message));
      assert.doesNotMatch(denied, /@example|session-value|profile-email/);
    }
  });
});

test('paid status gives only verified terms before the applicable deadline', async () => {
  const config = await load('../src/app/seller-legal-config.ts', {});
  const { projectHostingLegal } = await load('../src/app/hosting-legal-data.ts', {
    './seller-legal-config': config, './utc-wire-date': utcWireDate, './seller-language': language,
  });
  const pro = {
    status: 'verified', reason: null, version: 'OFFER-TEST-B', amount_kopecks: '269000', currency: 'RUB',
    period_start: '2027-01-01T00:00:00Z', period_end: '2027-02-01T00:00:00Z', valid_until: '2027-01-02T00:00:00Z',
    authority_sha256: 'discarded', operator_document: 'https://private.example.invalid',
  };
  const enterprise = { status: 'missing', reason: 'seller_paid_offer_missing', valid_until: null };
  const deadline = Date.parse(pro.valid_until);
  const read = (check, now = deadline - 1) => projectHostingLegal({ pro: check, enterprise }, now).pro;
  assert.deepEqual(read(pro), { status: 'verified', version: pro.version, amountKopecks: '269000',
    periodStart: pro.period_start, periodEnd: pro.period_end, validUntil: pro.valid_until });
  assert.equal(read(pro, deadline).status, 'expired');
  assert.equal(read(pro, deadline).version, undefined);
  const large = read({ ...pro, amount_kopecks: '9223372036854775807', version: 'A'.repeat(128) });
  assert.equal(large.amountKopecks, '9223372036854775807');
  assert.equal(large.version.length, 128);
  for (const change of [
    { valid_until: null }, { valid_until: undefined }, { valid_until: '2027-01-02T12:00:00' },
    { valid_until: '2027-01-02T03:00:00+03:00' }, { period_end: pro.period_start },
    { period_end: '2027-02-31T00:00:00Z' }, { valid_until: '2027-02-02T00:00:00Z' },
    { amount_kopecks: '9223372036854775808' }, { currency: 'USD' }, { version: 'ru-2026-12-15.2' },
    { version: pro.operator_document }, { reason: 'seller_paid_authority_changed' },
  ]) {
    const rejected = read({ ...pro, ...change });
    assert.equal(rejected.status, 'not_available');
    assert.equal(rejected.version, undefined);
  }
  for (const [status, reason, expected] of [
    ['stale', 'seller_paid_offer_changed', /Условия предложения изменились/],
    ['stale', 'seller_paid_authority_changed', /повторная проверка условий и допуска магазина/],
    ['stale', 'discarded', /Прежняя проверка больше не подходит/],
    ['expired', 'seller_paid_evidence_expired', /Срок проверки истёк/],
  ]) {
    const rejected = read({ ...pro, status, reason, valid_until: null });
    assert.match(rejected.message, expected);
    assert.equal(rejected.version, undefined);
  }
  assert.deepEqual(projectHostingLegal({ pro, enterprise }, deadline, 'en'), {
    pro: { status: 'expired', message: 'The verification has expired. The operator needs to check the offer again.' },
    enterprise: { status: 'missing', message: 'There is no verified offer for this plan.' },
  });
  assert.equal(projectHostingLegal({ pro }), undefined);
});

test('seller notices only show restriction facts returned by Core', async () => {
  const config = await load('../src/app/seller-legal-config.ts', {});
  const data = await load('../src/app/seller-onboarding-legal-data.ts', { './seller-legal-config': config });
  const result = { restricted: true, scope: 'store', reason: 'policy_review',
    decided_at: '2026-12-15T08:30:00+07:00', review_at: '2026-12-16T04:30:00Z', secret: 'private claimant' };
  assert.deepEqual(data.projectSellerRestriction(result), {
    kind: 'active', reason: 'Проверка соблюдения правил сервиса', decidedAt: result.decided_at, reviewAt: result.review_at,
  });
  assert.deepEqual(data.projectSellerRestriction({ restricted: false, scope: null, reason: null, decided_at: null, review_at: null }),
    { kind: 'clear' });
  for (const invalid of [undefined, {}, { restricted: false }, { ...result, scope: 'unknown' },
    { ...result, reason: 'toString' }, { ...result, review_at: '2026-12-14T04:30:00Z' }, { ...result, decided_at: '2026-12-15' }]) {
    assert.deepEqual(data.projectSellerRestriction(invalid), { kind: 'unknown' });
  }
});

test('sync details accept one exact filter, marketplace channels and the documented limits', () => {
  const { parseSyncFilters } = syncDetailData;
  assert.deepEqual(parseSyncFilters({ order_id: 'a'.repeat(64), sync_limit: '1' }), { order_id: 'a'.repeat(64), limit: 1 });
  assert.deepEqual(parseSyncFilters({ sku: 'A+B/Я'.repeat(25), sync_channel: 'yandex-market-test' }),
    { sku: 'A+B/Я'.repeat(25), channel: 'yandex-market-test' });
  assert.deepEqual(parseSyncFilters({ sku: 's'.repeat(128) }), { sku: 's'.repeat(128) });
  assert.deepEqual(parseSyncFilters({ sku: '📦'.repeat(128) }), { sku: '📦'.repeat(128) });
  assert.deepEqual(parseSyncFilters({ sku: ' sku  ', sync_limit: '01' }), { sku: ' sku  ', limit: 1 });
  for (const invalid of [{}, { order_id: ' ', sku: '' }, { order_id: 'a', sku: 'b' }, { order_id: ['a', 'b'] },
    { order_id: 'a'.repeat(65) }, { sku: 's'.repeat(129) }, { order_id: 'a', sync_channel: 'web' },
    { sku: 'a', sync_channel: '1c' }, { sku: 'a', sync_limit: '0' }, { sku: 'a', sync_limit: '21' },
    { sku: 'a', sync_limit: '1.5' }]) {
    assert.equal(parseSyncFilters(invalid), null);
  }
});

test('SaaS usage distinguishes legacy totals, known estimates and events without a price', async () => {
  const { AiUsagePanel } = await load('../src/app/ai-usage-panel.tsx', { 'react/jsx-runtime': jsxRuntime, './seller-language': language });
  const fields = (usage, lang = 'ru') => {
    const html = renderToStaticMarkup(createElement(AiUsagePanel, { usage, language: lang }));
    return Object.fromEntries([...html.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)]
      .map(([, label, value]) => [label, value.replace(/\s/g, ' ')]));
  };
  const priced = { tokens: '123', cost_microrubles: '17500', gitsell_credits: '7', unpriced_events: '0' };
  assert.deepEqual(fields(priced), {
    'Учтено ИИ-токенов за месяц': '123', 'Учтено кредитов GitSell': '7', 'Расчётная стоимость использования': '0,0175 ₽',
  });
  assert.deepEqual(fields({ ...priced, tokens: '140', unpriced_events: '1' }), {
    'Учтено ИИ-токенов за месяц': '140', 'Учтено кредитов GitSell': '7',
    'Расчётная стоимость использования': 'Полная оценка недоступна', 'Известная часть стоимости': '0,0175 ₽',
    'События без оценки стоимости': '1',
  });
  assert.deepEqual(fields({ ...priced, cost_microrubles: '0', unpriced_events: '1200' }), {
    'Учтено ИИ-токенов за месяц': '123', 'Учтено кредитов GitSell': '7',
    'Расчётная стоимость использования': 'Полная оценка недоступна', 'События без оценки стоимости': '1 200',
  });
  assert.equal(fields({ ...priced, gitsell_credits: '0', cost_microrubles: '0' })['Расчётная стоимость использования'], '0 ₽');
  assert.equal(fields({ ...priced, cost_microrubles: '1' })['Расчётная стоимость использования'], '0,000001 ₽');
  assert.equal(fields({ ...priced, cost_microrubles: '9007199254740993000001' })['Расчётная стоимость использования'],
    '9 007 199 254 740 993,000001 ₽');
  assert.deepEqual(fields({ tokens: '123', cost_microrubles: '0' }), {
    'Учтено ИИ-токенов за месяц': '123', 'Расходы на ИИ за месяц': '0 ₽',
  });
  assert.equal(fields({ tokens: '1234', cost_microrubles: '1500000' })['Расходы на ИИ за месяц'], '1,5 ₽');
  assert.deepEqual(fields({ ...priced, tokens: '1234', unpriced_events: '1' }, 'en'), {
    'AI tokens recorded this month': '1,234', 'GitSell credits recorded': '7', 'Estimated usage cost': 'Full estimate unavailable',
    'Known portion of the cost': '0.0175 RUB', 'Events without a cost estimate': '1',
  });
});

test('retry proposals use the cabinet session and only the documented preview and confirmation fields', async t => {
  const previous = process.env.CORE_BASE_URL;
  process.env.CORE_BASE_URL = 'http://127.0.0.1';
  t.after(() => {
    if (previous === undefined) delete process.env.CORE_BASE_URL;
    else process.env.CORE_BASE_URL = previous;
  });

  const id = '425a6c38-23e8-47e1-a668-6fd212e254c8';
  const record = { id, channel: 'ozon-sandbox', since: '2026-12-13T04:00:00Z', until: '2026-12-13T04:05:00Z',
    created_at: '2026-12-13T04:05:30Z', expires_at: '2026-12-13T04:15:30Z', source: 'mcp', state: 'pending', confirmed_at: null };
  let enabled = ['sync', 'sync_retry'];
  let token = 'owner';
  let confirmStatus = 200;
  let previewStatus = 200;
  let state = record.state;
  let queued = 0;
  const calls = [];
  const base = '/api/v1/seller/shops/a';
  const retries = `${base}/assistant/sync-retries`;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, search } = new URL(url);
    assert.equal(options.headers.get('Authorization'), `Bearer ${token}`);
    assert.equal(options.cache, 'no-store');
    calls.push({ path: pathname + search, method: options.method, body: options.body });
    if (pathname.endsWith('/access')) {
      assert.equal(search, '?operation=integrations.manage');
      if (pathname !== `${base}/access` || token === 'mcp') return new Response(null, { status: 403 });
      return Response.json({ tenant_id: 'a', name: 'A', role: token === 'staff' ? 'staff' : 'owner', operations: ['integrations.manage'] });
    }
    if (pathname === `${base}/assistant`) return Response.json({ enabled, available: enabled });
    const savedRecord = () => ({ ...record, state, confirmed_at: state === 'queued' ? record.created_at : null,
      provider_id: 'private-provider', payload: 'private-payload', token: 'private-token' });
    if (pathname === retries) return Response.json({ records: [savedRecord()] });
    if (pathname === `${retries}/preview`) {
      return previewStatus === 200 ? Response.json(savedRecord()) : new Response(null, { status: previewStatus });
    }
    assert.equal(pathname, `${retries}/${id}/confirm`);
    if (confirmStatus !== 200) return new Response(null, { status: confirmStatus });
    if (state !== 'queued') queued += 1;
    state = 'queued';
    return Response.json(savedRecord());
  });
  const core = await load('../src/app/core.ts', {
    './seller-language': language,
    'next/headers': { cookies: async () => ({ get: () => ({ value: token }) }) },
    './order-channels': orderChannels, './order-status': orderStatus,
  });
  const retryCore = await load('../src/app/sync-retry-core.ts', { './core': core });
  const { manageSyncRetry } = await load('../src/app/sync-retry-actions.ts', {
    './core': core, './agent-panel-data': agentPanelData, './sync-detail-data': syncDetailData, './sync-retry-core': retryCore,
  });
  const request = (fields, tenant = 'a') => manageSyncRetry(tenant, { records: [record] }, form(fields));
  const preview = { operation: 'preview', channel: 'ozon-sandbox', profile: 'ignored', payload: 'ignored' };
  const confirmation = { operation: 'confirm', proposal: id, channel: 'ignored', source: 'ignored' };

  const proposal = await request(preview);
  assert.deepEqual(proposal.records, [record]);
  assert.deepEqual(calls.slice(-2), [
    { path: `${retries}/preview`, method: 'POST', body: JSON.stringify({ channel: 'ozon-sandbox' }) },
    { path: retries, method: 'GET', body: undefined },
  ]);
  for (const status of [403, 404, 409]) {
    confirmStatus = status;
    const refused = await request(confirmation);
    assert.ok(refused.error);
    assert.equal(refused.records, undefined);
    assert.equal(refused.denied, status === 403 ? true : undefined);
    assert.deepEqual(calls.at(-1), { path: `${retries}/${id}/confirm`, method: 'POST', body: undefined });
  }
  confirmStatus = 200;
  const results = await Promise.all([request(confirmation), request(confirmation)]);
  for (const accepted of results) {
    assert.equal(accepted.message, 'Повтор поставлен в очередь.');
    assert.equal(accepted.records[0].state, 'queued');
  }
  assert.equal(queued, 1);
  previewStatus = 409;
  assert.match((await request(preview)).error, /нет подходящей неуспешной сверки/);
  for (const invalid of [{ ...preview, channel: 'web' }, { ...confirmation, proposal: '../foreign' }]) {
    const before = calls.length;
    assert.ok((await request(invalid)).error);
    assert.ok(calls.slice(before).every(call => call.method === 'GET'));
  }

  enabled = ['sync'];
  for (const [identity, tenant] of [['owner', 'a'], ['staff', 'a'], ['mcp', 'a'], ['owner', 'b']]) {
    token = identity;
    const before = calls.length;
    assert.deepEqual(await request(confirmation, tenant), { error: 'Доступ запрещён.', denied: true });
    assert.ok(calls.slice(before).every(call => call.method === 'GET' && !call.path.includes('/sync-retries')));
  }
});

test('payment discrepancy journal scopes read-only filters and output to an authorized owner', async t => {
  const previous = process.env.CORE_BASE_URL;
  process.env.CORE_BASE_URL = 'http://127.0.0.1';
  t.after(() => {
    if (previous === undefined) delete process.env.CORE_BASE_URL;
    else process.env.CORE_BASE_URL = previous;
  });

  let token = 'owner';
  let journalStatus = 200;
  const orderId = 'a+ 1/Ж';
  const firstSeen = '2026-12-13T04:00:00Z';
  const lastSeen = '2026-12-13T04:10:00Z';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const tenant = pathname.split('/').at(-2);
    assert.equal(options.headers.get('Authorization'), `Bearer ${token}`);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'GET');
    requests.push({ pathname, filters: Object.fromEntries(searchParams) });
    if (pathname.endsWith('/access')) {
      assert.equal(searchParams.get('operation'), 'billing.manage');
      if (tenant !== 'a' || token === 'buyer') return new Response(null, { status: 403 });
      return Response.json({ tenant_id: tenant, name: 'Магазин A', role: token === 'staff' ? 'staff' : 'owner',
        operations: token === 'owner-without-billing' ? [] : ['billing.manage'] });
    }
    assert.equal(pathname, '/api/v1/seller/shops/a/payment-discrepancies');
    if (journalStatus !== 200) return new Response(null, { status: journalStatus });
    if (searchParams.has('order_id') && searchParams.get('order_id') !== orderId) {
      return Response.json({ records: [], has_more: false });
    }
    const resolved = searchParams.get('state') === 'resolved';
    return Response.json({ records: [{ order_id: orderId, operation: resolved ? 'refund' : 'payment',
      reason: 'invalid_response', first_seen_at: firstSeen, last_seen_at: lastSeen, resolved_at: resolved ? lastSeen : null,
      provider_id: 'private-provider-id', payload: 'private-payload' }], has_more: !resolved && searchParams.get('limit') === '1' });
  });

  const core = await load('../src/app/core.ts', {
    './seller-language': language,
    'next/headers': { cookies: async () => ({ get: () => ({ value: token }) }) },
    './order-channels': orderChannels,
    './order-status': orderStatus,
  });
  const filters = await load('../src/app/shops/[tenant]/payment-discrepancies/filters.tsx', {
    react: { useState }, 'react/jsx-runtime': jsxRuntime,
  });
  const { default: JournalPage } = await load('../src/app/shops/[tenant]/payment-discrepancies/page.tsx', {
    'react/jsx-runtime': jsxRuntime,
    'next/link': { __esModule: true, default: ({ href, children }) => createElement('a', { href }, children) },
    '../../../core': core,
    './filters': filters,
  });
  const render = async (tenant = 'a', query = {}) => renderToStaticMarkup(await JournalPage({
    params: Promise.resolve({ tenant }), searchParams: Promise.resolve(query),
  }));

  const open = await render();
  assert.deepEqual(requests.at(-1).filters, { state: 'open', limit: '20' });
  assert.match(open, /Открытые расхождения.*Оплата.*Не удалось сопоставить ответ/);
  assert.match(open, /href="\/shops\/a\/order\?id=a%2B\+1%2F%D0%96"/);
  assert.match(open, /dateTime="2026-12-13T04:10:00Z"/);
  assert.doesNotMatch(open, /private-provider-id|private-payload/);
  const resolved = await render('a', { state: 'resolved', order_id: orderId, limit: '50' });
  assert.deepEqual(requests.at(-1).filters, { state: 'resolved', order_id: orderId, limit: '50' });
  assert.match(resolved, /Устранённые расхождения.*Возврат/);
  assert.equal((resolved.match(/dateTime="2026-12-13T04:10:00Z"/g) ?? []).length, 2);
  assert.match(await render('a', { limit: '1' }), /Достигнут лимит выборки \(1\)/);
  assert.match(await render('a', { order_id: 'a+', limit: '1' }), /По этому заказу нет открытых расхождений/);

  for (const query of [{ state: 'pending' }, { state: ['open', 'resolved'] }, { limit: '0' }, { limit: '51' },
    { limit: '1.5' }, { order_id: ' ' }, { order_id: 'x'.repeat(65) }, { order_id: ['a', 'b'] }]) {
    const before = requests.length;
    assert.match(await render('a', query), /Проверьте фильтры журнала/);
    assert.equal(requests.length, before + 1);
    assert.match(requests.at(-1).pathname, /\/access$/);
  }

  journalStatus = 503;
  const error = await render();
  assert.match(error, /Сервис временно недоступен/);
  assert.doesNotMatch(error, /<table|private-payload/);
  journalStatus = 403;
  assert.doesNotMatch(await render(), /<table|<form/);
  journalStatus = 200;
  for (const [identity, tenant] of [['staff', 'a'], ['owner-without-billing', 'a'], ['buyer', 'a'], ['owner', 'b']]) {
    token = identity;
    const before = requests.length;
    const denied = await render(tenant);
    assert.match(denied, /Доступ запрещён/);
    assert.doesNotMatch(denied, /<table|<form/);
    assert.equal(requests.length, before + 1);
    assert.match(requests.at(-1).pathname, /\/access$/);
  }
});

test('manual payment settings reject incomplete wire data and invalid edits', () => {
  const { projectManualPaymentSettings, readManualPaymentForm } = manualPaymentData;
  const defaults = { version: 1, on_receipt: { enabled: true, reserve_hours: 24 },
    bank_transfer: { enabled: false, reserve_hours: 72, instructions: null, require_confirmation_before_packing: true } };
  assert.deepEqual(projectManualPaymentSettings({ ...defaults, private: 'discarded' }), {
    ...defaults, bank_transfer: { ...defaults.bank_transfer, instructions: '' },
  });
  for (const result of [null, {}, { ...defaults, version: 0 }, { ...defaults, version: '1' },
    { ...defaults, on_receipt: { enabled: false, reserve_hours: 24 } },
    { ...defaults, on_receipt: { enabled: true, reserve_hours: '24' } },
    { ...defaults, bank_transfer: { ...defaults.bank_transfer, enabled: true, instructions: ' ' } },
    { ...defaults, bank_transfer: { ...defaults.bank_transfer, instructions: 'a'.repeat(4001) } }]) {
    assert.equal(projectManualPaymentSettings(result), undefined);
  }
  const fields = { receipt_enabled: 'on', receipt_hours: '1', transfer_enabled: 'on', transfer_hours: '720',
    transfer_instructions: '  Синтетическая инструкция.  ', transfer_confirmation: 'on' };
  assert.deepEqual(readManualPaymentForm(form(fields)).methods, {
    on_receipt: { enabled: true, reserve_hours: 1 },
    bank_transfer: { enabled: true, reserve_hours: 720, instructions: 'Синтетическая инструкция.', require_confirmation_before_packing: true },
  });
  for (const invalid of [{ receipt_enabled: '', transfer_enabled: '' }, { receipt_hours: 0 },
    { transfer_hours: 721 }, { receipt_hours: '1.5' }, { receipt_hours: '1e2' },
    { transfer_instructions: ' ' }, { transfer_instructions: '🧾'.repeat(4001) }]) {
    assert.equal(typeof readManualPaymentForm(form({ ...fields, ...invalid })).error, 'string');
  }
  assert.ok(readManualPaymentForm(form({ ...fields, transfer_instructions: '🧾'.repeat(4000) })).methods);
});

test('manual payment projection keeps authorized facts and respects the reservation lifecycle', () => {
  const { projectOrderManualPayment, formatManualPaymentAmount } = manualPaymentData;
  const reserve_until = new Date(Date.now() + 120_000).toISOString();
  const oldDeadline = '2000-01-01T00:00:00+00:00';
  const snapshot = { method: 'on_receipt', settings_version: 2, reserve_hours: 24, reserve_until,
    reservation_state: 'active', status: 'pending', require_confirmation_before_packing: false,
    amount: '12345678901234567.89', currency: 'RUB', confirmed_at: null, instructions: 'discarded', operator: 'discarded' };
  const data = (newFields = {}) => ({ order_id: 'a', can_confirm: true, capabilities: { 'orders.manual_payment.confirm': true },
    manual_payment: { ...snapshot, ...newFields } });
  const read = newFields => projectOrderManualPayment(data(newFields), 'a');
  assert.equal(projectOrderManualPayment(data(), 'b'), undefined);
  assert.equal(read().canConfirm, true);
  assert.equal(projectOrderManualPayment({ ...data(), capabilities: {} }, 'a').canConfirm, false);
  assert.equal(projectOrderManualPayment({ ...data(), capabilities: { 'orders.manual_payment.confirm': false } }, 'a').canConfirm, false);
  assert.equal(read().payment.instructions, undefined);
  assert.equal(read().payment.operator, undefined);
  assert.equal(formatManualPaymentAmount(read().payment).replace(/\s/g, ' '), '12 345 678 901 234 567,89 ₽');
  assert.equal(read({ reserve_until: oldDeadline }).canConfirm, false);
  assert.equal(read({ reserve_until: oldDeadline, reservation_state: 'consumed' }).canConfirm, true);
  assert.equal(read({ reservation_state: 'released' }).canConfirm, false);
  assert.equal(read({ status: 'confirmed', confirmed_at: oldDeadline }).canConfirm, false);
  assert.equal(read({ status: 'confirmed' }), undefined);
  assert.equal(read({ amount: 10 }), undefined);
  assert.equal(read({ amount: '0.00' }).canConfirm, false);
  assert.equal(read({ reserve_until: '2027-02-31T00:00:00Z' }), undefined);
});

test('seller order detail renders refunds from each authorized Core response', async t => {
  const previous = process.env.CORE_BASE_URL;
  process.env.CORE_BASE_URL = 'http://127.0.0.1';
  t.after(() => {
    if (previous === undefined) delete process.env.CORE_BASE_URL;
    else process.env.CORE_BASE_URL = previous;
  });

  const paid = { id: 'a-order', status: 'paid', channel: 'web', total: '1000.00', currency: 'RUB',
    created_at: null, payment_status: 'succeeded', guest_email: null, guest_phone: null, shipping: null, items: [] };
  const refund = (refunded_amount, pending_amount) => ({ currency: 'RUB', refunded_amount, pending_amount });
  const mixed = { ...paid, refund_summary: refund('250.25', '100.10') };
  let order = mixed;
  let token = 'owner';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, search } = new URL(url);
    const path = pathname + search;
    const authorization = options.headers.get('Authorization');
    assert.equal(authorization, `Bearer ${token}`);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'GET');
    requests.push(path);
    const shops = '/api/v1/seller/shops';
    if (path === `${shops}/a/access?operation=orders.read` || path === `${shops}/b/access?operation=orders.read`) {
      if (token === 'denied') return new Response(null, { status: 403 });
      const tenant_id = pathname.split('/').at(-2);
      return Response.json({ tenant_id, name: `Магазин ${tenant_id}`, role: token,
        operations: token === 'owner' ? ['orders.read', 'orders.write'] : ['orders.read'] });
    }
    if (path === `${shops}/a/orders/detail?order_id=a-order`) return Response.json(order);
    if (path === `${shops}/b/orders/detail?order_id=b-order`) return Response.json({ ...paid, id: 'b-order' });
    if (path === `${shops}/b/orders/detail?order_id=a-order`) return new Response(null, { status: 404 });
    assert.fail(`Unexpected Core request: ${path}`);
  });

  const core = await load('../src/app/core.ts', {
    './seller-language': language,
    'next/headers': { cookies: async () => ({ get: () => ({ value: token }) }) },
    './order-channels': orderChannels,
    './order-status': orderStatus,
  });
  const { default: OrderPage } = await load('../src/app/shops/[tenant]/order/page.tsx', {
    'react/jsx-runtime': jsxRuntime,
    'next/link': { __esModule: true, default: ({ href, children }) => createElement('a', { href }, children) },
    '../../../core': core,
    '../../../fiscal-refund-data': { fiscalRefundOrderId: () => true },
    '../../../fiscal-refund-recovery-cleanup': { FiscalRefundRecoveryCleanup: () => null },
    '../../../fiscal-refund-server': { readFiscalRefunds: async () => null, canWriteFiscalRefund: shop => shop.role === 'owner',
      fiscalRefundRecoveryScope: () => 'synthetic-scope' },
    '../../../seller-language': language,
    './fiscal-refund-panel': { FiscalRefundPanel: () => assert.fail('Unexpected fiscal refund panel') },
    '../../../order-channels': orderChannels,
    '../../../integrations/local-registry': { orderChannelNames: async () => ({}) },
    '../../../integrations/cdek-shipment-server': { readShipment: async () => null },
    '../../../integrations/checkout-adapter-order': {},
    '../../../integrations/checkout-adapter-order-data': await load('../src/app/integrations/checkout-adapter-order-data.ts', {
      './checkout-adapter-data': await load('../src/app/integrations/checkout-adapter-data.ts', {}),
    }),
    '../../../integrations/checkout-adapter-order-server': {},
    '../../../integrations/checkout-adapter-server': { checkoutAdaptersEnabled: () => false },
    '../../../integrations/order-fiscal-panel': { OrderFiscalPanel: () => assert.fail('Unexpected fiscal document panel') },
    '../../../sync-detail-data': syncDetailData,
    '../../../actions': { changeShop() {} },
    '../../../action-form': { ActionForm: ({ submit }) => createElement('button', null, submit) },
    '../../../installation-mode': { isOnPremInstallation: () => false },
    '../../../manual-payment-actions': { confirmOrderManualPayment() {} },
    '../../../manual-payment-data': manualPaymentData,
    '../../../manual-payment-server': { hasManualCheckout: () => false },
    '../../../utc-wire-date': utcWireDate,
    './shipment-panel': { ShipmentPanel: () => null },
    './reserved-packing-form': { ReservedPackingForm: () => assert.fail('Unexpected reservation form') },
    './manual-payment-confirmation': { ManualPaymentConfirmation: () => assert.fail('Unexpected confirmation') },
    './manual-payment-summary': { ManualPaymentSummary: () => assert.fail('Unexpected payment snapshot') },
  });
  const render = async (tenant = 'a', id = 'a-order') => renderToStaticMarkup(await OrderPage({
    params: Promise.resolve({ tenant }), searchParams: Promise.resolve({ id }),
  }));
  const fields = html => Object.fromEntries([...html.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)]
    .map(([, label, value]) => [label, value.replace(/\s/g, ' ')]));
  const paidFields = { Статус: 'Оплачен', Оплата: 'Оплачен', Итого: '1 000,00 ₽' };

  const owner = await render();
  assert.deepEqual(fields(owner), { ...paidFields, Возвращено: '250,25 ₽', 'Возврат в обработке': '100,10 ₽' });
  assert.deepEqual([...owner.matchAll(/<button>([^<]+)<\/button>/g)].map(([, label]) => label), ['Отметить «Упакован»']);
  token = 'staff';
  const staff = await render();
  assert.deepEqual(fields(staff), fields(owner));
  assert.doesNotMatch(staff, /<button/);

  order = { ...paid, refund_summary: refund('350.35', '0.00') };
  const refreshed = await render();
  assert.deepEqual(fields(refreshed), { ...paidFields, Возвращено: '350,35 ₽' });
  assert.doesNotMatch(refreshed, /100,10|Возврат в обработке/);
  order = { ...paid, status: 'returned', payment_status: 'refunded', refund_summary: refund('1000.00', '0.00') };
  assert.deepEqual(fields(await render()), { Статус: 'Возвращён', Оплата: 'Возвращён', Возвращено: '1 000,00 ₽', Итого: '1 000,00 ₽' });

  for (const fixture of [paid, { ...paid, refund_summary: null }, { ...paid, refund_summary: refund('0.00', '0.00') }]) {
    order = fixture;
    assert.deepEqual(fields(await render()), paidFields);
  }
  order = { ...paid, status: 'new', payment_status: null };
  assert.deepEqual(fields(await render()), { Статус: 'Новый', Итого: '1 000,00 ₽' });
  order = { ...paid, refund_summary: refund('-250.25', '0.01') };
  assert.deepEqual(fields(await render()), { ...paidFields, 'Возврат в обработке': '0,01 ₽' });
  order = { ...paid, currency: 'USD', refund_summary: refund('9007199254740993.01', '0.00') };
  assert.equal(fields(await render()).Возвращено, '9 007 199 254 740 993,01 ₽');

  order = mixed;
  token = 'denied';
  const beforeDenied = requests.length;
  const denied = await render();
  assert.match(denied, /Доступ запрещён/);
  assert.doesNotMatch(denied, /a-order|250,25|100,10/);
  assert.deepEqual(requests.slice(beforeDenied), ['/api/v1/seller/shops/a/access?operation=orders.read']);

  token = 'owner';
  const wrongShop = await render('b');
  assert.match(wrongShop, /Запись не найдена/);
  assert.doesNotMatch(wrongShop, /a-order|250,25|100,10/);
  const otherOrder = await render('b', 'b-order');
  assert.match(otherOrder, /<h1>Заказ <span class="order-number">b-order<\/span><\/h1>/);
  assert.doesNotMatch(otherOrder, /a-order|250,25|100,10/);
  assert.deepEqual(fields(otherOrder), paidFields);
});
