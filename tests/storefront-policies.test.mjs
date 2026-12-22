import assert from 'node:assert/strict';
import test from 'node:test';
import { exactStorefront, historyStorefront, policyFor, storefrontPolicies, storefrontRef } from '../src/app/storefront-policies.ts';

const note = { ru: 'Описание политики', en: 'Policy description' };
const card = { id: 'outside-press', version: '1.2.3', saas: false, self_hosted: true, ai_ready: true,
  verified: false, storage: 'external', additional_data: note, on_switch: note, on_expiry: note,
  retention: note, export_instructions: note };
const snapshot = (...items) => storefrontPolicies({ schema_version: 1, items });

test('policy is informational and matches the exact ID and release', () => {
  const policies = snapshot(card, { ...card, version: '1.3.0', storage: 'unknown' });
  assert.deepEqual(policyFor(policies, exactStorefront('outside-press', '1.2.3')), card);
  assert.equal(policyFor(policies, exactStorefront('outside-press', '1.3.0')).storage, 'unknown');
  assert.equal(policyFor(policies, exactStorefront('outside-press', '1.2.4')), undefined);
  assert.equal(policyFor(policies, exactStorefront('other-press', '1.2.3')), undefined);
  assert.equal(policyFor(null, exactStorefront('outside-press', '1.2.3')), undefined);
});

test('rejects invalid envelopes, unvalidated rows and ambiguous duplicate exact releases', () => {
  assert.equal(storefrontPolicies(undefined), null);
  assert.equal(storefrontPolicies({ schema_version: 2, items: [card] }), null);
  assert.deepEqual(snapshot(), []);
  for (const invalid of [
    { ...card, verified: 'true' }, { ...card, storage: 'offsite' }, { ...card, url: 'https://x.invalid/' },
    { ...card, retention: { ru: '<img>', en: 'x' } }, { ...card, on_switch: { en: 'x' } },
  ]) assert.deepEqual(snapshot(invalid), []);
  assert.deepEqual(snapshot(card, { ...card, verified: true }), []);
  assert.deepEqual(snapshot(card, { ...card, storage: 'invalid' }), []);
});

test('an old history row has an unknown template while explicit null means standard', () => {
  assert.deepEqual(historyStorefront({}), { kind: 'unknown' });
  assert.deepEqual(historyStorefront({ storefront_id: null, storefront_version: null }), { kind: 'standard' });
  assert.deepEqual(storefrontRef(null), { kind: 'standard' });
  assert.deepEqual(storefrontRef({ storefront_id: 'studio-pro', storefront_version: '1.1.0' }),
    exactStorefront('studio-pro', '1.1.0'));
});
