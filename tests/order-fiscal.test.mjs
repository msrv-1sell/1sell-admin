import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

async function load(path, imports) {
  const source = await readFile(new URL('../src/app/integrations/' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } });
  const result = {};
  new Function('require', 'exports', outputText)(name => {
    assert.ok(Object.hasOwn(imports, name), name);
    return imports[name];
  }, result);
  return result;
}

const adapterData = await load('checkout-adapter-data.ts', {});
const moneyData = await load('checkout-adapter-order-data.ts', { './checkout-adapter-data': adapterData });
const { projectOrderFiscalState } = await load('order-fiscal-data.ts', {
  './checkout-adapter-data': adapterData,
  './checkout-adapter-order-data': moneyData,
});
const { OrderFiscalPanel } = await load('order-fiscal-panel.tsx', {
  'react/jsx-runtime': jsxRuntime,
  './checkout-adapter-order-data': moneyData,
});

const orderId = 'order-example';
const id = digit => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa' + digit;
const amount = minor_units => ({ currency: 'RUB', scale: 2, minor_units });
const document = (digit, purpose, registration_status, delivery_status, refundId = null, minor = 159600) => ({
  document_id: id(digit),
  payment_operation_id: id(1),
  refund_operation_id: refundId,
  purpose,
  money: amount(minor),
  registration_status,
  delivery_status,
});

function response() {
  return {
    order_id: orderId,
    confirmation: { status: 'confirmed', accepted_at: '2026-12-28T02:00:00Z' },
    payment: { operation_id: id(1), status: 'succeeded', money: amount(159600) },
    documents: [
      document(2, 'prepayment', 'registered', 'delivered'),
      document(3, 'settlement', 'pending', 'unknown'),
      document(4, 'refund', 'pending', 'unknown', id(7), 125050),
      document(5, 'refund', 'failed', 'unknown', id(8), 34550),
    ],
  };
}

test('authorized projection keeps multiple documents and drops contacts, provider data and arbitrary links', () => {
  const raw = response();
  raw.payment.provider = 'private-provider';
  Object.assign(raw.documents[0], {
    raw: { secret: 'private-secret' },
    email: 'private-contact@example.test',
    url: 'https://other.example.test/secret',
  });
  const state = projectOrderFiscalState(raw, orderId);
  assert.equal(state.confirmation, 'confirmed');
  assert.equal(state.payment.status, 'succeeded');
  assert.deepEqual(state.documents.map(row => row.purpose), ['prepayment', 'settlement', 'refund', 'refund']);
  assert.deepEqual(state.documents.map(row => row.delivery), ['delivered', undefined, undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(state), /private|other.example/);
  assert.equal(projectOrderFiscalState(raw, 'another-order'), undefined);
  assert.equal(projectOrderFiscalState({ ...raw, documents: [raw.documents[0], raw.documents[0]] }, orderId), undefined);
  assert.equal(projectOrderFiscalState({ ...raw, documents: [document(3, 'refund', 'failed', 'unknown')] }, orderId), undefined);
  assert.equal(projectOrderFiscalState({ ...raw, payment: null, documents: [] }, orderId).payment, null);
});

test('registration failure and pending registration coexist with successful refund payments in both languages', () => {
  const state = projectOrderFiscalState(response(), orderId);
  const receipts = [id(7), id(8)].map(refund_id => ({ refund_id, status: 'succeeded' }));
  const ru = renderToStaticMarkup(createElement(OrderFiscalPanel, { lang: 'ru', state, refunds: receipts }));
  assert.match(ru, /Заказ подтверждён покупателем/);
  assert.match(ru, /Оплата получена/);
  assert.match(ru, /Чек предоплаты/);
  assert.match(ru, /Чек зачёта предоплаты/);
  assert.match(ru, /Не удалось зарегистрировать/);
  assert.equal([...ru.matchAll(/Деньги возвращены/g)].length, 2);
  assert.equal([...ru.matchAll(/Доставка покупателю/g)].length, 1);
  const en = renderToStaticMarkup(createElement(OrderFiscalPanel, { lang: 'en', state, refunds: receipts }));
  assert.match(en, /Confirmed by the customer/);
  assert.match(en, /Payment received/);
  assert.match(en, /Awaiting registration/);
  assert.match(en, /Registration failed/);
  assert.equal([...en.matchAll(/Money refunded/g)].length, 2);
  assert.equal([...en.matchAll(/Delivery to customer/g)].length, 1);
  assert.doesNotMatch(en, /<a /);
});

test('a document that needs reconciliation remains visible without inventing its amount', () => {
  const raw = response();
  raw.documents[1].money = null;
  assert.equal(projectOrderFiscalState(raw, orderId), undefined);
  raw.documents[1].reconciliation_required = true;
  const state = projectOrderFiscalState(raw, orderId);
  assert.equal(state.documents[1].amount, null);
  raw.documents[1].purpose = 'sale';
  assert.equal(projectOrderFiscalState(raw, orderId), undefined);
  const en = renderToStaticMarkup(createElement(OrderFiscalPanel, { lang: 'en', state }));
  assert.match(en, /Prepayment settlement receipt<\/h4>/);
  assert.match(en, /Document needs reconciliation/);
  assert.match(en, /Payment received/);
});

test('buyer confirmation is visible before a neutral payment or fiscal document exists', () => {
  const view = projectOrderFiscalState({ ...response(), payment: null, documents: [] }, orderId);
  const html = renderToStaticMarkup(createElement(OrderFiscalPanel, { lang: 'ru', state: view }));
  assert.match(html, /Заказ подтверждён покупателем/);
  assert.doesNotMatch(html, /Оплата получена|Фискальные документы/);
});
