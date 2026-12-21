import assert from 'node:assert/strict';
import test from 'node:test';
import {
  annualSavings, assistantBalance, estimatedRequests, invoiceAmount, isAiPackOffer, nextUtcMonth, quotaWarning,
} from '../src/app/hosting-data.ts';

test('assistant request estimate respects the reservation floor and full average steps', () => {
  for (const [left, expected] of [[0n, 0n], [2999n, 0n], [3000n, 1n], [3999n, 1n], [4000n, 2n], [50_000n, 48n]]) {
    assert.equal(estimatedRequests(left, 3000n, 1000n), expected);
  }
  const budget = { limit: '50000', used: '40000', reserved: '3000', remaining: '7000' };
  assert.equal(assistantBalance(budget).requests, 5n);
  const details = { included_limit: '50000', included_remaining: '7000', pack_remaining: '500000',
    reservation_tokens: '3000', estimate_tokens: '1000', estimated_requests: '505' };
  const result = assistantBalance({ ...budget, remaining: '507000' }, details);
  assert.equal(result.requests, 505n);
  assert.equal(result.includedRemaining + result.packRemaining, result.remaining);
  assert.equal(nextUtcMonth(new Date('2026-12-31T23:59:59Z')).toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(nextUtcMonth(new Date('2026-12-31T23:59:59-05:00')).toISOString(), '2027-02-01T00:00:00.000Z');
});

test('quota warnings trigger at 80 and 100 percent, including exact large counters', () => {
  assert.equal(quotaWarning(79n, 100n), null);
  assert.equal(quotaWarning(80n, 100n), 80);
  assert.equal(quotaWarning(99n, 100n), 99);
  assert.equal(quotaWarning(100n, 100n), 100);
  assert.equal(quotaWarning(101n, 100n), 100);
  assert.equal(quotaWarning(0n, 0n), null);
  assert.equal(quotaWarning(8_000_000_000_000_000_001n, 10_000_000_000_000_000_000n), 80);
});

test('annual savings compares the two quoted prices in kopecks, and only valid API packs can be offered', () => {
  const monthly = { amount_kopecks: '269000', period_start: '2027-01-01T00:00:00Z' };
  const annual = { amount_kopecks: '2690000', period_start: '2027-01-01T00:00:00+00:00' };
  assert.equal(annualSavings(monthly, annual), 538000n);
  assert.equal(annualSavings(null, annual), 0n);
  assert.equal(annualSavings(monthly, null), 0n);
  assert.equal(annualSavings(monthly, { ...annual, period_start: '2027-02-01T00:00:00Z' }), 0n);
  assert.equal(annualSavings(monthly, { ...annual, amount_kopecks: '4000000' }), 0n);
  assert.match(invoiceAmount('269000'), /^2\s690\s₽$/);
  assert.match(invoiceAmount('269000', true), /^2\s690,00\s₽$/);
  assert.match(invoiceAmount('123450000000000033'), /^1\s234\s500\s000\s000\s000,33\s₽$/);
  assert.match(invoiceAmount('269000', false, 'en'), /^2,690\sRUB$/);
  assert.match(invoiceAmount('269000', true, 'en'), /^2,690\.00\sRUB$/);
  assert.match(invoiceAmount('123450000000000033', false, 'en'), /^1,234,500,000,000,000\.33\sRUB$/);
  const offered = { code: 'any-other-pack', amount_kopecks: '12345', tokens: '9007199254740991' };
  assert.equal(isAiPackOffer(offered), true);
  for (const invalid of [{ ...offered, code: 'Unknown/' }, { ...offered, amount_kopecks: '0' },
    { ...offered, tokens: '1.50' }, { ...offered, tokens: '10000000000000000' }]) {
    assert.equal(isAiPackOffer(invalid), false);
  }
});
