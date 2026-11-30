import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MEUS_CLIENTES_SETTINGS } from './meusClientes';
import {
  LOCAL_ADMIN_OVERLAY_KEY,
  LOCAL_MC_OVERLAY_KEY,
  StorageLike,
  createEmptyLocalAdminOverlay,
  createEmptyLocalMcOverlay,
  mutateLocalAdminOverlay,
  mutateLocalMcOverlay,
  readLocalAdminOverlay,
  readLocalMcOverlay,
} from './localAdminStore';

function createMemoryStorage(initial?: Record<string, string>): StorageLike {
  const map = new Map<string, string>(Object.entries(initial || {}));
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test('createEmptyLocalAdminOverlay and readLocalAdminOverlay handle missing and malformed payloads safely', () => {
  const empty = createEmptyLocalAdminOverlay();
  assert.deepEqual(empty.deletedProductIds, []);
  assert.equal(empty.storeSettings, null);
  assert.equal(empty.updatedAtMs, 0);

  const mem = createMemoryStorage({
    [LOCAL_ADMIN_OVERLAY_KEY]: '{broken-json',
  });
  const recovered = readLocalAdminOverlay(mem);
  assert.deepEqual(recovered.productsById, {});
  assert.deepEqual(recovered.deletedCouponCodes, []);
});

test('mutateLocalAdminOverlay persists product prices, costs, deletions, settings, coupons, and admins', () => {
  const mem = createMemoryStorage();

  mutateLocalAdminOverlay((draft) => {
    draft.productsById['101'] = { id: 101, name: 'iPhone 13 Pro', price: 900, old: 1299 };
    draft.costsById['101'] = 650;
    draft.deletedProductIds.push(999);
    draft.storeSettings = {
      storeName: 'Brasil Tech',
      pixDiscountPercent: 10,
      freeShippingThreshold: 199,
    };
    draft.couponsByCode['VIP10'] = {
      code: 'VIP10',
      type: 'percent',
      value: 10,
      label: '10% OFF VIP',
      active: true,
    };
    draft.adminsByUid['uid-owner'] = { uid: 'uid-owner', email: 'brasilgames@gmail.com' };
  }, mem);

  const persisted = readLocalAdminOverlay(mem);
  assert.equal(persisted.productsById['101']?.price, 900);
  assert.equal(persisted.costsById['101'], 650);
  assert.deepEqual(persisted.deletedProductIds, [999]);
  assert.equal(persisted.storeSettings?.pixDiscountPercent, 10);
  assert.equal(persisted.couponsByCode['VIP10']?.value, 10);
  assert.equal(persisted.adminsByUid['uid-owner']?.email, 'brasilgames@gmail.com');
  assert.ok(persisted.updatedAtMs > 0);
});

test('createEmptyLocalMcOverlay and mutateLocalMcOverlay persist orders, private details, events, media, reviews, and deletions', () => {
  const emptyMc = createEmptyLocalMcOverlay();
  assert.equal(emptyMc.settings, null);
  assert.deepEqual(emptyMc.deletedOrderIds, []);

  const mem = createMemoryStorage({
    [LOCAL_MC_OVERLAY_KEY]: 'not-json',
  });
  assert.deepEqual(readLocalMcOverlay(mem).orders, {});

  mutateLocalMcOverlay((draft) => {
    draft.orders['ord-1'] = {
      id: 'ord-1',
      publicToken: 'pub-bt-9001',
      orderCode: 'BT-9001',
      productId: 101,
      productName: 'iPhone 13 Pro',
      productImage: 'https://example.com/iphone.jpg',
      category: 'iPhone',
      customerLabel: 'Rafael M.',
      showCustomerName: true,
      cityState: 'Campinas - SP',
      showCityState: true,
      publicShowcase: true,
      trackingActive: true,
      statusCategory: 'em_transito',
      currentStage: 9,
      trackingCode: 'BT9001BR',
      carrierName: 'Correios SEDEX',
      officialTrackingUrl: 'https://rastreamento.correios.com.br/',
      purchasedAt: '2026-11-30',
      postedAt: '2026-11-30',
      estimatedDelivery: '2026-12-03',
      deliveredAt: '',
      reviewToken: 'rev-tok-1',
      reviewSubmitted: false,
      updatedAt: '2026-11-30T12:00:00Z',
      createdAtMs: 1700000000000,
      updatedAtMs: 1700000100000,
    };
    draft.privateDetails['ord-1'] = {
      orderId: 'ord-1',
      customerFullName: 'Rafael Martins',
      customerEmail: 'rafael@example.com',
      customerPhone: '19999990000',
      customerCpf: '123.456.789-00',
      fullAddress: 'Rua Exemplo, 100',
      cep: '13000-000',
      orderTotal: 900,
      internalNotes: 'Prioritario',
      updatedAt: '2026-11-30T12:00:00Z',
    };
    draft.events['evt-1'] = {
      id: 'evt-1',
      orderId: 'ord-1',
      publicToken: 'pub-bt-9001',
      stageNumber: 9,
      stageLabel: 'Em trânsito',
      eventDate: '2026-11-30',
      eventTime: '14:30',
      location: 'São Paulo - SP',
      description: 'Pedido encaminhado para unidade de destino',
      eventStatus: 'current',
      source: 'manual',
      publicVisible: true,
      sortOrder: 9,
      createdAtMs: 1700000100000,
    };
    draft.deletedReviewIds.push('rev-old');
    draft.settings = {
      ...DEFAULT_MEUS_CLIENTES_SETTINGS,
      heroSubtitle: 'Subtítulo atualizado',
    };
  }, mem);

  const saved = readLocalMcOverlay(mem);
  assert.equal(saved.orders['ord-1']?.orderCode, 'BT-9001');
  assert.equal(saved.privateDetails['ord-1']?.customerCpf, '123.456.789-00');
  assert.equal(saved.events['evt-1']?.stageNumber, 9);
  assert.deepEqual(saved.deletedReviewIds, ['rev-old']);
  assert.equal(saved.settings?.heroSubtitle, 'Subtítulo atualizado');
});
