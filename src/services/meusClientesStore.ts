import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ClientMediaItem,
  ClientOrderPrivateDetails,
  ClientOrderPublic,
  ClientReviewRecord,
  DEFAULT_MEUS_CLIENTES_SETTINGS,
  MeusClientesMediaCategory,
  MeusClientesOrderStatusKey,
  MeusClientesSettings,
  OrderTrackingEvent,
  THIRTEEN_TRACKING_STAGES,
  TimelineEventState,
  generateOpaquePublicToken,
  inferStatusCategoryFromStage,
  matchesOrderLookup,
  normalizeMediaCategory,
  normalizeOrderStatusKey,
  sanitizeExternalHttpUrl,
  sanitizeOrderForPublicView,
  toPublicCustomerInitials,
  trackingRecordToPublicOrderAndEvents,
} from '../lib/meusClientes';
import { createSeededMeusClientesState } from '../lib/meusClientesSeed';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isBootstrappedAdminUser,
} from '../lib/firebase';
import { mutateLocalMcOverlay, readLocalMcOverlay } from '../lib/localAdminStore';
import {
  clearDeletedTrackingMarker,
  fetchAdminWithAuthRetry,
  getAdminAuthHeaders,
  lookupTrackingByCode,
} from './firestoreStore';
import {
  buildTrackingWriteBundle,
  isValidTrackingCode,
  normalizeTrackingLookup,
  sanitizeTrackingCode,
} from '../lib/trackingPayload';

export const MEUS_CLIENTES_SYNC_EVENT = 'bt-meus-clientes-sync';

function broadcastMeusClientesSync(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MEUS_CLIENTES_SYNC_EVENT));
    window.dispatchEvent(new CustomEvent('bt-meus-clientes-updated'));
    window.dispatchEvent(new CustomEvent('bt-tracking-updated'));
  }
}

async function fetchJsonSafe<T>(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; isJson: boolean; data: T | null }> {
  try {
    const res = await fetch(url, { cache: 'no-store', ...init });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return { ok: false, status: res.status, isJson: false, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: res.ok, status: res.status, isJson: true, data };
  } catch {
    return { ok: false, status: 0, isJson: false, data: null };
  }
}

async function fetchAdminJsonSafe<T>(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; isJson: boolean; data: T | null }> {
  try {
    const res = await fetchAdminWithAuthRetry(url, init);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return { ok: false, status: res.status, isJson: false, data: null };
    }
    const data = (await res.json()) as T;
    return { ok: res.ok, status: res.status, isJson: true, data };
  } catch {
    return { ok: false, status: 0, isJson: false, data: null };
  }
}

function isFirebaseAdminReady(): boolean {
  return isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified);
}

function mapClientOrderDoc(
  id: string,
  data: Record<string, unknown>,
  preserveReviewToken = false
): ClientOrderPublic {
  const mapped: ClientOrderPublic = {
    id,
    publicToken: String(data.publicToken || id),
    orderCode: String(data.orderCode || ''),
    productId: Number(data.productId || 0),
    productName: String(data.productName || ''),
    productImage: String(data.productImage || ''),
    category: normalizeMediaCategory(data.category),
    customerLabel: String(data.customerLabel || 'Cliente Verificado'),
    showCustomerName: data.showCustomerName !== false,
    cityState: String(data.cityState || ''),
    showCityState: data.showCityState !== false,
    publicShowcase: data.publicShowcase !== false,
    trackingActive: data.trackingActive !== false,
    statusCategory: normalizeOrderStatusKey(data.statusCategory),
    currentStage: Math.min(13, Math.max(0, Math.round(Number(data.currentStage || 0)))),
    trackingCode: String(data.trackingCode || ''),
    carrierName: String(data.carrierName || ''),
    officialTrackingUrl: sanitizeExternalHttpUrl(String(data.officialTrackingUrl || '')),
    purchasedAt: String(data.purchasedAt || ''),
    postedAt: String(data.postedAt || ''),
    estimatedDelivery: String(data.estimatedDelivery || ''),
    deliveredAt: String(data.deliveredAt || ''),
    reviewToken: preserveReviewToken ? String(data.reviewToken || '') : '',
    reviewSubmitted: Boolean(data.reviewSubmitted),
    updatedAt: String(data.updatedAt || ''),
    createdAtMs: Number(data.createdAtMs || 0),
    updatedAtMs: Number(data.updatedAtMs || 0),
  };
  return preserveReviewToken ? mapped : sanitizeOrderForPublicView(mapped as ClientOrderPublic & Record<string, unknown>);
}

function mapEventDoc(id: string, data: Record<string, unknown>): OrderTrackingEvent {
  const stageNumber = Math.min(13, Math.max(1, Math.round(Number(data.stageNumber || 1))));
  const def = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stageNumber);
  const rawStatus = String(data.eventStatus || 'completed');
  const eventStatus: TimelineEventState =
    rawStatus === 'current' || rawStatus === 'pending' ? rawStatus : 'completed';
  return {
    id,
    orderId: String(data.orderId || ''),
    publicToken: String(data.publicToken || data.orderId || ''),
    stageNumber,
    stageLabel: String(data.stageLabel || def?.label || ''),
    eventDate: String(data.eventDate || ''),
    eventTime: String(data.eventTime || ''),
    location: String(data.location || ''),
    description: String(data.description || ''),
    eventStatus,
    source: data.source === 'carrier_webhook' ? 'carrier_webhook' : 'manual',
    publicVisible: data.publicVisible !== false,
    sortOrder: Number(data.sortOrder ?? stageNumber),
    createdAtMs: Number(data.createdAtMs || 0),
  };
}

function mapReviewDoc(id: string, data: Record<string, unknown>): ClientReviewRecord {
  const rawStatus = String(data.status || 'pending');
  const status: 'pending' | 'approved' | 'rejected' =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
  const rawMediaType = String(data.mediaType || 'none');
  const mediaType: 'none' | 'image' | 'video' =
    rawMediaType === 'image' || rawMediaType === 'video' ? rawMediaType : 'none';
  return {
    id,
    orderId: String(data.orderId || ''),
    orderCode: String(data.orderCode || ''),
    reviewToken: String(data.reviewToken || ''),
    productId: Number(data.productId || 0),
    productName: String(data.productName || ''),
    authorLabel: String(data.authorLabel || 'Cliente Verificado'),
    showAuthor: data.showAuthor !== false,
    cityState: String(data.cityState || ''),
    showCityState: data.showCityState !== false,
    rating: Math.min(5, Math.max(1, Math.round(Number(data.rating || 5)))),
    comment: String(data.comment || ''),
    mediaUrl: String(data.mediaUrl || ''),
    mediaType,
    thumbnailUrl: String(data.thumbnailUrl || ''),
    reviewDate: String(data.reviewDate || ''),
    verifiedPurchase: data.verifiedPurchase !== false,
    status,
    published: Boolean(data.published),
    createdAtMs: Number(data.createdAtMs || 0),
  };
}

function mapMediaDoc(id: string, data: Record<string, unknown>): ClientMediaItem {
  return {
    id,
    orderId: String(data.orderId || ''),
    orderCode: String(data.orderCode || ''),
    productId: Number(data.productId || 0),
    productName: String(data.productName || ''),
    category: normalizeMediaCategory(data.category),
    mediaType: data.mediaType === 'video' ? 'video' : 'image',
    mediaUrl: String(data.mediaUrl || ''),
    thumbnailUrl: String(data.thumbnailUrl || ''),
    storagePath: String(data.storagePath || ''),
    thumbnailStoragePath: String(data.thumbnailStoragePath || ''),
    caption: String(data.caption || ''),
    customerLabel: String(data.customerLabel || ''),
    cityState: String(data.cityState || ''),
    showCityState: data.showCityState !== false,
    rating: Math.min(5, Math.max(0, Math.round(Number(data.rating || 0)))),
    publishedDate: String(data.publishedDate || ''),
    published: Boolean(data.published),
    createdAtMs: Number(data.createdAtMs || 0),
  };
}

function mapSettingsDoc(data: Record<string, unknown> | null | undefined): MeusClientesSettings {
  if (!data) return DEFAULT_MEUS_CLIENTES_SETTINGS;
  const enabledCategories = Array.isArray(data.enabledCategories)
    ? data.enabledCategories
        .map((c) => normalizeMediaCategory(c))
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
    : DEFAULT_MEUS_CLIENTES_SETTINGS.enabledCategories;

  return {
    heroTitle: String(data.heroTitle || DEFAULT_MEUS_CLIENTES_SETTINGS.heroTitle),
    heroSubtitle: String(data.heroSubtitle || DEFAULT_MEUS_CLIENTES_SETTINGS.heroSubtitle),
    trustMessage: String(data.trustMessage || DEFAULT_MEUS_CLIENTES_SETTINGS.trustMessage),
    lookupTitle: String(data.lookupTitle || DEFAULT_MEUS_CLIENTES_SETTINGS.lookupTitle),
    lookupSubtitle: String(data.lookupSubtitle || DEFAULT_MEUS_CLIENTES_SETTINGS.lookupSubtitle),
    galleryTitle: String(data.galleryTitle || DEFAULT_MEUS_CLIENTES_SETTINGS.galleryTitle),
    gallerySubtitle: String(data.gallerySubtitle || DEFAULT_MEUS_CLIENTES_SETTINGS.gallerySubtitle),
    reviewsTitle: String(data.reviewsTitle || DEFAULT_MEUS_CLIENTES_SETTINGS.reviewsTitle),
    reviewsSubtitle: String(data.reviewsSubtitle || DEFAULT_MEUS_CLIENTES_SETTINGS.reviewsSubtitle),
    defaultShowCityState: data.defaultShowCityState !== false,
    defaultShowCustomerName: data.defaultShowCustomerName !== false,
    defaultShowOrderCode: data.defaultShowOrderCode !== false,
    enabledCategories:
      enabledCategories.length > 0
        ? enabledCategories
        : DEFAULT_MEUS_CLIENTES_SETTINGS.enabledCategories,
  };
}

export interface MeusClientesBundleState {
  orders: ClientOrderPublic[];
  events: OrderTrackingEvent[];
  reviews: ClientReviewRecord[];
  media: ClientMediaItem[];
  settings: MeusClientesSettings;
  privateDetailsByOrderId: Record<string, ClientOrderPrivateDetails>;
}

interface ApiMeusClientesResponse {
  orders?: Record<string, Record<string, unknown>> | Array<Record<string, unknown>>;
  events?: Record<string, Record<string, unknown>> | Array<Record<string, unknown>>;
  reviews?: Record<string, Record<string, unknown>> | Array<Record<string, unknown>>;
  media?: Record<string, Record<string, unknown>> | Array<Record<string, unknown>>;
  settings?: Record<string, unknown> | null;
  privateDetails?: Record<string, ClientOrderPrivateDetails>;
}

function normalizeCollectionMapOrArray<T>(
  raw: Record<string, Record<string, unknown>> | Array<Record<string, unknown>> | undefined,
  mapper: (id: string, item: Record<string, unknown>) => T
): T[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => mapper(String(item.id || ''), item));
  }
  return Object.entries(raw).map(([id, item]) => mapper(String(item.id || id), item));
}

export function subscribeMeusClientes(
  isAdminView: boolean,
  onData: (bundle: MeusClientesBundleState) => void
): () => void {
  let disposed = false;

  let fsOrders: ClientOrderPublic[] = [];
  let fsEvents: OrderTrackingEvent[] = [];
  let fsReviews: ClientReviewRecord[] = [];
  let fsMedia: ClientMediaItem[] = [];
  let fsSettings: MeusClientesSettings | null = null;

  let apiResolved = false;
  let apiUnavailable = false;
  let apiOrders: ClientOrderPublic[] = [];
  let apiEvents: OrderTrackingEvent[] = [];
  let apiReviews: ClientReviewRecord[] = [];
  let apiMedia: ClientMediaItem[] = [];
  let apiSettings: MeusClientesSettings | null = null;
  let apiPrivateDetails: Record<string, ClientOrderPrivateDetails> = {};

  const emitMerged = () => {
    if (disposed) return;

    const localMc = readLocalMcOverlay();
    const orderMap = new Map<string, ClientOrderPublic>();
    apiOrders.forEach((o) => orderMap.set(o.id, o));
    fsOrders.forEach((o) => orderMap.set(o.id, o));

    const eventMap = new Map<string, OrderTrackingEvent>();
    apiEvents.forEach((e) => eventMap.set(e.id, e));
    fsEvents.forEach((e) => eventMap.set(e.id, e));

    const reviewMap = new Map<string, ClientReviewRecord>();
    apiReviews.forEach((r) => reviewMap.set(r.id, r));
    fsReviews.forEach((r) => reviewMap.set(r.id, r));

    const mediaMap = new Map<string, ClientMediaItem>();
    apiMedia.forEach((m) => mediaMap.set(m.id, m));
    fsMedia.forEach((m) => mediaMap.set(m.id, m));

    let effectivePrivateDetails = { ...apiPrivateDetails };
    const hasNoRemoteData =
      orderMap.size === 0 &&
      eventMap.size === 0 &&
      reviewMap.size === 0 &&
      mediaMap.size === 0 &&
      !fsSettings &&
      (apiUnavailable || apiResolved);

    if (hasNoRemoteData) {
      const seeded = createSeededMeusClientesState();
      Object.values(seeded.orders).forEach((o) => orderMap.set(o.id, o));
      Object.values(seeded.events).forEach((e) => eventMap.set(e.id, e));
      Object.values(seeded.reviews).forEach((r) => reviewMap.set(r.id, r));
      Object.values(seeded.media).forEach((m) => mediaMap.set(m.id, m));
      if (isAdminView) {
        effectivePrivateDetails = { ...seeded.privateDetails, ...effectivePrivateDetails };
      }
    }

    // Apply persistent owner local overlay (so edits work 100% with or without Firebase/API)
    Object.values(localMc.orders || {}).forEach((o) => {
      if (o && o.id) orderMap.set(o.id, o);
    });
    (localMc.deletedOrderIds || []).forEach((id) => orderMap.delete(id));

    Object.values(localMc.events || {}).forEach((e) => {
      if (e && e.id) eventMap.set(e.id, e);
    });
    (localMc.deletedEventIds || []).forEach((id) => eventMap.delete(id));

    Object.values(localMc.reviews || {}).forEach((r) => {
      if (r && r.id) reviewMap.set(r.id, r);
    });
    (localMc.deletedReviewIds || []).forEach((id) => reviewMap.delete(id));

    Object.values(localMc.media || {}).forEach((m) => {
      if (m && m.id) mediaMap.set(m.id, m);
    });
    (localMc.deletedMediaIds || []).forEach((id) => mediaMap.delete(id));

    if (isAdminView && localMc.privateDetails) {
      effectivePrivateDetails = { ...effectivePrivateDetails, ...localMc.privateDetails };
    }

    const settings = localMc.settings || fsSettings || apiSettings || DEFAULT_MEUS_CLIENTES_SETTINGS;

    const orders = [...orderMap.values()]
      .filter((o) => isAdminView || o.publicShowcase)
      .map((o) =>
        isAdminView
          ? o
          : sanitizeOrderForPublicView(o as ClientOrderPublic & Record<string, unknown>, settings)
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const events = [...eventMap.values()]
      .filter((e) => isAdminView || e.publicVisible)
      .sort((a, b) => a.stageNumber - b.stageNumber || a.createdAtMs - b.createdAtMs);

    const reviews = [...reviewMap.values()]
      .filter((r) => isAdminView || (r.status === 'approved' && r.published))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const media = [...mediaMap.values()]
      .filter((m) => isAdminView || m.published)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    onData({
      orders,
      events,
      reviews,
      media,
      settings,
      privateDetailsByOrderId: isAdminView ? effectivePrivateDetails : {},
    });
  };

  const refreshFromApi = async () => {
    let res = isAdminView
      ? await fetchAdminJsonSafe<ApiMeusClientesResponse>('/api/admin/meus-clientes')
      : await fetchJsonSafe<ApiMeusClientesResponse>('/api/meus-clientes/public');
    if (isAdminView && (!res.ok || !res.isJson)) {
      res = await fetchJsonSafe<ApiMeusClientesResponse>('/api/meus-clientes/public');
    }
    apiResolved = true;
    if (res.ok && res.isJson && res.data && !disposed) {
      apiUnavailable = false;
      apiOrders = normalizeCollectionMapOrArray(res.data.orders, (id, item) =>
        mapClientOrderDoc(id, item, isAdminView)
      );
      apiEvents = normalizeCollectionMapOrArray(res.data.events, mapEventDoc);
      apiReviews = normalizeCollectionMapOrArray(res.data.reviews, mapReviewDoc);
      apiMedia = normalizeCollectionMapOrArray(res.data.media, mapMediaDoc);
      apiSettings = res.data.settings ? mapSettingsDoc(res.data.settings) : null;
      apiPrivateDetails = res.data.privateDetails || {};
      emitMerged();
    } else if (!disposed) {
      apiUnavailable = true;
      emitMerged();
    }
  };

  refreshFromApi();

  const canListAllFirestore = isAdminView && isFirebaseAdminReady();
  if (canListAllFirestore) {
    seedMeusClientesFirestoreIfEmpty().catch(() => undefined);
  }

  const ordersSource = canListAllFirestore
    ? collection(db, 'clientOrders')
    : query(collection(db, 'clientOrders'), where('publicShowcase', '==', true));

  const eventsSource = canListAllFirestore
    ? collection(db, 'orderTrackingEvents')
    : query(collection(db, 'orderTrackingEvents'), where('publicVisible', '==', true));

  const reviewsSource = canListAllFirestore
    ? collection(db, 'clientReviews')
    : query(
        collection(db, 'clientReviews'),
        where('status', '==', 'approved'),
        where('published', '==', true)
      );

  const mediaSource = canListAllFirestore
    ? collection(db, 'clientMedia')
    : query(collection(db, 'clientMedia'), where('published', '==', true));

  const unsubOrders = onSnapshot(
    ordersSource,
    (snap) => {
      fsOrders = snap.docs.map((d) =>
        mapClientOrderDoc(d.id, d.data() as Record<string, unknown>, isAdminView)
      );
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubEvents = onSnapshot(
    eventsSource,
    (snap) => {
      fsEvents = snap.docs.map((d) => mapEventDoc(d.id, d.data() as Record<string, unknown>));
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubReviews = onSnapshot(
    reviewsSource,
    (snap) => {
      fsReviews = snap.docs.map((d) => mapReviewDoc(d.id, d.data() as Record<string, unknown>));
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubMedia = onSnapshot(
    mediaSource,
    (snap) => {
      fsMedia = snap.docs.map((d) => mapMediaDoc(d.id, d.data() as Record<string, unknown>));
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubSettings = onSnapshot(
    doc(db, 'publicSettings', 'meusClientes'),
    (snap) => {
      if (snap.exists()) {
        fsSettings = mapSettingsDoc(snap.data() as Record<string, unknown>);
        emitMerged();
      }
    },
    () => {
      emitMerged();
    }
  );

  const handleSync = () => {
    emitMerged();
    refreshFromApi();
  };
  const handleStoreEvent = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (
      !detail?.topic ||
      detail.topic === 'meus-clientes' ||
      detail.topic === 'trackings' ||
      detail.topic === 'orders'
    ) {
      emitMerged();
      refreshFromApi();
    }
  };
  const handleSessionReady = () => {
    refreshFromApi();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(MEUS_CLIENTES_SYNC_EVENT, handleSync);
    window.addEventListener('bt-store-sync-event', handleStoreEvent);
    window.addEventListener('bt-admin-session-ready', handleSessionReady);
  }

  return () => {
    disposed = true;
    unsubOrders();
    unsubEvents();
    unsubReviews();
    unsubMedia();
    unsubSettings();
    if (typeof window !== 'undefined') {
      window.removeEventListener(MEUS_CLIENTES_SYNC_EVENT, handleSync);
      window.removeEventListener('bt-store-sync-event', handleStoreEvent);
      window.removeEventListener('bt-admin-session-ready', handleSessionReady);
    }
  };
}

let firestoreSeedPromise: Promise<void> | null = null;

export async function seedMeusClientesFirestoreIfEmpty(): Promise<boolean> {
  if (!isFirebaseAdminReady()) return false;
  if (firestoreSeedPromise) {
    await firestoreSeedPromise;
    return false;
  }

  let didSeed = false;
  firestoreSeedPromise = (async () => {
    try {
      const [ordersSnap, settingsSnap] = await Promise.all([
        getDocs(query(collection(db, 'clientOrders'), limit(1))),
        getDoc(doc(db, 'publicSettings', 'meusClientes')),
      ]);
      if (!ordersSnap.empty || settingsSnap.exists()) {
        return;
      }

      const seeded = createSeededMeusClientesState();
      const writes: Array<() => void> = [];
      let batch = writeBatch(db);
      let count = 0;

      const flush = async () => {
        if (count === 0) return;
        await batch.commit();
        batch = writeBatch(db);
        count = 0;
      };

      const enqueue = async (fn: (b: ReturnType<typeof writeBatch>) => void) => {
        fn(batch);
        count += 1;
        if (count >= 200) {
          await flush();
        }
      };

      void writes;

      for (const ord of Object.values(seeded.orders)) {
        await enqueue((b) =>
          b.set(doc(db, 'clientOrders', ord.id), {
            id: ord.id,
            publicToken: ord.publicToken,
            orderCode: ord.orderCode,
            productId: ord.productId,
            productName: ord.productName,
            productImage: ord.productImage,
            category: ord.category,
            customerLabel: ord.customerLabel,
            showCustomerName: ord.showCustomerName,
            cityState: ord.cityState,
            showCityState: ord.showCityState,
            publicShowcase: ord.publicShowcase,
            trackingActive: ord.trackingActive,
            statusCategory: ord.statusCategory,
            currentStage: ord.currentStage,
            trackingCode: ord.trackingCode,
            carrierName: ord.carrierName,
            officialTrackingUrl: ord.officialTrackingUrl,
            purchasedAt: ord.purchasedAt,
            postedAt: ord.postedAt,
            estimatedDelivery: ord.estimatedDelivery,
            deliveredAt: ord.deliveredAt,
            reviewToken: ord.reviewToken,
            reviewSubmitted: ord.reviewSubmitted,
            createdAtMs: ord.createdAtMs,
            updatedAtMs: ord.updatedAtMs,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        const priv = seeded.privateDetails[ord.id];
        if (priv) {
          await enqueue((b) =>
            b.set(doc(db, 'clientOrders', ord.id, 'private', 'details'), {
              ...priv,
              updatedAt: serverTimestamp(),
            })
          );
        }
      }

      for (const ev of Object.values(seeded.events)) {
        await enqueue((b) =>
          b.set(doc(db, 'orderTrackingEvents', ev.id), {
            ...ev,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      for (const med of Object.values(seeded.media)) {
        await enqueue((b) =>
          b.set(doc(db, 'clientMedia', med.id), {
            ...med,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      for (const rev of Object.values(seeded.reviews)) {
        await enqueue((b) =>
          b.set(doc(db, 'clientReviews', rev.id), {
            ...rev,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      await enqueue((b) =>
        b.set(doc(db, 'publicSettings', 'meusClientes'), {
          ...seeded.settings,
          updatedAt: serverTimestamp(),
        })
      );

      await flush();
      didSeed = true;
      broadcastMeusClientesSync();
    } catch {
      // ignore optional Firestore seed failure
    }
  })();

  await firestoreSeedPromise;
  return didSeed;
}

export interface SaveClientOrderInput {
  id?: string;
  orderCode: string;
  productId?: number;
  productName: string;
  productImage?: string;
  category: MeusClientesMediaCategory;
  customerFullName: string;
  showCustomerName: boolean;
  cityState: string;
  showCityState: boolean;
  publicShowcase: boolean;
  trackingActive: boolean;
  statusCategory: MeusClientesOrderStatusKey;
  currentStage?: number;
  trackingCode: string;
  carrierName: string;
  officialTrackingUrl: string;
  purchasedAt: string;
  postedAt: string;
  estimatedDelivery: string;
  deliveredAt: string;
  customerEmail?: string;
  customerPhone?: string;
  customerCpf?: string;
  fullAddress?: string;
  cep?: string;
  orderTotal?: number;
  internalNotes?: string;
  existingReviewToken?: string;
  reviewSubmitted?: boolean;
  createdAtMs?: number;
}

export async function saveClientOrderAdmin(
  input: SaveClientOrderInput
): Promise<ClientOrderPublic> {
  const nowMs = Date.now();
  const orderId = (input.id || generateOpaquePublicToken('mc')).trim();
  const reviewToken = (input.existingReviewToken || generateOpaquePublicToken('rev')).trim();
  const nowStr = new Date().toLocaleDateString('pt-BR');
  const rawOrderCode = input.orderCode.trim().toUpperCase().slice(0, 40);
  const safeOrderCode =
    rawOrderCode.length >= 2 ? rawOrderCode : `BT-${orderId.slice(-5).toUpperCase()}`;

  const orderDoc: ClientOrderPublic = {
    id: orderId,
    publicToken: orderId,
    orderCode: safeOrderCode,
    productId: Number(input.productId || 0),
    productName: input.productName.trim().slice(0, 200),
    productImage: String(input.productImage || '').trim().slice(0, 500),
    category: normalizeMediaCategory(input.category),
    customerLabel: toPublicCustomerInitials(input.customerFullName, true).slice(0, 80),
    showCustomerName: input.showCustomerName,
    cityState: input.cityState.trim().slice(0, 120),
    showCityState: input.showCityState,
    publicShowcase: input.publicShowcase,
    trackingActive: input.trackingActive,
    statusCategory: normalizeOrderStatusKey(input.statusCategory),
    currentStage: Math.min(13, Math.max(0, Math.round(Number(input.currentStage ?? 0)))),
    trackingCode: input.trackingCode.trim().toUpperCase().slice(0, 60),
    carrierName: input.carrierName.trim().slice(0, 80),
    officialTrackingUrl: sanitizeExternalHttpUrl(input.officialTrackingUrl).slice(0, 500),
    purchasedAt: (input.purchasedAt.trim() || nowStr).slice(0, 40),
    postedAt: input.postedAt.trim().slice(0, 40),
    estimatedDelivery: input.estimatedDelivery.trim().slice(0, 40),
    deliveredAt: input.deliveredAt.trim().slice(0, 40),
    reviewToken,
    reviewSubmitted: Boolean(input.reviewSubmitted),
    updatedAt: new Date().toISOString(),
    createdAtMs: input.createdAtMs || nowMs,
    updatedAtMs: nowMs,
  };

  const privateDoc: ClientOrderPrivateDetails = {
    orderId,
    customerFullName: input.customerFullName.trim().slice(0, 160),
    customerEmail: String(input.customerEmail || '').trim().slice(0, 160),
    customerPhone: String(input.customerPhone || '').trim().slice(0, 40),
    customerCpf: String(input.customerCpf || '').trim().slice(0, 30),
    fullAddress: String(input.fullAddress || '').trim().slice(0, 320),
    cep: String(input.cep || '').trim().slice(0, 20),
    orderTotal: Math.max(0, Number(input.orderTotal || 0)),
    internalNotes: String(input.internalNotes || '').trim().slice(0, 1000),
    updatedAt: new Date().toISOString(),
  };

  await fetchAdminJsonSafe('/api/admin/meus-clientes/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order: orderDoc, privateDetails: privateDoc }),
  });

  if (isFirebaseAdminReady()) {
    try {
      const orderRef = doc(db, 'clientOrders', orderId);
      const privRef = doc(db, 'clientOrders', orderId, 'private', 'details');
      const existingSnap = await getDoc(orderRef).catch(() => null);
      const batch = writeBatch(db);
      const createdAtValue = existingSnap?.exists()
        ? existingSnap.data()?.createdAt || serverTimestamp()
        : serverTimestamp();
      batch.set(orderRef, {
        id: orderDoc.id,
        publicToken: orderDoc.publicToken,
        orderCode: orderDoc.orderCode,
        productId: orderDoc.productId,
        productName: orderDoc.productName,
        productImage: orderDoc.productImage,
        category: orderDoc.category,
        customerLabel: orderDoc.customerLabel,
        showCustomerName: orderDoc.showCustomerName,
        cityState: orderDoc.cityState,
        showCityState: orderDoc.showCityState,
        publicShowcase: orderDoc.publicShowcase,
        trackingActive: orderDoc.trackingActive,
        statusCategory: orderDoc.statusCategory,
        currentStage: orderDoc.currentStage,
        trackingCode: orderDoc.trackingCode,
        carrierName: orderDoc.carrierName,
        officialTrackingUrl: orderDoc.officialTrackingUrl,
        purchasedAt: orderDoc.purchasedAt,
        postedAt: orderDoc.postedAt,
        estimatedDelivery: orderDoc.estimatedDelivery,
        deliveredAt: orderDoc.deliveredAt,
        reviewToken: orderDoc.reviewToken,
        reviewSubmitted: orderDoc.reviewSubmitted,
        createdAtMs: orderDoc.createdAtMs,
        updatedAtMs: orderDoc.updatedAtMs,
        createdAt: createdAtValue,
        updatedAt: serverTimestamp(),
      });
      batch.set(privRef, {
        ...privateDoc,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `clientOrders/${orderId}`);
      } catch {
        // local overlay ensures owner save succeeds
      }
    }

    const cleanTracking = sanitizeTrackingCode(orderDoc.trackingCode);
    if (isValidTrackingCode(cleanTracking)) {
      try {
        const mappedStatusStep = Math.min(
          4,
          Math.max(0, Math.round((Number(orderDoc.currentStage || 0) * 4) / 13))
        );
        const trackingBundle = buildTrackingWriteBundle({
          code: cleanTracking,
          orderCode: orderDoc.orderCode,
          customerLabel: orderDoc.customerLabel || 'Cliente Verificado',
          customerCpf: privateDoc.customerCpf,
          customerPhone: privateDoc.customerPhone,
          customerAddress: privateDoc.fullAddress,
          customerCep: privateDoc.cep,
          productSummary: orderDoc.productName,
          cityState: orderDoc.cityState || 'Brasil',
          originCityState: 'São Paulo - SP',
          destinationCityState: orderDoc.cityState || 'Brasil',
          currentLocation: orderDoc.cityState || 'São Paulo - SP',
          orderTotal: privateDoc.orderTotal,
          shippingLabel: orderDoc.carrierName || 'Brasil Tech Express',
          estimatedDelivery: orderDoc.estimatedDelivery,
          statusStep: mappedStatusStep,
          statusNote: orderDoc.estimatedDelivery
            ? `Previsão de entrega: ${orderDoc.estimatedDelivery}`
            : 'Objeto em acompanhamento logístico.',
          active: orderDoc.trackingActive,
        });
        const trkRef = doc(db, 'trackings', cleanTracking);
        const trkPrivRef = doc(db, 'trackings', cleanTracking, 'private', 'details');
        const trkSnap = await getDoc(trkRef).catch(() => null);
        const trkBatch = writeBatch(db);
        trkBatch.set(trkRef, {
          code: cleanTracking,
          ...trackingBundle.publicData,
          createdAtLabel: trackingBundle.tracking.createdAtLabel,
          createdAt: trkSnap?.exists()
            ? trkSnap.data()?.createdAt || serverTimestamp()
            : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        trkBatch.set(trkPrivRef, {
          ...trackingBundle.privateData,
          updatedAt: serverTimestamp(),
        });
        await trkBatch.commit();
      } catch {
        // Optional Firestore cross-mirror failure is non-blocking
      }
    }
  }

  clearDeletedTrackingMarker(orderDoc.trackingCode);
  clearDeletedTrackingMarker(orderDoc.orderCode);

  mutateLocalMcOverlay((draft) => {
    draft.orders[orderId] = orderDoc;
    draft.deletedOrderIds = draft.deletedOrderIds.filter((id) => id !== orderId);
    draft.privateDetails[orderId] = privateDoc;
  });

  broadcastMeusClientesSync();
  return orderDoc;
}

export async function deleteClientOrderAdmin(orderId: string): Promise<void> {
  await fetchAdminJsonSafe(`/api/admin/meus-clientes/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
  });

  if (isFirebaseAdminReady()) {
    try {
      await deleteDoc(doc(db, 'clientOrders', orderId, 'private', 'details')).catch(() => undefined);
      await deleteDoc(doc(db, 'clientOrders', orderId));
    } catch {
      // ignore optional Firestore delete failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    delete draft.orders[orderId];
    delete draft.privateDetails[orderId];
    if (!draft.deletedOrderIds.includes(orderId)) {
      draft.deletedOrderIds.push(orderId);
    }
  });
  broadcastMeusClientesSync();
}

export async function fetchClientOrderPrivateDetailsAdmin(
  orderId: string
): Promise<ClientOrderPrivateDetails | null> {
  const localPriv = readLocalMcOverlay().privateDetails?.[orderId];
  if (localPriv) return localPriv;

  if (isFirebaseAdminReady()) {
    try {
      const snap = await getDoc(doc(db, 'clientOrders', orderId, 'private', 'details'));
      if (snap.exists()) {
        const d = snap.data();
        return {
          orderId,
          customerFullName: String(d.customerFullName || ''),
          customerEmail: String(d.customerEmail || ''),
          customerPhone: String(d.customerPhone || ''),
          customerCpf: String(d.customerCpf || ''),
          fullAddress: String(d.fullAddress || ''),
          cep: String(d.cep || ''),
          orderTotal: Number(d.orderTotal || 0),
          internalNotes: String(d.internalNotes || ''),
          updatedAt: String(d.updatedAt || ''),
        };
      }
    } catch {
      // fallback to API
    }
  }

  const res = await fetchAdminJsonSafe<ApiMeusClientesResponse>('/api/admin/meus-clientes');
  if (res.data?.privateDetails?.[orderId]) {
    return res.data.privateDetails[orderId];
  }
  const headers = await getAdminAuthHeaders();
  const fallback = await fetchJsonSafe<ApiMeusClientesResponse>('/api/admin/meus-clientes', {
    headers,
  });
  return fallback.data?.privateDetails?.[orderId] || null;
}

export interface SaveTrackingEventInput {
  id?: string;
  order: ClientOrderPublic;
  stageNumber: number;
  stageLabel?: string;
  eventDate: string;
  eventTime?: string;
  location?: string;
  description?: string;
  eventStatus: TimelineEventState;
  publicVisible?: boolean;
  syncOrderStatus?: boolean;
}

export async function saveTrackingEventAdmin(
  input: SaveTrackingEventInput
): Promise<OrderTrackingEvent> {
  const nowMs = Date.now();
  const stageNumber = Math.min(13, Math.max(1, Math.round(input.stageNumber)));
  const def = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === stageNumber)!;
  const eventId = (input.id || generateOpaquePublicToken('ev')).trim();

  const ev: OrderTrackingEvent = {
    id: eventId,
    orderId: input.order.id,
    publicToken: input.order.publicToken,
    stageNumber,
    stageLabel: (input.stageLabel?.trim() || def.label).slice(0, 120),
    eventDate: (input.eventDate.trim() || new Date().toLocaleDateString('pt-BR')).slice(0, 40),
    eventTime: String(input.eventTime || '').trim().slice(0, 20),
    location: String(input.location || '').trim().slice(0, 120),
    description: String(input.description || '').trim().slice(0, 300),
    eventStatus: input.eventStatus,
    source: 'manual',
    publicVisible: input.publicVisible !== false,
    sortOrder: stageNumber,
    createdAtMs: nowMs,
  };

  const nextStatusCategory =
    input.syncOrderStatus !== false
      ? inferStatusCategoryFromStage(stageNumber)
      : input.order.statusCategory;
  const nextStage = Math.max(input.order.currentStage || 0, stageNumber);
  const nextDeliveredAt =
    stageNumber === 13 && !input.order.deliveredAt ? ev.eventDate : input.order.deliveredAt;
  const nextPostedAt =
    stageNumber >= 7 && !input.order.postedAt ? ev.eventDate : input.order.postedAt;

  await fetchAdminJsonSafe('/api/admin/meus-clientes/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event: ev,
      orderStageSync: {
        orderId: input.order.id,
        currentStage: nextStage,
        statusCategory: nextStatusCategory,
        deliveredAt: nextDeliveredAt,
        postedAt: nextPostedAt,
      },
    }),
  });

  if (isFirebaseAdminReady()) {
    try {
      const evRef = doc(db, 'orderTrackingEvents', eventId);
      const ordRef = doc(db, 'clientOrders', input.order.id);
      const existingEv = await getDoc(evRef).catch(() => null);
      const batch = writeBatch(db);
      batch.set(evRef, {
        ...ev,
        createdAt: existingEv?.exists()
          ? existingEv.data()?.createdAt || serverTimestamp()
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(ordRef, {
        currentStage: nextStage,
        statusCategory: nextStatusCategory,
        deliveredAt: nextDeliveredAt,
        postedAt: nextPostedAt,
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch {
      // local overlay persists state cleanly
    }
  }

  mutateLocalMcOverlay((draft) => {
    draft.events[eventId] = ev;
    draft.deletedEventIds = draft.deletedEventIds.filter((id) => id !== eventId);
    const existingOrd = draft.orders[input.order.id] || input.order;
    draft.orders[input.order.id] = {
      ...existingOrd,
      currentStage: nextStage,
      statusCategory: nextStatusCategory,
      deliveredAt: nextDeliveredAt,
      postedAt: nextPostedAt,
      updatedAtMs: nowMs,
    };
  });

  broadcastMeusClientesSync();
  return ev;
}

export async function deleteTrackingEventAdmin(eventId: string): Promise<void> {
  await fetchAdminJsonSafe(`/api/admin/meus-clientes/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
  });

  if (isFirebaseAdminReady()) {
    try {
      await deleteDoc(doc(db, 'orderTrackingEvents', eventId));
    } catch {
      // ignore optional Firestore delete failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    delete draft.events[eventId];
    if (!draft.deletedEventIds.includes(eventId)) {
      draft.deletedEventIds.push(eventId);
    }
  });
  broadcastMeusClientesSync();
}

export async function saveClientMediaAdmin(
  media: Omit<ClientMediaItem, 'id' | 'createdAtMs'> & { id?: string; createdAtMs?: number }
): Promise<ClientMediaItem> {
  const nowMs = Date.now();
  const id = (media.id || generateOpaquePublicToken('med')).trim();
  const record: ClientMediaItem = {
    id,
    orderId: String(media.orderId || ''),
    orderCode: String(media.orderCode || ''),
    productId: Number(media.productId || 0),
    productName: media.productName.trim().slice(0, 200),
    category: normalizeMediaCategory(media.category),
    mediaType: media.mediaType === 'video' ? 'video' : 'image',
    mediaUrl: media.mediaUrl.trim(),
    thumbnailUrl: String(media.thumbnailUrl || '').trim(),
    storagePath: String(media.storagePath || '').trim(),
    thumbnailStoragePath: String(media.thumbnailStoragePath || '').trim(),
    caption: media.caption.trim().slice(0, 500),
    customerLabel: media.customerLabel.trim().slice(0, 80),
    cityState: media.cityState.trim().slice(0, 120),
    showCityState: media.showCityState,
    rating: Math.min(5, Math.max(0, Math.round(Number(media.rating || 0)))),
    publishedDate: (media.publishedDate.trim() || new Date().toLocaleDateString('pt-BR')).slice(0, 40),
    published: Boolean(media.published),
    createdAtMs: media.createdAtMs || nowMs,
  };

  await fetchAdminJsonSafe('/api/admin/meus-clientes/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media: record }),
  });

  if (isFirebaseAdminReady()) {
    try {
      const refDoc = doc(db, 'clientMedia', id);
      const existing = await getDoc(refDoc).catch(() => null);
      await setDoc(refDoc, {
        ...record,
        createdAt: existing?.exists() ? existing.data()?.createdAt || serverTimestamp() : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore optional Firestore write failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    draft.media[id] = record;
    draft.deletedMediaIds = draft.deletedMediaIds.filter((x) => x !== id);
  });

  broadcastMeusClientesSync();
  return record;
}

export async function deleteClientMediaAdmin(mediaId: string): Promise<void> {
  await fetchAdminJsonSafe(`/api/admin/meus-clientes/media/${encodeURIComponent(mediaId)}`, {
    method: 'DELETE',
  });

  if (isFirebaseAdminReady()) {
    try {
      await deleteDoc(doc(db, 'clientMedia', mediaId));
    } catch {
      // ignore optional Firestore delete failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    delete draft.media[mediaId];
    if (!draft.deletedMediaIds.includes(mediaId)) {
      draft.deletedMediaIds.push(mediaId);
    }
  });
  broadcastMeusClientesSync();
}

export async function saveClientReviewAdmin(
  review: Omit<ClientReviewRecord, 'id' | 'createdAtMs'> & { id?: string; createdAtMs?: number }
): Promise<ClientReviewRecord> {
  const nowMs = Date.now();
  const id = (review.id || generateOpaquePublicToken('rev')).trim();
  const record: ClientReviewRecord = {
    id,
    orderId: String(review.orderId || ''),
    orderCode: String(review.orderCode || ''),
    reviewToken: String(review.reviewToken || ''),
    productId: Number(review.productId || 0),
    productName: review.productName.trim().slice(0, 200),
    authorLabel: review.authorLabel.trim().slice(0, 80),
    showAuthor: review.showAuthor,
    cityState: review.cityState.trim().slice(0, 120),
    showCityState: review.showCityState,
    rating: Math.min(5, Math.max(1, Math.round(Number(review.rating || 5)))),
    comment: review.comment.trim().slice(0, 1200),
    mediaUrl: String(review.mediaUrl || '').trim(),
    mediaType: review.mediaType,
    thumbnailUrl: String(review.thumbnailUrl || '').trim(),
    reviewDate: (review.reviewDate.trim() || new Date().toLocaleDateString('pt-BR')).slice(0, 40),
    verifiedPurchase: review.verifiedPurchase,
    status: review.status,
    published: review.published,
    createdAtMs: review.createdAtMs || nowMs,
  };

  await fetchAdminJsonSafe('/api/admin/meus-clientes/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ review: record }),
  });

  if (isFirebaseAdminReady()) {
    try {
      const refDoc = doc(db, 'clientReviews', id);
      const existing = await getDoc(refDoc).catch(() => null);
      await setDoc(refDoc, {
        ...record,
        createdAt: existing?.exists() ? existing.data()?.createdAt || serverTimestamp() : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore optional Firestore write failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    draft.reviews[id] = record;
    draft.deletedReviewIds = draft.deletedReviewIds.filter((x) => x !== id);
  });

  broadcastMeusClientesSync();
  return record;
}

export async function deleteClientReviewAdmin(reviewId: string): Promise<void> {
  await fetchAdminJsonSafe(`/api/admin/meus-clientes/reviews/${encodeURIComponent(reviewId)}`, {
    method: 'DELETE',
  });

  if (isFirebaseAdminReady()) {
    try {
      await deleteDoc(doc(db, 'clientReviews', reviewId));
    } catch {
      // ignore optional Firestore delete failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    delete draft.reviews[reviewId];
    if (!draft.deletedReviewIds.includes(reviewId)) {
      draft.deletedReviewIds.push(reviewId);
    }
  });
  broadcastMeusClientesSync();
}

export async function saveMeusClientesSettingsAdmin(
  settings: MeusClientesSettings
): Promise<MeusClientesSettings> {
  const clean: MeusClientesSettings = {
    heroTitle: settings.heroTitle.trim().slice(0, 160) || DEFAULT_MEUS_CLIENTES_SETTINGS.heroTitle,
    heroSubtitle: settings.heroSubtitle.trim().slice(0, 320),
    trustMessage:
      settings.trustMessage.trim().slice(0, 240) || DEFAULT_MEUS_CLIENTES_SETTINGS.trustMessage,
    lookupTitle: settings.lookupTitle.trim().slice(0, 160) || DEFAULT_MEUS_CLIENTES_SETTINGS.lookupTitle,
    lookupSubtitle: settings.lookupSubtitle.trim().slice(0, 300),
    galleryTitle:
      settings.galleryTitle.trim().slice(0, 160) || DEFAULT_MEUS_CLIENTES_SETTINGS.galleryTitle,
    gallerySubtitle: settings.gallerySubtitle.trim().slice(0, 300),
    reviewsTitle:
      settings.reviewsTitle.trim().slice(0, 160) || DEFAULT_MEUS_CLIENTES_SETTINGS.reviewsTitle,
    reviewsSubtitle: settings.reviewsSubtitle.trim().slice(0, 300),
    defaultShowCityState: Boolean(settings.defaultShowCityState),
    defaultShowCustomerName: Boolean(settings.defaultShowCustomerName),
    defaultShowOrderCode: Boolean(settings.defaultShowOrderCode),
    enabledCategories:
      settings.enabledCategories.length > 0
        ? settings.enabledCategories
        : DEFAULT_MEUS_CLIENTES_SETTINGS.enabledCategories,
  };

  await fetchAdminJsonSafe('/api/admin/meus-clientes/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings: clean }),
  });

  if (isFirebaseAdminReady()) {
    try {
      await setDoc(doc(db, 'publicSettings', 'meusClientes'), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore optional Firestore write failure
    }
  }

  mutateLocalMcOverlay((draft) => {
    draft.settings = clean;
  });

  broadcastMeusClientesSync();
  return clean;
}

export async function lookupPublicOrderAndEvents(
  rawQuery: string,
  loadedOrders: ClientOrderPublic[],
  loadedEvents: OrderTrackingEvent[]
): Promise<{ order: ClientOrderPublic; events: OrderTrackingEvent[] } | null> {
  const clean = rawQuery.trim();
  if (!clean) return null;

  const localMc = readLocalMcOverlay();
  const localOverlayMatch = Object.values(localMc.orders || {}).find(
    (o) =>
      !localMc.deletedOrderIds.includes(o.id) &&
      (o.trackingActive || o.publicShowcase) &&
      matchesOrderLookup(o, clean)
  );
  if (localOverlayMatch) {
    const localEvs = Object.values(localMc.events || {}).filter(
      (ev) =>
        ev.orderId === localOverlayMatch.id &&
        ev.publicVisible &&
        !localMc.deletedEventIds.includes(ev.id)
    );
    return {
      order: sanitizeOrderForPublicView(
        localOverlayMatch as ClientOrderPublic & Record<string, unknown>,
        localMc.settings || DEFAULT_MEUS_CLIENTES_SETTINGS
      ),
      events: localEvs,
    };
  }

  const localMatch = loadedOrders.find(
    (o) => (o.trackingActive || o.publicShowcase) && matchesOrderLookup(o, clean)
  );
  if (localMatch) {
    const events = loadedEvents.filter((e) => e.orderId === localMatch.id);
    return { order: localMatch, events };
  }

  // Exact-token Firestore getDoc (works even for trackingActive orders not on public showcase)
  const normIdCandidate = normalizeTrackingLookup(clean) || sanitizeTrackingCode(clean);
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(normIdCandidate)) {
    try {
      const snap = await getDoc(doc(db, 'clientOrders', normIdCandidate));
      if (snap.exists()) {
        const ord = mapClientOrderDoc(snap.id, snap.data() as Record<string, unknown>, false);
        if (ord.trackingActive || ord.publicShowcase) {
          const evSnap = await getDocs(
            query(collection(db, 'orderTrackingEvents'), where('publicVisible', '==', true))
          ).catch(() => null);
          const events = evSnap
            ? evSnap.docs
                .map((d) => mapEventDoc(d.id, d.data() as Record<string, unknown>))
                .filter((ev) => ev.orderId === ord.id)
            : [];
          return { order: ord, events };
        }
      }
    } catch {
      // fallback to query / API lookup
    }
  }

  // Firestore trackingCode / orderCode query on showcase and active-tracking orders
  try {
    const queries = [
      query(collection(db, 'clientOrders'), where('publicShowcase', '==', true)),
      query(collection(db, 'clientOrders'), where('trackingActive', '==', true)),
    ];
    for (const qRef of queries) {
      const qSnap = await getDocs(qRef).catch(() => null);
      if (qSnap && !qSnap.empty) {
        for (const docSnap of qSnap.docs) {
          const ord = mapClientOrderDoc(docSnap.id, docSnap.data() as Record<string, unknown>, false);
          if (ord.trackingActive !== false && matchesOrderLookup(ord, clean)) {
            const evSnap = await getDocs(
              query(collection(db, 'orderTrackingEvents'), where('publicVisible', '==', true))
            ).catch(() => null);
            const events = evSnap
              ? evSnap.docs
                  .map((d) => mapEventDoc(d.id, d.data() as Record<string, unknown>))
                  .filter((ev) => ev.orderId === ord.id)
              : [];
            return { order: ord, events };
          }
        }
      }
    }
  } catch {
    // ignore optional Firestore query error
  }

  const apiRes = await fetchJsonSafe<{
    found?: boolean;
    order?: Record<string, unknown>;
    events?: Array<Record<string, unknown>>;
  }>(`/api/meus-clientes/lookup?q=${encodeURIComponent(clean)}`);

  if (apiRes.ok && apiRes.data?.found && apiRes.data.order) {
    return {
      order: mapClientOrderDoc(
        String(apiRes.data.order.id || ''),
        apiRes.data.order,
        false
      ),
      events: (apiRes.data.events || []).map((e) =>
        mapEventDoc(String(e.id || ''), e)
      ),
    };
  }

  // Cross-store fallback: look up Admin Rastreios (localStorage, /api/trackings, Firestore trackings, or seeded)
  try {
    const trkRes = await lookupTrackingByCode(clean);
    if (trkRes.tracking && trkRes.tracking.active) {
      return trackingRecordToPublicOrderAndEvents(
        trkRes.tracking as unknown as Record<string, unknown>,
        localMc.settings || DEFAULT_MEUS_CLIENTES_SETTINGS
      );
    }
  } catch {
    // ignore cross-store lookup error
  }

  const seeded = createSeededMeusClientesState();
  const seededMatch = Object.values(seeded.orders).find(
    (o) => (o.trackingActive || o.publicShowcase) && matchesOrderLookup(o, clean)
  );
  if (seededMatch) {
    const seededEvents = Object.values(seeded.events).filter(
      (ev) => ev.orderId === seededMatch.id && ev.publicVisible
    );
    return {
      order: sanitizeOrderForPublicView(
        seededMatch as ClientOrderPublic & Record<string, unknown>,
        seeded.settings
      ),
      events: seededEvents,
    };
  }

  return null;
}

export interface ReviewInviteContext {
  orderId: string;
  orderCode: string;
  productId: number;
  productName: string;
  productImage: string;
  customerLabel: string;
  cityState: string;
  alreadySubmitted: boolean;
}

export async function resolveReviewTokenInvite(
  reviewToken: string
): Promise<ReviewInviteContext | null> {
  const clean = reviewToken.trim();
  if (!clean || clean.length < 8) return null;

  const apiRes = await fetchJsonSafe<{ found?: boolean; invite?: ReviewInviteContext }>(
    `/api/meus-clientes/review-invite/${encodeURIComponent(clean)}`
  );
  if (apiRes.ok && apiRes.data?.found && apiRes.data.invite) {
    return apiRes.data.invite;
  }

  // Firestore public check if a matching review already exists or order exists
  try {
    const revSnap = await getDoc(doc(db, 'clientReviews', clean)).catch(() => null);
    if (revSnap?.exists()) {
      const d = revSnap.data();
      return {
        orderId: String(d.orderId || ''),
        orderCode: String(d.orderCode || ''),
        productId: Number(d.productId || 0),
        productName: String(d.productName || ''),
        productImage: '',
        customerLabel: String(d.authorLabel || ''),
        cityState: String(d.cityState || ''),
        alreadySubmitted: true,
      };
    }

    const qSnap = await getDocs(
      query(
        collection(db, 'clientOrders'),
        where('publicShowcase', '==', true),
        where('reviewToken', '==', clean)
      )
    );
    if (!qSnap.empty) {
      const docSnap = qSnap.docs[0];
      const d = docSnap.data();
      return {
        orderId: docSnap.id,
        orderCode: String(d.orderCode || ''),
        productId: Number(d.productId || 0),
        productName: String(d.productName || ''),
        productImage: String(d.productImage || ''),
        customerLabel: String(d.customerLabel || 'Cliente Verificado'),
        cityState: String(d.cityState || ''),
        alreadySubmitted: Boolean(d.reviewSubmitted),
      };
    }
  } catch {
    // ignore
  }

  return null;
}

export async function submitCustomerReviewByToken(payload: {
  reviewToken: string;
  invite: ReviewInviteContext;
  authorName: string;
  showAuthor: boolean;
  cityState: string;
  showCityState: boolean;
  rating: number;
  comment: string;
}): Promise<void> {
  const cleanToken = payload.reviewToken.trim();
  const nowMs = Date.now();
  const reviewRecord: ClientReviewRecord = {
    id: cleanToken,
    orderId: payload.invite.orderId,
    orderCode: payload.invite.orderCode,
    reviewToken: cleanToken,
    productId: payload.invite.productId,
    productName: payload.invite.productName,
    authorLabel: payload.showAuthor
      ? toPublicCustomerInitials(payload.authorName, true)
      : 'Cliente Anônimo',
    showAuthor: payload.showAuthor,
    cityState: payload.showCityState ? payload.cityState.trim().slice(0, 120) : '',
    showCityState: payload.showCityState,
    rating: Math.min(5, Math.max(1, Math.round(payload.rating))),
    comment: payload.comment.trim().slice(0, 1200),
    mediaUrl: '',
    mediaType: 'none',
    thumbnailUrl: '',
    reviewDate: new Date().toLocaleDateString('pt-BR'),
    verifiedPurchase: true,
    status: 'pending',
    published: false,
    createdAtMs: nowMs,
  };

  const apiRes = await fetchJsonSafe<{ ok?: boolean; error?: string }>(
    '/api/meus-clientes/reviews/submit',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reviewRecord),
    }
  );

  let firestoreOk = false;
  let fsError = '';
  try {
    await setDoc(doc(db, 'clientReviews', cleanToken), {
      ...reviewRecord,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    firestoreOk = true;
  } catch (err) {
    fsError = err instanceof Error ? err.message : String(err);
  }

  if (!apiRes.ok && !firestoreOk) {
    throw new Error(
      apiRes.data?.error || fsError || 'Não foi possível enviar sua avaliação no momento.'
    );
  }
  broadcastMeusClientesSync();
}
