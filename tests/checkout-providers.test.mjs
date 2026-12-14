import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutProviderStatuses } from '../src/app/integrations/checkout-providers.ts';
import { projectProfileCheck, projectProviderProfile, readProfileChange } from '../src/app/integrations/provider-profile.ts';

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

const version = 'be0176d9-390c-4121-bb7e-bc7e21c76ac1';
const unwanted = 'SYNTHETIC_IGNORED_FIELD';

test('checkout profile responses project the contracted non-secret settings and check outcomes', () => {
  const cdek = { provider: 'cdek', status: 'test', source: 'seller', version, can_manage: true, settings: {
    origin_city_code: 270, tariff_code: 136, cities: [{ code: 44, name: 'Москва' }],
    packages: { 'offer-1': { width: 15, height: 10, length: 20, weight: 500 } },
  } };
  assert.deepEqual(projectProviderProfile('cdek', { ...cdek, credentials: { client_secret: unwanted }, settings: {
    ...cdek.settings, return_url: unwanted, cities: [{ ...cdek.settings.cities[0], internal: unwanted }],
  } }), cdek);
  assert.equal(projectProviderProfile('yookassa', cdek), undefined);
  assert.equal(projectProviderProfile('cdek', { ...cdek, status: 'live' }), undefined);
  assert.equal(projectProviderProfile('cdek', { ...cdek, version: unwanted }), undefined);
  assert.equal(projectProviderProfile('cdek', { ...cdek, settings: { ...cdek.settings,
    cities: [cdek.settings.cities[0], cdek.settings.cities[0]],
  } }), undefined);
  for (const status of ['verified', 'format_only', 'rejected', 'unavailable']) {
    assert.deepEqual(projectProfileCheck({ check: { status, details: unwanted } }), { status });
  }
  assert.equal(projectProfileCheck({ check: { status: 'connected' } }), undefined);
});

test('checkout profile changes keep versions and credentials separate from unrelated fields', () => {
  const settings = { shop_id: '123', receipt: { mode: 'with_payment', vat_code: 1,
    payment_subject: 'commodity', payment_mode: 'full_payment', delivery_vat_code: 2 } };
  const credentials = { secret_key: 'synthetic-entered-key' };
  const draft = { operation: 'save', expected_version: null, settings, credentials };
  assert.deepEqual(readProfileChange('yookassa', { ...draft, settings: { ...settings, return_url: unwanted },
    credentials: { ...credentials, client_id: unwanted } }), draft);
  assert.equal(readProfileChange('yookassa', { ...draft, settings: { ...settings, shop_id: '0123' } }), undefined);
  assert.equal(readProfileChange('yookassa', { ...draft, credentials: { secret_key: 'X'.repeat(513) } }), undefined);
  assert.equal(readProfileChange('yookassa', { ...draft, expected_version: 'missing' }), undefined);
  assert.deepEqual(readProfileChange('cdek', { operation: 'disable', expected_version: version, credentials }),
    { operation: 'disable', expected_version: version });
  assert.deepEqual(readProfileChange('yookassa', { operation: 'check_saved', expected_version: null, settings }),
    { operation: 'check_saved', expected_version: null });
});
