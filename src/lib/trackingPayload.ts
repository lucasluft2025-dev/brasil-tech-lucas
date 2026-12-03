export interface TrackingWriteInput {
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
}

export interface NormalizedTrackingData {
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

export interface TrackingPublicWriteFields {
  orderCode: string;
  customerLabel: string;
  maskedCpf: string;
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
  statusStep: number;
  statusNote: string;
  active: boolean;
  updatedAtLabel: string;
}

export interface TrackingLegacyPublicFields {
  orderCode: string;
  customerLabel: string;
  productSummary: string;
  cityState: string;
  shippingLabel: string;
  statusStep: number;
  statusNote: string;
  active: boolean;
  updatedAtLabel: string;
}

export interface TrackingPrivateWriteFields {
  code: string;
  customerCpf: string;
  customerPhone: string;
  customerAddress: string;
  customerCep: string;
}

export function sanitizeTrackingCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 60);
}

function extractTrackingLookupRoute(raw: string): string {
  let candidate = String(raw || '').trim();
  const routeMatch = candidate.match(/(?:rastreio|meus-clientes\/pedido)\/([^?#/\s]+)/i);
  if (routeMatch && routeMatch[1]) {
    try {
      candidate = decodeURIComponent(routeMatch[1]);
    } catch {
      candidate = routeMatch[1];
    }
  }
  return candidate;
}

export function normalizeTrackingLookup(raw: string): string {
  const candidate = extractTrackingLookupRoute(raw);
  return candidate
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 60);
}

export function compactTrackingKey(raw: string): string {
  const candidate = extractTrackingLookupRoute(raw);
  return candidate
    .replace(/^#+/, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 60);
}

export function trackingCodesMatch(a?: string | null, b?: string | null): boolean {
  const rawA = String(a || '').trim();
  const rawB = String(b || '').trim();
  if (!rawA || !rawB) return false;
  const sanA = sanitizeTrackingCode(extractTrackingLookupRoute(rawA).replace(/^#+/, ''));
  const sanB = sanitizeTrackingCode(extractTrackingLookupRoute(rawB).replace(/^#+/, ''));
  if (sanA.length >= 3 && sanA === sanB) return true;
  const cmpA = compactTrackingKey(rawA);
  const cmpB = compactTrackingKey(rawB);
  return cmpA.length >= 3 && cmpA === cmpB;
}

export function isValidTrackingCode(code: string): boolean {
  return /^[A-Z0-9_-]{3,60}$/.test(code);
}

export function formatCpfValue(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function maskCpfPublic(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 6) return '';
  const mid = digits.slice(3, Math.min(9, digits.length - 2));
  return `***.${mid.slice(0, 3)}.${mid.slice(3) || '***'}-**`;
}

export function formatPhoneValue(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 11);
  if (d.length === 0) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function defaultRouteProgressFromStep(step: number): number {
  const safe = Number.isFinite(step) ? Math.min(4, Math.max(0, Math.round(step))) : 0;
  const map: Record<number, number> = { 0: 10, 1: 28, 2: 56, 3: 85, 4: 100 };
  return map[safe] ?? 10;
}

export function buildTrackingWriteBundle(
  payload: TrackingWriteInput,
  options?: {
    existingCreatedAtLabel?: string;
    nowLabel?: string;
  }
): {
  tracking: NormalizedTrackingData;
  publicData: TrackingPublicWriteFields;
  legacyPublicData: TrackingLegacyPublicFields;
  privateData: TrackingPrivateWriteFields;
} {
  const cleanCode = sanitizeTrackingCode(payload.code);
  if (!isValidTrackingCode(cleanCode)) {
    throw new Error('Código de rastreio inválido. Use ao menos 3 letras ou números.');
  }

  const nowLabel = (options?.nowLabel || new Date().toLocaleString('pt-BR')).slice(0, 60);
  const rawStep = Number(payload.statusStep);
  const statusStep = Number.isFinite(rawStep) ? Math.min(4, Math.max(0, Math.round(rawStep))) : 0;

  const originCityState = (payload.originCityState?.trim() || 'São Paulo - SP').slice(0, 120);
  const rawDest = (
    payload.destinationCityState?.trim() ||
    payload.cityState.trim() ||
    'São Paulo - SP'
  ).slice(0, 120);
  const safeDestination = (rawDest.length >= 2 ? rawDest : 'São Paulo - SP').slice(0, 120);

  const currentLocation = (
    payload.currentLocation?.trim() ||
    (statusStep >= 4 ? safeDestination : originCityState)
  ).slice(0, 160);

  const rawProgress = payload.routeProgress;
  const routeProgress =
    typeof rawProgress === 'number' && Number.isFinite(rawProgress)
      ? Math.min(100, Math.max(0, Math.round(rawProgress)))
      : defaultRouteProgressFromStep(statusStep);

  const cleanCpf = formatCpfValue(payload.customerCpf || '').slice(0, 30);
  const cleanPhone = formatPhoneValue(payload.customerPhone || '').slice(0, 30);
  const cleanAddress = (payload.customerAddress || '').trim().slice(0, 300);
  const cleanCep = (payload.customerCep || '').trim().slice(0, 20);
  const maskedCpf = maskCpfPublic(cleanCpf).slice(0, 30);

  const invoiceNumber = (
    payload.invoiceNumber?.trim() ||
    `NFE-${cleanCode.replace(/[^0-9]/g, '').slice(0, 6) || '001482'}`
  ).slice(0, 40);

  const parsedOrderTotal = Number(payload.orderTotal ?? 0);
  const orderTotal = Number.isFinite(parsedOrderTotal)
    ? Math.min(5000000, Math.max(0, parsedOrderTotal))
    : 0;

  const parsedWeightKg = Number(payload.weightKg ?? 1.2);
  const weightKg = Number.isFinite(parsedWeightKg)
    ? Math.max(0.1, Math.min(500, parsedWeightKg))
    : 1.2;

  const safeCustomerLabel = (payload.customerLabel.trim() || 'Cliente Brasil Tech').slice(0, 80);
  const safeProductSummary = (payload.productSummary.trim() || 'Pedido Brasil Tech').slice(0, 240);
  const rawShipping = payload.shippingLabel.trim();
  const safeShippingLabel = (
    rawShipping.length >= 2 ? rawShipping : 'Correios SEDEX • Brasil Tech Express'
  ).slice(0, 120);

  const createdAtLabel = (options?.existingCreatedAtLabel?.trim() || nowLabel).slice(0, 60);
  const orderCode = payload.orderCode.trim().slice(0, 40);
  const statusNote = payload.statusNote.trim().slice(0, 300);
  const active = Boolean(payload.active);

  const estimatedDelivery = (payload.estimatedDelivery || '').trim().slice(0, 60);

  const tracking: NormalizedTrackingData = {
    code: cleanCode,
    orderCode,
    customerLabel: safeCustomerLabel,
    maskedCpf,
    customerCpf: cleanCpf,
    customerPhone: cleanPhone,
    customerAddress: cleanAddress,
    customerCep: cleanCep,
    productSummary: safeProductSummary,
    cityState: safeDestination,
    originCityState,
    destinationCityState: safeDestination,
    currentLocation,
    routeProgress,
    invoiceNumber,
    orderTotal,
    weightKg,
    shippingLabel: safeShippingLabel,
    ...(estimatedDelivery ? { estimatedDelivery } : {}),
    statusStep,
    statusNote,
    active,
    createdAtLabel,
    updatedAtLabel: nowLabel,
  };

  const publicData: TrackingPublicWriteFields = {
    orderCode,
    customerLabel: safeCustomerLabel,
    maskedCpf,
    productSummary: safeProductSummary,
    cityState: safeDestination,
    originCityState,
    destinationCityState: safeDestination,
    currentLocation,
    routeProgress,
    invoiceNumber,
    orderTotal,
    weightKg,
    shippingLabel: safeShippingLabel,
    statusStep,
    statusNote,
    active,
    updatedAtLabel: nowLabel,
  };

  // Exact 13-field public payload accepted by earlier deployed rules (zero PII)
  const legacyPublicData: TrackingLegacyPublicFields = {
    orderCode,
    customerLabel: safeCustomerLabel,
    productSummary: safeProductSummary,
    cityState: safeDestination,
    shippingLabel: safeShippingLabel,
    statusStep,
    statusNote,
    active,
    updatedAtLabel: nowLabel,
  };

  const privateData: TrackingPrivateWriteFields = {
    code: cleanCode,
    customerCpf: cleanCpf,
    customerPhone: cleanPhone,
    customerAddress: cleanAddress,
    customerCep: cleanCep,
  };

  return { tracking, publicData, legacyPublicData, privateData };
}

export function isFirestorePermissionDeniedError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions')
  );
}
