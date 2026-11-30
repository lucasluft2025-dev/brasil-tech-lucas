import {
  ClientMediaItem,
  ClientOrderPrivateDetails,
  ClientOrderPublic,
  ClientReviewRecord,
  MeusClientesSettings,
  OrderTrackingEvent,
} from './meusClientes';

export const LOCAL_ADMIN_OVERLAY_KEY = 'bt_admin_local_overlay_v1';
export const LOCAL_MC_OVERLAY_KEY = 'bt_mc_local_overlay_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface LocalCouponEntry {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  label: string;
  active: boolean;
}

export interface LocalAdminEntry {
  uid: string;
  email: string;
}

export interface LocalReviewOverride {
  status: 'pending' | 'approved' | 'rejected';
  deleted?: boolean;
}

export interface LocalQuestionOverride {
  answer?: string;
  answered?: boolean;
  date?: string;
  deleted?: boolean;
}

export interface LocalOrderOverride {
  statusStep?: number;
  trackingCode?: string;
  paymentStatus?: 'pending' | 'paid' | 'refunded';
  deleted?: boolean;
}

export interface LocalAdminOverlayState {
  productsById: Record<string, Record<string, unknown>>;
  deletedProductIds: number[];
  costsById: Record<string, number>;
  storeSettings: Record<string, unknown> | null;
  couponsByCode: Record<string, LocalCouponEntry>;
  deletedCouponCodes: string[];
  reviewOverrides: Record<string, LocalReviewOverride>;
  questionOverrides: Record<string, LocalQuestionOverride>;
  orderOverrides: Record<string, LocalOrderOverride>;
  adminsByUid: Record<string, LocalAdminEntry>;
  deletedAdminUids: string[];
  updatedAtMs: number;
}

export interface LocalMcOverlayState {
  orders: Record<string, ClientOrderPublic>;
  deletedOrderIds: string[];
  privateDetails: Record<string, ClientOrderPrivateDetails>;
  events: Record<string, OrderTrackingEvent>;
  deletedEventIds: string[];
  reviews: Record<string, ClientReviewRecord>;
  deletedReviewIds: string[];
  media: Record<string, ClientMediaItem>;
  deletedMediaIds: string[];
  settings: MeusClientesSettings | null;
  updatedAtMs: number;
}

export function createEmptyLocalAdminOverlay(): LocalAdminOverlayState {
  return {
    productsById: {},
    deletedProductIds: [],
    costsById: {},
    storeSettings: null,
    couponsByCode: {},
    deletedCouponCodes: [],
    reviewOverrides: {},
    questionOverrides: {},
    orderOverrides: {},
    adminsByUid: {},
    deletedAdminUids: [],
    updatedAtMs: 0,
  };
}

export function createEmptyLocalMcOverlay(): LocalMcOverlayState {
  return {
    orders: {},
    deletedOrderIds: [],
    privateDetails: {},
    events: {},
    deletedEventIds: [],
    reviews: {},
    deletedReviewIds: [],
    media: {},
    deletedMediaIds: [],
    settings: null,
    updatedAtMs: 0,
  };
}

function resolveBrowserStorage(customStorage?: StorageLike | null): StorageLike | null {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function readLocalAdminOverlay(storage?: StorageLike | null): LocalAdminOverlayState {
  const store = resolveBrowserStorage(storage);
  if (!store) return createEmptyLocalAdminOverlay();
  try {
    const raw = store.getItem(LOCAL_ADMIN_OVERLAY_KEY);
    if (!raw) return createEmptyLocalAdminOverlay();
    const parsed = JSON.parse(raw) as Partial<LocalAdminOverlayState>;
    if (!parsed || typeof parsed !== 'object') return createEmptyLocalAdminOverlay();
    return {
      ...createEmptyLocalAdminOverlay(),
      ...parsed,
      productsById:
        parsed.productsById && typeof parsed.productsById === 'object' ? parsed.productsById : {},
      deletedProductIds: Array.isArray(parsed.deletedProductIds)
        ? parsed.deletedProductIds.map(Number).filter(Number.isFinite)
        : [],
      costsById:
        parsed.costsById && typeof parsed.costsById === 'object' ? parsed.costsById : {},
      storeSettings:
        parsed.storeSettings && typeof parsed.storeSettings === 'object'
          ? parsed.storeSettings
          : null,
      couponsByCode:
        parsed.couponsByCode && typeof parsed.couponsByCode === 'object'
          ? parsed.couponsByCode
          : {},
      deletedCouponCodes: Array.isArray(parsed.deletedCouponCodes)
        ? parsed.deletedCouponCodes.map(String)
        : [],
      reviewOverrides:
        parsed.reviewOverrides && typeof parsed.reviewOverrides === 'object'
          ? parsed.reviewOverrides
          : {},
      questionOverrides:
        parsed.questionOverrides && typeof parsed.questionOverrides === 'object'
          ? parsed.questionOverrides
          : {},
      orderOverrides:
        parsed.orderOverrides && typeof parsed.orderOverrides === 'object'
          ? parsed.orderOverrides
          : {},
      adminsByUid:
        parsed.adminsByUid && typeof parsed.adminsByUid === 'object' ? parsed.adminsByUid : {},
      deletedAdminUids: Array.isArray(parsed.deletedAdminUids)
        ? parsed.deletedAdminUids.map(String)
        : [],
      updatedAtMs: Number(parsed.updatedAtMs || 0),
    };
  } catch {
    return createEmptyLocalAdminOverlay();
  }
}

export function mutateLocalAdminOverlay(
  updater: (draft: LocalAdminOverlayState) => void,
  storage?: StorageLike | null
): LocalAdminOverlayState {
  const next = readLocalAdminOverlay(storage);
  updater(next);
  next.updatedAtMs = Date.now();
  const store = resolveBrowserStorage(storage);
  if (store) {
    try {
      store.setItem(LOCAL_ADMIN_OVERLAY_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function readLocalMcOverlay(storage?: StorageLike | null): LocalMcOverlayState {
  const store = resolveBrowserStorage(storage);
  if (!store) return createEmptyLocalMcOverlay();
  try {
    const raw = store.getItem(LOCAL_MC_OVERLAY_KEY);
    if (!raw) return createEmptyLocalMcOverlay();
    const parsed = JSON.parse(raw) as Partial<LocalMcOverlayState>;
    if (!parsed || typeof parsed !== 'object') return createEmptyLocalMcOverlay();
    return {
      ...createEmptyLocalMcOverlay(),
      ...parsed,
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      deletedOrderIds: Array.isArray(parsed.deletedOrderIds)
        ? parsed.deletedOrderIds.map(String)
        : [],
      privateDetails:
        parsed.privateDetails && typeof parsed.privateDetails === 'object'
          ? parsed.privateDetails
          : {},
      events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
      deletedEventIds: Array.isArray(parsed.deletedEventIds)
        ? parsed.deletedEventIds.map(String)
        : [],
      reviews: parsed.reviews && typeof parsed.reviews === 'object' ? parsed.reviews : {},
      deletedReviewIds: Array.isArray(parsed.deletedReviewIds)
        ? parsed.deletedReviewIds.map(String)
        : [],
      media: parsed.media && typeof parsed.media === 'object' ? parsed.media : {},
      deletedMediaIds: Array.isArray(parsed.deletedMediaIds)
        ? parsed.deletedMediaIds.map(String)
        : [],
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : null,
      updatedAtMs: Number(parsed.updatedAtMs || 0),
    };
  } catch {
    return createEmptyLocalMcOverlay();
  }
}

export function mutateLocalMcOverlay(
  updater: (draft: LocalMcOverlayState) => void,
  storage?: StorageLike | null
): LocalMcOverlayState {
  const next = readLocalMcOverlay(storage);
  updater(next);
  next.updatedAtMs = Date.now();
  const store = resolveBrowserStorage(storage);
  if (store) {
    try {
      store.setItem(LOCAL_MC_OVERLAY_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}
