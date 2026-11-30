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
  const clean = rawQuery.trim().toLowerCase().replace(/^#/, '');
  if (!clean) return false;
  const code = order.orderCode.toLowerCase().replace(/^#/, '');
  const tracking = order.trackingCode.toLowerCase();
  const token = order.publicToken.toLowerCase();
  return code === clean || tracking === clean || token === clean;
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
