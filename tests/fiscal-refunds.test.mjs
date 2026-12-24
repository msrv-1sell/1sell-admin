import assert from 'node:assert/strict';
import test from 'node:test';
import { fiscalRefundErrorCode, fiscalRefundOrderId, formatRefundAmount, parseRefundSelection, projectFiscalRefund, projectFiscalRefundState,
  refundDraft } from '../src/app/fiscal-refund-data.ts';

const goods = { line_id: 'receipt-0', kind: 'item', description: 'Synthetic product',
  paid_quantity: '2.000', available_quantity: '1.500', unit_amount: '1250.50' };
const delivery = { line_id: 'receipt-1', kind: 'delivery', description: 'Delivery',
  paid_quantity: '1.000', available_quantity: '1.000', unit_amount: '345.50' };
const select = (line_id = 'receipt-0', quantity = '1.000') => ({ line_id, quantity });
const refund = {
  id: 'pr_synthetic', payment_id: 'pi_synthetic', amount: '1250.50', currency: 'RUB', status: 'succeeded',
  receipt_registration: 'pending', lines: [{ ...select(), amount: '1250.50' }],
};
const state = { payment_id: refund.payment_id, currency: 'RUB', can_create: true, block_reason: null,
  lines: [goods, delivery], refunds: [refund] };

test('fiscal refund controls derive exact amounts from original receipt rows without float rounding', () => {
  const full = refundDraft(state.payment_id, [delivery, goods], { [delivery.line_id]: '1', [goods.line_id]: '1' });
  assert.deepEqual(full, { selection: { payment_id: state.payment_id, lines: [select(), select('receipt-1')] }, amount: '1596.00' });
  assert.equal(refundDraft(state.payment_id, state.lines, { [goods.line_id]: '0,5' }).amount, '625.25');
  for (const invalid of ['', '0', '1.501', '-1', '1e0', '0.001', '1.0000'])
    assert.equal(refundDraft(state.payment_id, state.lines, { [goods.line_id]: invalid }), null, invalid);
  assert.equal(refundDraft(state.payment_id, state.lines, { [delivery.line_id]: '0.500' }), null);
  assert.equal(refundDraft(state.payment_id, state.lines, { missing: '1' }), null);
  assert.equal(formatRefundAmount('9007199254740993.01', 'RUB', 'ru-RU').replace(/\s/g, ' '), '9 007 199 254 740 993,01 ₽');
});

test('fiscal refund payloads carry only normalized payment and selected line references', () => {
  assert.deepEqual(parseRefundSelection({ payment_id: state.payment_id, lines: [select('receipt-0', '1.2')] }),
    { payment_id: state.payment_id, lines: [select('receipt-0', '1.200')] });
  for (const selection of [
    { payment_id: state.payment_id, lines: [] },
    { payment_id: state.payment_id, lines: [select(), select()] },
    { payment_id: state.payment_id, lines: [{ ...select(), price: '1.00' }] },
    { payment_id: state.payment_id, lines: [select('receipt-0', '1,5')] },
    { payment_id: state.payment_id, lines: [select('receipt-0', '01.5')] },
    { payment_id: state.payment_id, lines: [select('receipt-0', '1000000000.000')] },
    { payment_id: state.payment_id, lines: [select('receipt-80')] },
    { payment_id: state.payment_id, lines: [select()], amount: '1250.50' },
    { payment_id: state.payment_id, lines: Array.from({ length: 81 }, (_, i) => select('receipt-' + i)) },
  ]) assert.equal(parseRefundSelection(selection), undefined);
  for (const invalid of ['', '..', 'order/other', 'order\\other', 'order\nother']) assert.equal(fiscalRefundOrderId(invalid), false);
  assert.equal(fiscalRefundOrderId('order.% synthetic'), true);
});

test('fiscal refund projection keeps money and registration independent and discards private fields', () => {
  const privateData = { raw_receipt: { customer: { email: 'synthetic@example.test' } }, credentials: 'synthetic' };
  const wire = { ...state, ...privateData, block_reason: 'synthetic@example.test',
    lines: [{ ...goods, ...privateData }, delivery], refunds: [{ ...refund, ...privateData }] };
  assert.deepEqual(projectFiscalRefundState({ ...wire, block_reason: null }, true), state);
  assert.deepEqual(projectFiscalRefundState(wire, true), { ...state, can_create: false });
  assert.equal(fiscalRefundErrorCode('fiscal_refund_line_unavailable'), 'fiscal_refund_line_unavailable');
  assert.equal(fiscalRefundErrorCode('synthetic@example.test'), undefined);
  assert.deepEqual(projectFiscalRefundState(wire, false), { ...state, can_create: false, lines: [] });
  assert.deepEqual(projectFiscalRefund({ ...refund, receipt_registration: 'canceled' }),
    { ...refund, receipt_registration: 'canceled' });
  assert.deepEqual(projectFiscalRefund({ ...refund, receipt_registration: null }),
    { ...refund, receipt_registration: null });
  assert.equal(projectFiscalRefund({ ...refund, receipt_registration: 'unsupported' }), undefined);
  assert.equal(projectFiscalRefundState({ ...state, currency: 'USD' }, true), undefined);
  assert.equal(projectFiscalRefundState({ ...state, refunds: [{ ...refund, payment_id: 'other' }] }, true), undefined);
  assert.equal(projectFiscalRefundState({ ...state, lines: [goods, goods] }, true), undefined);
  assert.equal(projectFiscalRefundState({ ...state, lines: [{ ...goods, available_quantity: '3.000' }] }, true), undefined);
});
