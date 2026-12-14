import assert from 'node:assert/strict';
import test from 'node:test';
import { additionalOrderReadChannels, canReadOrderSource, externalOrderAmount, orderReadFilter, orderSourceLabel } from '../src/app/order-channels.ts';

test('additional order channels come only from the orders.read access response', () => {
  const values = ['example', 'custom-north', 'example', 'web', 'agent', 'ozon', 'ozon-sandbox', 'BAD', 'some_thing', 5];
  assert.deepEqual(additionalOrderReadChannels({ operations: ['orders.read'], order_read_channels: values }),
    ['example', 'custom-north']);
  assert.deepEqual(additionalOrderReadChannels({ operations: ['orders.read'], order_read_channels: 'example' }), []);
  assert.deepEqual(additionalOrderReadChannels({ operations: ['integrations.manage'], order_read_channels: values }), []);
  assert.deepEqual(additionalOrderReadChannels({ operations: ['orders.read'] }), []);
  assert.equal(orderReadFilter('example', []), null);
  assert.equal(orderReadFilter(['example', 'web'], ['example']), null);
  assert.equal(orderReadFilter('', []), '');
  assert.equal(orderReadFilter('ozon-sandbox', []), 'ozon-sandbox');
  assert.equal(orderReadFilter('custom-north', ['custom-north']), 'custom-north');
  assert.equal(canReadOrderSource('example', []), false);
  assert.equal(canReadOrderSource('agent', []), true);
  assert.equal(canReadOrderSource(null, []), true);
  assert.equal(orderSourceLabel('custom-north', {}), 'custom-north');
  assert.equal(orderSourceLabel('ozon', { ozon: 'Fake name' }), 'Ozon');
});

test('external amounts render the preserved currency without substituting rubles', () => {
  const display = (amount, currency) => externalOrderAmount(amount, currency).replace(/\s/gu, ' ');
  assert.equal(display('1250.50', 'EUR'), '1 250,50 €');
  assert.equal(display('1250.50', null), '1 250,50');
  assert.equal(display('1250.50', 'null'), '1 250,50');
  assert.equal(display(null, 'EUR'), '—');
  assert.equal(display(' ', 'EUR'), '—');
});
