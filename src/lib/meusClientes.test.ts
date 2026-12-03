import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ClientOrderPublic,
  ClientReviewRecord,
  OrderTrackingEvent,
  THIRTEEN_TRACKING_STAGES,
  buildRecordedTrackingTimeline,
  computeMeusClientesCounters,
  generateOpaquePublicToken,
  matchesOrderLookup,
  parseCarrierWebhookPayload,
  sanitizeOrderForPublicView,
  toPublicCustomerInitials,
} from './meusClientes';
import { createSeededMeusClientesState } from './meusClientesSeed';

test('THIRTEEN_TRACKING_STAGES defines exactly 13 canonical stages in order', () => {
  assert.equal(THIRTEEN_TRACKING_STAGES.length, 13);
  assert.equal(THIRTEEN_TRACKING_STAGES[0].label, 'Pedido realizado');
  assert.equal(THIRTEEN_TRACKING_STAGES[12].label, 'Entregue ao destinatário');
});

test('buildRecordedTrackingTimeline only marks recorded stages and keeps future/unrecorded stages pending', () => {
  const recorded: OrderTrackingEvent[] = [
    {
      id: 'ev1',
      orderId: 'mc_abc',
      publicToken: 'mc_abc',
      stageNumber: 1,
      stageLabel: 'Pedido realizado',
      eventDate: '29/11/2026',
      eventTime: '10:00',
      location: 'Site Brasil Tech',
      description: 'Pedido criado pelo cliente.',
      eventStatus: 'completed',
      source: 'manual',
      publicVisible: true,
      sortOrder: 1,
      createdAtMs: 1000,
    },
    {
      id: 'ev2',
      orderId: 'mc_abc',
      publicToken: 'mc_abc',
      stageNumber: 2,
      stageLabel: 'Pagamento aprovado',
      eventDate: '29/11/2026',
      eventTime: '10:05',
      location: 'PIX',
      description: 'PIX compensado.',
      eventStatus: 'current',
      source: 'manual',
      publicVisible: true,
      sortOrder: 2,
      createdAtMs: 2000,
    },
  ];

  const timeline = buildRecordedTrackingTimeline(recorded);
  assert.equal(timeline.length, 13);
  assert.equal(timeline[0].state, 'completed');
  assert.equal(timeline[1].state, 'current');
  for (let i = 2; i < 13; i += 1) {
    assert.equal(timeline[i].state, 'pending');
    assert.equal(timeline[i].recordedEvent, null);
  }
});

test('computeMeusClientesCounters returns honest zeros when database is empty and counts real records only', () => {
  const empty = computeMeusClientesCounters([], []);
  assert.deepEqual(empty, {
    totalOrders: 0,
    paidApproved: 0,
    preparing: 0,
    shipped: 0,
    delivered: 0,
    publishedReviews: 0,
  });

  const sampleOrders: ClientOrderPublic[] = [
    {
      id: 'mc_1',
      publicToken: 'mc_1',
      orderCode: 'BT-1001',
      productId: 19,
      productName: 'iPhone 14 Pro',
      productImage: '/img.jpg',
      category: 'iPhone',
      customerLabel: 'Lucas S.',
      showCustomerName: true,
      cityState: 'Belo Horizonte - MG',
      showCityState: true,
      publicShowcase: true,
      trackingActive: true,
      statusCategory: 'em_preparacao',
      currentStage: 4,
      trackingCode: 'BT1001BR',
      carrierName: 'Correios',
      officialTrackingUrl: '',
      purchasedAt: '29/11/2026',
      postedAt: '',
      estimatedDelivery: '02/12/2026',
      deliveredAt: '',
      reviewToken: '',
      reviewSubmitted: false,
      updatedAt: '',
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'mc_2',
      publicToken: 'mc_2',
      orderCode: 'BT-1002',
      productId: 1,
      productName: 'PS5 Digital',
      productImage: '/ps5.jpg',
      category: 'PlayStation',
      customerLabel: 'Maria O.',
      showCustomerName: true,
      cityState: 'São Paulo - SP',
      showCityState: true,
      publicShowcase: true,
      trackingActive: true,
      statusCategory: 'entregue',
      currentStage: 13,
      trackingCode: 'BT1002BR',
      carrierName: 'Jadlog',
      officialTrackingUrl: '',
      purchasedAt: '25/11/2026',
      postedAt: '26/11/2026',
      estimatedDelivery: '28/11/2026',
      deliveredAt: '28/11/2026',
      reviewToken: '',
      reviewSubmitted: true,
      updatedAt: '',
      createdAtMs: 2,
      updatedAtMs: 2,
    },
  ];

  const sampleReviews: ClientReviewRecord[] = [
    {
      id: 'r1',
      orderId: 'mc_2',
      orderCode: 'BT-1002',
      reviewToken: 'rev_1',
      productId: 1,
      productName: 'PS5 Digital',
      authorLabel: 'Maria O.',
      showAuthor: true,
      cityState: 'São Paulo - SP',
      showCityState: true,
      rating: 5,
      comment: 'Chegou perfeito',
      mediaUrl: '',
      mediaType: 'none',
      thumbnailUrl: '',
      reviewDate: '28/11/2026',
      verifiedPurchase: true,
      status: 'approved',
      published: true,
      createdAtMs: 10,
    },
    {
      id: 'r2',
      orderId: 'mc_2',
      orderCode: 'BT-1002',
      reviewToken: 'rev_2',
      productId: 1,
      productName: 'PS5 Digital',
      authorLabel: 'Teste',
      showAuthor: true,
      cityState: 'RJ',
      showCityState: true,
      rating: 4,
      comment: 'Aguardando aprovação',
      mediaUrl: '',
      mediaType: 'none',
      thumbnailUrl: '',
      reviewDate: '29/11/2026',
      verifiedPurchase: true,
      status: 'pending',
      published: false,
      createdAtMs: 11,
    },
  ];

  const counts = computeMeusClientesCounters(sampleOrders, sampleReviews);
  assert.deepEqual(counts, {
    totalOrders: 2,
    paidApproved: 2,
    preparing: 1,
    shipped: 1,
    delivered: 1,
    publishedReviews: 1,
  });
});

test('sanitizeOrderForPublicView removes all sensitive buyer PII and private tokens', () => {
  const dirty = {
    id: 'mc_xyz',
    publicToken: 'mc_xyz',
    orderCode: 'BT-900',
    productId: 19,
    productName: 'iPhone 14 Pro',
    productImage: '/img.jpg',
    category: 'iPhone',
    customerLabel: 'João Pedro Almeida',
    showCustomerName: true,
    cityState: 'Belo Horizonte - MG',
    showCityState: false,
    publicShowcase: true,
    trackingActive: true,
    statusCategory: 'em_transito',
    currentStage: 9,
    trackingCode: 'BT900BR',
    carrierName: 'Correios',
    officialTrackingUrl: 'javascript:alert(1)',
    purchasedAt: '29/11/2026',
    postedAt: '29/11/2026',
    estimatedDelivery: '03/12/2026',
    deliveredAt: '',
    reviewToken: 'secret_rev_token_should_not_leak',
    reviewSubmitted: false,
    updatedAt: '',
    createdAtMs: 1,
    updatedAtMs: 1,
    customerCpf: '123.456.789-00',
    customerPhone: '41999999999',
    customerEmail: 'joao@example.com',
    fullAddress: 'Rua das Flores, 123',
  } as ClientOrderPublic & Record<string, unknown>;

  const clean = sanitizeOrderForPublicView(dirty);
  assert.equal(clean.customerLabel, 'João A.');
  assert.equal(clean.cityState, '');
  assert.equal(clean.officialTrackingUrl, '');
  assert.equal(clean.reviewToken, '');
  assert.equal('customerCpf' in clean, false);
  assert.equal('customerPhone' in clean, false);
  assert.equal('customerEmail' in clean, false);
  assert.equal('fullAddress' in clean, false);
});

test('toPublicCustomerInitials, generateOpaquePublicToken, matchesOrderLookup and parseCarrierWebhookPayload behave safely', () => {
  assert.equal(toPublicCustomerInitials('Marcos Vinicius', true), 'Marcos V.');
  assert.equal(toPublicCustomerInitials('Marcos Vinicius', false), 'Cliente Verificado');

  const t1 = generateOpaquePublicToken('mc');
  const t2 = generateOpaquePublicToken('mc');
  assert.ok(t1.startsWith('mc_'));
  assert.ok(t1.length >= 27);
  assert.notEqual(t1, t2);

  const ord = sanitizeOrderForPublicView({
    id: 'mc_lookup',
    publicToken: 'mc_lookup',
    orderCode: 'BT-5540',
    productId: 1,
    productName: 'PS5',
    productImage: '',
    category: 'PlayStation',
    customerLabel: 'Ana L.',
    showCustomerName: true,
    cityState: 'SP',
    showCityState: true,
    publicShowcase: true,
    trackingActive: true,
    statusCategory: 'enviado',
    currentStage: 7,
    trackingCode: 'BR5540XX',
    carrierName: 'Correios',
    officialTrackingUrl: 'https://rastreamento.correios.com.br',
    purchasedAt: '29/11/2026',
    postedAt: '29/11/2026',
    estimatedDelivery: '',
    deliveredAt: '',
    reviewToken: '',
    reviewSubmitted: false,
    updatedAt: '',
    createdAtMs: 1,
    updatedAtMs: 1,
  });
  assert.equal(matchesOrderLookup(ord, 'BR5540XX'), true);
  assert.equal(matchesOrderLookup(ord, '#BT-5540'), true);
  assert.equal(matchesOrderLookup(ord, 'WRONG'), false);

  const parsed = parseCarrierWebhookPayload({
    trackingCode: ' br5540xx ',
    stageNumber: 12,
    location: 'Belo Horizonte - MG',
    description: 'Saiu para entrega ao destinatário',
    officialTrackingUrl: 'https://rastreamento.correios.com.br',
  });
  assert.ok(parsed);
  assert.equal(parsed.trackingCode, 'BR5540XX');
  assert.equal(parsed.stageNumber, 12);
  assert.equal(parsed.stageLabel, 'Saiu para entrega');
});

test('createSeededMeusClientesState provides complete ready-to-use orders, 13-stage events, media, reviews without Curitiba', () => {
  const seed = createSeededMeusClientesState();
  assert.equal(seed.seeded, true);
  const orders = Object.values(seed.orders);
  const events = Object.values(seed.events);
  const media = Object.values(seed.media);
  const reviews = Object.values(seed.reviews);

  assert.ok(orders.length >= 10);
  assert.ok(media.length >= 8);
  assert.ok(reviews.length >= 7);

  // Covers all 6 order status filters
  const statusSet = new Set(orders.map((o) => o.statusCategory));
  for (const requiredStatus of [
    'pagamento_aprovado',
    'em_preparacao',
    'em_separacao',
    'enviado',
    'em_transito',
    'entregue',
  ] as const) {
    assert.ok(statusSet.has(requiredStatus), `Missing status ${requiredStatus}`);
  }

  // Covers all 6 media categories
  const mediaCats = new Set(media.map((m) => m.category));
  for (const requiredCat of [
    'iPhone',
    'PlayStation',
    'Xbox',
    'Videogames',
    'Acessórios',
    'Outros produtos',
  ] as const) {
    assert.ok(mediaCats.has(requiredCat), `Missing media category ${requiredCat}`);
  }

  // Every seeded order has contiguous events 1..currentStage and passes zero-PII sanitization
  for (const ord of orders) {
    const ordEvents = events.filter((e) => e.orderId === ord.id);
    const timeline = buildRecordedTrackingTimeline(ordEvents);
    assert.equal(timeline.length, 13);
    for (let i = 0; i < 13; i += 1) {
      if (i + 1 <= ord.currentStage) {
        assert.notEqual(timeline[i].state, 'pending');
      } else {
        assert.equal(timeline[i].state, 'pending');
      }
    }
    const sanitized = sanitizeOrderForPublicView(ord as ClientOrderPublic & Record<string, unknown>);
    assert.equal(sanitized.reviewToken, '');
  }

  // Never contains Curitiba or physical store address
  const serialized = JSON.stringify(seed).toLowerCase();
  assert.equal(serialized.includes('curitiba'), false);
  assert.equal(serialized.includes('getúlio'), false);
  assert.equal(serialized.includes('loja física'), false);
});

test('cross-store helpers match spaced/hyphenated codes and convert safely between Trackings and Meus Clientes', async () => {
  const {
    clientOrderToPersistedTracking,
    trackingRecordToPublicOrderAndEvents,
  } = await import('./meusClientes');

  const converted = trackingRecordToPublicOrderAndEvents({
    code: 'ABX935969AR',
    orderCode: 'BT-93596',
    customerLabel: 'Maria Aparecida Silva',
    customerCpf: '123.456.789-00',
    customerPhone: '11999999999',
    customerAddress: 'Rua Santa Lúcia, nº 200',
    productSummary: '1x Xbox Series S 512GB SSD',
    cityState: 'Mãe do Céu - SP',
    originCityState: 'Santo André - SP',
    destinationCityState: 'Mãe do Céu - SP',
    currentLocation: 'Santo André - 10h30',
    estimatedDelivery: 'Amanhã (02/12/2026)',
    shippingLabel: 'Brasil Tech Express',
    statusStep: 2,
    statusNote: 'Saiu de Santo André - SP às 10h30.',
    active: true,
    createdAtLabel: '01/12/2026 às 09:40',
    updatedAtLabel: '01/12/2026 às 10:30',
  });

  assert.equal(converted.order.trackingCode, 'ABX935969AR');
  assert.equal(converted.order.customerLabel, 'Maria S.');
  assert.equal('customerCpf' in converted.order, false);
  assert.equal('customerPhone' in converted.order, false);
  assert.equal('customerAddress' in converted.order, false);
  assert.equal(matchesOrderLookup(converted.order, 'abx 935969 ar'), true);
  assert.equal(matchesOrderLookup(converted.order, '#BT93596'), true);
  assert.ok(converted.events.length >= 4);

  const backToTracking = clientOrderToPersistedTracking(converted.order, converted.events);
  assert.equal(backToTracking.code, 'ABX935969AR');
  assert.equal(backToTracking.active, true);
  assert.equal(backToTracking.statusStep, 2);
});
