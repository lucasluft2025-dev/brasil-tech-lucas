import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  COUPONS,
  DEFAULT_BANNERS,
  DEFAULT_CATEGORIES,
  MarketplaceOrder,
  MarketplaceProduct,
  OrderItem,
  PRODUCTS,
  ProductExtendedMeta,
  StoreBanner,
  StoreCategory,
  extractCheckoutUrlAndCleanSpecs,
  mergeCheckoutUrlIntoSpecs,
} from '../data/marketplaceCatalog';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isBootstrappedAdminUser,
  isValidAdminSessionToken,
} from '../lib/firebase';
import {
  buildTrackingWriteBundle,
  compactTrackingKey,
  defaultRouteProgressFromStep,
  formatCpfValue,
  formatPhoneValue,
  isFirestorePermissionDeniedError,
  isValidTrackingCode,
  maskCpfPublic,
  normalizeTrackingLookup,
  sanitizeTrackingCode,
  trackingCodesMatch,
} from '../lib/trackingPayload';
import {
  ClientOrderPublic,
  OrderTrackingEvent,
  clientOrderToPersistedTracking,
  matchesOrderLookup,
  sanitizeOrderForPublicView,
} from '../lib/meusClientes';
import { extractTimestampMs } from '../lib/priceParsing';
import {
  mutateLocalAdminOverlay,
  readLocalAdminOverlay,
  readLocalMcOverlay,
} from '../lib/localAdminStore';
import { BUILTIN_SEEDED_TRACKINGS } from '../lib/seededTrackings';

function logAndFormatFirestoreAdminError(
  err: unknown,
  operationType: OperationType,
  path: string
): string {
  try {
    handleFirestoreError(err, operationType, path);
  } catch {
    // handleFirestoreError logged context
  }
  return err instanceof Error ? err.message : 'Erro de gravação opcional no Firebase.';
}

export interface PersistedCoupon {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  label: string;
  active: boolean;
}

export interface PersistedOrder extends MarketplaceOrder {
  docId: string;
  userId: string;
  customerEmail: string;
  paymentStatus: 'pending' | 'paid' | 'refunded';
  couponCode: string;
  items: OrderItem[];
  createdAtLabel: string;
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface PersistedReview {
  docId: string;
  id: number;
  productId: number;
  product: string;
  author: string;
  city: string;
  rating: number;
  date: string;
  comment: string;
  userId: string;
  status: ReviewStatus;
}

export interface PersistedQuestion {
  docId: string;
  productId: number;
  productName: string;
  userId: string;
  authorName: string;
  question: string;
  answer: string;
  date: string;
  answered: boolean;
}

export type CostMap = Record<number, number>;

export interface StoreSettings {
  storeName: string;
  cnpj: string;
  address: string;
  phone: string;
  whatsappDigits: string;
  email: string;
  expressShippingPrice: number;
  standardShippingPrice: number;
  pixDiscountPercent: number;
}

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  storeName: 'Brasil Tech',
  cnpj: '62.250.039/0001-14',
  address: 'Atendimento 100% Online · Envio para todo o Brasil',
  phone: '(41) 99662-6482',
  whatsappDigits: '5541996626482',
  email: 'brasiltech@gmail.com',
  expressShippingPrice: 30,
  standardShippingPrice: 15,
  pixDiscountPercent: 0,
};

export interface PersistedUser {
  uid: string;
  name: string;
  email: string;
  photoUrl?: string;
  cep?: string;
  phone?: string;
}

export interface PersistedNewsletter {
  docId: string;
  userId: string;
  email: string;
}

export interface PersistedAdmin {
  uid: string;
  email: string;
}

export interface PersistedTracking {
  code: string;
  orderCode: string;
  customerLabel: string;
  maskedCpf?: string;
  customerCpf?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCep?: string;
  productSummary: string;
  cityState: string;
  originCityState: string;
  destinationCityState: string;
  currentLocation: string;
  routeProgress: number;
  invoiceNumber: string;
  orderTotal: number;
  weightKg: number;
  shippingLabel: string;
  estimatedDelivery?: string;
  statusStep: number;
  statusNote: string;
  active: boolean;
  createdAtLabel: string;
  updatedAtLabel: string;
  legacyRulesSynced?: boolean;
  syncMode?: 'server+firestore' | 'server' | 'firestore' | 'local-only';
}

// --- Authoritative Server Store Cache & Real-Time SSE + BroadcastChannel Hub ---

interface ServerStoreDataShape {
  productsById: Record<string, Record<string, unknown>>;
  deletedProductIds: number[];
  costs?: Record<string, number>;
  storeSettings: Record<string, unknown> | null;
  couponsByCode: Record<string, PersistedCoupon>;
  deletedCouponCodes: string[];
  reviewOverrides: Record<string, { status: ReviewStatus; deleted?: boolean }>;
  reviewsById: Record<string, Record<string, unknown>>;
  questionOverrides: Record<string, { answer?: string; answered?: boolean; date?: string; deleted?: boolean }>;
  questionsById: Record<string, Record<string, unknown>>;
  orderOverrides: Record<string, { statusStep?: number; trackingCode?: string; paymentStatus?: 'pending' | 'paid' | 'refunded'; deleted?: boolean }>;
  ordersByCode?: Record<string, Record<string, unknown>>;
  adminsByUid?: Record<string, { uid: string; email: string }>;
  updatedAt?: string;
}

const EMPTY_SERVER_DATA: ServerStoreDataShape = {
  productsById: {},
  deletedProductIds: [],
  costs: {},
  storeSettings: null,
  couponsByCode: {},
  deletedCouponCodes: [],
  reviewOverrides: {},
  reviewsById: {},
  questionOverrides: {},
  questionsById: {},
  orderOverrides: {},
  ordersByCode: {},
};

const STORE_SYNC_EVENT = 'bt-store-sync-event';
const STORE_BROADCAST_CHANNEL = 'bt-store-sync';

let publicStoreCache: ServerStoreDataShape | null = null;
let publicStorePromise: Promise<ServerStoreDataShape> | null = null;
let adminStoreCache: ServerStoreDataShape | null = null;
let adminStorePromise: Promise<ServerStoreDataShape> | null = null;
let sseStarted = false;
let broadcastChannelRef: BroadcastChannel | null = null;
const optimisticProductsById = new Map<
  number,
  { product: MarketplaceProduct; updatedAtMs: number }
>();
const deletedProductIdsOptimistic = new Set<number>();
const optimisticCostsById = new Map<number, number>();

function notifyLocalStoreTopic(topic: string, code?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(STORE_SYNC_EVENT, { detail: { topic, code } }));
  if (topic === 'storefront-content') {
    window.dispatchEvent(new CustomEvent('bt-storefront-updated'));
  }
  if (topic === 'trackings') {
    window.dispatchEvent(new CustomEvent('bt-tracking-updated', { detail: { code } }));
  }
}

function invalidateServerCaches(): void {
  publicStoreCache = null;
  publicStorePromise = null;
  adminStoreCache = null;
  adminStorePromise = null;
}

function broadcastStoreTopic(topic: string, code?: string): void {
  invalidateServerCaches();
  if (broadcastChannelRef) {
    try {
      broadcastChannelRef.postMessage({ topic, code });
    } catch {
      // ignore broadcast errors
    }
  }
  notifyLocalStoreTopic(topic, code);
}

function ensureStoreSyncHub(): void {
  if (typeof window === 'undefined' || sseStarted) return;
  sseStarted = true;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannelRef = new BroadcastChannel(STORE_BROADCAST_CHANNEL);
      broadcastChannelRef.onmessage = (ev) => {
        const msg = ev.data as { topic?: string; code?: string } | null;
        if (msg?.topic) {
          invalidateServerCaches();
          notifyLocalStoreTopic(msg.topic, msg.code);
        }
      };
    } catch {
      broadcastChannelRef = null;
    }
  }

  if (typeof EventSource !== 'undefined') {
    try {
      const es = new EventSource('/api/store-events');
      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as { topic?: string; code?: string };
          if (parsed?.topic) {
            invalidateServerCaches();
            notifyLocalStoreTopic(parsed.topic, parsed.code);
          }
        } catch {
          // ignore malformed event
        }
      };
    } catch {
      // ignore EventSource init error
    }
  }
}

export async function readJsonApiResponse<T>(
  res: Response
): Promise<{ isJson: boolean; data: T | null }> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    return { isJson: false, data: null };
  }
  try {
    const data = (await res.json()) as T;
    return { isJson: true, data };
  } catch {
    return { isJson: false, data: null };
  }
}

export async function probeBackendApiAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  try {
    const res = await fetch('/api/store-data', { cache: 'no-store' });
    const parsed = await readJsonApiResponse<ServerStoreDataShape>(res);
    return res.ok && parsed.isJson;
  } catch {
    return false;
  }
}

async function fetchPublicServerStoreData(force = false): Promise<ServerStoreDataShape> {
  if (!force && publicStoreCache) return publicStoreCache;
  if (!force && publicStorePromise) return publicStorePromise;

  publicStorePromise = (async () => {
    try {
      const res = await fetch('/api/store-data', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<ServerStoreDataShape>(res);
      if (!res.ok || !parsed.isJson || !parsed.data) {
        return publicStoreCache || EMPTY_SERVER_DATA;
      }
      publicStoreCache = { ...EMPTY_SERVER_DATA, ...parsed.data };
      return publicStoreCache;
    } catch {
      return publicStoreCache || EMPTY_SERVER_DATA;
    } finally {
      publicStorePromise = null;
    }
  })();

  return publicStorePromise;
}

async function fetchAdminServerStoreData(force = false): Promise<ServerStoreDataShape> {
  if (!force && adminStoreCache) return adminStoreCache;
  if (!force && adminStorePromise) return adminStorePromise;

  adminStorePromise = (async () => {
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers['X-Admin-Session'] && !headers.Authorization) {
        return fetchPublicServerStoreData(force);
      }
      const res = await fetchAdminWithAuthRetry('/api/admin/store-data', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<ServerStoreDataShape>(res);
      if (!res.ok || !parsed.isJson || !parsed.data) {
        return fetchPublicServerStoreData(force);
      }
      adminStoreCache = { ...EMPTY_SERVER_DATA, ...parsed.data };
      publicStoreCache = adminStoreCache;
      return adminStoreCache;
    } catch {
      return adminStoreCache || fetchPublicServerStoreData(force);
    } finally {
      adminStorePromise = null;
    }
  })();

  return adminStorePromise;
}

function mapRawToMarketplaceProduct(data: Record<string, unknown>): MarketplaceProduct {
  const numId = Number(data.id);
  const catalogMatch = PRODUCTS.find((cp) => cp.id === numId);
  const rawSpecs = Array.isArray(data.specs)
    ? (data.specs as Array<{ label: string; value: string }>)
    : [];
  const { checkoutUrl, meta, cleanSpecs } = extractCheckoutUrlAndCleanSpecs(
    rawSpecs,
    typeof data.checkoutUrl === 'string' && data.checkoutUrl
      ? data.checkoutUrl
      : catalogMatch?.checkoutUrl
  );
  return {
    id: numId,
    name: String(data.name || ''),
    cat: String(data.cat || 'Acessórios'),
    emoji: String(data.emoji || '📦'),
    price: Number(data.price || 0),
    old: Number(data.old || 0),
    rating: String(data.rating || '5,0'),
    reviews: Number(data.reviews || 0),
    featured: Boolean(data.featured),
    desc: String(data.desc || ''),
    image: String(data.image || ''),
    images: Array.isArray(data.images) ? data.images.map(String) : [String(data.image || '')],
    stock: Number(data.stock ?? 0),
    sold: Number(data.sold ?? 0),
    warranty: String(data.warranty || '6 meses com a Brasil Tech'),
    condition: String(data.condition || 'Seminovo revisado'),
    checkoutUrl,
    brand: typeof data.brand === 'string' ? data.brand : meta.brand,
    division:
      data.division === 'mobile' || data.division === 'gamer' ? data.division : meta.division,
    subCategory: typeof data.subCategory === 'string' ? data.subCategory : meta.subCategory,
    storage: typeof data.storage === 'string' ? data.storage : meta.storage,
    color: typeof data.color === 'string' ? data.color : meta.color,
    batteryHealth:
      typeof data.batteryHealth === 'string' ? data.batteryHealth : meta.batteryHealth,
    accessoriesIncluded:
      typeof data.accessoriesIncluded === 'string'
        ? data.accessoriesIncluded
        : meta.accessoriesIncluded,
    gamesCount:
      typeof data.gamesCount === 'number' ? data.gamesCount : meta.gamesCount,
    isNewArrival:
      typeof data.isNewArrival === 'boolean' ? data.isNewArrival : meta.isNewArrival,
    installmentsMax:
      typeof data.installmentsMax === 'number' ? data.installmentsMax : meta.installmentsMax,
    nfeIncluded:
      typeof data.nfeIncluded === 'boolean' ? data.nfeIncluded : meta.nfeIncluded,
    specs: cleanSpecs,
  };
}

export function checkIsUserAdmin(user: User | null): Promise<boolean> {
  if (!user) return Promise.resolve(false);
  if (isBootstrappedAdminUser(user.email, user.emailVerified)) {
    return Promise.resolve(true);
  }
  return getDoc(doc(db, 'admins', user.uid))
    .then((snap) => snap.exists())
    .catch(() => false);
}

export async function syncUserProfile(user: User, cep?: string): Promise<{ cep?: string }> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        name: (user.displayName || user.email?.split('@')[0] || 'Cliente').slice(0, 120),
        email: (user.email || '').slice(0, 160),
        photoUrl: (user.photoURL || '').slice(0, 500),
        cep: (cep || '').slice(0, 20),
        phone: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { cep };
    }
    const existing = snap.data();
    await updateDoc(ref, {
      name: (user.displayName || existing.name || 'Cliente').slice(0, 120),
      photoUrl: (user.photoURL || existing.photoUrl || '').slice(0, 500),
      ...(cep !== undefined ? { cep: cep.slice(0, 20) } : {}),
      updatedAt: serverTimestamp(),
    });
    return { cep: existing.cep || cep };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserSavedCep(uid: string, cep: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      cep: cep.slice(0, 20),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Subscriptions (Layer Defaults -> Firestore -> Authoritative Server Overrides) ---

export function subscribeProducts(
  onData: (items: MarketplaceProduct[]) => void
): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreMap = new Map<number, { product: MarketplaceProduct; updatedAtMs: number }>();
  let serverData: ServerStoreDataShape = publicStoreCache || EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const byId = new Map<number, MarketplaceProduct>();
    const tsById = new Map<number, number>();

    PRODUCTS.forEach((p) => {
      byId.set(p.id, p);
      tsById.set(p.id, 0);
    });

    firestoreMap.forEach((entry, id) => {
      if (entry.product.id > 0 && entry.product.price > 0) {
        byId.set(id, entry.product);
        tsById.set(id, entry.updatedAtMs);
      }
    });

    Object.values(serverData.productsById || {}).forEach((raw) => {
      const mapped = mapRawToMarketplaceProduct(raw);
      if (mapped.id <= 0 || mapped.price <= 0) return;
      const srvTs = extractTimestampMs(raw.updatedAtMs) || extractTimestampMs(raw.updatedAt);
      const hasFirestore = firestoreMap.has(mapped.id);
      const fsTs = tsById.get(mapped.id) ?? 0;
      // Only overwrite Firestore with server data if Firestore has no record or server is newer/tie-break when both lack timestamps
      if (!hasFirestore || srvTs > fsTs || (srvTs === 0 && fsTs === 0)) {
        byId.set(mapped.id, mapped);
        tsById.set(mapped.id, Math.max(fsTs, srvTs));
      }
    });

    const localOverlay = readLocalAdminOverlay();
    Object.values(localOverlay.productsById).forEach((raw) => {
      const mapped = mapRawToMarketplaceProduct(raw);
      if (mapped.id <= 0 || mapped.price <= 0) return;
      const localTs = extractTimestampMs(raw.updatedAtMs) || extractTimestampMs(raw.updatedAt);
      const curTs = tsById.get(mapped.id) ?? 0;
      if (localTs >= curTs) {
        byId.set(mapped.id, mapped);
        tsById.set(mapped.id, localTs);
      }
    });

    const nowMs = Date.now();
    optimisticProductsById.forEach((opt, id) => {
      const curTs = tsById.get(id) ?? 0;
      if (opt.updatedAtMs >= curTs || nowMs - opt.updatedAtMs < 15000) {
        byId.set(id, opt.product);
      }
    });

    const deletedSet = new Set([
      ...(serverData.deletedProductIds || []).map(Number),
      ...(localOverlay.deletedProductIds || []).map(Number),
    ]);
    deletedProductIdsOptimistic.forEach((id) => deletedSet.add(id));
    deletedSet.forEach((id) => byId.delete(id));
    const sorted = Array.from(byId.values()).sort((a, b) => a.id - b.id);
    onData(sorted);
  };

  const refreshServer = async (force = false) => {
    serverData = await fetchPublicServerStoreData(force);
    emitMerged();
  };

  refreshServer();

  const q = query(collection(db, 'products'), where('price', '>', 0));
  const unsubFirestore = onSnapshot(
    q,
    (snap) => {
      const nextMap = new Map<number, { product: MarketplaceProduct; updatedAtMs: number }>();
      snap.docs.forEach((d) => {
        const raw = d.data() as Record<string, unknown>;
        const mapped = mapRawToMarketplaceProduct(raw);
        if (mapped.id > 0 && mapped.price > 0) {
          const updatedAtMs =
            extractTimestampMs(raw.updatedAt) || extractTimestampMs(raw.updatedAtMs);
          nextMap.set(mapped.id, { product: mapped, updatedAtMs });
        }
      });
      firestoreMap = nextMap;
      emitMerged();
    },
    () => {
      // Fall back silently to defaults + server data if Firestore read is unavailable
      emitMerged();
    }
  );

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'products') {
      emitMerged();
      refreshServer(true);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
    }
  };
}

export function subscribeProductCostsAdmin(onData: (costs: CostMap) => void): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreCosts: CostMap = {};
  let serverCosts: CostMap = {};

  const emitMerged = () => {
    if (disposed) return;
    const localOverlay = readLocalAdminOverlay();
    const localCosts: CostMap = {};
    Object.entries(localOverlay.costsById).forEach(([k, v]) => {
      localCosts[Number(k)] = Number(v || 0);
    });
    const optimisticObj: CostMap = {};
    optimisticCostsById.forEach((v, k) => {
      optimisticObj[k] = v;
    });
    onData({ ...firestoreCosts, ...serverCosts, ...localCosts, ...optimisticObj });
  };

  const refreshServer = async (force = false) => {
    const data = await fetchAdminServerStoreData(force);
    const next: CostMap = {};
    Object.entries(data.costs || {}).forEach(([k, v]) => {
      next[Number(k)] = Number(v || 0);
    });
    serverCosts = next;
    emitMerged();
  };

  refreshServer();

  let unsubFirestore: () => void = () => undefined;
  if (isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified)) {
    unsubFirestore = onSnapshot(
      collection(db, 'productCosts'),
      (snap) => {
        const next: CostMap = {};
        snap.docs.forEach((d) => {
          const data = d.data();
          next[Number(data.productId)] = Number(data.costPrice || 0);
        });
        firestoreCosts = next;
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );
  }

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'products') {
      emitMerged();
      refreshServer(true);
    }
  };
  const handleSessionReady = () => {
    refreshServer(true);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
    window.addEventListener('bt-admin-session-ready', handleSessionReady);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
      window.removeEventListener('bt-admin-session-ready', handleSessionReady);
    }
  };
}

export function subscribeCoupons(
  isAdmin: boolean,
  onData: (coupons: PersistedCoupon[]) => void
): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreCoupons: PersistedCoupon[] = [];
  let serverData: ServerStoreDataShape = publicStoreCache || EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const byCode = new Map<string, PersistedCoupon>();
    Object.entries(COUPONS).forEach(([code, c]) => {
      byCode.set(code.toUpperCase(), {
        code: code.toUpperCase(),
        type: c.type,
        value: c.value,
        label: c.label,
        active: true,
      });
    });
    firestoreCoupons.forEach((c) => byCode.set(c.code.toUpperCase(), c));
    Object.values(serverData.couponsByCode || {}).forEach((c) => {
      if (c && c.code) {
        byCode.set(c.code.toUpperCase(), {
          code: c.code.toUpperCase(),
          type: c.type === 'fixed' ? 'fixed' : 'percent',
          value: Number(c.value || 0),
          label: String(c.label || ''),
          active: Boolean(c.active),
        });
      }
    });
    (serverData.deletedCouponCodes || []).forEach((code) => {
      byCode.delete(String(code).toUpperCase());
    });
    const localOverlay = readLocalAdminOverlay();
    Object.values(localOverlay.couponsByCode).forEach((c) => {
      if (c && c.code) {
        byCode.set(c.code.toUpperCase(), {
          code: c.code.toUpperCase(),
          type: c.type === 'fixed' ? 'fixed' : 'percent',
          value: Number(c.value || 0),
          label: String(c.label || ''),
          active: Boolean(c.active),
        });
      }
    });
    (localOverlay.deletedCouponCodes || []).forEach((code) => {
      byCode.delete(String(code).toUpperCase());
    });
    const list = Array.from(byCode.values()).filter((c) => isAdmin || c.active);
    onData(list);
  };

  const refreshServer = async (force = false) => {
    serverData = await fetchPublicServerStoreData(force);
    emitMerged();
  };

  refreshServer();

  const canReadAllFirestore =
    isAdmin && isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified);
  const source = canReadAllFirestore
    ? collection(db, 'coupons')
    : query(collection(db, 'coupons'), where('active', '==', true));

  const unsubFirestore = onSnapshot(
    source,
    (snap) => {
      firestoreCoupons = snap.docs.map((d) => {
        const data = d.data();
        return {
          code: String(data.code || d.id).toUpperCase(),
          type: data.type === 'fixed' ? 'fixed' : 'percent',
          value: Number(data.value || 0),
          label: String(data.label || ''),
          active: Boolean(data.active),
        };
      });
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'coupons') {
      refreshServer(true);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
    }
  };
}

function mapReviewSnapshotDocs(
  docs: Array<{ id: string; data: () => Record<string, unknown> }>
): PersistedReview[] {
  return docs
    .map((d) => {
      const data = d.data();
      const rawStatus = data.status;
      const status: ReviewStatus =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      return {
        docId: d.id,
        id: Number(data.id || 1),
        productId: Number(data.productId || 1),
        product: String(data.product || ''),
        author: String(data.author || ''),
        city: String(data.city || ''),
        rating: Number(data.rating || 5),
        date: String(data.date || 'Agora'),
        comment: String(data.comment || ''),
        userId: String(data.userId || ''),
        status,
      };
    })
    .sort((a, b) => b.id - a.id);
}

export function subscribeReviews(
  isAdminView: boolean,
  onData: (reviews: PersistedReview[]) => void
): () => void {
  ensureStoreSyncHub();
  let activeUnsub: () => void = () => undefined;
  let disposed = false;
  let firestoreList: PersistedReview[] = [];
  let serverData: ServerStoreDataShape = publicStoreCache || EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const byId = new Map<string, PersistedReview>();
    firestoreList.forEach((r) => byId.set(r.docId, r));
    Object.values(serverData.reviewsById || {}).forEach((raw) => {
      const docId = String(raw.docId || '');
      if (!docId) return;
      const rawStatus = raw.status;
      const status: ReviewStatus =
        rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
      byId.set(docId, {
        docId,
        id: Number(raw.id || 1),
        productId: Number(raw.productId || 1),
        product: String(raw.product || ''),
        author: String(raw.author || ''),
        city: String(raw.city || ''),
        rating: Number(raw.rating || 5),
        date: String(raw.date || 'Agora'),
        comment: String(raw.comment || ''),
        userId: String(raw.userId || ''),
        status,
      });
    });

    const localOverlay = readLocalAdminOverlay();
    const overrides = {
      ...(serverData.reviewOverrides || {}),
      ...localOverlay.reviewOverrides,
    };
    const list: PersistedReview[] = [];
    byId.forEach((rev, docId) => {
      const ov = overrides[docId];
      if (ov?.deleted) return;
      const finalRev = ov ? { ...rev, status: ov.status } : rev;
      if (isAdminView || finalRev.status === 'approved') {
        list.push(finalRev);
      }
    });
    list.sort((a, b) => b.id - a.id);
    onData(list);
  };

  const refreshServer = async (force = false) => {
    serverData = await fetchPublicServerStoreData(force);
    emitMerged();
  };
  refreshServer();

  const canReadAllFirestore =
    isAdminView && isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified);
  const primarySource = canReadAllFirestore
    ? collection(db, 'reviews')
    : query(collection(db, 'reviews'), where('status', '==', 'approved'));

  activeUnsub = onSnapshot(
    primarySource,
    (snap) => {
      firestoreList = mapReviewSnapshotDocs(snap.docs);
      emitMerged();
    },
    () => {
      if (disposed) return;
      const fallbackQuery = query(collection(db, 'reviews'), where('rating', '>=', 1));
      activeUnsub = onSnapshot(
        fallbackQuery,
        (snap) => {
          firestoreList = mapReviewSnapshotDocs(snap.docs);
          emitMerged();
        },
        () => {
          emitMerged();
        }
      );
    }
  );

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'reviews') {
      refreshServer(true);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
  }

  return () => {
    disposed = true;
    activeUnsub();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
    }
  };
}

export function subscribeUserReviews(
  userId: string,
  onData: (reviews: PersistedReview[]) => void
): () => void {
  const q = query(collection(db, 'reviews'), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      onData(mapReviewSnapshotDocs(snap.docs));
    },
    () => {
      onData([]);
    }
  );
}

export function subscribeQuestions(onData: (questions: PersistedQuestion[]) => void): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreList: PersistedQuestion[] = [];
  let serverData: ServerStoreDataShape = publicStoreCache || EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const byId = new Map<string, PersistedQuestion>();
    firestoreList.forEach((q) => byId.set(q.docId, q));
    Object.values(serverData.questionsById || {}).forEach((raw) => {
      const docId = String(raw.docId || '');
      if (!docId) return;
      byId.set(docId, {
        docId,
        productId: Number(raw.productId || 1),
        productName: String(raw.productName || ''),
        userId: String(raw.userId || ''),
        authorName: String(raw.authorName || 'Cliente'),
        question: String(raw.question || ''),
        answer: String(raw.answer || ''),
        date: String(raw.date || ''),
        answered: Boolean(raw.answered),
      });
    });

    const localOverlay = readLocalAdminOverlay();
    const overrides = {
      ...(serverData.questionOverrides || {}),
      ...localOverlay.questionOverrides,
    };
    const list: PersistedQuestion[] = [];
    byId.forEach((q, docId) => {
      const ov = overrides[docId];
      if (ov?.deleted) return;
      list.push(
        ov
          ? {
              ...q,
              answer: ov.answer ?? q.answer,
              answered: ov.answered ?? q.answered,
              date: ov.date ?? q.date,
            }
          : q
      );
    });
    onData(list);
  };

  const refreshServer = async (force = false) => {
    serverData = await fetchPublicServerStoreData(force);
    emitMerged();
  };
  refreshServer();

  const q = query(collection(db, 'questions'), where('productId', '>=', 1));
  const unsubFirestore = onSnapshot(
    q,
    (snap) => {
      firestoreList = snap.docs.map((d) => {
        const data = d.data();
        return {
          docId: d.id,
          productId: Number(data.productId || 1),
          productName: String(data.productName || ''),
          userId: String(data.userId || ''),
          authorName: String(data.authorName || 'Cliente'),
          question: String(data.question || ''),
          answer: String(data.answer || ''),
          date: String(data.date || ''),
          answered: Boolean(data.answered),
        };
      });
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'questions') {
      refreshServer(true);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
    }
  };
}

function mapRawOrder(docId: string, data: Record<string, unknown>): PersistedOrder {
  const shippingMethod: 'express' | 'standard' =
    data.shippingMethod === 'express' ? 'express' : 'standard';
  const paymentMethod: 'pix' | 'card' | 'boleto' =
    data.paymentMethod === 'card' || data.paymentMethod === 'boleto'
      ? data.paymentMethod
      : 'pix';
  const paymentStatus: 'pending' | 'paid' | 'refunded' =
    data.paymentStatus === 'paid' || data.paymentStatus === 'refunded'
      ? data.paymentStatus
      : 'pending';
  return {
    docId,
    code: String(data.code || docId),
    userId: String(data.userId || ''),
    customerEmail: String(data.customerEmail || ''),
    createdAt: String(data.createdAtLabel || data.createdAt || ''),
    createdAtLabel: String(data.createdAtLabel || data.createdAt || ''),
    customerName: String(data.customerName || ''),
    customerCpf: String(data.customerCpf || ''),
    customerPhone: String(data.customerPhone || ''),
    cep: String(data.cep || ''),
    address: String(data.address || ''),
    cityState: String(data.cityState || ''),
    shippingMethod,
    shippingLabel: String(data.shippingLabel || ''),
    shippingCost: Number(data.shippingCost || 0),
    paymentMethod,
    paymentStatus,
    couponCode: String(data.couponCode || ''),
    subtotal: Number(data.subtotal || 0),
    discount: Number(data.discount || 0),
    total: Number(data.total || 0),
    statusStep: Number(data.statusStep ?? 0),
    trackingCode: String(data.trackingCode || ''),
    items: Array.isArray(data.items) ? (data.items as OrderItem[]) : [],
  };
}

export function subscribeOrders(
  userId: string,
  isAdmin: boolean,
  onData: (orders: PersistedOrder[]) => void
): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreList: PersistedOrder[] = [];
  let serverData: ServerStoreDataShape = EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const byCode = new Map<string, PersistedOrder>();
    firestoreList.forEach((o) => byCode.set(o.code, o));
    if (isAdmin && serverData.ordersByCode) {
      Object.entries(serverData.ordersByCode).forEach(([code, raw]) => {
        byCode.set(code, mapRawOrder(code, raw));
      });
    }
    const localOverlay = readLocalAdminOverlay();
    const overrides = {
      ...(serverData.orderOverrides || {}),
      ...localOverlay.orderOverrides,
    };
    const list: PersistedOrder[] = [];
    byCode.forEach((ord, code) => {
      const ov = overrides[code];
      if (ov?.deleted) return;
      list.push(
        ov
          ? {
              ...ord,
              statusStep: typeof ov.statusStep === 'number' ? ov.statusStep : ord.statusStep,
              trackingCode: typeof ov.trackingCode === 'string' ? ov.trackingCode : ord.trackingCode,
              paymentStatus: ov.paymentStatus || ord.paymentStatus,
            }
          : ord
      );
    });
    list.sort((a, b) => b.code.localeCompare(a.code));
    onData(list);
  };

  const refreshServer = async (force = false) => {
    serverData = isAdmin
      ? await fetchAdminServerStoreData(force)
      : await fetchPublicServerStoreData(force);
    emitMerged();
  };
  refreshServer();

  let unsubFirestore: () => void = () => undefined;
  const canReadAllFirestore =
    isAdmin && isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified);
  if (canReadAllFirestore || userId) {
    const source = canReadAllFirestore
      ? collection(db, 'orders')
      : query(collection(db, 'orders'), where('userId', '==', userId));
    unsubFirestore = onSnapshot(
      source,
      (snap) => {
        firestoreList = snap.docs.map((d) => mapRawOrder(d.id, d.data() as Record<string, unknown>));
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );
  }

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'orders') {
      refreshServer(true);
    }
  };
  const handleSessionReady = () => {
    refreshServer(true);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
    window.addEventListener('bt-admin-session-ready', handleSessionReady);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
      window.removeEventListener('bt-admin-session-ready', handleSessionReady);
    }
  };
}

// --- Seed & Admin CRUD (Authoritative Server Save + Live Push + Silent Firestore Mirror) ---

export async function seedInitialCatalogIfEmpty(): Promise<number> {
  if (!isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified)) {
    return 0;
  }
  try {
    const existingSnap = await getDocs(query(collection(db, 'products'), where('price', '>', 0)));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const missing = PRODUCTS.filter((p) => !existingIds.has(String(p.id)));
    if (missing.length === 0) return 0;

    const batch = writeBatch(db);
    missing.forEach((p) => {
      const pRef = doc(db, 'products', String(p.id));
      batch.set(pRef, {
        id: p.id,
        name: p.name.slice(0, 200),
        cat: p.cat.slice(0, 60),
        emoji: p.emoji.slice(0, 16),
        price: p.price,
        old: p.old,
        rating: p.rating,
        reviews: p.reviews,
        featured: p.featured,
        desc: p.desc.slice(0, 2000),
        image: p.image.slice(0, 500),
        images: (p.images && p.images.length ? p.images : [p.image]).slice(0, 10),
        stock: p.stock,
        sold: p.sold,
        warranty: p.warranty.slice(0, 120),
        condition: p.condition.slice(0, 120),
        specs: mergeCheckoutUrlIntoSpecs(p.specs, p.checkoutUrl, {
          brand: p.brand,
          division: p.division,
          subCategory: p.subCategory,
          storage: p.storage,
          color: p.color,
          batteryHealth: p.batteryHealth,
          accessoriesIncluded: p.accessoriesIncluded,
          gamesCount: p.gamesCount,
          isNewArrival: p.isNewArrival,
          installmentsMax: p.installmentsMax,
          nfeIncluded: p.nfeIncluded,
        }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const costRef = doc(db, 'productCosts', String(p.id));
      batch.set(costRef, {
        productId: p.id,
        costPrice: Math.round(p.price * 0.62),
        updatedAt: serverTimestamp(),
      });
    });

    for (const [code, coupon] of Object.entries(COUPONS)) {
      const cRef = doc(db, 'coupons', code);
      batch.set(
        cRef,
        {
          code,
          type: coupon.type,
          value: coupon.value,
          label: coupon.label,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: false }
      );
    }

    await batch.commit();
    return missing.length;
  } catch {
    return 0;
  }
}

export async function saveProductAdmin(
  product: MarketplaceProduct,
  costPrice: number,
  isNew: boolean
): Promise<void> {
  const normalizedImages =
    product.images && product.images.length > 0
      ? product.images.filter(Boolean).slice(0, 10)
      : [product.image || '/src/assets/ref/products/ps5-digital.jpg'];

  const productMeta: ProductExtendedMeta = {
    brand: product.brand,
    division: product.division,
    subCategory: product.subCategory,
    storage: product.storage,
    color: product.color,
    batteryHealth: product.batteryHealth,
    accessoriesIncluded: product.accessoriesIncluded,
    gamesCount: product.gamesCount,
    isNewArrival: product.isNewArrival,
    installmentsMax: product.installmentsMax,
    nfeIncluded: product.nfeIncluded,
  };

  const rawMergedSpecs = mergeCheckoutUrlIntoSpecs(
    product.specs,
    product.checkoutUrl,
    productMeta
  );
  // Keep metadata specs intact while guaranteeing firestore.rules limit (specs.size() <= 15)
  const metaSpecs = rawMergedSpecs.filter((s) => s.label.startsWith('_'));
  const regularSpecs = rawMergedSpecs
    .filter((s) => !s.label.startsWith('_'))
    .slice(0, Math.max(0, 15 - metaSpecs.length));
  const mergedSpecs = [...regularSpecs, ...metaSpecs].slice(0, 15);

  const boundedImages = (
    normalizedImages.length > 0
      ? normalizedImages
      : ['/src/assets/ref/products/ps5-digital.jpg']
  )
    .map((u) => String(u).trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, 10);
  if (boundedImages.length === 0) {
    boundedImages.push('/src/assets/ref/products/ps5-digital.jpg');
  }

  const safePrice = Math.min(
    1000000,
    Math.max(0.01, Math.round(Number(product.price || 0) * 100) / 100)
  );
  const safeOld = Math.min(
    1000000,
    Math.max(0, Math.round(Number(product.old || 0) * 100) / 100)
  );
  const safeCost = Math.min(1000000, Math.max(0, Math.round(Number(costPrice || 0) * 100) / 100));

  const cleanProduct: MarketplaceProduct = {
    ...product,
    name: product.name.trim().slice(0, 200),
    cat: product.cat.trim().slice(0, 60) || 'Acessórios',
    emoji: (product.emoji || '📦').slice(0, 16) || '📦',
    price: safePrice,
    old: safeOld,
    rating: (product.rating || '5,0').slice(0, 16) || '5,0',
    reviews: Math.min(10000000, Math.max(0, Number(product.reviews || 0))),
    featured: Boolean(product.featured),
    desc: product.desc.trim().slice(0, 2000),
    image: (product.image || boundedImages[0]).trim().slice(0, 500) || boundedImages[0],
    images: boundedImages,
    stock: Math.min(1000000, Math.max(0, Math.round(Number(product.stock || 0)))),
    sold: Math.min(10000000, Math.max(0, Math.round(Number(product.sold || 0)))),
    warranty: (product.warranty || '6 meses com a Brasil Tech').slice(0, 120),
    condition: (product.condition || 'Seminovo revisado').slice(0, 120),
    specs: mergedSpecs,
  };

  let apiStatus = 0;
  let apiIsJson = false;
  let apiError = '';
  try {
    const res = await fetchAdminWithAuthRetry('/api/admin/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: cleanProduct,
        costPrice: safeCost,
      }),
      cache: 'no-store',
    });
    apiStatus = res.status;
    const parsed = await readJsonApiResponse<{ ok?: boolean; error?: string }>(res);
    apiIsJson = parsed.isJson;
    if (!res.ok && parsed.data?.error) {
      apiError = parsed.data.error;
    }
  } catch {
    // fallback persists locally
  }

  let firestoreOk = false;
  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    const prodPath = `products/${product.id}`;
    const ref = doc(db, 'products', String(product.id));
    try {
      const existingSnap = !isNew ? await getDoc(ref) : null;
      const mutableFields = {
        name: cleanProduct.name,
        cat: cleanProduct.cat,
        emoji: cleanProduct.emoji,
        price: cleanProduct.price,
        old: cleanProduct.old,
        rating: cleanProduct.rating,
        reviews: cleanProduct.reviews,
        featured: cleanProduct.featured,
        desc: cleanProduct.desc,
        image: cleanProduct.image,
        images: cleanProduct.images,
        stock: cleanProduct.stock,
        sold: cleanProduct.sold,
        warranty: cleanProduct.warranty,
        condition: cleanProduct.condition,
        specs: mergedSpecs,
        updatedAt: serverTimestamp(),
      };
      const fullPayload = {
        id: cleanProduct.id,
        ...mutableFields,
        createdAt: serverTimestamp(),
      };
      if (isNew || !existingSnap?.exists() || !existingSnap.data()?.createdAt) {
        if (existingSnap?.exists()) {
          await deleteDoc(ref).catch(() => undefined);
        }
        await setDoc(ref, fullPayload);
      } else {
        try {
          await updateDoc(ref, mutableFields);
        } catch {
          // Existing doc may have extra/legacy fields blocked by strict update rules; recreate cleanly
          await deleteDoc(ref).catch(() => undefined);
          await setDoc(ref, fullPayload);
        }
      }
      firestoreOk = true;

      // Update cost separately so a cost rule issue never reverts a saved price
      await setDoc(doc(db, 'productCosts', String(product.id)), {
        productId: product.id,
        costPrice: safeCost,
        updatedAt: serverTimestamp(),
      }).catch((costErr) => {
        logAndFormatFirestoreAdminError(costErr, OperationType.WRITE, `productCosts/${product.id}`);
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.WRITE, prodPath);
    }
  }

  if (apiIsJson && apiStatus === 400 && !firestoreOk) {
    throw new Error(apiError || 'Dados do produto inválidos.');
  }

  const nowMs = Date.now();
  const productRecordForLocal = {
    ...cleanProduct,
    updatedAtMs: nowMs,
  } as unknown as Record<string, unknown>;

  mutateLocalAdminOverlay((draft) => {
    draft.productsById[String(cleanProduct.id)] = productRecordForLocal;
    draft.deletedProductIds = draft.deletedProductIds.filter((id) => id !== cleanProduct.id);
    draft.costsById[String(cleanProduct.id)] = safeCost;
  });

  const mappedOptimistic = mapRawToMarketplaceProduct(productRecordForLocal);
  deletedProductIdsOptimistic.delete(cleanProduct.id);
  optimisticProductsById.set(cleanProduct.id, {
    product: mappedOptimistic,
    updatedAtMs: nowMs,
  });
  optimisticCostsById.set(cleanProduct.id, safeCost);
  broadcastStoreTopic('products', String(cleanProduct.id));
}

export async function adjustProductStockAdmin(
  productId: number,
  nextStock: number,
  productSnapshot?: MarketplaceProduct
): Promise<void> {
  const safeStock = Math.max(0, Math.round(nextStock));
  let apiOk = false;
  let apiIsJson = false;
  let apiError = '';
  try {
    const res = await fetchAdminWithAuthRetry(
      `/api/admin/products/${encodeURIComponent(String(productId))}/stock`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock: safeStock, product: productSnapshot }),
        cache: 'no-store',
      }
    );
    const parsed = await readJsonApiResponse<{ ok?: boolean; error?: string }>(res);
    apiIsJson = parsed.isJson;
    if (res.ok && parsed.isJson) {
      apiOk = true;
    } else if (parsed.data?.error) {
      apiError = parsed.data.error;
    }
  } catch {
    apiOk = false;
  }

  let firestoreOk = false;
  let firestoreError = '';
  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    const prodPath = `products/${productId}`;
    const prodRef = doc(db, 'products', String(productId));
    try {
      const existingSnap = await getDoc(prodRef);
      if (existingSnap.exists() && existingSnap.data()?.createdAt) {
        await updateDoc(prodRef, {
          stock: safeStock,
          updatedAt: serverTimestamp(),
        });
      } else if (productSnapshot) {
        const normalizedImages =
          productSnapshot.images && productSnapshot.images.length > 0
            ? productSnapshot.images.filter(Boolean).slice(0, 10)
            : [productSnapshot.image || '/src/assets/ref/products/ps5-digital.jpg'];
        await setDoc(prodRef, {
          id: productId,
          name: productSnapshot.name.trim().slice(0, 200),
          cat: productSnapshot.cat.trim().slice(0, 60),
          emoji: (productSnapshot.emoji || '📦').slice(0, 16),
          price: Math.max(0.01, Number(productSnapshot.price || 1)),
          old: Math.max(0, Number(productSnapshot.old || 0)),
          rating: (productSnapshot.rating || '5,0').slice(0, 16),
          reviews: Math.max(0, Number(productSnapshot.reviews || 0)),
          featured: Boolean(productSnapshot.featured),
          desc: (productSnapshot.desc || '').trim().slice(0, 2000),
          image: (productSnapshot.image || normalizedImages[0]).slice(0, 500),
          images: normalizedImages,
          stock: safeStock,
          sold: Math.max(0, Math.round(Number(productSnapshot.sold || 0))),
          warranty: (productSnapshot.warranty || '6 meses com a Brasil Tech').slice(0, 120),
          condition: (productSnapshot.condition || 'Seminovo revisado').slice(0, 120),
          specs: mergeCheckoutUrlIntoSpecs(productSnapshot.specs || [], productSnapshot.checkoutUrl),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(prodRef, {
          stock: safeStock,
          updatedAt: serverTimestamp(),
        });
      }
      firestoreOk = true;
    } catch (err) {
      firestoreError = logAndFormatFirestoreAdminError(err, OperationType.UPDATE, prodPath);
    }
  }

  void apiOk;
  void apiIsJson;
  void apiError;
  void firestoreOk;
  void firestoreError;

  const existingOpt = optimisticProductsById.get(productId);
  const nowMs = Date.now();
  if (existingOpt) {
    optimisticProductsById.set(productId, {
      product: { ...existingOpt.product, stock: safeStock },
      updatedAtMs: nowMs,
    });
  } else if (productSnapshot) {
    optimisticProductsById.set(productId, {
      product: { ...productSnapshot, stock: safeStock },
      updatedAtMs: nowMs,
    });
  }

  mutateLocalAdminOverlay((draft) => {
    const base =
      draft.productsById[String(productId)] ||
      (productSnapshot as unknown as Record<string, unknown> | undefined) ||
      { id: productId };
    draft.productsById[String(productId)] = {
      ...base,
      id: productId,
      stock: safeStock,
      updatedAtMs: nowMs,
    };
    draft.deletedProductIds = draft.deletedProductIds.filter((id) => id !== productId);
  });

  broadcastStoreTopic('products', String(productId));
}

export async function deleteProductAdmin(productId: number): Promise<void> {
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/products/${encodeURIComponent(String(productId))}`,
      {
        method: 'DELETE',
        cache: 'no-store',
      }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'products', String(productId)));
      await deleteDoc(doc(db, 'productCosts', String(productId))).catch(() => undefined);
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `products/${productId}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    delete draft.productsById[String(productId)];
    delete draft.costsById[String(productId)];
    if (!draft.deletedProductIds.includes(productId)) {
      draft.deletedProductIds.push(productId);
    }
  });

  optimisticProductsById.delete(productId);
  deletedProductIdsOptimistic.add(productId);
  broadcastStoreTopic('products', String(productId));
}

// --- Orders ---

export async function createOrderFirestore(
  user: User,
  order: MarketplaceOrder,
  items: OrderItem[],
  couponCode: string
): Promise<void> {
  const orderRecord = {
    code: order.code,
    userId: user.uid,
    customerEmail: (user.email || 'cliente@brasiltech.com').slice(0, 160),
    customerName: order.customerName.slice(0, 120),
    customerCpf: order.customerCpf.slice(0, 30),
    customerPhone: order.customerPhone.slice(0, 30),
    cep: order.cep.slice(0, 20),
    address: order.address.slice(0, 300),
    cityState: order.cityState.slice(0, 120),
    shippingMethod: order.shippingMethod,
    shippingLabel: order.shippingLabel.slice(0, 120),
    shippingCost: Number(order.shippingCost),
    paymentMethod: order.paymentMethod,
    paymentStatus: 'pending' as const,
    couponCode: couponCode.slice(0, 40),
    subtotal: Number(order.subtotal),
    discount: Number(order.discount),
    total: Number(order.total),
    statusStep: 1,
    trackingCode: order.trackingCode.slice(0, 60),
    items: items.slice(0, 50),
    createdAtLabel: order.createdAt.slice(0, 60),
  };

  fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(orderRecord),
  }).catch(() => undefined);

  const path = `orders/${order.code}`;
  try {
    await setDoc(doc(db, 'orders', order.code), {
      ...orderRecord,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function recordGuestOrderOnServer(
  order: MarketplaceOrder,
  items: OrderItem[],
  couponCode: string
): void {
  fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: order.code,
      userId: '',
      customerEmail: 'visitante@brasiltech.com.br',
      customerName: order.customerName.slice(0, 120),
      customerCpf: order.customerCpf.slice(0, 30),
      customerPhone: order.customerPhone.slice(0, 30),
      cep: order.cep.slice(0, 20),
      address: order.address.slice(0, 300),
      cityState: order.cityState.slice(0, 120),
      shippingMethod: order.shippingMethod,
      shippingLabel: order.shippingLabel.slice(0, 120),
      shippingCost: Number(order.shippingCost),
      paymentMethod: order.paymentMethod,
      paymentStatus: 'pending',
      couponCode: couponCode.slice(0, 40),
      subtotal: Number(order.subtotal),
      discount: Number(order.discount),
      total: Number(order.total),
      statusStep: 1,
      trackingCode: order.trackingCode.slice(0, 60),
      items: items.slice(0, 50),
      createdAtLabel: order.createdAt.slice(0, 60),
    }),
  }).catch(() => undefined);
}

export async function updateOrderAdmin(
  orderCode: string,
  updates: {
    statusStep: number;
    trackingCode: string;
    paymentStatus: 'pending' | 'paid' | 'refunded';
  }
): Promise<void> {
  const cleanTracking = updates.trackingCode.trim().slice(0, 60);
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/orders/${encodeURIComponent(orderCode)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          statusStep: updates.statusStep,
          trackingCode: cleanTracking,
          paymentStatus: updates.paymentStatus,
        }),
        cache: 'no-store',
      }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await updateDoc(doc(db, 'orders', orderCode), {
        statusStep: updates.statusStep,
        trackingCode: cleanTracking,
        paymentStatus: updates.paymentStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.UPDATE, `orders/${orderCode}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.orderOverrides[orderCode] = {
      statusStep: updates.statusStep,
      trackingCode: cleanTracking,
      paymentStatus: updates.paymentStatus,
      deleted: false,
    };
  });
  if (
    isValidTrackingCodeFormat(sanitizeTrackingCodeForAdmin(cleanTracking)) &&
    cleanTracking.toUpperCase() !== 'AGUARDANDO POSTAGEM' &&
    cleanTracking.toUpperCase() !== 'AGUARDANDO ENVIO'
  ) {
    clearDeletedTrackingMarker(cleanTracking);
    broadcastStoreTopic('orders', orderCode);
    broadcastStoreTopic('trackings', cleanTracking);
  } else {
    broadcastStoreTopic('orders', orderCode);
  }
}

// --- Coupons ---

export async function saveCouponAdmin(coupon: PersistedCoupon, isNew: boolean): Promise<void> {
  const code = coupon.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  if (!code) {
    throw new Error('Código de cupom inválido.');
  }
  const cleanLabel = coupon.label.trim().slice(0, 80);
  const cleanVal = Number(coupon.value);

  try {
    await fetchAdminWithAuthRetry('/api/admin/coupons', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        type: coupon.type,
        value: cleanVal,
        label: cleanLabel,
        active: coupon.active,
      }),
      cache: 'no-store',
    });
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      const ref = doc(db, 'coupons', code);
      const existingSnap = !isNew ? await getDoc(ref) : null;
      const mutable = {
        type: coupon.type,
        value: cleanVal,
        label: cleanLabel,
        active: coupon.active,
        updatedAt: serverTimestamp(),
      };
      if (isNew || !existingSnap?.exists() || !existingSnap.data()?.createdAt) {
        await setDoc(ref, { code, ...mutable, createdAt: serverTimestamp() });
      } else {
        await updateDoc(ref, mutable);
      }
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.WRITE, `coupons/${code}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.couponsByCode[code] = {
      code,
      type: coupon.type,
      value: cleanVal,
      label: cleanLabel,
      active: coupon.active,
    };
    draft.deletedCouponCodes = draft.deletedCouponCodes.filter((c) => c !== code);
  });
  broadcastStoreTopic('coupons', code);
}

export async function deleteCouponAdmin(code: string): Promise<void> {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) return;
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/coupons/${encodeURIComponent(cleanCode)}`,
      {
        method: 'DELETE',
        cache: 'no-store',
      }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'coupons', cleanCode));
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `coupons/${cleanCode}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    delete draft.couponsByCode[cleanCode];
    if (!draft.deletedCouponCodes.includes(cleanCode)) {
      draft.deletedCouponCodes.push(cleanCode);
    }
  });
  broadcastStoreTopic('coupons', cleanCode);
}

// --- Reviews & Q&A ---

export async function createReviewFirestore(
  user: User,
  payload: {
    productId: number;
    productName: string;
    author: string;
    rating: number;
    comment: string;
  }
): Promise<void> {
  const id = Date.now();
  const docId = `rev_${id}_${user.uid.slice(0, 6)}`;
  const reviewDoc = {
    docId,
    id,
    productId: payload.productId,
    product: payload.productName.slice(0, 160),
    author: payload.author.trim().slice(0, 80),
    city: 'Cliente Verificado',
    rating: Math.min(5, Math.max(1, Math.round(payload.rating))),
    date: new Date().toLocaleDateString('pt-BR'),
    comment: payload.comment.trim().slice(0, 1000),
    userId: user.uid,
    status: 'pending' as const,
  };

  fetch('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reviewDoc),
  }).catch(() => undefined);

  const path = `reviews/${docId}`;
  try {
    await setDoc(doc(db, 'reviews', docId), {
      ...reviewDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createQuestionFirestore(
  user: User,
  productId: number,
  productName: string,
  question: string
): Promise<void> {
  const docId = `q_${Date.now()}_${user.uid.slice(0, 6)}`;
  const questionDoc = {
    docId,
    productId,
    productName: productName.slice(0, 160),
    userId: user.uid,
    authorName: (user.displayName || user.email?.split('@')[0] || 'Cliente').slice(0, 80),
    question: question.trim().slice(0, 600),
    answer: '',
    date: new Date().toLocaleDateString('pt-BR'),
    answered: false,
  };

  fetch('/api/questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(questionDoc),
  }).catch(() => undefined);

  const path = `questions/${docId}`;
  try {
    await setDoc(doc(db, 'questions', docId), {
      ...questionDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function answerQuestionAdmin(docId: string, answer: string): Promise<void> {
  const cleanAnswer = answer.trim().slice(0, 1200);
  const dateLabel = `${new Date().toLocaleDateString('pt-BR')} • Brasil Tech Oficial`;
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/questions/${encodeURIComponent(docId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: cleanAnswer, date: dateLabel }),
        cache: 'no-store',
      }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await updateDoc(doc(db, 'questions', docId), {
        answer: cleanAnswer,
        answered: true,
        date: dateLabel,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.UPDATE, `questions/${docId}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.questionOverrides[docId] = {
      answer: cleanAnswer,
      answered: true,
      date: dateLabel,
      deleted: false,
    };
  });
  broadcastStoreTopic('questions', docId);
}

export async function deleteQuestionAdmin(docId: string): Promise<void> {
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/questions/${encodeURIComponent(docId)}`,
      { method: 'DELETE', cache: 'no-store' }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'questions', docId));
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `questions/${docId}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.questionOverrides[docId] = { deleted: true };
  });
  broadcastStoreTopic('questions', docId);
}

export async function moderateReviewAdmin(
  docId: string,
  status: ReviewStatus
): Promise<void> {
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/reviews/${encodeURIComponent(docId)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
        cache: 'no-store',
      }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await updateDoc(doc(db, 'reviews', docId), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.UPDATE, `reviews/${docId}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.reviewOverrides[docId] = { status, deleted: false };
  });
  broadcastStoreTopic('reviews', docId);
}

export async function deleteReviewAdmin(docId: string): Promise<void> {
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/reviews/${encodeURIComponent(docId)}`,
      { method: 'DELETE', cache: 'no-store' }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'reviews', docId));
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `reviews/${docId}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.reviewOverrides[docId] = { status: 'rejected', deleted: true };
  });
  broadcastStoreTopic('reviews', docId);
}

export async function deleteOrderAdmin(orderCode: string): Promise<void> {
  try {
    await fetchAdminWithAuthRetry(
      `/api/admin/orders/${encodeURIComponent(orderCode)}`,
      { method: 'DELETE', cache: 'no-store' }
    );
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'orders', orderCode));
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `orders/${orderCode}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.orderOverrides[orderCode] = { deleted: true };
  });
  broadcastStoreTopic('orders', orderCode);
}

export async function deductOrderStockAdmin(
  items: OrderItem[],
  currentProducts: MarketplaceProduct[]
): Promise<number> {
  let apiUpdated = 0;
  try {
    const res = await fetchAdminWithAuthRetry('/api/admin/products/deduct-stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        productsSnapshot: currentProducts,
      }),
      cache: 'no-store',
    });
    const parsed = await readJsonApiResponse<{ updated?: number; error?: string }>(res);
    if (res.ok && parsed.isJson) {
      apiUpdated = Number(parsed.data?.updated || 0);
    }
  } catch {
    // fallback updates locally
  }

  let firestoreUpdated = 0;
  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      const batch = writeBatch(db);
      items.forEach((item) => {
        const prod = currentProducts.find((p) => p.id === item.id);
        if (!prod) return;
        batch.update(doc(db, 'products', String(prod.id)), {
          stock: Math.max(0, prod.stock - item.qty),
          sold: prod.sold + item.qty,
          updatedAt: serverTimestamp(),
        });
        firestoreUpdated += 1;
      });
      if (firestoreUpdated > 0) {
        await batch.commit();
      }
    } catch (err) {
      firestoreUpdated = 0;
      logAndFormatFirestoreAdminError(err, OperationType.UPDATE, 'products');
    }
  }

  let localUpdated = 0;
  const nowMs = Date.now();
  mutateLocalAdminOverlay((draft) => {
    items.forEach((item) => {
      const prod = currentProducts.find((p) => p.id === item.id);
      if (!prod) return;
      const nextStock = Math.max(0, prod.stock - item.qty);
      const nextSold = prod.sold + item.qty;
      const nextProd = { ...prod, stock: nextStock, sold: nextSold };
      optimisticProductsById.set(prod.id, { product: nextProd, updatedAtMs: nowMs });
      draft.productsById[String(prod.id)] = {
        ...(nextProd as unknown as Record<string, unknown>),
        updatedAtMs: nowMs,
      };
      localUpdated += 1;
    });
  });

  broadcastStoreTopic('products');
  return Math.max(apiUpdated, firestoreUpdated, localUpdated);
}

export async function subscribeNewsletterFirestore(user: User, email: string): Promise<void> {
  const docId = user.uid;
  const path = `newsletter/${docId}`;
  try {
    await setDoc(doc(db, 'newsletter', docId), {
      userId: user.uid,
      email: email.trim().slice(0, 160),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// --- Store Settings & Admin Team / Customers ---

export function subscribeStoreSettings(onData: (settings: StoreSettings) => void): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreSettings: Partial<StoreSettings> | null = null;
  let serverData: ServerStoreDataShape = publicStoreCache || EMPTY_SERVER_DATA;

  const emitMerged = () => {
    if (disposed) return;
    const localOverlay = readLocalAdminOverlay();
    const localSettings = (localOverlay.storeSettings || null) as
      | (Partial<StoreSettings> & { updatedAtMs?: number })
      | null;
    const srv = (serverData.storeSettings || null) as Partial<StoreSettings> | null;
    const serverUpdatedMs = serverData.updatedAt ? Date.parse(serverData.updatedAt) || 0 : 0;
    const localIsNewer =
      Boolean(localSettings) && (!srv || Number(localSettings?.updatedAtMs || 0) >= serverUpdatedMs);
    const primary = localIsNewer ? localSettings : srv || localSettings || firestoreSettings;

    const rawName = String(
      primary?.storeName || firestoreSettings?.storeName || DEFAULT_STORE_SETTINGS.storeName
    ).trim();
    const normalizedStoreName =
      rawName.toLowerCase() === 'brasiltech' ? 'Brasil Tech' : rawName;
    const rawAddress = String(
      primary?.address ?? firestoreSettings?.address ?? DEFAULT_STORE_SETTINGS.address
    ).trim();
    const safeAddress =
      /curitiba|get[úu]lio|loja\s*2|loja\s*3/i.test(rawAddress) || !rawAddress
        ? DEFAULT_STORE_SETTINGS.address
        : rawAddress;
    onData({
      storeName: normalizedStoreName || DEFAULT_STORE_SETTINGS.storeName,
      cnpj: String(primary?.cnpj ?? firestoreSettings?.cnpj ?? DEFAULT_STORE_SETTINGS.cnpj),
      address: safeAddress,
      phone: String(primary?.phone ?? firestoreSettings?.phone ?? DEFAULT_STORE_SETTINGS.phone),
      whatsappDigits: String(
        primary?.whatsappDigits ??
          firestoreSettings?.whatsappDigits ??
          DEFAULT_STORE_SETTINGS.whatsappDigits
      ),
      email: String(primary?.email ?? firestoreSettings?.email ?? DEFAULT_STORE_SETTINGS.email),
      expressShippingPrice: Number(
        primary?.expressShippingPrice ??
          firestoreSettings?.expressShippingPrice ??
          DEFAULT_STORE_SETTINGS.expressShippingPrice
      ),
      standardShippingPrice: Number(
        primary?.standardShippingPrice ??
          firestoreSettings?.standardShippingPrice ??
          DEFAULT_STORE_SETTINGS.standardShippingPrice
      ),
      pixDiscountPercent: Math.min(
        90,
        Math.max(
          0,
          Number(
            primary?.pixDiscountPercent ??
              firestoreSettings?.pixDiscountPercent ??
              DEFAULT_STORE_SETTINGS.pixDiscountPercent
          )
        )
      ),
    });
  };

  const refreshServer = async (force = false) => {
    serverData = await fetchPublicServerStoreData(force);
    emitMerged();
  };
  refreshServer();

  const ref = doc(db, 'storeSettings', 'public');
  const unsubFirestore = onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        firestoreSettings = snap.data() as Partial<StoreSettings>;
      }
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'store-settings') {
      emitMerged();
      refreshServer(true);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
    }
  };
}

export async function saveStoreSettingsAdmin(settings: StoreSettings): Promise<void> {
  const payload: StoreSettings = {
    storeName: settings.storeName.trim().slice(0, 100) || DEFAULT_STORE_SETTINGS.storeName,
    cnpj: settings.cnpj.trim().slice(0, 40) || DEFAULT_STORE_SETTINGS.cnpj,
    address: settings.address.trim().slice(0, 200) || DEFAULT_STORE_SETTINGS.address,
    phone: settings.phone.trim().slice(0, 30) || DEFAULT_STORE_SETTINGS.phone,
    whatsappDigits: settings.whatsappDigits.replace(/\D/g, '').slice(0, 20),
    email: settings.email.trim().slice(0, 160) || DEFAULT_STORE_SETTINGS.email,
    expressShippingPrice: Math.max(0, Number(settings.expressShippingPrice || 0)),
    standardShippingPrice: Math.max(0, Number(settings.standardShippingPrice || 0)),
    pixDiscountPercent: Math.min(90, Math.max(0, Number(settings.pixDiscountPercent || 0))),
  };

  try {
    await fetchAdminWithAuthRetry('/api/admin/store-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    const settingsRef = doc(db, 'storeSettings', 'public');
    try {
      const existingSnap = await getDoc(settingsRef).catch(() => null);
      const existingData = existingSnap?.exists()
        ? (existingSnap.data() as Record<string, unknown>)
        : {};
      await setDoc(settingsRef, {
        ...payload,
        ...(typeof existingData.metaPixelId === 'string'
          ? { metaPixelId: existingData.metaPixelId.slice(0, 40) }
          : {}),
        ...(typeof existingData.installmentsMax === 'number'
          ? {
              installmentsMax: Math.min(
                24,
                Math.max(1, Math.round(existingData.installmentsMax))
              ),
            }
          : {}),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.WRITE, 'storeSettings/public');
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.storeSettings = {
      ...payload,
      updatedAtMs: Date.now(),
    };
  });
  broadcastStoreTopic('store-settings');
}

export function subscribeUsersAdmin(onData: (users: PersistedUser[]) => void): () => void {
  return onSnapshot(
    collection(db, 'users'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            name: String(data.name || 'Cliente'),
            email: String(data.email || ''),
            photoUrl: data.photoUrl ? String(data.photoUrl) : undefined,
            cep: data.cep ? String(data.cep) : undefined,
            phone: data.phone ? String(data.phone) : undefined,
          };
        })
      );
    },
    () => {
      onData([]);
    }
  );
}

export function subscribeNewsletterAdmin(
  onData: (items: PersistedNewsletter[]) => void
): () => void {
  return onSnapshot(
    collection(db, 'newsletter'),
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            userId: String(data.userId || ''),
            email: String(data.email || ''),
          };
        })
      );
    },
    () => {
      onData([]);
    }
  );
}

export function subscribeAdminsAdmin(onData: (admins: PersistedAdmin[]) => void): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let firestoreAdmins: PersistedAdmin[] = [];
  let serverAdmins: PersistedAdmin[] = [];

  const emitMerged = () => {
    if (disposed) return;
    const localOverlay = readLocalAdminOverlay();
    const deletedSet = new Set((localOverlay.deletedAdminUids || []).map(String));
    const byUid = new Map<string, PersistedAdmin>();
    firestoreAdmins.forEach((a) => byUid.set(a.uid, a));
    serverAdmins.forEach((a) => byUid.set(a.uid, a));
    Object.values(localOverlay.adminsByUid || {}).forEach((a) => {
      if (a && a.uid) {
        byUid.set(a.uid, { uid: a.uid, email: a.email });
      }
    });
    deletedSet.forEach((uid) => byUid.delete(uid));
    onData(Array.from(byUid.values()));
  };

  const loadFromServer = async () => {
    try {
      const res = await fetchAdminWithAuthRetry('/api/admin/admins', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<{ admins?: PersistedAdmin[] }>(res);
      if (res.ok && parsed.isJson && Array.isArray(parsed.data?.admins)) {
        serverAdmins = parsed.data.admins;
      }
    } catch {
      // keep local/firestore
    }
    emitMerged();
  };

  loadFromServer();

  let unsubFirestore: () => void = () => undefined;
  if (isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified)) {
    unsubFirestore = onSnapshot(
      collection(db, 'admins'),
      (snap) => {
        firestoreAdmins = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            email: String(data.email || ''),
          };
        });
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );
  }

  const handleSync = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'admins') {
      emitMerged();
      loadFromServer();
    }
  };
  const handleSessionReady = () => {
    loadFromServer();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STORE_SYNC_EVENT, handleSync);
    window.addEventListener('bt-admin-session-ready', handleSessionReady);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STORE_SYNC_EVENT, handleSync);
      window.removeEventListener('bt-admin-session-ready', handleSessionReady);
    }
  };
}

export async function addAdminUser(uid: string, email: string): Promise<void> {
  const cleanUid = uid.trim().slice(0, 128);
  const cleanEmail = email.trim().slice(0, 160);
  if (!cleanUid || !cleanEmail) {
    throw new Error('Informe UID e e-mail do administrador.');
  }

  try {
    await fetchAdminWithAuthRetry('/api/admin/admins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: cleanUid, email: cleanEmail }),
      cache: 'no-store',
    });
  } catch {
    // fallback persists locally
  }

  if (isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified)) {
    try {
      await setDoc(doc(db, 'admins', cleanUid), {
        uid: cleanUid,
        email: cleanEmail,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.CREATE, `admins/${cleanUid}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    draft.adminsByUid[cleanUid] = { uid: cleanUid, email: cleanEmail };
    draft.deletedAdminUids = draft.deletedAdminUids.filter((u) => u !== cleanUid);
  });
  broadcastStoreTopic('admins', cleanUid);
}

export async function removeAdminUser(uid: string): Promise<void> {
  const cleanUid = uid.trim().slice(0, 128);
  if (!cleanUid) return;

  try {
    await fetchAdminWithAuthRetry(`/api/admin/admins/${encodeURIComponent(cleanUid)}`, {
      method: 'DELETE',
      cache: 'no-store',
    });
  } catch {
    // fallback persists locally
  }

  if (isBootstrappedAdminUser(auth.currentUser?.email, auth.currentUser?.emailVerified)) {
    try {
      await deleteDoc(doc(db, 'admins', cleanUid));
    } catch (err) {
      logAndFormatFirestoreAdminError(err, OperationType.DELETE, `admins/${cleanUid}`);
    }
  }

  mutateLocalAdminOverlay((draft) => {
    delete draft.adminsByUid[cleanUid];
    if (!draft.deletedAdminUids.includes(cleanUid)) {
      draft.deletedAdminUids.push(cleanUid);
    }
  });
  broadcastStoreTopic('admins', cleanUid);
}

// --- Exact-Match Public Shipment Tracking & Real-Time Route ---

const LOCAL_TRACKINGS_STORAGE_KEY = 'bt_local_trackings_v1';
const LOCAL_DELETED_TRACKINGS_KEY = 'bt_local_deleted_trackings_v1';
const TRACKING_UPDATED_EVENT = 'bt-tracking-updated';

export function formatCpfMask(raw: string): string {
  return formatCpfValue(raw);
}

export function maskCpfForPublic(raw: string): string {
  return maskCpfPublic(raw);
}

export function formatPhoneMask(raw: string): string {
  return formatPhoneValue(raw);
}

export function normalizeWhatsAppDigits(rawPhone: string): string {
  const d = rawPhone.replace(/\D/g, '');
  if (!d) return '';
  return d.startsWith('55') && d.length >= 12 ? d : `55${d}`;
}

export const TRACKING_STAGE_LABELS = [
  'Pedido criado',
  'Pedido em andamento',
  'Pedido em logística',
  'Saiu para entrega',
  'Entregue',
] as const;

export const TRACKING_STAGE_DESCRIPTIONS = [
  'Pedido registrado e confirmado no sistema da loja.',
  'Produto em conferência técnica, emissão de NF-e e embalagem lacrada.',
  'Objeto coletado e em encaminhamento na rede logística.',
  'Objeto na rota final de entrega para o endereço do destinatário.',
  'Entrega concluída ao destinatário com comprovante assinado.',
] as const;

export function defaultProgressFromStep(step: number): number {
  return defaultRouteProgressFromStep(step);
}

export function buildTrackingWhatsAppMessage(
  tracking: PersistedTracking,
  storeName = 'Brasil Tech'
): string {
  const stepText = TRACKING_STAGE_LABELS[tracking.statusStep] || 'Pedido em logística';
  const origin = tracking.originCityState || 'São Paulo - SP';
  const dest = tracking.destinationCityState || tracking.cityState || 'Destino';
  const current = tracking.currentLocation || origin;
  const link =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}#/rastreio/${encodeURIComponent(tracking.code)}`
      : `#/rastreio/${encodeURIComponent(tracking.code)}`;

  return [
    `📦 *Atualização do seu Rastreio ${storeName}*`,
    `Olá, *${tracking.customerLabel || 'Cliente'}*!`,
    ``,
    `🔎 *Código de Rastreio:* ${tracking.code}`,
    tracking.orderCode ? `🧾 *Pedido:* ${tracking.orderCode}` : '',
    `📱 *Produto:* ${tracking.productSummary}`,
    `📍 *Trajeto:* ${origin} ➔ ${dest}`,
    `🚚 *Localização Atual:* ${current} (${Math.round(tracking.routeProgress)}%)`,
    `⚡ *Etapa:* ${stepText}`,
    tracking.statusNote ? `💬 *Obs.:* ${tracking.statusNote}` : '',
    ``,
    `🗺️ *Acompanhe o caminhão e todas as etapas ao vivo:*`,
    link,
  ]
    .filter(Boolean)
    .join('\n');
}

const ADMIN_SESSION_STORAGE_KEY = 'bt_admin_session_v2';

export function readStoredAdminSessionToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const fromSession = window.sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (isValidAdminSessionToken(fromSession)) return fromSession;
  } catch {
    // ignore sessionStorage error
  }
  try {
    const fromLocal = window.localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (isValidAdminSessionToken(fromLocal)) return fromLocal;
  } catch {
    // ignore localStorage error
  }
  return null;
}

export function persistAdminSessionToken(token: string): void {
  if (typeof window === 'undefined' || !isValidAdminSessionToken(token)) return;
  try {
    window.sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, token);
  } catch {
    // ignore
  }
  try {
    window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, token);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('bt-admin-session-ready'));
}

export function clearAdminSessionToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function exchangeFirebaseAdminSession(
  forceRefresh = false
): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    const idToken = await auth.currentUser.getIdToken(forceRefresh);
    if (!idToken) return null;
    const res = await fetch('/api/admin/auth/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({}),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { sessionToken?: string };
    if (data.sessionToken && isValidAdminSessionToken(data.sessionToken)) {
      persistAdminSessionToken(data.sessionToken);
      return data.sessionToken;
    }
  } catch {
    // ignore exchange failure
  }
  return null;
}

export async function getAdminAuthHeaders(forceRefreshToken = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const sessionToken = readStoredAdminSessionToken();
  if (sessionToken) {
    headers['X-Admin-Session'] = sessionToken;
  }
  if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken(forceRefreshToken);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    } catch {
      // ignore token errors
    }
  }
  return headers;
}

export async function fetchAdminWithAuthRetry(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const initialHeaders = await getAdminAuthHeaders(false);
  const mergedInit: RequestInit = {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      ...initialHeaders,
    },
  };
  let res = await fetch(url, mergedInit);
  if (res.status === 401 && auth.currentUser) {
    await exchangeFirebaseAdminSession(true);
    const refreshedHeaders = await getAdminAuthHeaders(true);
    res = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        ...refreshedHeaders,
      },
    });
  }
  return res;
}

function readLocalTrackings(): Record<string, PersistedTracking> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_TRACKINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PersistedTracking>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readDeletedTrackingCodes(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(LOCAL_DELETED_TRACKINGS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.map((x) => String(x).toUpperCase())) : new Set();
  } catch {
    return new Set();
  }
}

function writeLocalTracking(item: PersistedTracking): void {
  if (typeof window === 'undefined') return;
  try {
    const all = readLocalTrackings();
    all[item.code] = item;
    window.localStorage.setItem(LOCAL_TRACKINGS_STORAGE_KEY, JSON.stringify(all));
    const deleted = readDeletedTrackingCodes();
    let changedDeleted = deleted.delete(item.code.toUpperCase());
    for (const del of Array.from(deleted)) {
      if (trackingCodesMatch(del, item.code)) {
        deleted.delete(del);
        changedDeleted = true;
      }
    }
    if (changedDeleted) {
      window.localStorage.setItem(LOCAL_DELETED_TRACKINGS_KEY, JSON.stringify(Array.from(deleted)));
    }
    window.dispatchEvent(new CustomEvent(TRACKING_UPDATED_EVENT, { detail: { code: item.code } }));
  } catch {
    // Ignore storage quota errors
  }
}

function deleteLocalTracking(code: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = code.toUpperCase();
    const all = readLocalTrackings();
    delete all[clean];
    delete all[code];
    window.localStorage.setItem(LOCAL_TRACKINGS_STORAGE_KEY, JSON.stringify(all));
    const deleted = readDeletedTrackingCodes();
    deleted.add(clean);
    window.localStorage.setItem(LOCAL_DELETED_TRACKINGS_KEY, JSON.stringify(Array.from(deleted)));
    window.dispatchEvent(new CustomEvent(TRACKING_UPDATED_EVENT, { detail: { code: clean } }));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearDeletedTrackingMarker(rawCode: string): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizeTrackingCode(String(rawCode || '').replace(/^#+/, ''));
  if (!clean) return;
  try {
    const deleted = readDeletedTrackingCodes();
    let changed = deleted.delete(clean.toUpperCase());
    for (const del of Array.from(deleted)) {
      if (trackingCodesMatch(del, clean)) {
        deleted.delete(del);
        changed = true;
      }
    }
    if (changed) {
      window.localStorage.setItem(LOCAL_DELETED_TRACKINGS_KEY, JSON.stringify(Array.from(deleted)));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeTrackingCodeForAdmin(raw: string): string {
  return sanitizeTrackingCode(raw);
}

export function normalizeTrackingLookupInput(raw: string): string {
  return normalizeTrackingLookup(raw);
}

export function isValidTrackingCodeFormat(code: string): boolean {
  return isValidTrackingCode(code);
}

function mapTrackingDoc(id: string, data: Record<string, unknown>): PersistedTracking {
  const statusStep = Math.min(4, Math.max(0, Number(data.statusStep ?? 0)));
  const dest = String(data.destinationCityState || data.cityState || '');
  const origin = String(data.originCityState || 'São Paulo - SP');
  return {
    code: String(data.code || id).toUpperCase(),
    orderCode: String(data.orderCode || ''),
    customerLabel: String(data.customerLabel || ''),
    maskedCpf: data.maskedCpf ? String(data.maskedCpf) : '',
    customerCpf: data.customerCpf ? String(data.customerCpf) : undefined,
    customerPhone: data.customerPhone ? String(data.customerPhone) : undefined,
    customerAddress: data.customerAddress ? String(data.customerAddress) : undefined,
    customerCep: data.customerCep ? String(data.customerCep) : undefined,
    productSummary: String(data.productSummary || ''),
    cityState: dest || String(data.cityState || ''),
    originCityState: origin,
    destinationCityState: dest || String(data.cityState || ''),
    currentLocation: String(data.currentLocation || origin),
    routeProgress:
      typeof data.routeProgress === 'number'
        ? Math.min(100, Math.max(0, data.routeProgress))
        : defaultProgressFromStep(statusStep),
    invoiceNumber: String(data.invoiceNumber || ''),
    orderTotal: Number(data.orderTotal || 0),
    weightKg: Number(data.weightKg || 1.2),
    shippingLabel: String(data.shippingLabel || ''),
    ...(data.estimatedDelivery ? { estimatedDelivery: String(data.estimatedDelivery) } : {}),
    statusStep,
    statusNote: String(data.statusNote || ''),
    active: data.active !== false,
    createdAtLabel: String(data.createdAtLabel || ''),
    updatedAtLabel: String(data.updatedAtLabel || ''),
  };
}

function isDeletedTrackingMatch(deletedSet: Set<string>, rawQuery: string): boolean {
  if (deletedSet.size === 0) return false;
  const norm = normalizeTrackingLookup(rawQuery);
  const san = sanitizeTrackingCode(rawQuery.replace(/^#+/, ''));
  if ((norm && deletedSet.has(norm)) || (san && deletedSet.has(san))) return true;
  for (const deleted of deletedSet) {
    if (trackingCodesMatch(deleted, rawQuery)) return true;
  }
  return false;
}

function findLocalTrackingMatch(rawQuery: string): PersistedTracking | null {
  const all = readLocalTrackings();
  const variants = /^trk_/i.test(rawQuery.trim())
    ? [rawQuery, rawQuery.trim().replace(/^trk_/i, '')]
    : [rawQuery];

  for (const variant of variants) {
    const san = sanitizeTrackingCode(variant.replace(/^#+/, ''));
    const norm = normalizeTrackingLookup(variant);
    const direct = (san && all[san]) || (norm && all[norm]);
    if (direct) return direct;
    for (const item of Object.values(all)) {
      if (!item) continue;
      if (
        trackingCodesMatch(item.code, variant) ||
        trackingCodesMatch(item.orderCode, variant)
      ) {
        return item;
      }
    }
  }
  return null;
}

function findLocalMcOverlayTrackingMatch(rawQuery: string): PersistedTracking | null {
  const mc = readLocalMcOverlay();
  const deletedOrderSet = new Set(mc.deletedOrderIds || []);
  const deletedEventSet = new Set(mc.deletedEventIds || []);
  const matched = Object.values(mc.orders || {}).find(
    (ord) =>
      ord &&
      !deletedOrderSet.has(ord.id) &&
      ord.trackingActive !== false &&
      matchesOrderLookup(ord, rawQuery)
  );
  if (!matched) return null;
  const publicOrder = sanitizeOrderForPublicView(
    matched as ClientOrderPublic & Record<string, unknown>,
    mc.settings || undefined
  );
  const events = Object.values(mc.events || {}).filter(
    (ev): ev is OrderTrackingEvent =>
      Boolean(
        ev &&
          ev.orderId === matched.id &&
          ev.publicVisible !== false &&
          !deletedEventSet.has(ev.id)
      )
  );
  return clientOrderToPersistedTracking(publicOrder, events);
}

function findBuiltinSeedTrackingMatch(rawQuery: string): PersistedTracking | null {
  const norm = normalizeTrackingLookup(rawQuery);
  if (BUILTIN_SEEDED_TRACKINGS[norm]) return BUILTIN_SEEDED_TRACKINGS[norm];
  for (const seed of Object.values(BUILTIN_SEEDED_TRACKINGS)) {
    if (
      trackingCodesMatch(seed.code, rawQuery) ||
      trackingCodesMatch(seed.orderCode, rawQuery)
    ) {
      return seed;
    }
  }
  return null;
}

function trackingDocCandidates(rawQuery: string): string[] {
  const raw = rawQuery.trim().replace(/^#+/, '');
  const baseList = [
    sanitizeTrackingCode(raw),
    normalizeTrackingLookup(rawQuery),
    compactTrackingKey(rawQuery),
  ];
  if (/^trk_/i.test(raw)) {
    const unprefixed = raw.replace(/^trk_/i, '');
    baseList.push(
      sanitizeTrackingCode(unprefixed),
      normalizeTrackingLookup(unprefixed),
      compactTrackingKey(unprefixed)
    );
  }
  return Array.from(new Set(baseList.filter((c) => isValidTrackingCode(c))));
}

async function fetchTrackingFromApi(
  rawQuery: string
): Promise<{ ok: boolean; status: number; tracking: PersistedTracking | null }> {
  try {
    const normalized = normalizeTrackingLookup(rawQuery);
    const cleanParam =
      normalized || sanitizeTrackingCode(rawQuery.replace(/^#+/, '')) || rawQuery.trim();
    const res = await fetch(`/api/trackings/${encodeURIComponent(cleanParam)}`, {
      cache: 'no-store',
    });
    const parsed = await readJsonApiResponse<{ tracking?: Record<string, unknown> }>(res);
    if (!parsed.isJson) {
      return { ok: false, status: res.status, tracking: null };
    }
    if (res.status === 404) {
      return { ok: true, status: 404, tracking: null };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, tracking: null };
    }
    if (!parsed.data?.tracking) {
      return { ok: true, status: 200, tracking: null };
    }
    const mapped = mapTrackingDoc(
      String(parsed.data.tracking.code || cleanParam),
      parsed.data.tracking
    );
    if (!mapped.active) {
      return { ok: true, status: 200, tracking: null };
    }
    return { ok: true, status: 200, tracking: mapped };
  } catch {
    return { ok: false, status: 0, tracking: null };
  }
}

async function fetchMeusClientesTrackingFallback(
  rawQuery: string
): Promise<PersistedTracking | null> {
  const clean = rawQuery.trim();
  if (!clean) return null;

  try {
    const res = await fetch(`/api/meus-clientes/lookup?q=${encodeURIComponent(clean)}`, {
      cache: 'no-store',
    });
    const parsed = await readJsonApiResponse<{
      found?: boolean;
      order?: ClientOrderPublic & Record<string, unknown>;
      events?: OrderTrackingEvent[];
    }>(res);
    if (res.ok && parsed.isJson && parsed.data?.found && parsed.data.order) {
      const converted = clientOrderToPersistedTracking(
        sanitizeOrderForPublicView(parsed.data.order),
        Array.isArray(parsed.data.events) ? parsed.data.events : []
      );
      return converted.active ? converted : null;
    }
  } catch {
    // Fallback to Firestore clientOrders check below
  }

  // Firestore fallback when Node API is unavailable (single-field queries avoid missing composite index errors)
  try {
    const normalizedParam = normalizeTrackingLookup(clean);
    let matchedOrder: ClientOrderPublic | null = null;

    if (/^[a-zA-Z0-9_-]{6,128}$/.test(normalizedParam)) {
      const directSnap = await getDoc(doc(db, 'clientOrders', normalizedParam)).catch(() => null);
      if (directSnap && directSnap.exists()) {
        const ord = sanitizeOrderForPublicView({
          id: directSnap.id,
          ...(directSnap.data() as Record<string, unknown>),
        } as ClientOrderPublic & Record<string, unknown>);
        if (ord.trackingActive || ord.publicShowcase) {
          matchedOrder = ord;
        }
      }
    }

    if (!matchedOrder) {
      const queries = [
        query(collection(db, 'clientOrders'), where('publicShowcase', '==', true)),
        query(collection(db, 'clientOrders'), where('trackingActive', '==', true)),
      ];
      for (const qRef of queries) {
        const qSnap = await getDocs(qRef).catch(() => null);
        if (qSnap && !qSnap.empty) {
          for (const docSnap of qSnap.docs) {
            const ord = sanitizeOrderForPublicView({
              id: docSnap.id,
              ...(docSnap.data() as Record<string, unknown>),
            } as ClientOrderPublic & Record<string, unknown>);
            if (ord.trackingActive !== false && matchesOrderLookup(ord, clean)) {
              matchedOrder = ord;
              break;
            }
          }
        }
        if (matchedOrder) break;
      }
    }

    if (matchedOrder) {
      const evSnap = await getDocs(
        query(collection(db, 'orderTrackingEvents'), where('publicVisible', '==', true))
      ).catch(() => null);
      const events: OrderTrackingEvent[] = evSnap
        ? evSnap.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<OrderTrackingEvent, 'id'>),
            }))
            .filter((ev) => ev.orderId === matchedOrder?.id)
        : [];
      const converted = clientOrderToPersistedTracking(matchedOrder, events);
      return converted.active ? converted : null;
    }
  } catch {
    // Ignore optional Firestore clientOrders fallback failure
  }

  return null;
}

export async function lookupTrackingByCode(
  rawCode: string
): Promise<{ tracking: PersistedTracking | null; rulesError?: boolean }> {
  const candidates = trackingDocCandidates(rawCode);
  if (candidates.length === 0) {
    return { tracking: null };
  }

  const deletedSet = readDeletedTrackingCodes();
  if (isDeletedTrackingMatch(deletedSet, rawCode)) {
    return { tracking: null };
  }

  const localMatch = findLocalTrackingMatch(rawCode);
  if (localMatch && localMatch.active) {
    return { tracking: localMatch };
  }

  const localMcMatch = findLocalMcOverlayTrackingMatch(rawCode);
  if (localMcMatch && localMcMatch.active) {
    return { tracking: localMcMatch };
  }

  const apiRes = await fetchTrackingFromApi(rawCode);
  if (apiRes.ok && apiRes.tracking) {
    return { tracking: apiRes.tracking };
  }

  for (const candidate of candidates) {
    try {
      const snap = await getDoc(doc(db, 'trackings', candidate));
      if (snap.exists()) {
        const mapped = mapTrackingDoc(snap.id, snap.data() as Record<string, unknown>);
        if (mapped.active) {
          return { tracking: mapped };
        }
        return { tracking: null };
      }
    } catch {
      // try next candidate
    }
  }

  const mcFallback = await fetchMeusClientesTrackingFallback(rawCode);
  if (mcFallback && mcFallback.active) {
    return { tracking: mcFallback };
  }

  const builtinSeed = findBuiltinSeedTrackingMatch(rawCode);
  if (!apiRes.ok && builtinSeed && builtinSeed.active) {
    return { tracking: builtinSeed };
  }

  return { tracking: null };
}

export function subscribeLiveTrackingByCode(
  rawCode: string,
  onData: (tracking: PersistedTracking | null, rulesError?: boolean) => void
): () => void {
  const candidates = trackingDocCandidates(rawCode);
  if (candidates.length === 0) {
    onData(null, false);
    return () => undefined;
  }
  const primaryFirestoreId = candidates[0];
  const secondaryFirestoreId = candidates[1] || null;

  let disposed = false;
  let apiSettled = false;
  let apiReachable = false;
  let firestoreSettled = false;
  let mcFallbackSettled = false;
  let latestApi: PersistedTracking | null = null;
  let latestFirestore: PersistedTracking | null = null;
  let latestMcFallback: PersistedTracking | null = null;

  const emitBest = () => {
    if (disposed) return;
    if (isDeletedTrackingMatch(readDeletedTrackingCodes(), rawCode)) {
      onData(null, false);
      return;
    }
    const localMatch = findLocalTrackingMatch(rawCode);
    const localMcMatch = findLocalMcOverlayTrackingMatch(rawCode);

    if (latestApi && latestApi.active) {
      onData(latestApi, false);
      return;
    }
    if (localMatch && localMatch.active) {
      onData(localMatch, false);
      return;
    }
    if (latestFirestore && latestFirestore.active) {
      onData(latestFirestore, false);
      return;
    }
    if (localMcMatch && localMcMatch.active) {
      onData(localMcMatch, false);
      return;
    }
    if (latestMcFallback && latestMcFallback.active) {
      onData(latestMcFallback, false);
      return;
    }

    const allChecked = apiSettled && firestoreSettled && mcFallbackSettled;
    const builtinSeed = findBuiltinSeedTrackingMatch(rawCode);
    if (builtinSeed && builtinSeed.active && !apiReachable && allChecked) {
      onData(builtinSeed, false);
      return;
    }
    if (allChecked) {
      onData(null, false);
    }
  };

  const pollApi = async () => {
    const res = await fetchTrackingFromApi(rawCode);
    if (disposed) return;
    apiSettled = true;
    apiReachable = res.ok;
    latestApi = res.tracking;
    if (!res.tracking) {
      const mcRes = await fetchMeusClientesTrackingFallback(rawCode);
      if (disposed) return;
      mcFallbackSettled = true;
      latestMcFallback = mcRes;
    } else {
      mcFallbackSettled = true;
      latestMcFallback = null;
    }
    emitBest();
  };

  pollApi();
  const pollTimer =
    typeof window !== 'undefined' ? window.setInterval(pollApi, 4000) : undefined;

  const unsubFirestore = onSnapshot(
    doc(db, 'trackings', primaryFirestoreId),
    async (snap) => {
      if (snap.exists()) {
        firestoreSettled = true;
        latestFirestore = mapTrackingDoc(snap.id, snap.data() as Record<string, unknown>);
        emitBest();
        return;
      }
      if (secondaryFirestoreId && secondaryFirestoreId !== primaryFirestoreId) {
        try {
          const altSnap = await getDoc(doc(db, 'trackings', secondaryFirestoreId));
          if (altSnap.exists()) {
            firestoreSettled = true;
            latestFirestore = mapTrackingDoc(
              altSnap.id,
              altSnap.data() as Record<string, unknown>
            );
            emitBest();
            return;
          }
        } catch {
          // ignore secondary lookup failure
        }
      }
      firestoreSettled = true;
      latestFirestore = null;
      emitBest();
    },
    () => {
      firestoreSettled = true;
      emitBest();
    }
  );

  ensureStoreSyncHub();
  const handleLocalChange = () => {
    pollApi();
  };
  const handleSseTracking = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'trackings' || detail.topic === 'meus-clientes') {
      pollApi();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
    window.addEventListener(STORE_SYNC_EVENT, handleSseTracking);
    window.addEventListener('storage', handleLocalChange);
  }

  return () => {
    disposed = true;
    if (pollTimer !== undefined && typeof window !== 'undefined') {
      window.clearInterval(pollTimer);
    }
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
      window.removeEventListener(STORE_SYNC_EVENT, handleSseTracking);
      window.removeEventListener('storage', handleLocalChange);
    }
  };
}

export function subscribePublicTrackings(
  onData: (items: PersistedTracking[]) => void
): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let apiReachable = false;
  let apiList: PersistedTracking[] = [];
  let fsMcOrders: ClientOrderPublic[] = [];
  let fsMcEvents: OrderTrackingEvent[] = [];

  const emitMerged = () => {
    if (disposed) return;
    const byCode = new Map<string, PersistedTracking>();
    const deleted = readDeletedTrackingCodes();

    if (!apiReachable) {
      Object.values(BUILTIN_SEEDED_TRACKINGS).forEach((seed) => {
        if (seed.active) byCode.set(seed.code, seed);
      });
    }

    fsMcOrders.forEach((ord) => {
      if (!ord || ord.trackingActive === false) return;
      if (!ord.trackingActive && !ord.publicShowcase) return;
      const publicOrd = sanitizeOrderForPublicView(ord as ClientOrderPublic & Record<string, unknown>);
      const events = fsMcEvents.filter((ev) => ev && ev.orderId === ord.id && ev.publicVisible !== false);
      const converted = clientOrderToPersistedTracking(publicOrd, events);
      if (converted.code && converted.active) {
        byCode.set(converted.code.toUpperCase(), converted);
      }
    });

    apiList.forEach((item) => {
      if (item && item.code && item.active) {
        byCode.set(item.code.toUpperCase(), item);
      }
    });

    const localMc = readLocalMcOverlay();
    const mcDeletedSet = new Set(localMc.deletedOrderIds || []);
    const mcDeletedEvSet = new Set(localMc.deletedEventIds || []);
    Object.values(localMc.orders || {}).forEach((ord) => {
      if (!ord || mcDeletedSet.has(ord.id) || ord.trackingActive === false) return;
      if (!ord.trackingActive && !ord.publicShowcase) return;
      const publicOrd = sanitizeOrderForPublicView(
        ord as ClientOrderPublic & Record<string, unknown>,
        localMc.settings || undefined
      );
      const events = Object.values(localMc.events || {}).filter(
        (ev): ev is OrderTrackingEvent =>
          Boolean(
            ev &&
              ev.orderId === ord.id &&
              ev.publicVisible !== false &&
              !mcDeletedEvSet.has(ev.id)
          )
      );
      const converted = clientOrderToPersistedTracking(publicOrd, events);
      if (converted.code && converted.active) {
        byCode.set(converted.code.toUpperCase(), converted);
      }
    });

    Object.values(readLocalTrackings()).forEach((localItem) => {
      if (localItem && localItem.code && localItem.active) {
        byCode.set(localItem.code.toUpperCase(), localItem);
      }
    });

    deleted.forEach((del) => {
      for (const code of Array.from(byCode.keys())) {
        if (trackingCodesMatch(code, del)) {
          byCode.delete(code);
        }
      }
    });

    const sorted = Array.from(byCode.values()).sort((a, b) =>
      String(b.updatedAtLabel || '').localeCompare(String(a.updatedAtLabel || ''))
    );
    onData(sorted);
  };

  const refresh = async () => {
    try {
      const res = await fetch('/api/trackings-public', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<{ items?: Array<Record<string, unknown>> }>(res);
      if (res.ok && parsed.isJson && parsed.data) {
        apiReachable = true;
        apiList = Array.isArray(parsed.data.items)
          ? parsed.data.items.map((item) => mapTrackingDoc(String(item.code || ''), item))
          : [];
      } else {
        apiReachable = false;
      }
    } catch {
      apiReachable = false;
    }
    emitMerged();
  };

  refresh();

  const unsubMcOrders = onSnapshot(
    query(collection(db, 'clientOrders'), where('publicShowcase', '==', true)),
    (snap) => {
      fsMcOrders = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ClientOrderPublic, 'id'>),
      }));
      emitMerged();
    },
    () => undefined
  );

  const unsubMcEvents = onSnapshot(
    query(collection(db, 'orderTrackingEvents'), where('publicVisible', '==', true)),
    (snap) => {
      fsMcEvents = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<OrderTrackingEvent, 'id'>),
      }));
      emitMerged();
    },
    () => undefined
  );

  const handleLocalChange = () => {
    emitMerged();
    refresh();
  };
  const handleSseTracking = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (
      !detail?.topic ||
      detail.topic === 'trackings' ||
      detail.topic === 'meus-clientes' ||
      detail.topic === 'orders'
    ) {
      refresh();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
    window.addEventListener(STORE_SYNC_EVENT, handleSseTracking);
    window.addEventListener('bt-meus-clientes-updated', handleLocalChange);
    window.addEventListener('storage', handleLocalChange);
  }

  return () => {
    disposed = true;
    unsubMcOrders();
    unsubMcEvents();
    if (typeof window !== 'undefined') {
      window.removeEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
      window.removeEventListener(STORE_SYNC_EVENT, handleSseTracking);
      window.removeEventListener('bt-meus-clientes-updated', handleLocalChange);
      window.removeEventListener('storage', handleLocalChange);
    }
  };
}

export function subscribeTrackingsAdmin(
  onData: (items: PersistedTracking[]) => void,
  onPermissionError?: () => void
): () => void {
  void onPermissionError;
  let disposed = false;
  let apiReachable = false;
  let apiList: PersistedTracking[] = [];
  let firestoreList: PersistedTracking[] = [];
  const privateCache: Record<
    string,
    { customerCpf?: string; customerPhone?: string; customerAddress?: string; customerCep?: string }
  > = {};

  const canUseFirestoreAdmin = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );

  const mergeAndEmit = () => {
    if (disposed) return;
    const localMap = readLocalTrackings();
    const mergedByCode = new Map<string, PersistedTracking>();

    if (!apiReachable) {
      Object.values(BUILTIN_SEEDED_TRACKINGS).forEach((seedItem) => {
        mergedByCode.set(seedItem.code, { ...seedItem });
      });
    }

    firestoreList.forEach((item) => {
      const priv = privateCache[item.code];
      mergedByCode.set(item.code, {
        ...item,
        customerCpf: priv?.customerCpf || '',
        customerPhone: priv?.customerPhone || '',
        customerAddress: priv?.customerAddress || '',
        customerCep: priv?.customerCep || '',
      });
    });

    apiList.forEach((item) => {
      const existing = mergedByCode.get(item.code);
      mergedByCode.set(item.code, {
        ...item,
        customerCpf: item.customerCpf || existing?.customerCpf || '',
        customerPhone: item.customerPhone || existing?.customerPhone || '',
        customerAddress: item.customerAddress || existing?.customerAddress || '',
        customerCep: item.customerCep || existing?.customerCep || '',
      });
    });

    Object.values(localMap).forEach((localItem) => {
      const existing = mergedByCode.get(localItem.code);
      mergedByCode.set(localItem.code, {
        ...existing,
        ...localItem,
      });
    });

    readDeletedTrackingCodes().forEach((deletedCode) => {
      mergedByCode.delete(deletedCode);
    });

    const sorted = Array.from(mergedByCode.values()).sort((a, b) =>
      b.updatedAtLabel.localeCompare(a.updatedAtLabel)
    );
    onData(sorted);
  };

  let syncedLocalOnce = false;
  const fetchAdminTrackings = async () => {
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers['X-Admin-Session'] && !headers.Authorization) {
        mergeAndEmit();
        return;
      }
      const res = await fetchAdminWithAuthRetry('/api/trackings', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<{ items?: Array<Record<string, unknown>> }>(res);
      if (!res.ok || !parsed.isJson || !parsed.data) {
        apiReachable = false;
        mergeAndEmit();
        return;
      }
      apiReachable = true;
      apiList = Array.isArray(parsed.data.items)
        ? parsed.data.items.map((item) => mapTrackingDoc(String(item.code || ''), item))
        : [];

      if (!syncedLocalOnce) {
        syncedLocalOnce = true;
        const apiCodes = new Set(apiList.map((t) => t.code));
        const localMissing = Object.values(readLocalTrackings()).filter(
          (localItem) =>
            localItem &&
            localItem.code &&
            !apiCodes.has(localItem.code) &&
            localItem.customerLabel &&
            localItem.productSummary &&
            (localItem.destinationCityState || localItem.cityState)
        );
        if (localMissing.length > 0) {
          for (const item of localMissing) {
            try {
              const pushRes = await fetchAdminWithAuthRetry('/api/trackings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(item),
              });
              const pushed = await readJsonApiResponse<{ tracking?: Record<string, unknown> }>(
                pushRes
              );
              if (pushRes.ok && pushed.isJson && pushed.data?.tracking) {
                apiList.push(mapTrackingDoc(item.code, pushed.data.tracking));
              }
            } catch {
              // ignore individual migration error
            }
          }
        }
      }

      mergeAndEmit();
    } catch {
      mergeAndEmit();
    }
  };

  fetchAdminTrackings();

  let unsubFirestore: () => void = () => {};
  if (canUseFirestoreAdmin) {
    unsubFirestore = onSnapshot(
      collection(db, 'trackings'),
      (snap) => {
        firestoreList = snap.docs.map((d) =>
          mapTrackingDoc(d.id, d.data() as Record<string, unknown>)
        );
        mergeAndEmit();
        firestoreList.forEach((item) => {
          if (!privateCache[item.code]) {
            getDoc(doc(db, 'trackings', item.code, 'private', 'details'))
              .then((pSnap) => {
                if (pSnap.exists()) {
                  const pData = pSnap.data();
                  privateCache[item.code] = {
                    customerCpf: String(pData.customerCpf || ''),
                    customerPhone: String(pData.customerPhone || ''),
                    customerAddress: String(pData.customerAddress || ''),
                    customerCep: String(pData.customerCep || ''),
                  };
                  mergeAndEmit();
                }
              })
              .catch(() => undefined);
          }
        });
      },
      () => {
        mergeAndEmit();
      }
    );
  }

  ensureStoreSyncHub();
  const handleLocalChange = () => {
    fetchAdminTrackings();
  };
  const handleSseTracking = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'trackings') {
      fetchAdminTrackings();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
    window.addEventListener(STORE_SYNC_EVENT, handleSseTracking);
    window.addEventListener('bt-admin-session-ready', handleLocalChange);
    window.addEventListener('storage', handleLocalChange);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    if (typeof window !== 'undefined') {
      window.removeEventListener(TRACKING_UPDATED_EVENT, handleLocalChange);
      window.removeEventListener(STORE_SYNC_EVENT, handleSseTracking);
      window.removeEventListener('bt-admin-session-ready', handleLocalChange);
      window.removeEventListener('storage', handleLocalChange);
    }
  };
}

export async function upsertTrackingAdmin(payload: {
  code: string;
  orderCode: string;
  customerLabel: string;
  customerCpf?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCep?: string;
  productSummary: string;
  cityState: string;
  originCityState?: string;
  destinationCityState?: string;
  currentLocation?: string;
  routeProgress?: number;
  invoiceNumber?: string;
  orderTotal?: number;
  weightKg?: number;
  shippingLabel: string;
  estimatedDelivery?: string;
  statusStep: number;
  statusNote: string;
  active: boolean;
}): Promise<PersistedTracking> {
  const preCleanCode = sanitizeTrackingCodeForAdmin(payload.code);
  const existingLocal = preCleanCode ? readLocalTrackings()[preCleanCode] : undefined;
  const bundle = buildTrackingWriteBundle(payload, {
    existingCreatedAtLabel: existingLocal?.createdAtLabel,
  });
  const cleanCode = bundle.tracking.code;
  let resultTracking: PersistedTracking = bundle.tracking;

  // Persist to shared server first (retry once on transient error; only consider success when valid JSON is returned)
  let apiIsJson = false;
  let apiSynced = false;
  let apiStatus = 0;
  let apiErrorMsg = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchAdminWithAuthRetry('/api/trackings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resultTracking),
        cache: 'no-store',
      });
      apiStatus = res.status;
      const parsed = await readJsonApiResponse<{
        tracking?: Record<string, unknown>;
        error?: string;
      }>(res);
      apiIsJson = parsed.isJson;
      if (res.ok && parsed.isJson && parsed.data?.tracking?.code) {
        resultTracking = mapTrackingDoc(cleanCode, parsed.data.tracking);
        apiSynced = true;
        break;
      }
      if (parsed.data?.error) {
        apiErrorMsg = parsed.data.error;
      }
      if (apiStatus === 400 || apiStatus === 401 || attempt === 1) {
        break;
      }
    } catch {
      // retry or persist locally
    }
  }

  if (apiIsJson && apiStatus === 400) {
    throw new Error(apiErrorMsg || 'Verifique código, cliente, produto e cidade de destino.');
  }

  let firestoreSynced = false;

  // Also persist directly in Firestore whenever Firebase Admin is signed in (resilient dual-write)
  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    const ref = doc(db, 'trackings', cleanCode);
    const privRef = doc(db, 'trackings', cleanCode, 'private', 'details');
    const publicData = bundle.publicData;
    const legacyPublicData = bundle.legacyPublicData;
    const privateData = {
      ...bundle.privateData,
      updatedAt: serverTimestamp(),
    };

    const commitCreateFresh = async (createdLabel: string) => {
      const freshBatch = writeBatch(db);
      freshBatch.set(ref, {
        code: cleanCode,
        ...publicData,
        createdAtLabel: createdLabel.slice(0, 60),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      freshBatch.set(privRef, privateData);
      await freshBatch.commit();
    };

    const commitLegacyPublicOnly = async (
      existingSnapExists: boolean,
      existingData: Record<string, unknown> | null
    ) => {
      const canUpdateLegacy =
        existingSnapExists &&
        Boolean(existingData?.createdAt) &&
        typeof existingData?.createdAtLabel === 'string' &&
        existingData.createdAtLabel.length <= 60 &&
        typeof existingData?.code === 'string';

      if (canUpdateLegacy) {
        try {
          await updateDoc(ref, {
            ...legacyPublicData,
            updatedAt: serverTimestamp(),
          });
          return;
        } catch {
          // If legacy update fails due to extra fields on existing doc, recreate cleanly below
        }
      }

      if (existingSnapExists) {
        await deleteDoc(ref).catch(() => undefined);
      }
      const fallbackCreatedLabel = String(
        existingData?.createdAtLabel || resultTracking.createdAtLabel
      ).slice(0, 60);
      await setDoc(ref, {
        code: cleanCode,
        ...legacyPublicData,
        createdAtLabel: fallbackCreatedLabel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    };

    let existingSnapExists = false;
    let existingData: Record<string, unknown> | null = null;
    try {
      const existingSnap = await getDoc(ref);
      existingSnapExists = existingSnap.exists();
      existingData = existingSnapExists ? (existingSnap.data() as Record<string, unknown>) : null;

      if (!existingSnapExists) {
        await commitCreateFresh(resultTracking.createdAtLabel);
        firestoreSynced = true;
      } else if (
        !existingData?.createdAt ||
        !existingData?.createdAtLabel ||
        typeof existingData?.code !== 'string'
      ) {
        await deleteDoc(ref).catch(() => undefined);
        await commitCreateFresh(
          String(existingData?.createdAtLabel || resultTracking.createdAtLabel)
        );
        firestoreSynced = true;
      } else {
        try {
          const batch = writeBatch(db);
          batch.update(ref, {
            ...publicData,
            updatedAt: serverTimestamp(),
          });
          batch.set(privRef, privateData);
          await batch.commit();
          firestoreSynced = true;
        } catch {
          await deleteDoc(ref).catch(() => undefined);
          await commitCreateFresh(
            String(existingData?.createdAtLabel || resultTracking.createdAtLabel)
          );
          firestoreSynced = true;
        }
      }
    } catch (err) {
      if (isFirestorePermissionDeniedError(err)) {
        try {
          await commitLegacyPublicOnly(existingSnapExists, existingData);
          resultTracking = { ...resultTracking, legacyRulesSynced: true };
          firestoreSynced = true;
        } catch (legacyErr) {
          logAndFormatFirestoreAdminError(legacyErr, OperationType.WRITE, `trackings/${cleanCode}`);
        }
      } else {
        logAndFormatFirestoreAdminError(err, OperationType.WRITE, `trackings/${cleanCode}`);
      }
    }
  }

  const syncMode: PersistedTracking['syncMode'] =
    apiSynced && firestoreSynced
      ? 'server+firestore'
      : apiSynced
        ? 'server'
        : firestoreSynced
          ? 'firestore'
          : 'local-only';
  resultTracking = { ...resultTracking, syncMode };

  writeLocalTracking(resultTracking);
  broadcastStoreTopic('trackings', cleanCode);
  return resultTracking;
}

export async function deleteTrackingAdmin(code: string): Promise<void> {
  const cleanCode = sanitizeTrackingCodeForAdmin(code);
  try {
    await fetchAdminWithAuthRetry(
      `/api/trackings/${encodeURIComponent(cleanCode)}`,
      {
        method: 'DELETE',
        cache: 'no-store',
      }
    );
  } catch {
    // fallback deletes locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      await deleteDoc(doc(db, 'trackings', cleanCode, 'private', 'details')).catch(() => undefined);
      await deleteDoc(doc(db, 'trackings', cleanCode));
    } catch {
      // Ignore optional Firestore cleanup error
    }
  }

  deleteLocalTracking(cleanCode);
  broadcastStoreTopic('trackings', cleanCode);
}

// --- Editable Storefront Banners, Categories & Pixel Config ---

export interface StorefrontContentState {
  banners: StoreBanner[];
  categories: StoreCategory[];
  metaPixelId: string;
  installmentsMax: number;
}

const STOREFRONT_CONTENT_LOCAL_KEY = 'bt_storefront_content_v1';
const STOREFRONT_CONTENT_EVENT = 'bt-storefront-updated';

export const DEFAULT_STOREFRONT_CONTENT: StorefrontContentState = {
  banners: DEFAULT_BANNERS,
  categories: DEFAULT_CATEGORIES,
  metaPixelId: '',
  installmentsMax: 12,
};

function readLocalStorefrontContent(): StorefrontContentState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STOREFRONT_CONTENT_LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StorefrontContentState>;
    return {
      banners:
        Array.isArray(parsed.banners) && parsed.banners.length > 0
          ? parsed.banners
          : DEFAULT_BANNERS,
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : DEFAULT_CATEGORIES,
      metaPixelId: typeof parsed.metaPixelId === 'string' ? parsed.metaPixelId : '',
      installmentsMax:
        typeof parsed.installmentsMax === 'number' ? parsed.installmentsMax : 12,
    };
  } catch {
    return null;
  }
}

export function subscribeStorefrontContent(
  onData: (state: StorefrontContentState) => void
): () => void {
  ensureStoreSyncHub();
  let disposed = false;
  let serverContent: Partial<StorefrontContentState> | null = null;
  let firestoreBanners: StoreBanner[] = [];
  let firestoreCategories: StoreCategory[] = [];
  let firestoreMetaPixelId: string | undefined;
  let firestoreInstallmentsMax: number | undefined;

  const emitMerged = () => {
    if (disposed) return;
    const localFallback = readLocalStorefrontContent();
    const merged: StorefrontContentState = {
      banners:
        serverContent && Array.isArray(serverContent.banners) && serverContent.banners.length > 0
          ? serverContent.banners
          : localFallback?.banners ||
            (firestoreBanners.length > 0 ? firestoreBanners : DEFAULT_BANNERS),
      categories:
        serverContent &&
        Array.isArray(serverContent.categories) &&
        serverContent.categories.length > 0
          ? serverContent.categories
          : localFallback?.categories ||
            (firestoreCategories.length > 0 ? firestoreCategories : DEFAULT_CATEGORIES),
      metaPixelId:
        serverContent && typeof serverContent.metaPixelId === 'string'
          ? serverContent.metaPixelId
          : localFallback && typeof localFallback.metaPixelId === 'string'
            ? localFallback.metaPixelId
            : typeof firestoreMetaPixelId === 'string'
              ? firestoreMetaPixelId
              : '',
      installmentsMax:
        serverContent && typeof serverContent.installmentsMax === 'number'
          ? serverContent.installmentsMax
          : typeof localFallback?.installmentsMax === 'number'
            ? localFallback.installmentsMax
            : typeof firestoreInstallmentsMax === 'number'
              ? firestoreInstallmentsMax
              : 12,
    };
    onData(merged);
  };

  const loadFromServer = async () => {
    try {
      const res = await fetch('/api/storefront-content', { cache: 'no-store' });
      const parsed = await readJsonApiResponse<Partial<StorefrontContentState>>(res);
      if (res.ok && parsed.isJson && parsed.data && !disposed) {
        serverContent = parsed.data;
      }
    } catch {
      // Keep Firestore / local fallback when server API is unreachable
    }
    emitMerged();
  };

  loadFromServer();

  const isBootstrapped = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  const bannersSource = isBootstrapped
    ? collection(db, 'banners')
    : query(collection(db, 'banners'), where('active', '==', true));
  const categoriesSource = isBootstrapped
    ? collection(db, 'categories')
    : query(collection(db, 'categories'), where('active', '==', true));

  const unsubBanners = onSnapshot(
    bannersSource,
    (snap) => {
      firestoreBanners = snap.docs
        .map((d) => {
          const data = d.data();
          const rawDiv = String(data.targetDivision || 'all');
          const targetDivision: StoreBanner['targetDivision'] =
            rawDiv === 'iphones' ||
            rawDiv === 'android' ||
            rawDiv === 'gamer' ||
            rawDiv === 'ofertas'
              ? rawDiv
              : 'all';
          return {
            id: String(data.id || d.id),
            slot: data.slot === 'hero' ? 'hero' : 'secondary',
            badge: String(data.badge || ''),
            title: String(data.title || 'Banner'),
            subtitle: String(data.subtitle || ''),
            ctaLabel: String(data.ctaLabel || ''),
            targetDivision,
            targetCategory: String(data.targetCategory || ''),
            image: String(data.image || ''),
            order: Number(data.order ?? 0),
            active: data.active !== false,
          } satisfies StoreBanner;
        })
        .sort((a, b) => a.order - b.order);
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubCategories = onSnapshot(
    categoriesSource,
    (snap) => {
      firestoreCategories = snap.docs
        .map((d) => {
          const data = d.data();
          const rawDiv = String(data.division || 'all');
          const division: StoreCategory['division'] =
            rawDiv === 'mobile' || rawDiv === 'gamer' ? rawDiv : 'all';
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            slug: String(data.slug || ''),
            division,
            description: String(data.description || ''),
            image: String(data.image || ''),
            order: Number(data.order ?? 0),
            active: data.active !== false,
          } satisfies StoreCategory;
        })
        .sort((a, b) => a.order - b.order);
      emitMerged();
    },
    () => {
      emitMerged();
    }
  );

  const unsubSettings = onSnapshot(
    doc(db, 'storeSettings', 'public'),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (typeof data.metaPixelId === 'string') {
          firestoreMetaPixelId = data.metaPixelId;
        }
        if (typeof data.installmentsMax === 'number') {
          firestoreInstallmentsMax = data.installmentsMax;
        }
        emitMerged();
      }
    },
    () => {
      // ignore snapshot fallback
    }
  );

  const handleLocalUpdate = () => {
    emitMerged();
    loadFromServer();
  };
  const handleSseStorefront = (ev: Event) => {
    const detail = (ev as CustomEvent<{ topic?: string }>).detail;
    if (!detail?.topic || detail.topic === 'storefront-content') {
      loadFromServer();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(STOREFRONT_CONTENT_EVENT, handleLocalUpdate);
    window.addEventListener(STORE_SYNC_EVENT, handleSseStorefront);
  }
  return () => {
    disposed = true;
    unsubBanners();
    unsubCategories();
    unsubSettings();
    if (typeof window !== 'undefined') {
      window.removeEventListener(STOREFRONT_CONTENT_EVENT, handleLocalUpdate);
      window.removeEventListener(STORE_SYNC_EVENT, handleSseStorefront);
    }
  };
}

export async function saveStorefrontContentAdmin(
  next: StorefrontContentState
): Promise<StorefrontContentState> {
  const payload: StorefrontContentState = {
    banners: next.banners.slice(0, 20),
    categories: next.categories.slice(0, 30),
    metaPixelId: (next.metaPixelId || '').replace(/\D/g, '').slice(0, 24),
    installmentsMax: Math.min(24, Math.max(1, Math.round(Number(next.installmentsMax || 12)))),
  };

  try {
    await fetchAdminWithAuthRetry('/api/storefront-content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
  } catch {
    // fallback persists locally
  }

  const canWriteFirestore = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );
  if (canWriteFirestore) {
    try {
      const settingsRef = doc(db, 'storeSettings', 'public');
      const existingSettingsSnap = await getDoc(settingsRef).catch(() => null);
      const existingSettings = existingSettingsSnap?.exists()
        ? (existingSettingsSnap.data() as Partial<StoreSettings>)
        : {};
      const mergedSettings = {
        storeName: String(existingSettings.storeName || DEFAULT_STORE_SETTINGS.storeName).slice(0, 100),
        cnpj: String(existingSettings.cnpj || DEFAULT_STORE_SETTINGS.cnpj).slice(0, 40),
        address: String(existingSettings.address || DEFAULT_STORE_SETTINGS.address).slice(0, 200),
        phone: String(existingSettings.phone || DEFAULT_STORE_SETTINGS.phone).slice(0, 30),
        whatsappDigits: String(
          existingSettings.whatsappDigits || DEFAULT_STORE_SETTINGS.whatsappDigits
        ).slice(0, 20),
        email: String(existingSettings.email || DEFAULT_STORE_SETTINGS.email).slice(0, 160),
        expressShippingPrice: Number(
          existingSettings.expressShippingPrice ?? DEFAULT_STORE_SETTINGS.expressShippingPrice
        ),
        standardShippingPrice: Number(
          existingSettings.standardShippingPrice ?? DEFAULT_STORE_SETTINGS.standardShippingPrice
        ),
        pixDiscountPercent: Number(
          existingSettings.pixDiscountPercent ?? DEFAULT_STORE_SETTINGS.pixDiscountPercent
        ),
        metaPixelId: payload.metaPixelId,
        installmentsMax: payload.installmentsMax,
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      payload.banners.forEach((b, idx) => {
        const cleanId =
          String(b.id || `ban_${idx}`)
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 60) || `ban_${idx}`;
        batch.set(doc(db, 'banners', cleanId), {
          id: cleanId,
          slot: b.slot === 'hero' ? 'hero' : 'secondary',
          badge: String(b.badge || '').slice(0, 80),
          title: (String(b.title || '').trim() || 'Banner Brasil Tech').slice(0, 160),
          subtitle: String(b.subtitle || '').slice(0, 320),
          ctaLabel: String(b.ctaLabel || '').slice(0, 60),
          targetDivision: String(b.targetDivision || 'all').slice(0, 60),
          targetCategory: String(b.targetCategory || '').slice(0, 60),
          image: String(b.image || '').slice(0, 500),
          order: idx,
          active: b.active !== false,
          updatedAt: serverTimestamp(),
        });
      });

      payload.categories.forEach((c, idx) => {
        const cleanId =
          String(c.id || `cat_${idx}`)
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 60) || `cat_${idx}`;
        const division: StoreCategory['division'] =
          c.division === 'mobile' || c.division === 'gamer' ? c.division : 'all';
        batch.set(doc(db, 'categories', cleanId), {
          id: cleanId,
          name: (String(c.name || '').trim() || `Categoria ${idx + 1}`).slice(0, 80),
          slug: (String(c.slug || '').trim() || cleanId).slice(0, 80),
          division,
          description: String(c.description || '').slice(0, 200),
          image: String(c.image || '').slice(0, 500),
          order: idx,
          active: c.active !== false,
          updatedAt: serverTimestamp(),
        });
      });

      batch.set(settingsRef, mergedSettings);
      await batch.commit();
    } catch (err) {
      if (isFirestorePermissionDeniedError(err)) {
        // Still save Meta Pixel + max installments under storeSettings/public if rules are legacy
        await setDoc(doc(db, 'storeSettings', 'public'), {
          storeName: String(DEFAULT_STORE_SETTINGS.storeName),
          cnpj: String(DEFAULT_STORE_SETTINGS.cnpj),
          address: String(DEFAULT_STORE_SETTINGS.address),
          phone: String(DEFAULT_STORE_SETTINGS.phone),
          whatsappDigits: String(DEFAULT_STORE_SETTINGS.whatsappDigits),
          email: String(DEFAULT_STORE_SETTINGS.email),
          expressShippingPrice: Number(DEFAULT_STORE_SETTINGS.expressShippingPrice),
          standardShippingPrice: Number(DEFAULT_STORE_SETTINGS.standardShippingPrice),
          pixDiscountPercent: Number(DEFAULT_STORE_SETTINGS.pixDiscountPercent),
          metaPixelId: payload.metaPixelId,
          installmentsMax: payload.installmentsMax,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      logAndFormatFirestoreAdminError(err, OperationType.WRITE, 'banners / categories');
    }
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STOREFRONT_CONTENT_LOCAL_KEY, JSON.stringify(payload));
      window.dispatchEvent(new CustomEvent(STOREFRONT_CONTENT_EVENT));
    } catch {
      // ignore storage errors
    }
  }
  broadcastStoreTopic('storefront-content');

  return payload;
}
