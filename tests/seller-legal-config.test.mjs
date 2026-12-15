import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSellerLegalNotices, sellerLegalHttpsUrl } from '../src/app/seller-legal-config.ts';

const published = {
  approved: true, version: '2026-12',
  privacy: 'https://docs.example.invalid/privacy', offer: 'https://docs.example.invalid/offer',
  processing: 'https://docs.example.invalid/processing', tariffs: 'https://docs.example.invalid/tariffs',
  ai: 'https://docs.example.invalid/ai#catalog',
};

test('seller notices only expose the approved complete set of HTTPS document links', () => {
  const { version, links } = parseSellerLegalNotices(JSON.stringify({ ...published, unrelated: 'synthetic' }));
  assert.equal(version, published.version);
  assert.deepEqual(links.map(({ id, href }) => [id, href]),
    Object.keys(published).slice(2).map(key => [key, published[key]]));
  assert.ok(links.every(link => link.label));
});

test('seller notices reject absent, malformed, unapproved and partial configurations', () => {
  for (const raw of [undefined, '', '{', '[]', 'null', 'true',
    JSON.stringify({ ...published, approved: false }),
    JSON.stringify({ ...published, approved: 'true' }),
    JSON.stringify({ ...published, version: '  ' }),
    JSON.stringify({ ...published, version: 'a'.repeat(65) }),
    JSON.stringify({ ...published, version: 'RU-1\nRU-2' }),
    JSON.stringify({ ...published, version: 'RU-2026-12-15.1' }),
    JSON.stringify({ ...published, version: 'ru-2026-12-15.2' }),
    JSON.stringify({ ...published, version: 202612 }),
    JSON.stringify({ ...published, ai: undefined }),
  ]) {
    assert.equal(parseSellerLegalNotices(raw), undefined, raw);
  }
  assert.equal(parseSellerLegalNotices(JSON.stringify({ ...published, version: 'я'.repeat(64) })).version.length, 64);
});

test('one unsafe document URL suppresses the entire set', () => {
  for (const ai of [false, '/ai', '//docs.example.invalid/ai', 'https:docs.example.invalid/ai',
    'http://docs.example.invalid/ai', 'javascript:alert(1)', 'data:text/plain,document', 'https:///ai',
    'https://user:pass@docs.example.invalid/ai', 'https://@docs.example.invalid/ai',
    'https://docs.example.invalid\n/ai', 'https://docs.example.invalid\\@another.example/ai',
  ]) {
    assert.equal(parseSellerLegalNotices(JSON.stringify({ ...published, ai })), undefined, String(ai));
  }
});

test('operator contact accepts only the configured absolute HTTPS URL without user info', () => {
  const contact = 'https://operator.example.invalid/appeal';
  assert.equal(sellerLegalHttpsUrl(contact), contact);
  for (const value of [undefined, '//operator.example.invalid/appeal', 'http://operator.example.invalid/appeal',
    'https://user:pass@operator.example.invalid/appeal', 'javascript:void(0)']) {
    assert.equal(sellerLegalHttpsUrl(value), undefined);
  }
});
