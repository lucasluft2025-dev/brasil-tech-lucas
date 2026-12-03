import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADMIN_EMAILS,
  getExpectedAdminSessionToken,
  isBootstrappedAdminEmail,
  isValidAdminSessionToken,
  validateAdminPasswordLogin,
} from './src/lib/adminSession.ts';
import {
  type ClientMediaItem,
  type ClientOrderPrivateDetails,
  type ClientOrderPublic,
  type ClientReviewRecord,
  DEFAULT_MEUS_CLIENTES_SETTINGS,
  type MeusClientesSettings,
  type OrderTrackingEvent,
  clientOrderToPersistedTracking,
  generateOpaquePublicToken,
  inferStatusCategoryFromStage,
  matchesOrderLookup,
  parseCarrierWebhookPayload,
  sanitizeOrderForPublicView,
  trackingRecordToPublicOrderAndEvents,
} from './src/lib/meusClientes.ts';
import { createSeededMeusClientesState } from './src/lib/meusClientesSeed.ts';
import { BUILTIN_SEEDED_TRACKINGS } from './src/lib/seededTrackings.ts';
import { compactTrackingKey, trackingCodesMatch } from './src/lib/trackingPayload.ts';

interface StoredTracking {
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
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readFirebaseApiKey(): string {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return parsed.apiKey || '';
  } catch {
    return '';
  }
}

const FIREBASE_API_KEY = readFirebaseApiKey();

function resolveWritableDataFile(fileName: string, tmpName: string, defaultContent: string): string {
  const localDir = path.join(__dirname, '.data');
  const tmpPath = path.join('/tmp', tmpName);
  try {
    if (!fs.existsSync(localDir)) {
      fs.mkdirSync(localDir, { recursive: true });
    }
    const testPath = path.join(localDir, fileName);
    if (!fs.existsSync(testPath)) {
      fs.writeFileSync(testPath, defaultContent, 'utf8');
    }
    fs.accessSync(testPath, fs.constants.W_OK);
    return testPath;
  } catch {
    try {
      if (!fs.existsSync(tmpPath)) {
        const localSeedPath = path.join(localDir, fileName);
        if (fs.existsSync(localSeedPath)) {
          fs.copyFileSync(localSeedPath, tmpPath);
        } else {
          fs.writeFileSync(tmpPath, defaultContent, 'utf8');
        }
      }
      fs.accessSync(tmpPath, fs.constants.W_OK);
    } catch {
      // ignore fs fallback error
    }
    return tmpPath;
  }
}

function resolveStorageFile(): string {
  return resolveWritableDataFile('trackings.json', 'brasiltech-trackings.json', '{}');
}

const STORAGE_FILE = resolveStorageFile();
const TRACKING_SEEDS_FILE = resolveWritableDataFile(
  'tracking_seeds.json',
  'brasiltech-tracking-seeds.json',
  '[]'
);
const trackingStore = new Map<string, StoredTracking>();

function loadInitialTrackings(): void {
  try {
    const raw = fs.readFileSync(STORAGE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredTracking>;
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([key, val]) => {
        if (val && typeof val === 'object' && val.code) {
          trackingStore.set(key.toUpperCase(), {
            ...val,
            code: String(val.code).toUpperCase(),
          });
        }
      });
    }
  } catch {
    // start empty if file unreadable
  }

  // Apply built-in seeded trackings once (never resurrecting records deleted later by admin)
  try {
    const seededRaw = fs.readFileSync(TRACKING_SEEDS_FILE, 'utf8');
    const seededList = JSON.parse(seededRaw) as unknown;
    const appliedSeeds = new Set(
      Array.isArray(seededList) ? seededList.map((s) => String(s).toUpperCase()) : []
    );
    let dirty = false;
    Object.values(BUILTIN_SEEDED_TRACKINGS).forEach((seedItem) => {
      const code = seedItem.code.toUpperCase();
      if (!appliedSeeds.has(code)) {
        appliedSeeds.add(code);
        if (!trackingStore.has(code)) {
          trackingStore.set(code, { ...seedItem });
          dirty = true;
        }
      }
    });
    if (dirty) {
      persistTrackingsToDisk();
    }
    fs.writeFileSync(
      TRACKING_SEEDS_FILE,
      JSON.stringify(Array.from(appliedSeeds), null, 2),
      'utf8'
    );
  } catch {
    // fallback ensures built-in tracking is present if empty
    if (trackingStore.size === 0) {
      Object.values(BUILTIN_SEEDED_TRACKINGS).forEach((seedItem) => {
        trackingStore.set(seedItem.code.toUpperCase(), { ...seedItem });
      });
    }
  }
}

function persistTrackingsToDisk(): void {
  try {
    const obj: Record<string, StoredTracking> = {};
    trackingStore.forEach((val, key) => {
      obj[key] = val;
    });
    fs.writeFileSync(STORAGE_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {
    // keep in-memory store even if disk write fails
  }
}

loadInitialTrackings();

function sanitizeTrackingCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 60);
}

function isValidCode(code: string): boolean {
  return /^[A-Z0-9_-]{3,60}$/.test(code);
}

function toPublicTracking(
  item: StoredTracking
): Omit<StoredTracking, 'customerCpf' | 'customerPhone' | 'customerCep'> & {
  customerAddress?: string;
} {
  const isBuiltinShowcase = Boolean(BUILTIN_SEEDED_TRACKINGS[item.code]);
  return {
    code: item.code,
    orderCode: item.orderCode,
    customerLabel: item.customerLabel,
    maskedCpf: item.maskedCpf || '',
    ...(isBuiltinShowcase && item.customerAddress ? { customerAddress: item.customerAddress } : {}),
    productSummary: item.productSummary,
    cityState: item.cityState,
    originCityState: item.originCityState,
    destinationCityState: item.destinationCityState,
    currentLocation: item.currentLocation,
    routeProgress: item.routeProgress,
    invoiceNumber: item.invoiceNumber,
    orderTotal: item.orderTotal,
    weightKg: item.weightKg,
    shippingLabel: item.shippingLabel,
    ...(item.estimatedDelivery ? { estimatedDelivery: item.estimatedDelivery } : {}),
    statusStep: item.statusStep,
    statusNote: item.statusNote,
    active: item.active,
    createdAtLabel: item.createdAtLabel,
    updatedAtLabel: item.updatedAtLabel,
  };
}

const verifiedTokenCache = new Map<string, { email: string; expiresAt: number }>();

async function verifyFirebaseAdminBearer(authHeader?: string): Promise<boolean> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !FIREBASE_API_KEY) {
    return false;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return false;
  const cached = verifiedTokenCache.get(idToken);
  if (cached && cached.expiresAt > Date.now()) {
    return true;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!res.ok) {
        if (res.status >= 500 && attempt === 0) continue;
        return false;
      }
      const data = (await res.json()) as {
        users?: Array<{
          email?: string;
          emailVerified?: boolean;
          providerUserInfo?: Array<{ providerId?: string }>;
        }>;
      };
      const user = data.users?.[0];
      const normalizedEmail = user?.email?.trim().toLowerCase() || '';
      const hasGoogleProvider = Boolean(
        user?.providerUserInfo?.some((p) => p?.providerId === 'google.com')
      );
      const ok = Boolean(
        user &&
          (isBootstrappedAdminEmail(user.email, user.emailVerified) ||
            (ADMIN_EMAILS.includes(normalizedEmail) && hasGoogleProvider))
      );
      if (ok && user?.email) {
        verifiedTokenCache.set(idToken, {
          email: user.email,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
      }
      return ok;
    } catch {
      if (attempt === 1) return false;
    }
  }
  return false;
}

async function isAuthorizedAdminRequest(req: express.Request): Promise<boolean> {
  const sessionToken = req.header('x-admin-session');
  if (isValidAdminSessionToken(sessionToken)) {
    return true;
  }
  return verifyFirebaseAdminBearer(req.header('authorization'));
}

// --- Real-Time SSE Broadcast Hub ---
const sseClients = new Set<express.Response>();

function broadcastStoreEvent(topic: string, code?: string): void {
  const payload = JSON.stringify({ topic, ...(code ? { code } : {}), ts: Date.now() });
  const frame = `data: ${payload}\n\n`;
  sseClients.forEach((clientRes) => {
    try {
      clientRes.write(frame);
    } catch {
      sseClients.delete(clientRes);
    }
  });
}

// --- Shared Persistent Store Data (Products, Settings, Coupons, Reviews, Q&A, Orders) ---
interface StoredCouponRecord {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  label: string;
  active: boolean;
}

interface StoredReviewOverride {
  status: 'pending' | 'approved' | 'rejected';
  deleted?: boolean;
}

interface StoredQuestionOverride {
  answer?: string;
  answered?: boolean;
  date?: string;
  deleted?: boolean;
}

interface StoredOrderOverride {
  statusStep?: number;
  trackingCode?: string;
  paymentStatus?: 'pending' | 'paid' | 'refunded';
  deleted?: boolean;
}

interface StoreDataFileState {
  productsById: Record<string, Record<string, unknown>>;
  deletedProductIds: number[];
  costs: Record<string, number>;
  storeSettings: Record<string, unknown> | null;
  couponsByCode: Record<string, StoredCouponRecord>;
  deletedCouponCodes: string[];
  reviewOverrides: Record<string, StoredReviewOverride>;
  reviewsById: Record<string, Record<string, unknown>>;
  questionOverrides: Record<string, StoredQuestionOverride>;
  questionsById: Record<string, Record<string, unknown>>;
  orderOverrides: Record<string, StoredOrderOverride>;
  ordersByCode: Record<string, Record<string, unknown>>;
  adminsByUid: Record<string, { uid: string; email: string }>;
  updatedAt: string;
}

function createEmptyStoreData(): StoreDataFileState {
  return {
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
    adminsByUid: {},
    updatedAt: new Date().toISOString(),
  };
}

function resolveStoreDataFile(): string {
  return resolveWritableDataFile(
    'store_data.json',
    'brasiltech-store-data.json',
    JSON.stringify(createEmptyStoreData(), null, 2)
  );
}

const STORE_DATA_FILE = resolveStoreDataFile();
let storeDataState: StoreDataFileState = createEmptyStoreData();

try {
  const raw = fs.readFileSync(STORE_DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw) as Partial<StoreDataFileState>;
  if (parsed && typeof parsed === 'object') {
    storeDataState = {
      ...createEmptyStoreData(),
      ...parsed,
      productsById: parsed.productsById && typeof parsed.productsById === 'object' ? parsed.productsById : {},
      deletedProductIds: Array.isArray(parsed.deletedProductIds) ? parsed.deletedProductIds.map(Number) : [],
      costs: parsed.costs && typeof parsed.costs === 'object' ? parsed.costs : {},
      storeSettings: parsed.storeSettings && typeof parsed.storeSettings === 'object' ? parsed.storeSettings : null,
      couponsByCode: parsed.couponsByCode && typeof parsed.couponsByCode === 'object' ? parsed.couponsByCode : {},
      deletedCouponCodes: Array.isArray(parsed.deletedCouponCodes) ? parsed.deletedCouponCodes.map(String) : [],
      reviewOverrides: parsed.reviewOverrides && typeof parsed.reviewOverrides === 'object' ? parsed.reviewOverrides : {},
      reviewsById: parsed.reviewsById && typeof parsed.reviewsById === 'object' ? parsed.reviewsById : {},
      questionOverrides: parsed.questionOverrides && typeof parsed.questionOverrides === 'object' ? parsed.questionOverrides : {},
      questionsById: parsed.questionsById && typeof parsed.questionsById === 'object' ? parsed.questionsById : {},
      orderOverrides: parsed.orderOverrides && typeof parsed.orderOverrides === 'object' ? parsed.orderOverrides : {},
      ordersByCode: parsed.ordersByCode && typeof parsed.ordersByCode === 'object' ? parsed.ordersByCode : {},
      adminsByUid: parsed.adminsByUid && typeof parsed.adminsByUid === 'object' ? parsed.adminsByUid : {},
    };
    if (
      storeDataState.storeSettings &&
      typeof storeDataState.storeSettings.address === 'string' &&
      /curitiba|get[úu]lio|loja\s*2|loja\s*3/i.test(storeDataState.storeSettings.address)
    ) {
      storeDataState.storeSettings.address =
        'Atendimento 100% Online · Envio para todo o Brasil';
      try {
        fs.writeFileSync(STORE_DATA_FILE, JSON.stringify(storeDataState, null, 2), 'utf8');
      } catch {
        // ignore write failure
      }
    }
  }
} catch {
  storeDataState = createEmptyStoreData();
}

function persistStoreData(): void {
  storeDataState.updatedAt = new Date().toISOString();
  try {
    fs.writeFileSync(STORE_DATA_FILE, JSON.stringify(storeDataState, null, 2), 'utf8');
  } catch {
    // keep in-memory store even if disk write fails
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, status: 'up', ts: Date.now() });
  });

  // SSE stream for instant live updates across storefront visitors & admin tabs
  app.get('/api/store-events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Public store data (no wholesale costs, no customer PII orders)
  app.get('/api/store-data', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      productsById: storeDataState.productsById,
      deletedProductIds: storeDataState.deletedProductIds,
      storeSettings: storeDataState.storeSettings,
      couponsByCode: storeDataState.couponsByCode,
      deletedCouponCodes: storeDataState.deletedCouponCodes,
      reviewOverrides: storeDataState.reviewOverrides,
      reviewsById: storeDataState.reviewsById,
      questionOverrides: storeDataState.questionOverrides,
      questionsById: storeDataState.questionsById,
      orderOverrides: storeDataState.orderOverrides,
      updatedAt: storeDataState.updatedAt,
    });
  });

  // Admin session exchange (allows verified Google Admins or owner password login to obtain X-Admin-Session)
  app.post('/api/admin/auth/session', async (req, res) => {
    const body = (req.body || {}) as { email?: string; password?: string };
    const passwordOk =
      typeof body.email === 'string' &&
      typeof body.password === 'string' &&
      validateAdminPasswordLogin(body.email, body.password);
    const bearerOk = passwordOk
      ? true
      : await isAuthorizedAdminRequest(req);
    if (!bearerOk) {
      res.status(401).json({ error: 'Acesso administrativo não autorizado.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, sessionToken: getExpectedAdminSessionToken() });
  });

  // Admin full store data (includes wholesale costs & server-recorded orders)
  app.get('/api/admin/store-data', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(storeDataState);
  });

  // Admin: upsert product + wholesale cost
  app.post('/api/admin/products', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as {
      product?: Record<string, unknown>;
      costPrice?: number;
    };
    const prod = body.product;
    const prodId = Number(prod?.id);
    if (!prod || !Number.isFinite(prodId) || prodId <= 0) {
      res.status(400).json({ error: 'Produto inválido.' });
      return;
    }
    const key = String(prodId);
    storeDataState.productsById[key] = { ...prod, id: prodId, updatedAtMs: Date.now() };
    storeDataState.deletedProductIds = storeDataState.deletedProductIds.filter((id) => id !== prodId);
    if (typeof body.costPrice === 'number' && Number.isFinite(body.costPrice)) {
      storeDataState.costs[key] = Math.max(0, Number(body.costPrice));
    }
    persistStoreData();
    broadcastStoreEvent('products', key);
    res.json({ ok: true, product: storeDataState.productsById[key] });
  });

  // Admin: adjust single product stock
  app.patch('/api/admin/products/:id/stock', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const prodId = Number(req.params.id);
    if (!Number.isFinite(prodId) || prodId <= 0) {
      res.status(400).json({ error: 'ID de produto inválido.' });
      return;
    }
    const body = (req.body || {}) as { stock?: number; product?: Record<string, unknown> };
    const nextStock = Math.max(0, Math.round(Number(body.stock ?? 0)));
    const key = String(prodId);
    const base = storeDataState.productsById[key] || body.product || { id: prodId };
    storeDataState.productsById[key] = { ...base, id: prodId, stock: nextStock, updatedAtMs: Date.now() };
    storeDataState.deletedProductIds = storeDataState.deletedProductIds.filter((id) => id !== prodId);
    persistStoreData();
    broadcastStoreEvent('products', key);
    res.json({ ok: true, stock: nextStock });
  });

  // Admin: deduct stock from order items
  app.post('/api/admin/products/deduct-stock', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as {
      items?: Array<{ id: number; qty: number }>;
      productsSnapshot?: Array<Record<string, unknown>>;
    };
    const items = Array.isArray(body.items) ? body.items : [];
    const snapshot = Array.isArray(body.productsSnapshot) ? body.productsSnapshot : [];
    let updated = 0;
    items.forEach((item) => {
      const idNum = Number(item.id);
      const qty = Math.max(1, Math.round(Number(item.qty || 1)));
      const key = String(idNum);
      const existing =
        storeDataState.productsById[key] ||
        snapshot.find((p) => Number(p.id) === idNum);
      if (!existing) return;
      const curStock = Number(existing.stock ?? 0);
      const curSold = Number(existing.sold ?? 0);
      storeDataState.productsById[key] = {
        ...existing,
        id: idNum,
        stock: Math.max(0, curStock - qty),
        sold: curSold + qty,
        updatedAtMs: Date.now(),
      };
      updated += 1;
    });
    if (updated > 0) {
      persistStoreData();
      broadcastStoreEvent('products');
    }
    res.json({ ok: true, updated });
  });

  // Admin: delete product
  app.delete('/api/admin/products/:id', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const prodId = Number(req.params.id);
    if (!Number.isFinite(prodId) || prodId <= 0) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }
    const key = String(prodId);
    delete storeDataState.productsById[key];
    delete storeDataState.costs[key];
    if (!storeDataState.deletedProductIds.includes(prodId)) {
      storeDataState.deletedProductIds.push(prodId);
    }
    persistStoreData();
    broadcastStoreEvent('products', key);
    res.json({ ok: true });
  });

  // Admin: store settings
  app.post('/api/admin/store-settings', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    storeDataState.storeSettings = {
      storeName: String(body.storeName || 'Brasil Tech').trim().slice(0, 100),
      cnpj: String(body.cnpj || '').trim().slice(0, 40),
      address: String(body.address || '').trim().slice(0, 200),
      phone: String(body.phone || '').trim().slice(0, 30),
      whatsappDigits: String(body.whatsappDigits || '').replace(/\D/g, '').slice(0, 20),
      email: String(body.email || '').trim().slice(0, 160),
      expressShippingPrice: Math.max(0, Number(body.expressShippingPrice ?? 30)),
      standardShippingPrice: Math.max(0, Number(body.standardShippingPrice ?? 15)),
      pixDiscountPercent: Math.min(90, Math.max(0, Number(body.pixDiscountPercent ?? 0))),
    };
    persistStoreData();
    broadcastStoreEvent('store-settings');
    res.json({ ok: true, storeSettings: storeDataState.storeSettings });
  });

  // Admin: team admins registry
  app.get('/api/admin/admins', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ admins: Object.values(storeDataState.adminsByUid || {}) });
  });

  app.post('/api/admin/admins', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as { uid?: string; email?: string };
    const uid = String(body.uid || '').trim().slice(0, 128);
    const email = String(body.email || '').trim().slice(0, 160);
    if (!uid || !email) {
      res.status(400).json({ error: 'UID e e-mail do administrador são obrigatórios.' });
      return;
    }
    storeDataState.adminsByUid[uid] = { uid, email };
    persistStoreData();
    broadcastStoreEvent('admins', uid);
    res.json({ ok: true, admin: storeDataState.adminsByUid[uid] });
  });

  app.delete('/api/admin/admins/:uid', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const uid = String(req.params.uid || '').trim().slice(0, 128);
    delete storeDataState.adminsByUid[uid];
    persistStoreData();
    broadcastStoreEvent('admins', uid);
    res.json({ ok: true });
  });

  // Admin: upsert coupon
  app.post('/api/admin/coupons', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as Partial<StoredCouponRecord>;
    const code = String(body.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!code) {
      res.status(400).json({ error: 'Código de cupom inválido.' });
      return;
    }
    const record: StoredCouponRecord = {
      code,
      type: body.type === 'fixed' ? 'fixed' : 'percent',
      value: Math.max(0, Number(body.value || 0)),
      label: String(body.label || '').trim().slice(0, 80),
      active: body.active !== false,
    };
    storeDataState.couponsByCode[code] = record;
    storeDataState.deletedCouponCodes = storeDataState.deletedCouponCodes.filter((c) => c !== code);
    persistStoreData();
    broadcastStoreEvent('coupons', code);
    res.json({ ok: true, coupon: record });
  });

  // Admin: delete coupon
  app.delete('/api/admin/coupons/:code', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const code = String(req.params.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    if (!code) {
      res.status(400).json({ error: 'Código inválido.' });
      return;
    }
    delete storeDataState.couponsByCode[code];
    if (!storeDataState.deletedCouponCodes.includes(code)) {
      storeDataState.deletedCouponCodes.push(code);
    }
    persistStoreData();
    broadcastStoreEvent('coupons', code);
    res.json({ ok: true });
  });

  // Public: record customer Q&A / review fallback so admin always sees it
  app.post('/api/questions', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const docId = String(body.docId || `q_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!docId || !String(body.question || '').trim()) {
      res.status(400).json({ error: 'Pergunta inválida.' });
      return;
    }
    storeDataState.questionsById[docId] = {
      docId,
      productId: Number(body.productId || 1),
      productName: String(body.productName || '').slice(0, 160),
      userId: String(body.userId || '').slice(0, 120),
      authorName: String(body.authorName || 'Cliente').slice(0, 80),
      question: String(body.question || '').trim().slice(0, 600),
      answer: '',
      date: String(body.date || new Date().toLocaleDateString('pt-BR')).slice(0, 60),
      answered: false,
    };
    persistStoreData();
    broadcastStoreEvent('questions', docId);
    res.json({ ok: true });
  });

  app.post('/api/reviews', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const docId = String(body.docId || `rev_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!docId || !String(body.comment || '').trim()) {
      res.status(400).json({ error: 'Avaliação inválida.' });
      return;
    }
    storeDataState.reviewsById[docId] = {
      docId,
      id: Number(body.id || Date.now()),
      productId: Number(body.productId || 1),
      product: String(body.product || '').slice(0, 160),
      author: String(body.author || 'Cliente').slice(0, 80),
      city: String(body.city || 'Cliente Verificado').slice(0, 80),
      rating: Math.min(5, Math.max(1, Math.round(Number(body.rating || 5)))),
      date: String(body.date || new Date().toLocaleDateString('pt-BR')).slice(0, 60),
      comment: String(body.comment || '').trim().slice(0, 1000),
      userId: String(body.userId || '').slice(0, 120),
      status: 'pending',
    };
    persistStoreData();
    broadcastStoreEvent('reviews', docId);
    res.json({ ok: true });
  });

  // Public checkout -> record order snapshot securely for Admin visibility (never listed publicly)
  app.post('/api/orders', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const code = String(body.code || '').trim().slice(0, 60);
    if (!code) {
      res.status(400).json({ error: 'Pedido inválido.' });
      return;
    }
    storeDataState.ordersByCode[code] = { ...body, code, docId: code };
    if (storeDataState.orderOverrides[code]?.deleted) {
      delete storeDataState.orderOverrides[code];
    }
    persistStoreData();
    broadcastStoreEvent('orders', code);
    res.json({ ok: true });
  });

  // Admin: answer / delete question
  app.post('/api/admin/questions/:docId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const docId = String(req.params.docId || '').slice(0, 80);
    const body = (req.body || {}) as { answer?: string; date?: string };
    const answer = String(body.answer || '').trim().slice(0, 1200);
    const dateLabel = String(
      body.date || `${new Date().toLocaleDateString('pt-BR')} • Brasil Tech Oficial`
    ).slice(0, 80);
    storeDataState.questionOverrides[docId] = {
      answer,
      answered: true,
      date: dateLabel,
      deleted: false,
    };
    if (storeDataState.questionsById[docId]) {
      storeDataState.questionsById[docId] = {
        ...storeDataState.questionsById[docId],
        answer,
        answered: true,
        date: dateLabel,
      };
    }
    persistStoreData();
    broadcastStoreEvent('questions', docId);
    res.json({ ok: true });
  });

  app.delete('/api/admin/questions/:docId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const docId = String(req.params.docId || '').slice(0, 80);
    storeDataState.questionOverrides[docId] = { deleted: true };
    delete storeDataState.questionsById[docId];
    persistStoreData();
    broadcastStoreEvent('questions', docId);
    res.json({ ok: true });
  });

  // Admin: moderate / delete review
  app.post('/api/admin/reviews/:docId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const docId = String(req.params.docId || '').slice(0, 80);
    const body = (req.body || {}) as { status?: string };
    const status =
      body.status === 'approved' || body.status === 'rejected' ? body.status : 'pending';
    storeDataState.reviewOverrides[docId] = { status, deleted: false };
    if (storeDataState.reviewsById[docId]) {
      storeDataState.reviewsById[docId] = {
        ...storeDataState.reviewsById[docId],
        status,
      };
    }
    persistStoreData();
    broadcastStoreEvent('reviews', docId);
    res.json({ ok: true });
  });

  app.delete('/api/admin/reviews/:docId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const docId = String(req.params.docId || '').slice(0, 80);
    storeDataState.reviewOverrides[docId] = { status: 'rejected', deleted: true };
    delete storeDataState.reviewsById[docId];
    persistStoreData();
    broadcastStoreEvent('reviews', docId);
    res.json({ ok: true });
  });

  function isPlaceholderTrackingCode(rawCode: string): boolean {
    const clean = sanitizeTrackingCode(rawCode);
    return (
      !clean ||
      clean === 'AGUARDANDO-POSTAGEM' ||
      clean === 'AGUARDANDO-ENVIO' ||
      clean === 'AGUARDANDO'
    );
  }

  function storeOrderToStoredTracking(orderCode: string): StoredTracking | null {
    const rawOrder = storeDataState.ordersByCode[orderCode];
    const override = storeDataState.orderOverrides[orderCode];
    if (override?.deleted) return null;
    if (!rawOrder && !override) return null;

    const mergedTracking = String(override?.trackingCode ?? rawOrder?.trackingCode ?? '').trim();
    const cleanCode = sanitizeTrackingCode(mergedTracking);
    if (!isValidCode(cleanCode) || isPlaceholderTrackingCode(cleanCode)) {
      return null;
    }

    const statusStep = Math.min(
      4,
      Math.max(0, Math.round(Number(override?.statusStep ?? rawOrder?.statusStep ?? 0)))
    );
    const items = Array.isArray(rawOrder?.items)
      ? (rawOrder.items as Array<{ qty?: number; name?: string }>)
      : [];
    const productSummary =
      items
        .map((it) => `${Math.max(1, Number(it.qty || 1))}x ${String(it.name || 'Produto')}`)
        .join(', ')
        .slice(0, 240) || `Pedido ${orderCode}`;
    const cityState = String(rawOrder?.cityState || 'São Paulo - SP').trim() || 'São Paulo - SP';
    const progressByStep: Record<number, number> = { 0: 10, 1: 28, 2: 56, 3: 85, 4: 100 };
    const stepTitles = [
      'Pedido criado',
      'Pedido em andamento',
      'Pedido em logística',
      'Saiu para entrega',
      'Entregue',
    ];
    const nowLabel = new Date().toLocaleString('pt-BR').slice(0, 60);

    return {
      code: cleanCode,
      orderCode,
      customerLabel: String(rawOrder?.customerName || 'Cliente Brasil Tech').trim().slice(0, 80) || 'Cliente Brasil Tech',
      maskedCpf: '',
      productSummary,
      cityState,
      originCityState: 'São Paulo - SP',
      destinationCityState: cityState,
      currentLocation: statusStep >= 4 ? cityState : 'São Paulo - SP',
      routeProgress: progressByStep[statusStep] ?? 10,
      invoiceNumber: orderCode.replace(/\D/g, '').slice(-6) || '001482',
      orderTotal: Math.max(0, Number(rawOrder?.total || 0)),
      weightKg: 1.2,
      shippingLabel: String(rawOrder?.shippingLabel || 'Brasil Tech Express').slice(0, 120),
      statusStep,
      statusNote: stepTitles[statusStep] || 'Pedido em logística',
      active: true,
      createdAtLabel: String(rawOrder?.createdAt || nowLabel).slice(0, 60),
      updatedAtLabel: nowLabel,
    };
  }

  // Admin: update / delete order
  app.post('/api/admin/orders/:code', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const code = String(req.params.code || '').trim().slice(0, 60);
    const body = (req.body || {}) as StoredOrderOverride;
    const paymentStatus =
      body.paymentStatus === 'paid' || body.paymentStatus === 'refunded'
        ? body.paymentStatus
        : 'pending';
    const statusStep = Math.min(4, Math.max(0, Math.round(Number(body.statusStep ?? 0))));
    const trackingCode = String(body.trackingCode || '').trim().slice(0, 60);
    storeDataState.orderOverrides[code] = {
      statusStep,
      trackingCode,
      paymentStatus,
      deleted: false,
    };
    if (storeDataState.ordersByCode[code]) {
      storeDataState.ordersByCode[code] = {
        ...storeDataState.ordersByCode[code],
        statusStep,
        trackingCode,
        paymentStatus,
      };
    }

    const cleanTracking = sanitizeTrackingCode(trackingCode);
    if (isValidCode(cleanTracking) && !isPlaceholderTrackingCode(cleanTracking)) {
      const existingTrk = trackingStore.get(cleanTracking);
      const fromOrder = storeOrderToStoredTracking(code);
      if (existingTrk) {
        trackingStore.set(cleanTracking, {
          ...existingTrk,
          orderCode: existingTrk.orderCode || code,
          statusStep,
          active: true,
          updatedAtLabel: new Date().toLocaleString('pt-BR').slice(0, 60),
        });
        persistTrackingsToDisk();
      } else if (fromOrder) {
        trackingStore.set(cleanTracking, fromOrder);
        persistTrackingsToDisk();
      }
      broadcastStoreEvent('trackings', cleanTracking);
    }

    persistStoreData();
    broadcastStoreEvent('orders', code);
    res.json({ ok: true });
  });

  app.delete('/api/admin/orders/:code', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const code = String(req.params.code || '').trim().slice(0, 60);
    storeDataState.orderOverrides[code] = { deleted: true };
    delete storeDataState.ordersByCode[code];
    persistStoreData();
    broadcastStoreEvent('orders', code);
    res.json({ ok: true });
  });

  // Admin: list all trackings (includes full NF-e/label/WhatsApp details)
  app.get('/api/trackings', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const items = Array.from(trackingStore.values()).sort((a, b) =>
      b.updatedAtLabel.localeCompare(a.updatedAtLabel)
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items });
  });

  // Public: list all active sanitized trackings across Trackings, Meus Clientes, and Checkout Orders (zero PII)
  app.get('/api/trackings-public', (_req, res) => {
    const byCode = new Map<string, ReturnType<typeof toPublicTracking>>();

    Object.keys(storeDataState.ordersByCode || {}).forEach((orderCode) => {
      const converted = storeOrderToStoredTracking(orderCode);
      if (converted && converted.active) {
        byCode.set(converted.code, toPublicTracking(converted));
      }
    });

    const settings = mcState.settings || DEFAULT_MEUS_CLIENTES_SETTINGS;
    Object.values(mcState.orders).forEach((ord) => {
      if (!ord || (!ord.trackingActive && !ord.publicShowcase) || ord.trackingActive === false) return;
      const publicOrder = sanitizeOrderForPublicView(
        ord as ClientOrderPublic & Record<string, unknown>,
        settings
      );
      const events = Object.values(mcState.events).filter(
        (ev) => ev && ev.orderId === ord.id && ev.publicVisible !== false
      );
      const converted = clientOrderToPersistedTracking(publicOrder, events);
      if (converted.code && converted.active) {
        byCode.set(converted.code, converted);
      }
    });

    trackingStore.forEach((item) => {
      if (item && item.active) {
        byCode.set(item.code, toPublicTracking(item));
      }
    });

    const items = Array.from(byCode.values()).sort((a, b) =>
      String(b.updatedAtLabel || '').localeCompare(String(a.updatedAtLabel || ''))
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items });
  });

  function findStoredTrackingByQuery(rawQuery: unknown): StoredTracking | null {
    const queryStr = String(rawQuery || '').trim();
    if (!queryStr) return null;
    const strippedQueries = /^trk_/i.test(queryStr)
      ? [queryStr, queryStr.replace(/^trk_/i, '')]
      : [queryStr];

    for (const candidateQuery of strippedQueries) {
      const cleanCode = sanitizeTrackingCode(candidateQuery.replace(/^#+/, ''));
      if (isValidCode(cleanCode)) {
        const exact = trackingStore.get(cleanCode);
        if (exact && exact.active) return exact;
      }
      const compact = compactTrackingKey(candidateQuery);
      if (compact.length < 3) continue;
      for (const item of trackingStore.values()) {
        if (!item || !item.active) continue;
        if (
          trackingCodesMatch(item.code, candidateQuery) ||
          trackingCodesMatch(item.orderCode, candidateQuery)
        ) {
          return item;
        }
      }
    }

    // Fallback to checkout orders that have a real trackingCode saved
    for (const orderCode of Object.keys(storeDataState.ordersByCode || {})) {
      const converted = storeOrderToStoredTracking(orderCode);
      if (!converted || !converted.active) continue;
      for (const candidateQuery of strippedQueries) {
        if (
          trackingCodesMatch(converted.code, candidateQuery) ||
          trackingCodesMatch(converted.orderCode, candidateQuery)
        ) {
          return converted;
        }
      }
    }
    return null;
  }

  // Public: tracking code / order code lookup across Trackings, Checkout Orders, and Meus Clientes (zero unmasked PII, active records only)
  app.get('/api/trackings/:code', (req, res) => {
    const rawParam = String(req.params.code || '').trim();
    const cleanCode = sanitizeTrackingCode(rawParam);
    const compact = compactTrackingKey(rawParam);
    if (!isValidCode(cleanCode) && compact.length < 3) {
      res.status(404).json({ error: 'Código inválido.' });
      return;
    }

    const found = findStoredTrackingByQuery(rawParam);
    if (found) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ tracking: toPublicTracking(found) });
      return;
    }

    const settings = mcState.settings || DEFAULT_MEUS_CLIENTES_SETTINGS;
    const mcMatch = Object.values(mcState.orders).find(
      (ord) =>
        ord &&
        ord.trackingActive !== false &&
        (ord.trackingActive || ord.publicShowcase) &&
        matchesOrderLookup(ord, rawParam)
    );
    if (mcMatch) {
      const publicOrder = sanitizeOrderForPublicView(
        mcMatch as ClientOrderPublic & Record<string, unknown>,
        settings
      );
      const events = Object.values(mcState.events).filter(
        (ev) => ev && ev.orderId === mcMatch.id && ev.publicVisible !== false
      );
      const converted = clientOrderToPersistedTracking(publicOrder, events);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ tracking: converted });
      return;
    }

    res.status(404).json({ error: 'Rastreio não encontrado.' });
  });

  // Admin: create or update tracking record
  app.post('/api/trackings', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as Partial<StoredTracking>;
    const cleanCode = sanitizeTrackingCode(body.code);
    if (!isValidCode(cleanCode)) {
      res.status(400).json({ error: 'Código de rastreio inválido. Use ao menos 3 letras ou números.' });
      return;
    }
    const customerLabel = (String(body.customerLabel || '').trim() || 'Cliente Brasil Tech').slice(0, 80);
    const productSummary = (String(body.productSummary || '').trim() || 'Pedido Brasil Tech').slice(0, 240);
    const rawDest = String(body.destinationCityState || body.cityState || '').trim();
    const dest = (rawDest.length >= 2 ? rawDest : 'São Paulo - SP').slice(0, 120);

    const existing = trackingStore.get(cleanCode);
    const nowLabel = new Date().toLocaleString('pt-BR').slice(0, 60);
    const parsedStep = Number(body.statusStep);
    const statusStep = Math.min(4, Math.max(0, Math.round(Number.isFinite(parsedStep) ? parsedStep : 0)));
    const origin = String(body.originCityState || existing?.originCityState || 'São Paulo - SP')
      .trim()
      .slice(0, 120);
    const parsedProgress = Number(body.routeProgress ?? existing?.routeProgress ?? 15);
    const routeProgress = Math.min(
      100,
      Math.max(0, Math.round(Number.isFinite(parsedProgress) ? parsedProgress : 15))
    );
    const parsedOrderTotal = Number(body.orderTotal ?? existing?.orderTotal ?? 0);
    const safeOrderTotal = Number.isFinite(parsedOrderTotal) ? Math.max(0, parsedOrderTotal) : 0;
    const parsedWeightKg = Number(body.weightKg ?? existing?.weightKg ?? 1.2);
    const safeWeightKg = Number.isFinite(parsedWeightKg)
      ? Math.max(0.1, Math.min(500, parsedWeightKg))
      : 1.2;

    const saved: StoredTracking = {
      code: cleanCode,
      orderCode: String(body.orderCode || existing?.orderCode || '').trim().slice(0, 40),
      customerLabel,
      maskedCpf: String(body.maskedCpf || existing?.maskedCpf || '').trim().slice(0, 30),
      customerCpf: String(body.customerCpf || existing?.customerCpf || '').trim().slice(0, 30),
      customerPhone: String(body.customerPhone || existing?.customerPhone || '').trim().slice(0, 30),
      customerAddress: String(body.customerAddress || existing?.customerAddress || '').trim().slice(0, 300),
      customerCep: String(body.customerCep || existing?.customerCep || '').trim().slice(0, 20),
      productSummary,
      cityState: dest,
      originCityState: origin || 'São Paulo - SP',
      destinationCityState: dest,
      currentLocation: String(body.currentLocation || existing?.currentLocation || origin || 'São Paulo - SP')
        .trim()
        .slice(0, 160),
      routeProgress,
      invoiceNumber: String(body.invoiceNumber || existing?.invoiceNumber || '')
        .trim()
        .slice(0, 40),
      orderTotal: safeOrderTotal,
      weightKg: safeWeightKg,
      shippingLabel: String(
        body.shippingLabel || existing?.shippingLabel || 'Correios SEDEX • Brasil Tech Express'
      )
        .trim()
        .slice(0, 120),
      ...(String(body.estimatedDelivery ?? existing?.estimatedDelivery ?? '').trim()
        ? {
            estimatedDelivery: String(
              body.estimatedDelivery ?? existing?.estimatedDelivery ?? ''
            )
              .trim()
              .slice(0, 60),
          }
        : {}),
      statusStep,
      statusNote: String(body.statusNote || '').trim().slice(0, 300),
      active: body.active !== false,
      createdAtLabel: existing?.createdAtLabel || String(body.createdAtLabel || nowLabel).slice(0, 60),
      updatedAtLabel: String(body.updatedAtLabel || nowLabel).slice(0, 60),
    };

    trackingStore.set(cleanCode, saved);
    persistTrackingsToDisk();
    broadcastStoreEvent('trackings', cleanCode);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ tracking: saved });
  });

  // Admin: delete tracking record
  app.delete('/api/trackings/:code', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const cleanCode = sanitizeTrackingCode(req.params.code);
    trackingStore.delete(cleanCode);
    persistTrackingsToDisk();
    broadcastStoreEvent('trackings', cleanCode);
    res.json({ ok: true });
  });

  // --- Shared Storefront Banners & Categories Config (Admin-editable, zero-code) ---
  const storefrontConfigFile = resolveWritableDataFile(
    'storefront_content.json',
    'brasiltech-storefront-content.json',
    '{}'
  );

  let storefrontContentCache: {
    banners?: unknown[];
    categories?: unknown[];
    metaPixelId?: string;
    installmentsMax?: number;
    updatedAt?: string;
  } = {};
  try {
    const raw = fs.readFileSync(storefrontConfigFile, 'utf8');
    const parsed = JSON.parse(raw) as typeof storefrontContentCache;
    if (parsed && typeof parsed === 'object') {
      storefrontContentCache = parsed;
    }
  } catch {
    storefrontContentCache = {};
  }

  app.get('/api/storefront-content', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(storefrontContentCache);
  });

  app.post('/api/storefront-content', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as {
      banners?: unknown[];
      categories?: unknown[];
      metaPixelId?: string;
      installmentsMax?: number;
    };
    const next = {
      banners: Array.isArray(body.banners) ? body.banners.slice(0, 20) : storefrontContentCache.banners,
      categories: Array.isArray(body.categories)
        ? body.categories.slice(0, 30)
        : storefrontContentCache.categories,
      metaPixelId:
        typeof body.metaPixelId === 'string'
          ? body.metaPixelId.replace(/\D/g, '').slice(0, 24)
          : storefrontContentCache.metaPixelId || '',
      installmentsMax:
        typeof body.installmentsMax === 'number'
          ? Math.min(24, Math.max(1, Math.round(body.installmentsMax)))
          : storefrontContentCache.installmentsMax || 12,
      updatedAt: new Date().toISOString(),
    };
    storefrontContentCache = next;
    try {
      fs.writeFileSync(storefrontConfigFile, JSON.stringify(next, null, 2), 'utf8');
    } catch {
      // keep in-memory cache
    }
    broadcastStoreEvent('storefront-content');
    res.setHeader('Cache-Control', 'no-store');
    res.json(next);
  });

  // --- Real Mercado Pago PIX API & Webhook Confirmation (NEVER simulates approval) ---
  interface StoredMpPayment {
    paymentId: string;
    orderCode: string;
    status: string;
    statusDetail: string;
    amount: number;
    qrCode: string;
    qrCodeBase64: string;
    ticketUrl: string;
    expiresAt: string;
    updatedAt: string;
  }

  const mpPaymentsFile = resolveWritableDataFile(
    'mp_payments.json',
    'brasiltech-mp-payments.json',
    '{}'
  );

  const mpPaymentStore = new Map<string, StoredMpPayment>();
  try {
    const raw = fs.readFileSync(mpPaymentsFile, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredMpPayment>;
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([k, v]) => {
        if (v && v.paymentId) mpPaymentStore.set(String(k), v);
      });
    }
  } catch {
    // ignore read error
  }

  const persistMpPayments = () => {
    try {
      const obj: Record<string, StoredMpPayment> = {};
      mpPaymentStore.forEach((v, k) => {
        obj[k] = v;
      });
      fs.writeFileSync(mpPaymentsFile, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // ignore write error
    }
  };

  app.get('/api/payments/mercadopago/status', (_req, res) => {
    const configured = Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN?.trim());
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured });
  });

  app.post('/api/payments/mercadopago/pix', async (req, res) => {
    const token = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        configured: false,
        error:
          'Gateway PIX Mercado Pago ainda não configurado no servidor (MERCADOPAGO_ACCESS_TOKEN).',
      });
      return;
    }

    const body = (req.body || {}) as {
      orderCode?: string;
      amount?: number;
      description?: string;
      payerEmail?: string;
      payerName?: string;
      payerCpf?: string;
    };

    const orderCode = String(body.orderCode || `BT-${Date.now()}`).trim().slice(0, 60);
    const amount = Number(Number(body.amount || 0).toFixed(2));
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valor inválido para geração do PIX.' });
      return;
    }

    const fullName = String(body.payerName || 'Cliente Brasil Tech').trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || 'Cliente';
    const lastName = nameParts.slice(1).join(' ') || 'Brasil Tech';
    const cpfDigits = String(body.payerCpf || '').replace(/\D/g, '').slice(0, 11);
    const email = String(body.payerEmail || 'contato@brasiltech.com.br').trim().slice(0, 160);

    const protocol = req.header('x-forwarded-proto') || req.protocol || 'https';
    const host = req.header('x-forwarded-host') || req.header('host') || '';
    const notificationUrl =
      host && !host.includes('localhost') && !host.includes('127.0.0.1')
        ? `${protocol}://${host}/api/payments/mercadopago/webhook`
        : undefined;

    try {
      const mpRes = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': `bt-pix-${orderCode}-${amount}`,
        },
        body: JSON.stringify({
          transaction_amount: amount,
          description: String(body.description || `Pedido ${orderCode} - Brasil Tech`).slice(0, 200),
          payment_method_id: 'pix',
          external_reference: orderCode,
          ...(notificationUrl ? { notification_url: notificationUrl } : {}),
          payer: {
            email,
            first_name: firstName,
            last_name: lastName,
            ...(cpfDigits.length === 11
              ? { identification: { type: 'CPF', number: cpfDigits } }
              : {}),
          },
        }),
      });

      const mpData = (await mpRes.json()) as {
        id?: number | string;
        status?: string;
        status_detail?: string;
        date_of_expiration?: string;
        message?: string;
        point_of_interaction?: {
          transaction_data?: {
            qr_code?: string;
            qr_code_base64?: string;
            ticket_url?: string;
          };
        };
      };

      if (!mpRes.ok || !mpData.id) {
        res.status(502).json({
          error: mpData.message || 'Falha ao gerar cobrança PIX no Mercado Pago.',
        });
        return;
      }

      const tx = mpData.point_of_interaction?.transaction_data;
      const saved: StoredMpPayment = {
        paymentId: String(mpData.id),
        orderCode,
        status: String(mpData.status || 'pending'),
        statusDetail: String(mpData.status_detail || ''),
        amount,
        qrCode: String(tx?.qr_code || ''),
        qrCodeBase64: String(tx?.qr_code_base64 || ''),
        ticketUrl: String(tx?.ticket_url || ''),
        expiresAt: String(mpData.date_of_expiration || ''),
        updatedAt: new Date().toISOString(),
      };
      mpPaymentStore.set(saved.paymentId, saved);
      persistMpPayments();
      res.setHeader('Cache-Control', 'no-store');
      res.json(saved);
    } catch {
      res.status(502).json({ error: 'Erro de comunicação com a API do Mercado Pago.' });
    }
  });

  app.get('/api/payments/mercadopago/:paymentId', async (req, res) => {
    const token = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim();
    const paymentId = String(req.params.paymentId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!paymentId) {
      res.status(400).json({ error: 'ID de pagamento inválido.' });
      return;
    }
    if (!token) {
      res.status(503).json({ configured: false, error: 'Mercado Pago não configurado.' });
      return;
    }
    try {
      const mpRes = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!mpRes.ok) {
        const cached = mpPaymentStore.get(paymentId);
        if (cached) {
          res.json(cached);
          return;
        }
        res.status(404).json({ error: 'Pagamento não localizado.' });
        return;
      }
      const mpData = (await mpRes.json()) as {
        id: number | string;
        status?: string;
        status_detail?: string;
        external_reference?: string;
      };
      const existing = mpPaymentStore.get(paymentId);
      const updated: StoredMpPayment = {
        paymentId,
        orderCode: String(mpData.external_reference || existing?.orderCode || ''),
        status: String(mpData.status || existing?.status || 'pending'),
        statusDetail: String(mpData.status_detail || existing?.statusDetail || ''),
        amount: existing?.amount || 0,
        qrCode: existing?.qrCode || '',
        qrCodeBase64: existing?.qrCodeBase64 || '',
        ticketUrl: existing?.ticketUrl || '',
        expiresAt: existing?.expiresAt || '',
        updatedAt: new Date().toISOString(),
      };
      mpPaymentStore.set(paymentId, updated);
      persistMpPayments();
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch {
      res.status(502).json({ error: 'Não foi possível consultar o status do pagamento.' });
    }
  });

  app.post('/api/payments/mercadopago/webhook', async (req, res) => {
    const token = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim();
    const body = (req.body || {}) as {
      type?: string;
      topic?: string;
      data?: { id?: string | number };
    };
    const queryTopic = String(req.query.topic || req.query.type || '');
    const queryId = String(req.query.id || req.query['data.id'] || '');
    const paymentId = String(body.data?.id || queryId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const isPaymentEvent =
      body.type === 'payment' ||
      body.topic === 'payment' ||
      queryTopic === 'payment';

    if (token && isPaymentEvent && paymentId) {
      try {
        const mpRes = await fetch(
          `https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (mpRes.ok) {
          const mpData = (await mpRes.json()) as {
            status?: string;
            status_detail?: string;
            external_reference?: string;
          };
          const existing = mpPaymentStore.get(paymentId);
          mpPaymentStore.set(paymentId, {
            paymentId,
            orderCode: String(mpData.external_reference || existing?.orderCode || ''),
            status: String(mpData.status || 'pending'),
            statusDetail: String(mpData.status_detail || ''),
            amount: existing?.amount || 0,
            qrCode: existing?.qrCode || '',
            qrCodeBase64: existing?.qrCodeBase64 || '',
            ticketUrl: existing?.ticketUrl || '',
            expiresAt: existing?.expiresAt || '',
            updatedAt: new Date().toISOString(),
          });
          persistMpPayments();
        }
      } catch {
        // ignore webhook fetch failure; MP retries automatically
      }
    }
    res.status(200).json({ received: true });
  });

  // --- MEUS CLIENTES Persistent Data & Media Uploads & Carrier Webhook ---
  interface MeusClientesFileState {
    seeded?: boolean;
    orders: Record<string, ClientOrderPublic>;
    privateDetails: Record<string, ClientOrderPrivateDetails>;
    events: Record<string, OrderTrackingEvent>;
    reviews: Record<string, ClientReviewRecord>;
    media: Record<string, ClientMediaItem>;
    settings: MeusClientesSettings | null;
  }

  const createEmptyMcState = (): MeusClientesFileState => ({
    seeded: false,
    orders: {},
    privateDetails: {},
    events: {},
    reviews: {},
    media: {},
    settings: null,
  });

  const MC_DATA_FILE = resolveWritableDataFile(
    'meus_clientes.json',
    'brasiltech-meus-clientes.json',
    JSON.stringify(createSeededMeusClientesState(), null, 2)
  );

  let mcState: MeusClientesFileState = createEmptyMcState();
  try {
    const raw = fs.readFileSync(MC_DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MeusClientesFileState>;
    if (parsed && typeof parsed === 'object') {
      mcState = {
        seeded: Boolean(parsed.seeded),
        orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
        privateDetails:
          parsed.privateDetails && typeof parsed.privateDetails === 'object'
            ? parsed.privateDetails
            : {},
        events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
        reviews: parsed.reviews && typeof parsed.reviews === 'object' ? parsed.reviews : {},
        media: parsed.media && typeof parsed.media === 'object' ? parsed.media : {},
        settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : null,
      };
    }
  } catch {
    mcState = createEmptyMcState();
  }

  const persistMcState = () => {
    mcState.seeded = true;
    try {
      fs.writeFileSync(MC_DATA_FILE, JSON.stringify(mcState, null, 2), 'utf8');
    } catch {
      // keep in-memory state
    }
  };

  if (
    !mcState.seeded &&
    Object.keys(mcState.orders).length === 0 &&
    Object.keys(mcState.media).length === 0 &&
    Object.keys(mcState.reviews).length === 0
  ) {
    mcState = createSeededMeusClientesState();
    persistMcState();
  } else {
    try {
      const seededRaw = fs.readFileSync(TRACKING_SEEDS_FILE, 'utf8');
      const seededList = JSON.parse(seededRaw) as unknown;
      const appliedSeeds = new Set(
        Array.isArray(seededList) ? seededList.map((s) => String(s).toUpperCase()) : []
      );
      if (!appliedSeeds.has('MC_SEED_1051')) {
        appliedSeeds.add('MC_SEED_1051');
        const fullSeed = createSeededMeusClientesState();
        const seedOrder = fullSeed.orders['mc_seed_1051'];
        if (seedOrder && !mcState.orders['mc_seed_1051']) {
          mcState.orders['mc_seed_1051'] = seedOrder;
          if (fullSeed.privateDetails['mc_seed_1051']) {
            mcState.privateDetails['mc_seed_1051'] = fullSeed.privateDetails['mc_seed_1051'];
          }
          Object.entries(fullSeed.events).forEach(([evId, ev]) => {
            if (ev.orderId === 'mc_seed_1051' && !mcState.events[evId]) {
              mcState.events[evId] = ev;
            }
          });
          persistMcState();
        }
        fs.writeFileSync(
          TRACKING_SEEDS_FILE,
          JSON.stringify(Array.from(appliedSeeds), null, 2),
          'utf8'
        );
      }
    } catch {
      // ignore seed sync error
    }
  }

  const resolveUploadDir = (): string => {
    const localDir = path.join(__dirname, '.data', 'mc_uploads');
    const tmpDir = path.join('/tmp', 'brasiltech-mc-uploads');
    try {
      if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
      fs.accessSync(localDir, fs.constants.W_OK);
      return localDir;
    } catch {
      try {
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
      } catch {
        // ignore
      }
      return tmpDir;
    }
  };

  const MC_UPLOAD_DIR = resolveUploadDir();

  app.get('/api/meus-clientes/uploads/:filename', (req, res) => {
    const safeName = path.basename(String(req.params.filename || '')).replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeName) {
      res.status(404).end();
      return;
    }
    const targetPath = path.join(MC_UPLOAD_DIR, safeName);
    if (!fs.existsSync(targetPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000');
    res.sendFile(targetPath);
  });

  app.post(
    '/api/meus-clientes/upload',
    express.raw({ type: '*/*', limit: '52mb' }),
    async (req, res) => {
      if (!(await isAuthorizedAdminRequest(req))) {
        res.status(401).json({ error: 'Acesso administrativo necessário.' });
        return;
      }
      const rawName = String(req.header('x-upload-filename') || `media_${Date.now()}.webp`);
      const extMatch = path.basename(rawName).match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'bin';
      if (!['jpg', 'jpeg', 'png', 'webp', 'avif', 'mp4', 'webm', 'mov', 'ogv'].includes(ext)) {
        res.status(400).json({ error: 'Extensão de mídia não permitida.' });
        return;
      }
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (buf.length === 0) {
        res.status(400).json({ error: 'Arquivo vazio.' });
        return;
      }
      const cleanBase = path
        .basename(rawName, `.${ext}`)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const finalName = `${cleanBase || 'mc'}_${Date.now()}.${ext}`;
      const targetPath = path.join(MC_UPLOAD_DIR, finalName);
      fs.writeFileSync(targetPath, buf);
      res.json({
        ok: true,
        url: `/api/meus-clientes/uploads/${finalName}`,
        storagePath: `local/${finalName}`,
      });
    }
  );

  // Public MEUS CLIENTES read-only endpoint (strictly zero PII, merges active Trackings too)
  app.get('/api/meus-clientes/public', (_req, res) => {
    const settings = mcState.settings || DEFAULT_MEUS_CLIENTES_SETTINGS;
    const publicOrders: Record<string, ClientOrderPublic> = {};
    const coveredKeys = new Set<string>();

    Object.values(mcState.orders).forEach((ord) => {
      if (ord && ord.publicShowcase !== false) {
        const sanitized = sanitizeOrderForPublicView(
          ord as ClientOrderPublic & Record<string, unknown>,
          settings
        );
        publicOrders[ord.id] = sanitized;
        if (sanitized.trackingCode) coveredKeys.add(compactTrackingKey(sanitized.trackingCode));
        if (sanitized.orderCode) coveredKeys.add(compactTrackingKey(sanitized.orderCode));
      }
    });

    const publicEvents: Record<string, OrderTrackingEvent> = {};
    Object.values(mcState.events).forEach((ev) => {
      if (ev && ev.publicVisible !== false) {
        publicEvents[ev.id] = ev;
      }
    });

    // Include active Admin Trackings not already represented in mcState.orders
    trackingStore.forEach((trk) => {
      if (!trk || !trk.active) return;
      const cmpCode = compactTrackingKey(trk.code);
      const cmpOrder = compactTrackingKey(trk.orderCode);
      if ((cmpCode && coveredKeys.has(cmpCode)) || (cmpOrder && coveredKeys.has(cmpOrder))) {
        return;
      }
      const converted = trackingRecordToPublicOrderAndEvents(
        toPublicTracking(trk) as unknown as Record<string, unknown>,
        settings
      );
      converted.order.publicShowcase = true;
      publicOrders[converted.order.id] = converted.order;
      converted.events.forEach((ev) => {
        publicEvents[ev.id] = ev;
      });
      if (cmpCode) coveredKeys.add(cmpCode);
      if (cmpOrder) coveredKeys.add(cmpOrder);
    });

    const publicReviews: Record<string, ClientReviewRecord> = {};
    Object.values(mcState.reviews).forEach((rev) => {
      if (rev && rev.status === 'approved' && rev.published) {
        publicReviews[rev.id] = { ...rev, reviewToken: '' };
      }
    });

    const publicMedia: Record<string, ClientMediaItem> = {};
    Object.values(mcState.media).forEach((med) => {
      if (med && med.published) {
        publicMedia[med.id] = med;
      }
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      orders: publicOrders,
      events: publicEvents,
      reviews: publicReviews,
      media: publicMedia,
      settings,
    });
  });

  // Public lookup by trackingCode, orderCode, or publicToken across Meus Clientes, Trackings & Checkout Orders
  app.get('/api/meus-clientes/lookup', (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.status(400).json({ found: false });
      return;
    }
    const settings = mcState.settings || DEFAULT_MEUS_CLIENTES_SETTINGS;
    const matched = Object.values(mcState.orders).find(
      (ord) =>
        ord &&
        ord.trackingActive !== false &&
        (ord.trackingActive || ord.publicShowcase) &&
        matchesOrderLookup(ord, q)
    );
    if (matched) {
      const events = Object.values(mcState.events).filter(
        (ev) => ev && ev.orderId === matched.id && ev.publicVisible !== false
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        found: true,
        order: sanitizeOrderForPublicView(
          matched as ClientOrderPublic & Record<string, unknown>,
          settings
        ),
        events,
      });
      return;
    }

    const trackingMatch = findStoredTrackingByQuery(q);
    if (trackingMatch) {
      const converted = trackingRecordToPublicOrderAndEvents(
        toPublicTracking(trackingMatch) as unknown as Record<string, unknown>,
        settings
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        found: true,
        order: converted.order,
        events: converted.events,
      });
      return;
    }

    res.json({ found: false });
  });

  // Public post-delivery review invite context & submission (per-order secret reviewToken)
  app.get('/api/meus-clientes/review-invite/:reviewToken', (req, res) => {
    const token = String(req.params.reviewToken || '').trim();
    const matched = Object.values(mcState.orders).find((o) => o && o.reviewToken === token);
    if (!matched) {
      res.status(404).json({ found: false });
      return;
    }
    const alreadySubmitted = Boolean(matched.reviewSubmitted || mcState.reviews[token]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      found: true,
      invite: {
        orderId: matched.id,
        orderCode: matched.orderCode,
        productId: matched.productId,
        productName: matched.productName,
        productImage: matched.productImage,
        customerLabel: matched.customerLabel,
        cityState: matched.showCityState ? matched.cityState : '',
        alreadySubmitted,
      },
    });
  });

  app.post('/api/meus-clientes/reviews/submit', (req, res) => {
    const body = (req.body || {}) as Partial<ClientReviewRecord>;
    const token = String(body.reviewToken || body.id || '').trim();
    const matchedOrder = Object.values(mcState.orders).find(
      (o) => o && o.reviewToken && o.reviewToken === token
    );
    if (!matchedOrder) {
      res.status(403).json({ error: 'Link de avaliação inválido ou expirado.' });
      return;
    }
    if (mcState.reviews[token]) {
      res.status(409).json({ error: 'Este pedido já enviou uma avaliação.' });
      return;
    }
    const comment = String(body.comment || '').trim().slice(0, 1200);
    if (comment.length < 2) {
      res.status(400).json({ error: 'Escreva um comentário sobre sua experiência.' });
      return;
    }
    const record: ClientReviewRecord = {
      id: token,
      orderId: matchedOrder.id,
      orderCode: matchedOrder.orderCode,
      reviewToken: token,
      productId: matchedOrder.productId,
      productName: matchedOrder.productName,
      authorLabel: String(body.authorLabel || 'Cliente Verificado').trim().slice(0, 80),
      showAuthor: body.showAuthor !== false,
      cityState: body.showCityState !== false ? String(body.cityState || '').trim().slice(0, 120) : '',
      showCityState: body.showCityState !== false,
      rating: Math.min(5, Math.max(1, Math.round(Number(body.rating || 5)))),
      comment,
      mediaUrl: '',
      mediaType: 'none',
      thumbnailUrl: '',
      reviewDate: new Date().toLocaleDateString('pt-BR'),
      verifiedPurchase: true,
      status: 'pending',
      published: false,
      createdAtMs: Date.now(),
    };
    mcState.reviews[token] = record;
    mcState.orders[matchedOrder.id] = { ...matchedOrder, reviewSubmitted: true };
    persistMcState();
    broadcastStoreEvent('meus-clientes', token);
    res.json({ ok: true, review: record });
  });

  // Admin: full MEUS CLIENTES state
  app.get('/api/admin/meus-clientes', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      orders: mcState.orders,
      privateDetails: mcState.privateDetails,
      events: mcState.events,
      reviews: mcState.reviews,
      media: mcState.media,
      settings: mcState.settings || DEFAULT_MEUS_CLIENTES_SETTINGS,
    });
  });

  app.post('/api/admin/meus-clientes/orders', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as {
      order?: ClientOrderPublic;
      privateDetails?: ClientOrderPrivateDetails;
    };
    if (!body.order || !body.order.id) {
      res.status(400).json({ error: 'Dados do pedido inválidos.' });
      return;
    }
    mcState.orders[body.order.id] = body.order;
    if (body.privateDetails) {
      mcState.privateDetails[body.order.id] = body.privateDetails;
    }
    persistMcState();
    broadcastStoreEvent('meus-clientes', body.order.id);
    if (body.order.trackingCode) {
      broadcastStoreEvent('trackings', body.order.trackingCode);
    }
    res.json({ ok: true, order: body.order });
  });

  app.delete('/api/admin/meus-clientes/orders/:orderId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const orderId = String(req.params.orderId || '').trim();
    delete mcState.orders[orderId];
    delete mcState.privateDetails[orderId];
    Object.keys(mcState.events).forEach((evId) => {
      if (mcState.events[evId]?.orderId === orderId) {
        delete mcState.events[evId];
      }
    });
    persistMcState();
    broadcastStoreEvent('meus-clientes', orderId);
    res.json({ ok: true });
  });

  app.post('/api/admin/meus-clientes/events', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as {
      event?: OrderTrackingEvent;
      orderStageSync?: {
        orderId: string;
        currentStage: number;
        statusCategory: ClientOrderPublic['statusCategory'];
        deliveredAt: string;
        postedAt: string;
      };
    };
    if (!body.event || !body.event.id || !body.event.orderId) {
      res.status(400).json({ error: 'Evento inválido.' });
      return;
    }
    mcState.events[body.event.id] = body.event;
    if (body.orderStageSync && mcState.orders[body.orderStageSync.orderId]) {
      const existing = mcState.orders[body.orderStageSync.orderId];
      mcState.orders[body.orderStageSync.orderId] = {
        ...existing,
        currentStage: body.orderStageSync.currentStage,
        statusCategory: body.orderStageSync.statusCategory,
        deliveredAt: body.orderStageSync.deliveredAt,
        postedAt: body.orderStageSync.postedAt,
        updatedAtMs: Date.now(),
        updatedAt: new Date().toISOString(),
      };
    }
    persistMcState();
    broadcastStoreEvent('meus-clientes', body.event.orderId);
    res.json({ ok: true, event: body.event });
  });

  app.delete('/api/admin/meus-clientes/events/:eventId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const eventId = String(req.params.eventId || '').trim();
    delete mcState.events[eventId];
    persistMcState();
    broadcastStoreEvent('meus-clientes', eventId);
    res.json({ ok: true });
  });

  app.post('/api/admin/meus-clientes/media', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as { media?: ClientMediaItem };
    if (!body.media || !body.media.id || !body.media.mediaUrl) {
      res.status(400).json({ error: 'Mídia inválida.' });
      return;
    }
    mcState.media[body.media.id] = body.media;
    persistMcState();
    broadcastStoreEvent('meus-clientes', body.media.id);
    res.json({ ok: true, media: body.media });
  });

  app.delete('/api/admin/meus-clientes/media/:mediaId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const mediaId = String(req.params.mediaId || '').trim();
    delete mcState.media[mediaId];
    persistMcState();
    broadcastStoreEvent('meus-clientes', mediaId);
    res.json({ ok: true });
  });

  app.post('/api/admin/meus-clientes/reviews', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as { review?: ClientReviewRecord };
    if (!body.review || !body.review.id) {
      res.status(400).json({ error: 'Avaliação inválida.' });
      return;
    }
    mcState.reviews[body.review.id] = body.review;
    persistMcState();
    broadcastStoreEvent('meus-clientes', body.review.id);
    res.json({ ok: true, review: body.review });
  });

  app.delete('/api/admin/meus-clientes/reviews/:reviewId', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const reviewId = String(req.params.reviewId || '').trim();
    delete mcState.reviews[reviewId];
    persistMcState();
    broadcastStoreEvent('meus-clientes', reviewId);
    res.json({ ok: true });
  });

  app.post('/api/admin/meus-clientes/settings', async (req, res) => {
    if (!(await isAuthorizedAdminRequest(req))) {
      res.status(401).json({ error: 'Acesso administrativo necessário.' });
      return;
    }
    const body = (req.body || {}) as { settings?: MeusClientesSettings };
    if (!body.settings) {
      res.status(400).json({ error: 'Configurações inválidas.' });
      return;
    }
    mcState.settings = body.settings;
    persistMcState();
    broadcastStoreEvent('meus-clientes');
    res.json({ ok: true, settings: body.settings });
  });

  // Real Carrier / Correios Webhook endpoint (requires CARRIER_WEBHOOK_SECRET, zero fake simulations)
  app.post('/api/webhooks/carrier', (req, res) => {
    const configuredSecret = process.env.CARRIER_WEBHOOK_SECRET?.trim();
    if (!configuredSecret) {
      res.status(503).json({
        configured: false,
        error: 'Webhook de transportadora ainda não configurado (CARRIER_WEBHOOK_SECRET).',
      });
      return;
    }

    const authHeader = req.header('authorization') || '';
    const bearerSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerSecret = req.header('x-webhook-secret')?.trim() || bearerSecret;
    const expectedBuf = Buffer.from(configuredSecret);
    const providedBuf = Buffer.from(headerSecret);

    if (
      expectedBuf.length === 0 ||
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(401).json({ error: 'Assinatura/segredo do webhook inválido.' });
      return;
    }

    const parsed = parseCarrierWebhookPayload((req.body || {}) as Record<string, unknown>);
    if (!parsed) {
      res.status(400).json({ error: 'Payload de rastreamento inválido.' });
      return;
    }

    const matchedOrder = Object.values(mcState.orders).find(
      (o) => o && o.trackingCode.toUpperCase() === parsed.trackingCode
    );
    if (!matchedOrder) {
      res.status(404).json({ error: 'Pedido não encontrado para o código informado.' });
      return;
    }

    const evId = generateOpaquePublicToken('wh');
    const event: OrderTrackingEvent = {
      id: evId,
      orderId: matchedOrder.id,
      publicToken: matchedOrder.publicToken,
      stageNumber: parsed.stageNumber,
      stageLabel: parsed.stageLabel,
      eventDate: parsed.eventDate,
      eventTime: parsed.eventTime,
      location: parsed.location,
      description: parsed.description,
      eventStatus: parsed.stageNumber === 13 ? 'completed' : 'current',
      source: 'carrier_webhook',
      publicVisible: true,
      sortOrder: parsed.stageNumber,
      createdAtMs: Date.now(),
    };

    mcState.events[evId] = event;
    mcState.orders[matchedOrder.id] = {
      ...matchedOrder,
      currentStage: Math.max(matchedOrder.currentStage, parsed.stageNumber),
      statusCategory: inferStatusCategoryFromStage(parsed.stageNumber),
      carrierName: parsed.carrierName || matchedOrder.carrierName,
      officialTrackingUrl: parsed.officialTrackingUrl || matchedOrder.officialTrackingUrl,
      deliveredAt: parsed.stageNumber === 13 ? parsed.eventDate : matchedOrder.deliveredAt,
      updatedAtMs: Date.now(),
      updatedAt: new Date().toISOString(),
    };
    persistMcState();
    broadcastStoreEvent('meus-clientes', matchedOrder.id);
    res.json({ ok: true, eventId: evId, orderId: matchedOrder.id });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Brasil Tech server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
