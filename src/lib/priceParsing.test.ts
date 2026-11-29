import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTimestampMs, parseBrMoneyInput } from './priceParsing';

test('parseBrMoneyInput parses pt-BR, en-US, and plain integer price formats accurately', () => {
  assert.equal(parseBrMoneyInput('2499'), 2499);
  assert.equal(parseBrMoneyInput('2499.90'), 2499.9);
  assert.equal(parseBrMoneyInput('2499,90'), 2499.9);
  assert.equal(parseBrMoneyInput('2.499,90'), 2499.9);
  assert.equal(parseBrMoneyInput('R$ 3.890,00'), 3890);
  assert.equal(parseBrMoneyInput('2.500'), 2500);
  assert.equal(parseBrMoneyInput('19,5'), 19.5);
  assert.equal(parseBrMoneyInput('', -1), -1);
  assert.equal(parseBrMoneyInput('abc', -1), -1);
});

test('extractTimestampMs normalizes numbers, ISO strings, and Firestore-like timestamps', () => {
  assert.equal(extractTimestampMs(1700000000000), 1700000000000);
  assert.equal(extractTimestampMs('2026-11-29T10:00:00.000Z'), Date.parse('2026-11-29T10:00:00.000Z'));
  assert.equal(extractTimestampMs({ toMillis: () => 1712345678901 }), 1712345678901);
  assert.equal(extractTimestampMs({ seconds: 1700, nanoseconds: 500000000 }), 1700500);
  assert.equal(extractTimestampMs(null), 0);
});
