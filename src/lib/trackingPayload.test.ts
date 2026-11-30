import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrackingWriteBundle,
  isFirestorePermissionDeniedError,
} from './trackingPayload';

test('buildTrackingWriteBundle enforces firestore.rules field sizes, bounds, and zero-PII legacy subset', () => {
  const bundle = buildTrackingWriteBundle(
    {
      code: ' bt 849-201br! ',
      orderCode: 'BT-48210',
      customerLabel: 'Marcos Silva',
      customerCpf: '12345678901',
      customerPhone: '93991615763',
      customerAddress: 'Rua Principal, 100',
      customerCep: '68000-000',
      productSummary: 'iPhone 15 Pro Max 256GB',
      cityState: 'X',
      originCityState: 'Belo Horizonte - MG',
      destinationCityState: 'X',
      currentLocation: 'Santarém - PA',
      routeProgress: Number.NaN,
      invoiceNumber: '',
      orderTotal: -50,
      weightKg: 0,
      shippingLabel: 'A',
      statusStep: 99,
      statusNote: 'Objeto postado',
      active: true,
    },
    { nowLabel: '27/11/2026, 14:01:00' }
  );

  assert.equal(bundle.tracking.code, 'BT-849-201BR');
  assert.match(bundle.tracking.code, /^[A-Z0-9_-]{3,60}$/);
  assert.equal(bundle.tracking.statusStep, 4);
  assert.equal(bundle.tracking.routeProgress, 100);
  assert.equal(bundle.tracking.cityState, 'São Paulo - SP');
  assert.equal(bundle.tracking.shippingLabel, 'Correios SEDEX • Brasil Tech Express');
  assert.equal(bundle.tracking.orderTotal, 0);
  assert.equal(bundle.tracking.weightKg, 0.1);
  assert.equal(bundle.publicData.maskedCpf, '***.456.789-**');
  assert.equal(bundle.privateData.customerCpf, '123.456.789-01');

  assert.deepEqual(Object.keys(bundle.legacyPublicData).sort(), [
    'active',
    'cityState',
    'customerLabel',
    'orderCode',
    'productSummary',
    'shippingLabel',
    'statusNote',
    'statusStep',
    'updatedAtLabel',
  ]);
  assert.equal('customerCpf' in bundle.legacyPublicData, false);
  assert.equal('customerPhone' in bundle.legacyPublicData, false);
  assert.equal('customerAddress' in bundle.legacyPublicData, false);
});

test('isFirestorePermissionDeniedError identifies Firebase permission errors cleanly', () => {
  assert.equal(
    isFirestorePermissionDeniedError({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    }),
    true
  );
  assert.equal(
    isFirestorePermissionDeniedError(new Error('Missing or insufficient permissions.')),
    true
  );
  assert.equal(isFirestorePermissionDeniedError(new Error('network timeout')), false);
});
