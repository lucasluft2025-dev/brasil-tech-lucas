import {
  type NormalizedTrackingData,
  compactTrackingKey,
  defaultRouteProgressFromStep,
} from './trackingPayload.ts';

export type MeusClientesOrderStatusKey =
  | 'pagamento_aprovado'
  | 'em_preparacao'
  | 'em_separacao'
  | 'enviado'
  | 'em_transito'
  | 'entregue';

export type MeusClientesFilterKey = 'all' | MeusClientesOrderStatusKey;

export type MeusClientesMediaCategory =
  | 'iPhone'
  | 'PlayStation'
  | 'Xbox'
  | 'Videogames'
  | 'Acessórios'
  | 'Outros produtos';

export type TimelineEventState = 'completed' | 'current' | 'pending';

export interface TrackingStageDefinition {
  stage: number;
  label: string;
  shortLabel: string;
  defaultStatusCategory: MeusClientesOrderStatusKey;
  iconKey:
    | 'receipt'
    | 'credit-card'
    | 'check'
    | 'wrench'
    | 'layers'
    | 'box'
    | 'send'
    | 'building'
    | 'truck'
    | 'repeat'
    | 'warehouse'
    | 'navigation'
    | 'home';
}

export const THIRTEEN_TRACKING_STAGES: readonly TrackingStageDefinition[] = [
  {
    stage: 1,
    label: 'Pedido realizado',
    shortLabel: 'Realizado',
    defaultStatusCategory: 'em_preparacao',
    iconKey: 'receipt',
  },
  {
    stage: 2,
    label: 'Pagamento aprovado',
    shortLabel: 'Pago',
    defaultStatusCategory: 'pagamento_aprovado',
    iconKey: 'credit-card',
  },
  {
    stage: 3,
    label: 'Pedido confirmado',
    shortLabel: 'Confirmado',
    defaultStatusCategory: 'pagamento_aprovado',
    iconKey: 'check',
  },
  {
    stage: 4,
    label: 'Em preparação',
    shortLabel: 'Preparação',
    defaultStatusCategory: 'em_preparacao',
    iconKey: 'wrench',
  },
  {
    stage: 5,
    label: 'Produto em separação',
    shortLabel: 'Separação',
    defaultStatusCategory: 'em_separacao',
    iconKey: 'layers',
  },
  {
    stage: 6,
    label: 'Produto embalado',
    shortLabel: 'Embalado',
    defaultStatusCategory: 'em_separacao',
    iconKey: 'box',
  },
  {
    stage: 7,
    label: 'Pedido despachado',
    shortLabel: 'Despachado',
    defaultStatusCategory: 'enviado',
    iconKey: 'send',
  },
  {
    stage: 8,
    label: 'Pedido recebido pela transportadora',
    shortLabel: 'Na transportadora',
    defaultStatusCategory: 'enviado',
    iconKey: 'building',
  },
  {
    stage: 9,
    label: 'Em trânsito',
    shortLabel: 'Em trânsito',
    defaultStatusCategory: 'em_transito',
    iconKey: 'truck',
  },
  {
    stage: 10,
    label: 'Em transferência entre unidades',
    shortLabel: 'Transferência',
    defaultStatusCategory: 'em_transito',
    iconKey: 'repeat',
  },
  {
    stage: 11,
    label: 'Chegada à unidade de distribuição',
    shortLabel: 'Unidade local',
    defaultStatusCategory: 'em_transito',
    iconKey: 'warehouse',
  },
  {
    stage: 12,
    label: 'Saiu para entrega',
    shortLabel: 'Saiu p/ entrega',
    defaultStatusCategory: 'em_transito',
    iconKey: 'navigation',
  },
  {
    stage: 13,
    label: 'Entregue ao destinatário',
    shortLabel: 'Entregue',
    defaultStatusCategory: 'entregue',
    iconKey: 'home',
  },
] as const;

export const ORDER_STATUS_FILTERS: ReadonlyArray<{
  key: MeusClientesFilterKey;
  label: string;
}> = [
  { key: 'all', label: 'Todos' },
  { key: 'pagamento_aprovado', label: 'Pagamento aprovado' },
  { key: 'em_preparacao', label: 'Em preparação' },
  { key: 'em_separacao', label: 'Em separação' },
  { key: 'enviado', label: 'Enviados' },
  { key: 'em_transito', label: 'Em trânsito' },
  { key: 'entregue', label: 'Entregues' },
];

export const ORDER_STATUS_LABELS: Record<MeusClientesOrderStatusKey, string> = {
  pagamento_aprovado: 'Pagamento aprovado',
  em_preparacao: 'Em preparação',
  em_separacao: 'Em separação',
  enviado: 'Enviado',
  em_transito: 'Em trânsito',
  entregue: 'Entregue',
};

export const MEDIA_CATEGORIES: readonly MeusClientesMediaCategory[] = [
  'iPhone',
  'PlayStation',
  'Xbox',
  'Videogames',
  'Acessórios',
  'Outros produtos',
] as const;

export interface ClientOrderPublic {
  id: string;
  publicToken: string;
  orderCode: string;
  productId: number;
  productName: string;
  productImage: string;
  category: MeusClientesMediaCategory;
  customerLabel: string;
  showCustomerName: boolean;
  cityState: string;
  showCityState: boolean;
  publicShowcase: boolean;
  trackingActive: boolean;
  statusCategory: MeusClientesOrderStatusKey;
  currentStage: number; // 0 when no timeline events recorded yet, else 1..13
  trackingCode: string;
  carrierName: string;
  officialTrackingUrl: string;
  purchasedAt: string;
  postedAt: string;
  estimatedDelivery: string;
  deliveredAt: string;
  reviewToken: string;
  reviewSubmitted: boolean;
  updatedAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ClientOrderPrivateDetails {
  orderId: string;
  customerFullName: string;
  customerEmail: string;
  customerPhone: string;
  customerCpf: string;
  fullAddress: string;
  cep: string;
  orderTotal: number;
  internalNotes: string;
  updatedAt: string;
}

export interface OrderTrackingEvent {
  id: string;
  orderId: string;
  publicToken: string;
  stageNumber: number; // 1..13
  stageLabel: string;
  eventDate: string;
  eventTime: string;
  location: string;
  description: string;
  eventStatus: TimelineEventState;
  source: 'manual' | 'carrier_webhook';
  publicVisible: boolean;
  sortOrder: number;
  createdAtMs: number;
}

export interface ClientReviewRecord {
  id: string;
  orderId: string;
  orderCode: string;
  reviewToken: string;
  productId: number;
  productName: string;
  authorLabel: string;
  showAuthor: boolean;
  cityState: string;
  showCityState: boolean;
  rating: number;
  comment: string;
  mediaUrl: string;
  mediaType: 'none' | 'image' | 'video';
  thumbnailUrl: string;
  reviewDate: string;
  verifiedPurchase: boolean;
  status: 'pending' | 'approved' | 'rejected';
  published: boolean;
  createdAtMs: number;
}

export interface ClientMediaItem {
  id: string;
  orderId: string;
  orderCode: string;
  productId: number;
  productName: string;
  category: MeusClientesMediaCategory;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  thumbnailUrl: string;
  storagePath: string;
  thumbnailStoragePath: string;
  caption: string;
  customerLabel: string;
  cityState: string;
  showCityState: boolean;
  rating: number;
  publishedDate: string;
  published: boolean;
  createdAtMs: number;
}

export interface MeusClientesSettings {
  heroTitle: string;
  heroSubtitle: string;
  trustMessage: string;
  lookupTitle: string;
  lookupSubtitle: string;
  galleryTitle: string;
  gallerySubtitle: string;
  reviewsTitle: string;
  reviewsSubtitle: string;
  defaultShowCityState: boolean;
  defaultShowCustomerName: boolean;
  defaultShowOrderCode: boolean;
  enabledCategories: MeusClientesMediaCategory[];
}

export const DEFAULT_MEUS_CLIENTES_SETTINGS: MeusClientesSettings = {
  heroTitle: 'QUEM COMPRA NA BRASIL TECH, RECEBE!',
  heroSubtitle:
    'Acompanhe nossas entregas, confira experiências de clientes e veja nossos produtos chegando aos seus destinos.',
  trustMessage: 'Transparência em cada etapa. Do pagamento até a entrega na sua casa.',
  lookupTitle: 'QUER ACOMPANHAR UM PEDIDO?',
  lookupSubtitle: 'Digite o código de rastreio ou identificador do seu pedido para ver todas as etapas reais.',
  galleryTitle: 'OLHA SÓ QUEM JÁ RECEBEU!',
  gallerySubtitle: 'Confira alguns dos produtos que já chegaram aos nossos clientes.',
  reviewsTitle: 'EXPERIÊNCIA DE QUEM JÁ COMPROU',
  reviewsSubtitle: 'Avaliações reais de compradores após receberem seus pedidos da Brasil Tech.',
  defaultShowCityState: true,
  defaultShowCustomerName: true,
  defaultShowOrderCode: true,
  enabledCategories: [...MEDIA_CATEGORIES],
};

export interface BuiltTimelineStep {
  stageNumber: number;
  stageLabel: string;
  iconKey: TrackingStageDefinition['iconKey'];
  state: TimelineEventState;
  recordedEvent: OrderTrackingEvent | null;
}

/**
 * Builds the 13-stage tracking timeline EXCLUSIVELY from actually recorded events.
 * Unrecorded stages ALWAYS remain 'pending' (never blindly auto-completed).
 */
export function buildRecordedTrackingTimeline(
  events: ReadonlyArray<OrderTrackingEvent>
): BuiltTimelineStep[] {
  const visibleEvents = events
    .filter((ev) => ev.publicVisible !== false && ev.stageNumber >= 1 && ev.stageNumber <= 13)
    .sort((a, b) => {
      if (a.stageNumber !== b.stageNumber) return a.stageNumber - b.stageNumber;
      return a.createdAtMs - b.createdAtMs;
    });

  const latestByStage = new Map<number, OrderTrackingEvent>();
  visibleEvents.forEach((ev) => {
    latestByStage.set(ev.stageNumber, ev);
  });

  const recordedStages = [...latestByStage.keys()].sort((a, b) => a - b);
  const highestRecordedStage =
    recordedStages.length > 0 ? recordedStages[recordedStages.length - 1] : 0;

  return THIRTEEN_TRACKING_STAGES.map((def) => {
    const recorded = latestByStage.get(def.stage) || null;
    if (!recorded) {
      return {
        stageNumber: def.stage,
        stageLabel: def.label,
        iconKey: def.iconKey,
        state: 'pending',
        recordedEvent: null,
      };
    }

    let state: TimelineEventState;
    if (recorded.eventStatus === 'completed' || recorded.eventStatus === 'current') {
      state =
        def.stage < highestRecordedStage && recorded.eventStatus === 'current'
          ? 'completed'
          : recorded.eventStatus;
    } else if (def.stage === 13) {
      state = 'completed';
    } else if (def.stage === highestRecordedStage) {
      state = 'current';
    } else {
      state = 'completed';
    }

    return {
      stageNumber: def.stage,
      stageLabel: recorded.stageLabel || def.label,
      iconKey: def.iconKey,
      state,
      recordedEvent: recorded,
    };
  });
}

export interface MeusClientesCounters {
  totalOrders: number;
  paidApproved: number;
  preparing: number;
  shipped: number;
  delivered: number;
  publishedReviews: number;
}

/**
 * Computes Trust Center counters strictly from actual persisted database documents.
 * Never fabricates or adds baseline counts.
 */
export function computeMeusClientesCounters(
  orders: ReadonlyArray<ClientOrderPublic>,
  reviews: ReadonlyArray<ClientReviewRecord>
): MeusClientesCounters {
  const showcaseOrders = orders.filter((o) => o.publicShowcase !== false);
  const publishedReviews = reviews.filter(
    (r) => r.status === 'approved' && r.published === true
  ).length;

  let paidApproved = 0;
  let preparing = 0;
  let shipped = 0;
  let delivered = 0;

  for (const ord of showcaseOrders) {
    if (ord.statusCategory === 'pagamento_aprovado') {
      paidApproved += 1;
    } else if (
      ord.statusCategory === 'em_preparacao' ||
      ord.statusCategory === 'em_separacao'
    ) {
      preparing += 1;
      paidApproved += 1;
    } else if (
      ord.statusCategory === 'enviado' ||
      ord.statusCategory === 'em_transito'
    ) {
      shipped += 1;
      paidApproved += 1;
    } else if (ord.statusCategory === 'entregue') {
      delivered += 1;
      shipped += 1;
      paidApproved += 1;
    }
  }

  return {
    totalOrders: showcaseOrders.length,
    paidApproved,
    preparing,
    shipped,
    delivered,
    publishedReviews,
  };
}

/**
 * Generates an unguessable URL-safe public token for public tracking or review links.
 */
export function generateOpaquePublicToken(prefix = 'mc'): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

/**
 * Formats a buyer's name safely for public transparency (e.g. "Marcos Silva" -> "Marcos S.").
 */
export function toPublicCustomerInitials(
  fullName: string,
  allowPublicName = true
): string {
  if (!allowPublicName) return 'Cliente Verificado';
  const clean = fullName.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Cliente Verificado';
  const parts = clean.split(' ');
  if (parts.length === 1) return parts[0].slice(0, 24);
  const first = parts[0].slice(0, 24);
  const lastInitial = parts[parts.length - 1][0]?.toUpperCase() || '';
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

const SENSITIVE_PRIVATE_KEYS = [
  'customerFullName',
  'customerEmail',
  'customerPhone',
  'customerCpf',
  'fullAddress',
  'cpf',
  'email',
  'phone',
  'cep',
  'address',
  'internalNotes',
] as const;

/**
 * Strips any accidental sensitive buyer PII fields before exposing an order record publicly.
 */
export function sanitizeOrderForPublicView(
  order: ClientOrderPublic & Record<string, unknown>,
  settings?: Partial<MeusClientesSettings>
): ClientOrderPublic {
  const showCity =
    Boolean(order.showCityState) && settings?.defaultShowCityState !== false;
  const showName =
    Boolean(order.showCustomerName) && settings?.defaultShowCustomerName !== false;
  const showOrderCode = settings?.defaultShowOrderCode !== false;

  const clean: Record<string, unknown> = {
    id: String(order.id || order.publicToken || ''),
    publicToken: String(order.publicToken || order.id || ''),
    orderCode: showOrderCode ? String(order.orderCode || '') : 'Pedido Verificado',
    productId: Number(order.productId || 0),
    productName: String(order.productName || ''),
    productImage: String(order.productImage || ''),
    category: normalizeMediaCategory(order.category),
    customerLabel: showName
      ? toPublicCustomerInitials(String(order.customerLabel || ''), true)
      : 'Cliente Verificado',
    showCustomerName: showName,
    cityState: showCity ? String(order.cityState || '').trim() : '',
    showCityState: showCity,
    publicShowcase: order.publicShowcase !== false,
    trackingActive: order.trackingActive !== false,
    statusCategory: normalizeOrderStatusKey(order.statusCategory),
    currentStage: Math.min(13, Math.max(0, Math.round(Number(order.currentStage || 0)))),
    trackingCode: String(order.trackingCode || '').trim(),
    carrierName: String(order.carrierName || '').trim(),
    officialTrackingUrl: sanitizeExternalHttpUrl(String(order.officialTrackingUrl || '')),
    purchasedAt: String(order.purchasedAt || ''),
    postedAt: String(order.postedAt || ''),
    estimatedDelivery: String(order.estimatedDelivery || ''),
    deliveredAt: String(order.deliveredAt || ''),
    reviewToken: '', // never leak customer's private review submission token on public order views
    reviewSubmitted: Boolean(order.reviewSubmitted),
    updatedAt: String(order.updatedAt || ''),
    createdAtMs: Number(order.createdAtMs || 0),
    updatedAtMs: Number(order.updatedAtMs || 0),
  };

  for (const key of SENSITIVE_PRIVATE_KEYS) {
    delete clean[key];
  }

  return clean as unknown as ClientOrderPublic;
}

export function normalizeOrderStatusKey(raw: unknown): MeusClientesOrderStatusKey {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'pagamento_aprovado' ||
    val === 'em_preparacao' ||
    val === 'em_separacao' ||
    val === 'enviado' ||
    val === 'em_transito' ||
    val === 'entregue'
  ) {
    return val;
  }
  return 'pagamento_aprovado';
}

export function normalizeMediaCategory(raw: unknown): MeusClientesMediaCategory {
  const val = String(raw || '').trim().toLowerCase();
  if (val.includes('iphone') || val.includes('celular') || val.includes('apple')) return 'iPhone';
  if (val.includes('playstation') || val.includes('ps2') || val.includes('ps3') || val.includes('ps4') || val.includes('ps5')) {
    return 'PlayStation';
  }
  if (val.includes('xbox')) return 'Xbox';
  if (val.includes('videogame') || val.includes('nintendo') || val.includes('console')) {
    return 'Videogames';
  }
  if (val.includes('acess')) return 'Acessórios';
  return 'Outros produtos';
}

export function sanitizeExternalHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return '';
}

export function inferStatusCategoryFromStage(stageNumber: number): MeusClientesOrderStatusKey {
  const def = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stageNumber);
  return def ? def.defaultStatusCategory : 'pagamento_aprovado';
}

export function matchesOrderLookup(
  order: ClientOrderPublic,
  rawQuery: string
): boolean {
  let candidate = rawQuery.trim();
  const routeMatch = candidate.match(/(?:rastreio|meus-clientes\/pedido)\/([^?#/\s]+)/i);
  if (routeMatch && routeMatch[1]) {
    try {
      candidate = decodeURIComponent(routeMatch[1]);
    } catch {
      candidate = routeMatch[1];
    }
  }
  const clean = candidate.trim().toLowerCase().replace(/^#+/, '');
  if (!clean) return false;
  const code = String(order.orderCode || '').trim().toLowerCase().replace(/^#+/, '');
  const tracking = String(order.trackingCode || '').trim().toLowerCase().replace(/^#+/, '');
  const token = String(order.publicToken || '').trim().toLowerCase();
  const id = String(order.id || '').trim().toLowerCase();
  if (code === clean || tracking === clean || token === clean || id === clean) {
    return true;
  }
  const compactQ = compactTrackingKey(clean);
  if (compactQ.length < 3) return false;
  return (
    compactTrackingKey(code) === compactQ ||
    compactTrackingKey(tracking) === compactQ ||
    compactTrackingKey(token) === compactQ
  );
}

function splitDateAndTimeLabel(rawLabel?: string): { date: string; time: string } {
  const clean = String(rawLabel || '').trim();
  if (!clean) {
    return {
      date: new Date().toLocaleDateString('pt-BR'),
      time: '',
    };
  }
  const dateMatch = clean.match(/(\d{2}\/\d{2}\/\d{4})/);
  const timeMatch = clean.match(/(\d{1,2}[h:]\d{2})/i);
  return {
    date: dateMatch ? dateMatch[1] : clean.slice(0, 20),
    time: timeMatch ? timeMatch[1].replace(/h/i, ':') : '',
  };
}

export function trackingRecordToPublicOrderAndEvents(
  rawTracking: Partial<NormalizedTrackingData> & Record<string, unknown>,
  settings?: Partial<MeusClientesSettings>
): { order: ClientOrderPublic; events: OrderTrackingEvent[] } {
  const code = String(rawTracking.code || '').trim().toUpperCase();
  const orderCode = String(rawTracking.orderCode || code).trim() || code;
  const productSummary = String(rawTracking.productSummary || 'Pedido Brasil Tech').trim();
  const destCity = String(
    rawTracking.destinationCityState || rawTracking.cityState || ''
  ).trim();
  const originCity = String(rawTracking.originCityState || 'São Paulo - SP').trim();
  const currentLoc = String(rawTracking.currentLocation || originCity).trim();
  const step = Math.min(4, Math.max(0, Math.round(Number(rawTracking.statusStep ?? 0))));
  const createdDt = splitDateAndTimeLabel(String(rawTracking.createdAtLabel || ''));
  const updatedDt = splitDateAndTimeLabel(
    String(rawTracking.updatedAtLabel || rawTracking.createdAtLabel || '')
  );

  const stageNumbersByStep: Record<number, number[]> = {
    0: [1, 2],
    1: [1, 2, 3, 4, 5],
    2: [1, 2, 4, 7, 8, 9],
    3: [1, 2, 4, 7, 9, 11, 12],
    4: [1, 2, 4, 7, 9, 12, 13],
  };
  const stageList = stageNumbersByStep[step] || [1, 2];
  const currentStage = stageList[stageList.length - 1];
  const statusCategory = inferStatusCategoryFromStage(currentStage);
  const tokenId = `trk_${code.replace(/[^A-Z0-9_-]/g, '_')}`;

  const order = sanitizeOrderForPublicView(
    {
      id: tokenId,
      publicToken: tokenId,
      orderCode,
      productId: 0,
      productName: productSummary,
      productImage: '',
      category: normalizeMediaCategory(productSummary),
      customerLabel: String(rawTracking.customerLabel || 'Cliente Verificado'),
      showCustomerName: true,
      cityState: destCity,
      showCityState: Boolean(destCity),
      publicShowcase: false,
      trackingActive: rawTracking.active !== false,
      statusCategory,
      currentStage,
      trackingCode: code,
      carrierName: String(rawTracking.shippingLabel || 'Brasil Tech Express'),
      officialTrackingUrl: '',
      purchasedAt: createdDt.date,
      postedAt: step >= 2 ? createdDt.date : '',
      estimatedDelivery: String(rawTracking.estimatedDelivery || '').trim(),
      deliveredAt: step >= 4 ? updatedDt.date : '',
      reviewToken: '',
      reviewSubmitted: false,
      updatedAt: String(rawTracking.updatedAtLabel || rawTracking.createdAtLabel || ''),
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    },
    settings
  );

  const noteText = String(rawTracking.statusNote || '').trim();
  const baseMs = Date.now() - stageList.length * 60_000;

  const events: OrderTrackingEvent[] = stageList.map((stageNum, idx) => {
    const def = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stageNum)!;
    const isLatest = idx === stageList.length - 1;
    let location = originCity;
    if (stageNum >= 9 && currentLoc) location = currentLoc;
    if (stageNum >= 12 && destCity) location = destCity;

    let description = def.label;
    if (isLatest && noteText) {
      description = noteText;
    } else if (stageNum === 7 || stageNum === 8) {
      description = `Pedido postado em ${originCity} com destino a ${destCity || 'endereço do destinatário'}.`;
    } else if (stageNum === 2) {
      description = 'Pagamento confirmado e pedido liberado para preparação.';
    }

    return {
      id: `${tokenId}_st_${stageNum}`,
      orderId: tokenId,
      publicToken: tokenId,
      stageNumber: stageNum,
      stageLabel: def.label,
      eventDate: isLatest ? updatedDt.date : createdDt.date,
      eventTime: isLatest ? updatedDt.time : createdDt.time,
      location,
      description,
      eventStatus: isLatest && step < 4 ? 'current' : 'completed',
      source: 'manual',
      publicVisible: true,
      sortOrder: stageNum,
      createdAtMs: baseMs + idx * 60_000,
    };
  });

  return { order, events };
}

export function clientOrderToPersistedTracking(
  order: ClientOrderPublic,
  events: ReadonlyArray<OrderTrackingEvent> = []
): NormalizedTrackingData {
  const stage = Math.min(13, Math.max(0, Math.round(Number(order.currentStage || 0))));
  let statusStep = 0;
  if (stage >= 13 || order.statusCategory === 'entregue') statusStep = 4;
  else if (stage >= 12) statusStep = 3;
  else if (stage >= 7 || order.statusCategory === 'enviado' || order.statusCategory === 'em_transito') {
    statusStep = 2;
  } else if (stage >= 4 || order.statusCategory === 'em_preparacao' || order.statusCategory === 'em_separacao') {
    statusStep = 1;
  }

  const visibleEvents = [...events]
    .filter((ev) => ev.publicVisible !== false)
    .sort((a, b) => a.stageNumber - b.stageNumber || a.createdAtMs - b.createdAtMs);
  const firstEvent = visibleEvents[0];
  const latestEvent = visibleEvents[visibleEvents.length - 1];

  const originCityState =
    (firstEvent?.location && firstEvent.location.length >= 3 ? firstEvent.location : '') ||
    'São Paulo - SP';
  const destinationCityState =
    (order.showCityState && order.cityState ? order.cityState : '') || 'Destino em confirmação';
  const currentLocation =
    latestEvent?.location || (statusStep >= 4 ? destinationCityState : originCityState);

  const stageLabel =
    latestEvent?.stageLabel ||
    THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stage)?.label ||
    ORDER_STATUS_LABELS[order.statusCategory];
  const statusNote =
    latestEvent?.description ||
    (stageLabel ? `${stageLabel} — acompanhado em tempo real pela Brasil Tech.` : '');

  const updatedAtLabel =
    latestEvent && (latestEvent.eventDate || latestEvent.eventTime)
      ? `${latestEvent.eventDate}${latestEvent.eventTime ? ` às ${latestEvent.eventTime}` : ''}`.trim()
      : order.updatedAt || order.purchasedAt || new Date().toLocaleDateString('pt-BR');

  return {
    code: String(order.trackingCode || order.orderCode || order.publicToken).trim().toUpperCase(),
    orderCode: String(order.orderCode || '').trim(),
    customerLabel: order.showCustomerName ? order.customerLabel : 'Cliente Verificado',
    maskedCpf: '',
    productSummary: order.productName || 'Pedido Brasil Tech',
    cityState: destinationCityState,
    originCityState,
    destinationCityState,
    currentLocation,
    routeProgress:
      stage > 0
        ? Math.min(100, Math.max(10, Math.round((stage / 13) * 100)))
        : defaultRouteProgressFromStep(statusStep),
    invoiceNumber: '',
    orderTotal: 0,
    weightKg: 1.2,
    shippingLabel: order.carrierName || 'Transportadora Brasil Tech',
    ...(order.estimatedDelivery ? { estimatedDelivery: order.estimatedDelivery } : {}),
    statusStep,
    statusNote,
    active: order.trackingActive !== false,
    createdAtLabel: order.purchasedAt || updatedAtLabel,
    updatedAtLabel,
  };
}

export interface ParsedCarrierWebhookEvent {
  trackingCode: string;
  stageNumber: number;
  stageLabel: string;
  eventDate: string;
  eventTime: string;
  location: string;
  description: string;
  carrierName: string;
  officialTrackingUrl: string;
}

export function parseCarrierWebhookPayload(
  payload: Record<string, unknown>
): ParsedCarrierWebhookEvent | null {
  const trackingCode = String(payload.trackingCode || payload.code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 60);
  if (trackingCode.length < 3) return null;

  const rawStage = Number(payload.stageNumber ?? 9);
  const stageNumber = Number.isFinite(rawStage)
    ? Math.min(13, Math.max(1, Math.round(rawStage)))
    : 9;
  const stageDef = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stageNumber)!;

  return {
    trackingCode,
    stageNumber,
    stageLabel: String(payload.stageLabel || stageDef.label).trim().slice(0, 120),
    eventDate: String(
      payload.eventDate || new Date().toLocaleDateString('pt-BR')
    )
      .trim()
      .slice(0, 30),
    eventTime: String(payload.eventTime || '').trim().slice(0, 20),
    location: String(payload.location || '').trim().slice(0, 120),
    description: String(payload.description || stageDef.label)
      .trim()
      .slice(0, 300),
    carrierName: String(payload.carrierName || '').trim().slice(0, 80),
    officialTrackingUrl: sanitizeExternalHttpUrl(
      String(payload.officialTrackingUrl || '')
    ),
  };
}
