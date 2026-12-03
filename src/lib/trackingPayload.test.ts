import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrackingWriteBundle,
  isFirestorePermissionDeniedError,
} from './trackingPayload';
import { BUILTIN_SEEDED_TRACKINGS } from './seededTrackings';
import { haversineKm, resolveBrazilLocationSync } from '../services/brazilGeo';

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

test('builtin ABX935969AR tracking contains requested Xbox Series S, Santo André 10h30 departure, Rua Santa Lúcia nº 200 Mãe do Céu - SP destination, and tomorrow delivery', () => {
  const item = BUILTIN_SEEDED_TRACKINGS.ABX935969AR;
  assert.ok(item);
  assert.equal(item.code, 'ABX935969AR');
  assert.equal(item.active, true);
  assert.match(item.productSummary, /Xbox Series S/i);
  assert.equal(item.originCityState, 'Santo André - SP');
  assert.equal(item.destinationCityState, 'Mãe do Céu - SP');
  assert.equal(item.customerAddress, 'Rua Santa Lúcia, nº 200');
  assert.match(item.statusNote, /10h30/);
  assert.match(item.estimatedDelivery || '', /Amanhã/i);

  const origin = resolveBrazilLocationSync(item.originCityState);
  const dest = resolveBrazilLocationSync(item.destinationCityState);
  assert.notEqual(origin.lat, dest.lat);
  assert.ok(haversineKm(origin, dest) >= 12);
});

test('compactTrackingKey and trackingCodesMatch match codes regardless of spaces, hyphens, #, or URL prefix', async () => {
  const { compactTrackingKey, normalizeTrackingLookup, trackingCodesMatch } = await import(
    './trackingPayload'
  );
  assert.equal(compactTrackingKey(' #abx 935-969 ar '), 'ABX935969AR');
  assert.equal(
    compactTrackingKey('https://site.com/#/rastreio/BT-849-201BR'),
    'BT849201BR'
  );
  assert.equal(
    normalizeTrackingLookup('https://brasiltech.com/meus-clientes/pedido/abx935969ar?foo=1'),
    'ABX935969AR'
  );
  assert.equal(normalizeTrackingLookup(' #abc '), 'ABC');
  assert.equal(trackingCodesMatch('BT-849-201BR', 'bt 849 201 br'), true);
  assert.equal(trackingCodesMatch('ABX935969AR', '#abx935969ar'), true);
  assert.equal(trackingCodesMatch('ABC', 'abc'), true);
  assert.equal(trackingCodesMatch('ABX935969AR', 'WRONG123'), false);
});

test('adminSession helpers validate owner credentials and reject unauthorized emails or tokens', async () => {
  const {
    createVerifiedAdminSessionToken,
    isValidAdminSessionToken,
    validateAdminPasswordLogin,
  } = await import('./adminSession');

  assert.equal(validateAdminPasswordLogin('brasilgames@gmail.com', 'Adriana2026'), true);
  assert.equal(validateAdminPasswordLogin('luft446@gmail.com', 'Adriana2026'), true);
  assert.equal(validateAdminPasswordLogin('visitor@example.com', 'Adriana2026'), false);
  assert.equal(validateAdminPasswordLogin('brasilgames@gmail.com', 'wrong'), false);

  const token = createVerifiedAdminSessionToken('brasilgames@gmail.com', 'Adriana2026');
  assert.ok(token);
  assert.equal(isValidAdminSessionToken(token), true);
  assert.equal(isValidAdminSessionToken('btadm_forged'), false);
  assert.equal(isValidAdminSessionToken(null), false);
});

