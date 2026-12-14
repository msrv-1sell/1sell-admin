import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutProviderStatuses } from '../src/app/integrations/checkout-providers.ts';

test('seller checkout status uses only the two contracted IDs and states', () => {
  const unknown = { yookassa: 'unknown', cdek: 'unknown' };
  for (const payload of [undefined, null, [], {}, { providers: null }, { providers: [] }]) {
    assert.deepEqual(checkoutProviderStatuses(payload), unknown);
  }
  assert.deepEqual(checkoutProviderStatuses({
    providers: [{ id: 'yookassa', status: 'test', arbitrary: 'SYNTHETIC_IGNORED_FIELD' },
      { id: 'cdek', status: 'disabled' }, { id: 'other', status: 'test' }],
  }), { yookassa: 'test', cdek: 'disabled' });
  assert.deepEqual(checkoutProviderStatuses({ providers: [
    { id: 'yookassa', status: 'live' }, { id: 'cdek', status: 'misconfigured' },
  ] }), { yookassa: 'unknown', cdek: 'misconfigured' });
  assert.deepEqual(checkoutProviderStatuses({ providers: [
    null, { id: 'cdek', status: 'disabled' }, { id: 'cdek', status: 'test' },
  ] }), unknown);
});
