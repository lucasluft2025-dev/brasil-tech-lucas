import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  MessageSquare,
  Package,
  Plus,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import storageRulesText from '../../storage.rules?raw';
import { MarketplaceProduct } from '../data/marketplaceCatalog';
import {
  ClientMediaItem,
  ClientOrderPrivateDetails,
  ClientOrderPublic,
  ClientReviewRecord,
  MEDIA_CATEGORIES,
  MeusClientesMediaCategory,
  MeusClientesOrderStatusKey,
  MeusClientesSettings,
  ORDER_STATUS_LABELS,
  OrderTrackingEvent,
  THIRTEEN_TRACKING_STAGES,
  TimelineEventState,
  computeMeusClientesCounters,
  generateOpaquePublicToken,
  normalizeMediaCategory,
} from '../lib/meusClientes';
import {
  STORAGE_RULES_STALE_EVENT,
  detectMediaKind,
  uploadClientMediaFile,
} from '../lib/mediaUpload';
import { FIRESTORE_RULES_STALE_EVENT } from '../services/firestoreStore';
import {
  deleteClientMediaAdmin,
  deleteClientOrderAdmin,
  deleteClientReviewAdmin,
  deleteTrackingEventAdmin,
  fetchClientOrderPrivateDetailsAdmin,
  saveClientMediaAdmin,
  saveClientOrderAdmin,
  saveClientReviewAdmin,
  saveMeusClientesSettingsAdmin,
  saveTrackingEventAdmin,
} from '../services/meusClientesStore';
import { FirestoreRulesSyncNotice } from './FirestoreRulesSyncNotice';

type AdminMcSubTab = 'orders' | 'media' | 'reviews' | 'tracking' | 'settings';

interface AdminMeusClientesPanelProps {
  products: MarketplaceProduct[];
  orders: ClientOrderPublic[];
  events: OrderTrackingEvent[];
  reviews: ClientReviewRecord[];
  media: ClientMediaItem[];
  settings: MeusClientesSettings;
  privateDetailsByOrderId: Record<string, ClientOrderPrivateDetails>;
  adminEmail: string;
  firebaseProjectId?: string;
  firebaseDatabaseId?: string;
  onOpenPublicHub: () => void;
  onOpenOrderPublicPage: (publicToken: string) => void;
  onOpenMainAdmin?: () => void;
  onBackToStore: () => void;
  onNotify: (msg: string) => void;
}

export function AdminMeusClientesPanel({
  products,
  orders,
  events,
  reviews,
  media,
  settings,
  privateDetailsByOrderId,
  adminEmail,
  firebaseProjectId = 'gen-lang-client-0985344295',
  firebaseDatabaseId = '',
  onOpenPublicHub,
  onOpenOrderPublicPage,
  onOpenMainAdmin,
  onBackToStore,
  onNotify,
}: AdminMeusClientesPanelProps) {
  const [subTab, setSubTab] = useState<AdminMcSubTab>('orders');
  const [busy, setBusy] = useState(false);
  const [firestoreRulesWarning, setFirestoreRulesWarning] = useState(false);
  const [storageRulesWarning, setStorageRulesWarning] = useState(false);
  const [copiedStorageRules, setCopiedStorageRules] = useState(false);

  useEffect(() => {
    const onFs = () => setFirestoreRulesWarning(true);
    const onSt = () => setStorageRulesWarning(true);
    window.addEventListener(FIRESTORE_RULES_STALE_EVENT, onFs);
    window.addEventListener(STORAGE_RULES_STALE_EVENT, onSt);
    return () => {
      window.removeEventListener(FIRESTORE_RULES_STALE_EVENT, onFs);
      window.removeEventListener(STORAGE_RULES_STALE_EVENT, onSt);
    };
  }, []);

  const counters = useMemo(() => computeMeusClientesCounters(orders, reviews), [orders, reviews]);
  const pendingReviewsCount = useMemo(
    () => reviews.filter((r) => r.status === 'pending').length,
    [reviews]
  );

  // =========================================================================
  // SUB-MODULE A: ORDERS CRUD
  // =========================================================================
  const [editingOrderId, setEditingOrderId] = useState<string>('');
  const [orderSearch, setOrderSearch] = useState('');
  const [oCode, setOCode] = useState(() => `BT-${Math.floor(1000 + Math.random() * 8999)}`);
  const [oSelectedProductId, setOSelectedProductId] = useState<string>('');
  const [oProductName, setOProductName] = useState('');
  const [oProductImage, setOProductImage] = useState('');
  const [oCategory, setOCategory] = useState<MeusClientesMediaCategory>('iPhone');
  const [oCustomerFullName, setOCustomerFullName] = useState('');
  const [oShowCustomerName, setOShowCustomerName] = useState(true);
  const [oCityState, setOCityState] = useState('');
  const [oShowCityState, setOShowCityState] = useState(true);
  const [oPublicShowcase, setOPublicShowcase] = useState(true);
  const [oTrackingActive, setOTrackingActive] = useState(true);
  const [oStatusCategory, setOStatusCategory] =
    useState<MeusClientesOrderStatusKey>('pagamento_aprovado');
  const [oTrackingCode, setOTrackingCode] = useState('');
  const [oCarrierName, setOCarrierName] = useState('Correios SEDEX');
  const [oOfficialTrackingUrl, setOOfficialTrackingUrl] = useState('');
  const [oPurchasedAt, setOPurchasedAt] = useState(() => new Date().toLocaleDateString('pt-BR'));
  const [oPostedAt, setOPostedAt] = useState('');
  const [oEstimatedDelivery, setOEstimatedDelivery] = useState('');
  const [oDeliveredAt, setODeliveredAt] = useState('');
  // Private PII fields (stored isolated in private/details)
  const [oEmail, setOEmail] = useState('');
  const [oPhone, setOPhone] = useState('');
  const [oCpf, setOCpf] = useState('');
  const [oFullAddress, setOFullAddress] = useState('');
  const [oCep, setOCep] = useState('');
  const [oOrderTotal, setOOrderTotal] = useState('');
  const [oNotes, setONotes] = useState('');

  const handleSelectCatalogProduct = (idStr: string) => {
    setOSelectedProductId(idStr);
    const prod = products.find((p) => String(p.id) === idStr);
    if (prod) {
      setOProductName(prod.name);
      setOProductImage(prod.image || '');
      setOCategory(normalizeMediaCategory(`${prod.cat} ${prod.name}`));
      if (!oOrderTotal) setOOrderTotal(String(prod.price || ''));
    }
  };

  const resetOrderForm = () => {
    setEditingOrderId('');
    setOCode(`BT-${Math.floor(1000 + Math.random() * 8999)}`);
    setOSelectedProductId('');
    setOProductName('');
    setOProductImage('');
    setOCategory('iPhone');
    setOCustomerFullName('');
    setOShowCustomerName(settings.defaultShowCustomerName);
    setOCityState('');
    setOShowCityState(settings.defaultShowCityState);
    setOPublicShowcase(true);
    setOTrackingActive(true);
    setOStatusCategory('pagamento_aprovado');
    setOTrackingCode('');
    setOCarrierName('Correios SEDEX');
    setOOfficialTrackingUrl('');
    setOPurchasedAt(new Date().toLocaleDateString('pt-BR'));
    setOPostedAt('');
    setOEstimatedDelivery('');
    setODeliveredAt('');
    setOEmail('');
    setOPhone('');
    setOCpf('');
    setOFullAddress('');
    setOCep('');
    setOOrderTotal('');
    setONotes('');
  };

  const handleLoadOrderIntoEdit = async (ord: ClientOrderPublic) => {
    setEditingOrderId(ord.id);
    setOCode(ord.orderCode);
    setOSelectedProductId(ord.productId ? String(ord.productId) : '');
    setOProductName(ord.productName);
    setOProductImage(ord.productImage);
    setOCategory(ord.category);
    setOShowCustomerName(ord.showCustomerName);
    setOCityState(ord.cityState);
    setOShowCityState(ord.showCityState);
    setOPublicShowcase(ord.publicShowcase);
    setOTrackingActive(ord.trackingActive);
    setOStatusCategory(ord.statusCategory);
    setOTrackingCode(ord.trackingCode);
    setOCarrierName(ord.carrierName);
    setOOfficialTrackingUrl(ord.officialTrackingUrl);
    setOPurchasedAt(ord.purchasedAt);
    setOPostedAt(ord.postedAt);
    setOEstimatedDelivery(ord.estimatedDelivery);
    setODeliveredAt(ord.deliveredAt);

    const priv =
      privateDetailsByOrderId[ord.id] ||
      (await fetchClientOrderPrivateDetailsAdmin(ord.id).catch(() => null));
    setOCustomerFullName(priv?.customerFullName || ord.customerLabel || '');
    setOEmail(priv?.customerEmail || '');
    setOPhone(priv?.customerPhone || '');
    setOCpf(priv?.customerCpf || '');
    setOFullAddress(priv?.fullAddress || '');
    setOCep(priv?.cep || '');
    setOOrderTotal(priv?.orderTotal ? String(priv.orderTotal) : '');
    setONotes(priv?.internalNotes || '');
    onNotify(`Pedido ${ord.orderCode} carregado para edição.`);
  };

  const handleSaveOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!oCode.trim() || !oProductName.trim()) {
      onNotify('Preencha o identificador do pedido e o nome do produto.');
      return;
    }
    const existing = orders.find((o) => o.id === editingOrderId);
    setBusy(true);
    try {
      const saved = await saveClientOrderAdmin({
        id: editingOrderId || undefined,
        orderCode: oCode,
        productId: Number(oSelectedProductId || existing?.productId || 0),
        productName: oProductName,
        productImage: oProductImage,
        category: oCategory,
        customerFullName: oCustomerFullName || 'Cliente Verificado',
        showCustomerName: oShowCustomerName,
        cityState: oCityState,
        showCityState: oShowCityState,
        publicShowcase: oPublicShowcase,
        trackingActive: oTrackingActive,
        statusCategory: oStatusCategory,
        currentStage: existing?.currentStage || 0,
        trackingCode: oTrackingCode,
        carrierName: oCarrierName,
        officialTrackingUrl: oOfficialTrackingUrl,
        purchasedAt: oPurchasedAt,
        postedAt: oPostedAt,
        estimatedDelivery: oEstimatedDelivery,
        deliveredAt: oDeliveredAt,
        customerEmail: oEmail,
        customerPhone: oPhone,
        customerCpf: oCpf,
        fullAddress: oFullAddress,
        cep: oCep,
        orderTotal: Number(oOrderTotal.replace(',', '.')) || 0,
        internalNotes: oNotes,
        existingReviewToken: existing?.reviewToken,
        reviewSubmitted: existing?.reviewSubmitted,
        createdAtMs: existing?.createdAtMs,
      });
      onNotify(`Pedido ${saved.orderCode} salvo com sucesso!`);
      if (!editingOrderId) {
        setTrackingOrderId(saved.id);
        resetOrderForm();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar pedido.');
    } finally {
      setBusy(false);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) =>
      `${o.orderCode} ${o.productName} ${o.customerLabel} ${o.cityState} ${o.trackingCode}`
        .toLowerCase()
        .includes(q)
    );
  }, [orders, orderSearch]);

  // =========================================================================
  // SUB-MODULE B: MEDIA GALLERY (PHOTOS & VIDEOS)
  // =========================================================================
  const [mOrderId, setMOrderId] = useState('');
  const [mProductName, setMProductName] = useState('');
  const [mCategory, setMCategory] = useState<MeusClientesMediaCategory>('iPhone');
  const [mCustomerLabel, setMCustomerLabel] = useState('');
  const [mCityState, setMCityState] = useState('');
  const [mShowCity, setMShowCity] = useState(true);
  const [mCaption, setMCaption] = useState('');
  const [mRating, setMRating] = useState(5);
  const [mPublished, setMPublished] = useState(true);
  const [mFile, setMFile] = useState<File | null>(null);
  const [mPreviewUrl, setMPreviewUrl] = useState('');
  const [mUploadProgressMsg, setMUploadProgressMsg] = useState('');

  useEffect(() => {
    return () => {
      if (mPreviewUrl) URL.revokeObjectURL(mPreviewUrl);
    };
  }, [mPreviewUrl]);

  const handleSelectMediaFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (mPreviewUrl) URL.revokeObjectURL(mPreviewUrl);
    setMFile(file);
    setMPreviewUrl(file ? URL.createObjectURL(file) : '');
  };

  const handleBindMediaOrder = (id: string) => {
    setMOrderId(id);
    const ord = orders.find((o) => o.id === id);
    if (ord) {
      setMProductName(ord.productName);
      setMCategory(ord.category);
      setMCustomerLabel(ord.customerLabel);
      setMCityState(ord.cityState);
    }
  };

  const handleUploadAndSaveMedia = async (e: FormEvent) => {
    e.preventDefault();
    if (!mFile) {
      onNotify('Selecione uma foto ou vídeo de entrega para enviar.');
      return;
    }
    if (!mProductName.trim()) {
      onNotify('Informe o produto relacionado a essa foto ou vídeo.');
      return;
    }
    const kind = detectMediaKind(mFile);
    if (!kind) {
      onNotify('Arquivo inválido. Use JPG, PNG, WebP, MP4, WebM ou MOV.');
      return;
    }

    const mediaId = generateOpaquePublicToken('med');
    const linkedOrder = orders.find((o) => o.id === mOrderId);
    setBusy(true);
    setMUploadProgressMsg(
      kind === 'image'
        ? 'Otimizando imagem e enviando com segurança...'
        : 'Gerando miniatura e enviando vídeo...'
    );

    try {
      const uploaded = await uploadClientMediaFile(mFile, mediaId);
      await saveClientMediaAdmin({
        id: mediaId,
        orderId: linkedOrder?.id || '',
        orderCode: linkedOrder?.orderCode || '',
        productId: linkedOrder?.productId || 0,
        productName: mProductName,
        category: mCategory,
        mediaType: uploaded.mediaType,
        mediaUrl: uploaded.mediaUrl,
        thumbnailUrl: uploaded.thumbnailUrl,
        storagePath: uploaded.storagePath,
        thumbnailStoragePath: uploaded.thumbnailStoragePath,
        caption: mCaption,
        customerLabel: mCustomerLabel || 'Cliente Verificado',
        cityState: mCityState,
        showCityState: mShowCity,
        rating: mRating,
        publishedDate: new Date().toLocaleDateString('pt-BR'),
        published: mPublished,
      });

      setMFile(null);
      if (mPreviewUrl) URL.revokeObjectURL(mPreviewUrl);
      setMPreviewUrl('');
      setMCaption('');
      onNotify('Foto/vídeo de entrega salvo e atualizado na galeria!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Falha ao enviar mídia.');
    } finally {
      setBusy(false);
      setMUploadProgressMsg('');
    }
  };

  // =========================================================================
  // SUB-MODULE C: REVIEWS MODERATION + MANUAL VERIFIED CREATION
  // =========================================================================
  const [rOrderId, setROrderId] = useState('');
  const [rProductName, setRProductName] = useState('');
  const [rAuthor, setRAuthor] = useState('');
  const [rCityState, setRCityState] = useState('');
  const [rRating, setRRating] = useState(5);
  const [rComment, setRComment] = useState('');

  const handleSaveManualReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!rProductName.trim() || !rComment.trim()) {
      onNotify('Preencha produto e depoimento para registrar a avaliação.');
      return;
    }
    const ord = orders.find((o) => o.id === rOrderId);
    setBusy(true);
    try {
      await saveClientReviewAdmin({
        orderId: ord?.id || '',
        orderCode: ord?.orderCode || '',
        reviewToken: '',
        productId: ord?.productId || 0,
        productName: rProductName,
        authorLabel: rAuthor || ord?.customerLabel || 'Cliente Verificado',
        showAuthor: true,
        cityState: rCityState || ord?.cityState || '',
        showCityState: Boolean(rCityState || ord?.cityState),
        rating: rRating,
        comment: rComment,
        mediaUrl: '',
        mediaType: 'none',
        thumbnailUrl: '',
        reviewDate: new Date().toLocaleDateString('pt-BR'),
        verifiedPurchase: true,
        status: 'approved',
        published: true,
      });
      setRComment('');
      setRAuthor('');
      onNotify('Avaliação verificada registrada e publicada!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar avaliação.');
    } finally {
      setBusy(false);
    }
  };

  // =========================================================================
  // SUB-MODULE D: 13-STAGE TIMELINE TRACKING EVENTS
  // =========================================================================
  const [trackingOrderId, setTrackingOrderId] = useState<string>(() => orders[0]?.id || '');
  useEffect(() => {
    if (!trackingOrderId && orders.length > 0) {
      setTrackingOrderId(orders[0].id);
    }
  }, [orders, trackingOrderId]);

  const selectedTrackingOrder = useMemo(
    () => orders.find((o) => o.id === trackingOrderId) || null,
    [orders, trackingOrderId]
  );

  const selectedOrderEvents = useMemo(
    () =>
      events
        .filter((ev) => ev.orderId === trackingOrderId)
        .sort((a, b) => a.stageNumber - b.stageNumber || a.createdAtMs - b.createdAtMs),
    [events, trackingOrderId]
  );

  const [evStageNumber, setEvStageNumber] = useState<number>(1);
  const [evStageLabel, setEvStageLabel] = useState<string>(THIRTEEN_TRACKING_STAGES[0].label);
  const [evDate, setEvDate] = useState<string>(() => new Date().toLocaleDateString('pt-BR'));
  const [evTime, setEvTime] = useState<string>(() =>
    new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  );
  const [evLocation, setEvLocation] = useState<string>('Centro Logístico - SP');
  const [evDescription, setEvDescription] = useState<string>('');
  const [evStatus, setEvStatus] = useState<TimelineEventState>('completed');
  const [evEditingId, setEvEditingId] = useState<string>('');

  const handlePickStageNumber = (num: number) => {
    setEvStageNumber(num);
    const def = THIRTEEN_TRACKING_STAGES.find((s) => s.stage === num);
    if (def) setEvStageLabel(def.label);
  };

  const handleSaveTimelineEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTrackingOrder) {
      onNotify('Cadastre ou selecione um pedido antes de lançar etapas de rastreamento.');
      return;
    }
    setBusy(true);
    try {
      await saveTrackingEventAdmin({
        id: evEditingId || undefined,
        order: selectedTrackingOrder,
        stageNumber: evStageNumber,
        stageLabel: evStageLabel,
        eventDate: evDate,
        eventTime: evTime,
        location: evLocation,
        description: evDescription,
        eventStatus: evStatus,
        publicVisible: true,
        syncOrderStatus: true,
      });
      setEvEditingId('');
      setEvDescription('');
      onNotify(
        `Etapa ${evStageNumber} (${evStageLabel}) registrada para ${selectedTrackingOrder.orderCode}!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao registrar etapa.');
    } finally {
      setBusy(false);
    }
  };

  // =========================================================================
  // SUB-MODULE E: SETTINGS
  // =========================================================================
  const [settingsDraft, setSettingsDraft] = useState<MeusClientesSettings>(settings);
  useEffect(() => {
    setSettingsDraft(settings);
  }, [settings]);

  const handleSaveMcSettings = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveMeusClientesSettingsAdmin(settingsDraft);
      onNotify('Configurações da área Meus Clientes salvas e publicadas!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyStorageRules = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(storageRulesText)
        .then(() => {
          setCopiedStorageRules(true);
          onNotify('Regras do Firebase Storage (storage.rules) copiadas!');
          window.setTimeout(() => setCopiedStorageRules(false), 3000);
        })
        .catch(() => onNotify('Erro ao copiar storage.rules.'));
    }
  };

  const copyToClipboard = (text: string, msg: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => onNotify(msg))
        .catch(() => onNotify(text));
    }
  };

  return (
    <section className="max-w-7xl mx-auto px-4 py-6 sm:py-8 space-y-6">
      {/* Cabeçalho Administrativo MEUS CLIENTES */}
      <div className="rounded-2xl bg-zinc-950 text-white p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-lime-400">
            <ShieldCheck size={15} />
            <span>Módulo Administrativo · Meus Clientes ({adminEmail})</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight font-[Plus_Jakarta_Sans]">
            Central de Pedidos Reais, Entregas, Rastreamento e Avaliações
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPublicHub}
            className="min-h-[40px] px-3.5 rounded-xl bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <ExternalLink size={14} />
            <span>Ver página /meus-clientes</span>
          </button>
          {onOpenMainAdmin && (
            <button
              type="button"
              onClick={onOpenMainAdmin}
              className="min-h-[40px] px-3.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold"
            >
              Painel Geral da Loja
            </button>
          )}
          <button
            type="button"
            onClick={onBackToStore}
            className="min-h-[40px] px-3.5 rounded-xl border border-zinc-700 text-zinc-200 hover:bg-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft size={14} />
            <span>Loja</span>
          </button>
        </div>
      </div>

      {/* KPIs Reais */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Pedidos cadastrados', val: counters.totalOrders },
          { label: 'Pagamentos aprovados', val: counters.paidApproved },
          { label: 'Em preparação', val: counters.preparing },
          { label: 'Enviados', val: counters.shipped },
          { label: 'Entregues', val: counters.delivered },
          { label: 'Avaliações pendentes', val: pendingReviewsCount },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-zinc-200 bg-white p-3.5">
            <div className="text-2xl font-extrabold text-zinc-950 tabular-nums">{k.val}</div>
            <div className="text-[11px] font-medium text-zinc-500 mt-0.5">{k.label}</div>
          </div>
        ))}
      </div>

      {/* Avisos de Regras Firebase se necessários */}
      {firestoreRulesWarning && (
        <FirestoreRulesSyncNotice
          projectId={firebaseProjectId}
          databaseId={firebaseDatabaseId}
          connectedEmail={adminEmail}
          onNotify={onNotify}
          onDismiss={() => setFirestoreRulesWarning(false)}
        />
      )}

      {storageRulesWarning && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm">
              Ative o Firebase Storage e publique as regras (storage.rules)
            </strong>
            <button
              type="button"
              onClick={() => setStorageRulesWarning(false)}
              className="px-2 py-0.5 font-bold"
            >
              ✕
            </button>
          </div>
          <p className="m-0">
            Para enviar fotos e vídeos diretamente em hospedagem estática (Netlify), habilite o
            Storage no Firebase Console e cole o arquivo <code>storage.rules</code> na aba Rules.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCopyStorageRules}
              className="px-3 py-1.5 rounded-lg bg-zinc-950 text-white font-bold"
            >
              {copiedStorageRules ? '✓ storage.rules copiado!' : 'Copiar storage.rules'}
            </button>
            <a
              href={`https://console.firebase.google.com/project/${encodeURIComponent(
                firebaseProjectId
              )}/storage/rules`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-white border border-amber-400 text-amber-950 font-bold"
            >
              Abrir Storage Rules no Firebase Console
            </a>
          </div>
        </div>
      )}

      {/* Navegação dos 5 Submódulos */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
        {[
          { key: 'orders' as const, label: `A. Pedidos (${orders.length})`, icon: Package },
          { key: 'media' as const, label: `B. Entregas / Mídias (${media.length})`, icon: Camera },
          {
            key: 'reviews' as const,
            label: `C. Avaliações (${reviews.length}${pendingReviewsCount ? ` · ${pendingReviewsCount} pend.` : ''})`,
            icon: MessageSquare,
          },
          { key: 'tracking' as const, label: `D. Rastreamento 13 Etapas (${events.length})`, icon: Truck },
          { key: 'settings' as const, label: 'E. Configurações', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setSubTab(item.key)}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 border transition-colors ${
                active
                  ? 'bg-lime-400 border-lime-500 text-zinc-950'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:border-zinc-400'
              }`}
            >
              <Icon size={15} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* A. GERENCIAR PEDIDOS                                              */}
      {/* ================================================================= */}
      {subTab === 'orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveOrder}
            className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-zinc-950">
                {editingOrderId ? `Editar Pedido ${oCode}` : 'Cadastrar Novo Pedido'}
              </h2>
              {editingOrderId && (
                <button
                  type="button"
                  onClick={resetOrderForm}
                  className="text-xs font-bold text-zinc-500 hover:text-zinc-950"
                >
                  + Novo
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Código do Pedido *
                <input
                  type="text"
                  required
                  value={oCode}
                  onChange={(e) => setOCode(e.target.value)}
                  placeholder="BT-1042"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm font-mono"
                />
              </label>

              <label className="text-xs font-bold text-zinc-700">
                Situação Atual *
                <select
                  value={oStatusCategory}
                  onChange={(e) =>
                    setOStatusCategory(e.target.value as MeusClientesOrderStatusKey)
                  }
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
                >
                  {Object.entries(ORDER_STATUS_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block text-xs font-bold text-zinc-700">
              Vincular produto do catálogo (opcional)
              <select
                value={oSelectedProductId}
                onChange={(e) => handleSelectCatalogProduct(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                <option value="">Selecionar produto ou preencher abaixo...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.cat})
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Nome do Produto *
                <input
                  type="text"
                  required
                  value={oProductName}
                  onChange={(e) => setOProductName(e.target.value)}
                  placeholder="Ex: iPhone 14 Pro 128GB"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Categoria
                <select
                  value={oCategory}
                  onChange={(e) => setOCategory(e.target.value as MeusClientesMediaCategory)}
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
                >
                  {MEDIA_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Nome Completo (privado; público exibe iniciais)
                <input
                  type="text"
                  value={oCustomerFullName}
                  onChange={(e) => setOCustomerFullName(e.target.value)}
                  placeholder="Ex: Marcos Silva"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Cidade - UF
                <input
                  type="text"
                  value={oCityState}
                  onChange={(e) => setOCityState(e.target.value)}
                  placeholder="Ex: São Paulo - SP"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Código de Rastreio
                <input
                  type="text"
                  value={oTrackingCode}
                  onChange={(e) => setOTrackingCode(e.target.value.toUpperCase())}
                  placeholder="BR123456789BR"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm font-mono"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Transportadora
                <input
                  type="text"
                  value={oCarrierName}
                  onChange={(e) => setOCarrierName(e.target.value)}
                  placeholder="Correios / Jadlog"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
            </div>

            <label className="block text-xs font-bold text-zinc-700">
              Link oficial na transportadora (opcional)
              <input
                type="url"
                value={oOfficialTrackingUrl}
                onChange={(e) => setOOfficialTrackingUrl(e.target.value)}
                placeholder="https://rastreamento.correios.com.br/..."
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <label className="text-[11px] font-bold text-zinc-700">
                Data Compra
                <input
                  type="text"
                  value={oPurchasedAt}
                  onChange={(e) => setOPurchasedAt(e.target.value)}
                  placeholder="29/11/2026"
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-[11px] font-bold text-zinc-700">
                Postagem
                <input
                  type="text"
                  value={oPostedAt}
                  onChange={(e) => setOPostedAt(e.target.value)}
                  placeholder="Opcional"
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-[11px] font-bold text-zinc-700">
                Previsão
                <input
                  type="text"
                  value={oEstimatedDelivery}
                  onChange={(e) => setOEstimatedDelivery(e.target.value)}
                  placeholder="04/12/2026"
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-[11px] font-bold text-zinc-700">
                Entrega Real
                <input
                  type="text"
                  value={oDeliveredAt}
                  onChange={(e) => setODeliveredAt(e.target.value)}
                  placeholder="Se entregue"
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
            </div>

            {/* Dados Privados Isolados (nunca exibidos no público) */}
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 space-y-3">
              <div className="text-[11px] font-bold text-zinc-700 uppercase tracking-wide">
                Dados Internos Protegidos (LGPD — Nunca exibidos no site público)
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={oCpf}
                  onChange={(e) => setOCpf(e.target.value)}
                  placeholder="CPF (privado)"
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
                <input
                  type="text"
                  value={oPhone}
                  onChange={(e) => setOPhone(e.target.value)}
                  placeholder="WhatsApp / Telefone"
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
                <input
                  type="email"
                  value={oEmail}
                  onChange={(e) => setOEmail(e.target.value)}
                  placeholder="E-mail do comprador"
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
                <input
                  type="text"
                  value={oOrderTotal}
                  onChange={(e) => setOOrderTotal(e.target.value)}
                  placeholder="Valor R$"
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={oCep}
                  onChange={(e) => setOCep(e.target.value)}
                  placeholder="CEP"
                  className="min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
                <input
                  type="text"
                  value={oFullAddress}
                  onChange={(e) => setOFullAddress(e.target.value)}
                  placeholder="Endereço completo (privado)"
                  className="col-span-2 min-h-[38px] px-2.5 rounded-lg border border-zinc-300 bg-white text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-zinc-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oPublicShowcase}
                  onChange={(e) => setOPublicShowcase(e.target.checked)}
                />
                <span>Exibir em /meus-clientes</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oTrackingActive}
                  onChange={(e) => setOTrackingActive(e.target.checked)}
                />
                <span>Rastreamento ativo</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oShowCityState}
                  onChange={(e) => setOShowCityState(e.target.checked)}
                />
                <span>Mostrar Cidade/UF</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oShowCustomerName}
                  onChange={(e) => setOShowCustomerName(e.target.checked)}
                />
                <span>Mostrar iniciais cliente</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-xl bg-zinc-950 hover:bg-lime-400 hover:text-zinc-950 text-white text-xs font-extrabold transition-colors"
            >
              {busy
                ? 'Salvando...'
                : editingOrderId
                  ? 'Atualizar Pedido'
                  : 'Salvar Pedido'}
            </button>
          </form>

          {/* Lista de Pedidos */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-zinc-950">
                Pedidos Cadastrados ({filteredOrders.length})
              </h2>
              <input
                type="search"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Buscar código, cliente, rastreio..."
                className="min-h-[38px] px-3 rounded-lg border border-zinc-300 text-xs w-full sm:w-64"
              />
            </div>

            {filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500">
                Nenhum pedido cadastrado ainda. Use o formulário ao lado para criar o primeiro.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((ord) => {
                  const trackingLink = `${window.location.origin}/meus-clientes/pedido/${encodeURIComponent(
                    ord.publicToken || ord.id
                  )}`;
                  const reviewLink = ord.reviewToken
                    ? `${window.location.origin}/avaliar/${encodeURIComponent(ord.reviewToken)}`
                    : '';
                  return (
                    <div
                      key={ord.id}
                      className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-zinc-950">{ord.orderCode}</span>
                            <span className="text-zinc-400">·</span>
                            <span className="font-semibold text-lime-800">
                              {ORDER_STATUS_LABELS[ord.statusCategory]}
                            </span>
                            {!ord.publicShowcase && (
                              <span className="text-[11px] text-zinc-500">(Oculto da vitrine)</span>
                            )}
                          </div>
                          <div className="text-sm font-bold text-zinc-950 mt-0.5">
                            {ord.productName}
                          </div>
                          <div className="text-xs text-zinc-500">
                            {ord.customerLabel}
                            {ord.cityState ? ` · ${ord.cityState}` : ''}
                            {ord.trackingCode ? ` · Rastreio: ${ord.trackingCode}` : ''}
                            {` · Etapa ${ord.currentStage}/13`}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleLoadOrderIntoEdit(ord)}
                            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-[11px] font-bold"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTrackingOrderId(ord.id);
                              setSubTab('tracking');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-lime-400 hover:bg-lime-500 text-zinc-950 text-[11px] font-bold"
                          >
                            Etapas (13)
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenOrderPublicPage(ord.publicToken || ord.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-[11px] font-bold"
                          >
                            Abrir
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await deleteClientOrderAdmin(ord.id);
                                onNotify(`Pedido ${ord.orderCode} removido.`);
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Erro ao excluir.');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            aria-label={`Excluir pedido ${ord.orderCode}`}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-100">
                        <button
                          type="button"
                          onClick={() =>
                            copyToClipboard(trackingLink, 'Link de rastreio do pedido copiado!')
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[11px] font-semibold text-zinc-800"
                        >
                          <Copy size={12} />
                          <span>Copiar link de rastreio</span>
                        </button>
                        {reviewLink && (
                          <button
                            type="button"
                            onClick={() =>
                              copyToClipboard(
                                reviewLink,
                                'Link exclusivo de avaliação copiado para enviar ao cliente!'
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-semibold text-emerald-800"
                          >
                            <Star size={12} />
                            <span>Copiar link de avaliação (/avaliar)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* B. GERENCIAR ENTREGAS / MÍDIAS (FOTOS E VÍDEOS)                   */}
      {/* ================================================================= */}
      {subTab === 'media' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleUploadAndSaveMedia}
            className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white p-5 space-y-4"
          >
            <h2 className="text-base font-extrabold text-zinc-950">
              Enviar Foto ou Vídeo de Entrega Real
            </h2>

            <label className="block border-2 border-dashed border-zinc-300 hover:border-zinc-950 rounded-xl p-5 text-center cursor-pointer transition-colors">
              <Upload size={22} className="mx-auto text-zinc-500 mb-2" />
              <div className="text-xs font-bold text-zinc-900">
                {mFile
                  ? `${mFile.name} (${(mFile.size / 1024 / 1024).toFixed(2)} MB)`
                  : 'Clique para selecionar Foto (JPG/PNG/WebP) ou Vídeo (MP4/WebM/MOV)'}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                Fotos são redimensionadas automaticamente para WebP; vídeos geram miniatura automática.
              </div>
              <input
                type="file"
                accept="image/*,video/*"
                onChange={handleSelectMediaFile}
                className="hidden"
              />
            </label>

            {mPreviewUrl && mFile && (
              <div className="rounded-xl overflow-hidden border border-zinc-200 bg-zinc-950 max-h-52 flex items-center justify-center">
                {detectMediaKind(mFile) === 'video' ? (
                  <video src={mPreviewUrl} controls className="max-h-52 w-full" />
                ) : (
                  <img src={mPreviewUrl} alt="Prévia" className="max-h-52 object-contain" />
                )}
              </div>
            )}

            <label className="block text-xs font-bold text-zinc-700">
              Vincular a um pedido cadastrado (opcional)
              <select
                value={mOrderId}
                onChange={(e) => handleBindMediaOrder(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                <option value="">Sem vínculo específico</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderCode} — {o.productName}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Produto exibido *
                <input
                  type="text"
                  required
                  value={mProductName}
                  onChange={(e) => setMProductName(e.target.value)}
                  placeholder="Ex: PlayStation 5 Slim"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Categoria da Galeria
                <select
                  value={mCategory}
                  onChange={(e) => setMCategory(e.target.value as MeusClientesMediaCategory)}
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
                >
                  {MEDIA_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold text-zinc-700">
                Cliente (ex: Ana M.)
                <input
                  type="text"
                  value={mCustomerLabel}
                  onChange={(e) => setMCustomerLabel(e.target.value)}
                  placeholder="Cliente Verificado"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Cidade - UF
                <input
                  type="text"
                  value={mCityState}
                  onChange={(e) => setMCityState(e.target.value)}
                  placeholder="São Paulo - SP"
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
                />
              </label>
            </div>

            <label className="block text-xs font-bold text-zinc-700">
              Legenda / Comentário da Entrega
              <textarea
                rows={2}
                value={mCaption}
                onChange={(e) => setMCaption(e.target.value)}
                placeholder="Ex: Chegou super bem embalado e antes do prazo!"
                className="mt-1 w-full px-3 py-2 rounded-lg border border-zinc-300 text-sm"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-700">
              <label className="flex items-center gap-2">
                <span>Nota:</span>
                <select
                  value={mRating}
                  onChange={(e) => setMRating(Number(e.target.value))}
                  className="px-2 py-1 rounded border border-zinc-300 bg-white"
                >
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n} estrelas
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mShowCity}
                  onChange={(e) => setMShowCity(e.target.checked)}
                />
                <span>Exibir Cidade/UF</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mPublished}
                  onChange={(e) => setMPublished(e.target.checked)}
                />
                <span>Publicar na galeria</span>
              </label>
            </div>

            {mUploadProgressMsg && (
              <div className="text-xs font-semibold text-lime-800">{mUploadProgressMsg}</div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-xl bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-extrabold transition-colors"
            >
              {busy ? 'Enviando e salvando...' : 'Publicar Mídia na Galeria'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-base font-extrabold text-zinc-950">
              Mídias Publicadas e Ocultas ({media.length})
            </h2>
            {media.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500">
                Nenhuma foto ou vídeo cadastrado ainda.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {media.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-zinc-200 bg-white overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[16/10] bg-zinc-950">
                      {item.mediaType === 'video' ? (
                        <video
                          src={item.mediaUrl}
                          poster={item.thumbnailUrl || undefined}
                          controls
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={item.mediaUrl}
                          alt={item.productName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span className="text-lime-800">{item.category}</span>
                          <span
                            className={
                              item.published ? 'text-emerald-700' : 'text-zinc-400'
                            }
                          >
                            {item.published ? 'Publicado' : 'Oculto'}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-zinc-950">{item.productName}</div>
                        {item.caption && (
                          <p className="text-xs text-zinc-600 line-clamp-2 m-0">{item.caption}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-zinc-100">
                        <button
                          type="button"
                          onClick={async () => {
                            await saveClientMediaAdmin({
                              ...item,
                              published: !item.published,
                            });
                            onNotify(
                              item.published
                                ? 'Mídia ocultada da página pública.'
                                : 'Mídia publicada em /meus-clientes!'
                            );
                          }}
                          className="flex-1 min-h-[36px] rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          {item.published ? <EyeOff size={13} /> : <Eye size={13} />}
                          <span>{item.published ? 'Ocultar' : 'Publicar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteClientMediaAdmin(item.id);
                            onNotify('Mídia removida.');
                          }}
                          aria-label="Excluir mídia"
                          className="w-9 h-9 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 flex items-center justify-center"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* C. MODERAÇÃO DE AVALIAÇÕES                                        */}
      {/* ================================================================= */}
      {subTab === 'reviews' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveManualReview}
            className="lg:col-span-4 rounded-2xl border border-zinc-200 bg-white p-5 space-y-3.5"
          >
            <h2 className="text-base font-extrabold text-zinc-950">
              Registrar Avaliação Verificada
            </h2>
            <p className="text-xs text-zinc-500 m-0">
              Para enviar ao cliente o link para ele próprio avaliar, copie o link <code>/avaliar</code>{' '}
              na aba Pedidos.
            </p>
            <label className="block text-xs font-bold text-zinc-700">
              Pedido vinculado (opcional)
              <select
                value={rOrderId}
                onChange={(e) => {
                  const id = e.target.value;
                  setROrderId(id);
                  const ord = orders.find((o) => o.id === id);
                  if (ord) {
                    setRProductName(ord.productName);
                    setRAuthor(ord.customerLabel);
                    setRCityState(ord.cityState);
                  }
                }}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                <option value="">Selecionar pedido...</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderCode} — {o.productName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-zinc-700">
              Produto *
              <input
                type="text"
                required
                value={rProductName}
                onChange={(e) => setRProductName(e.target.value)}
                placeholder="Ex: iPhone 13 Pro"
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="text-xs font-bold text-zinc-700">
                Autor (iniciais)
                <input
                  type="text"
                  value={rAuthor}
                  onChange={(e) => setRAuthor(e.target.value)}
                  placeholder="Marcos S."
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Cidade - UF
                <input
                  type="text"
                  value={rCityState}
                  onChange={(e) => setRCityState(e.target.value)}
                  placeholder="São Paulo - SP"
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
            </div>
            <label className="block text-xs font-bold text-zinc-700">
              Nota
              <select
                value={rRating}
                onChange={(e) => setRRating(Number(e.target.value))}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} estrelas
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-zinc-700">
              Depoimento real *
              <textarea
                rows={3}
                required
                value={rComment}
                onChange={(e) => setRComment(e.target.value)}
                placeholder="Depoimento recebido do cliente..."
                className="mt-1 w-full px-3 py-2 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[42px] rounded-xl bg-zinc-950 hover:bg-lime-400 hover:text-zinc-950 text-white text-xs font-extrabold transition-colors"
            >
              Salvar e Publicar Avaliação
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <h2 className="text-base font-extrabold text-zinc-950">
              Moderação de Avaliações ({reviews.length})
            </h2>
            {reviews.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500">
                Nenhuma avaliação recebida ainda.
              </div>
            ) : (
              reviews.map((rev) => (
                <div
                  key={rev.id}
                  className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-zinc-950">{rev.authorLabel}</span>
                      {rev.cityState && <span className="text-zinc-500">· {rev.cityState}</span>}
                      <span className="text-amber-500 font-bold">{rev.rating}★</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          rev.status === 'approved' && rev.published
                            ? 'bg-emerald-100 text-emerald-800'
                            : rev.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {rev.status === 'approved' && rev.published
                          ? 'Aprovada e Publicada'
                          : rev.status === 'rejected'
                            ? 'Rejeitada'
                            : 'Pendente de aprovação'}
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500">{rev.productName}</span>
                  </div>

                  <p className="text-sm text-zinc-700 m-0">“{rev.comment}”</p>

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-100">
                    <button
                      type="button"
                      onClick={async () => {
                        await saveClientReviewAdmin({
                          ...rev,
                          status: 'approved',
                          published: true,
                        });
                        onNotify('Avaliação aprovada e publicada em Meus Clientes!');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <CheckCircle2 size={13} />
                      <span>Aprovar e Publicar</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await saveClientReviewAdmin({
                          ...rev,
                          status: 'rejected',
                          published: false,
                        });
                        onNotify('Avaliação ocultada/rejeitada.');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-bold text-zinc-700"
                    >
                      Rejeitar / Ocultar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteClientReviewAdmin(rev.id);
                        onNotify('Avaliação excluída.');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-bold"
                    >
                      Excluir
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* D. RASTREAMENTO DETALHADO (13 ETAPAS + WEBHOOK)                   */}
      {/* ================================================================= */}
      {subTab === 'tracking' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveTimelineEvent}
            className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white p-5 space-y-4"
          >
            <h2 className="text-base font-extrabold text-zinc-950">
              Lançar Etapa na Linha do Tempo (1 a 13)
            </h2>

            <label className="block text-xs font-bold text-zinc-700">
              Selecionar Pedido *
              <select
                value={trackingOrderId}
                onChange={(e) => setTrackingOrderId(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                {orders.length === 0 ? (
                  <option value="">Cadastre um pedido primeiro na aba A</option>
                ) : (
                  orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderCode} — {o.productName}
                    </option>
                  ))
                )}
              </select>
            </label>

            <label className="block text-xs font-bold text-zinc-700">
              Etapa (1 a 13) *
              <select
                value={evStageNumber}
                onChange={(e) => handlePickStageNumber(Number(e.target.value))}
                className="mt-1 w-full min-h-[40px] px-2.5 rounded-lg border border-zinc-300 text-sm bg-white"
              >
                {THIRTEEN_TRACKING_STAGES.map((st) => (
                  <option key={st.stage} value={st.stage}>
                    {st.stage}. {st.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-bold text-zinc-700">
              Título exibido nesta etapa
              <input
                type="text"
                value={evStageLabel}
                onChange={(e) => setEvStageLabel(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>

            <div className="grid grid-cols-3 gap-2.5">
              <label className="text-xs font-bold text-zinc-700">
                Data
                <input
                  type="text"
                  value={evDate}
                  onChange={(e) => setEvDate(e.target.value)}
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Hora
                <input
                  type="text"
                  value={evTime}
                  onChange={(e) => setEvTime(e.target.value)}
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-zinc-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-zinc-700">
                Estado
                <select
                  value={evStatus}
                  onChange={(e) => setEvStatus(e.target.value as TimelineEventState)}
                  className="mt-1 w-full min-h-[38px] px-2 rounded-lg border border-zinc-300 text-xs bg-white"
                >
                  <option value="completed">Concluído</option>
                  <option value="current">Etapa Atual</option>
                  <option value="pending">Pendente</option>
                </select>
              </label>
            </div>

            <label className="block text-xs font-bold text-zinc-700">
              Local / Unidade
              <input
                type="text"
                value={evLocation}
                onChange={(e) => setEvLocation(e.target.value)}
                placeholder="Ex: Centro Logístico São Paulo - SP"
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>

            <label className="block text-xs font-bold text-zinc-700">
              Observação detalhada para o cliente
              <textarea
                rows={2}
                value={evDescription}
                onChange={(e) => setEvDescription(e.target.value)}
                placeholder="Ex: Objeto conferido, embalado e entregue à transportadora."
                className="mt-1 w-full px-3 py-2 rounded-lg border border-zinc-300 text-sm"
              />
            </label>

            <button
              type="submit"
              disabled={busy || !selectedTrackingOrder}
              className="w-full min-h-[44px] rounded-xl bg-zinc-950 hover:bg-lime-400 hover:text-zinc-950 text-white text-xs font-extrabold transition-colors disabled:opacity-50"
            >
              <Plus size={14} className="inline mr-1" />
              {evEditingId ? 'Atualizar Etapa Registrada' : 'Registrar Etapa na Linha do Tempo'}
            </button>

            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 text-[11px] text-zinc-600 space-y-1">
              <div className="font-bold text-zinc-900 flex items-center gap-1.5">
                <FileText size={13} />
                <span>Webhook Automático de Transportadora</span>
              </div>
              <p className="m-0">
                Endpoint pronto em <code>POST /api/webhooks/carrier</code> (cabeçalho{' '}
                <code>x-webhook-secret</code> com <code>CARRIER_WEBHOOK_SECRET</code>) aceitando{' '}
                <code>{`{ trackingCode, stageNumber, location, description }`}</code>.
              </p>
            </div>
          </form>

          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-zinc-950">
                {selectedTrackingOrder
                  ? `Eventos gravados — ${selectedTrackingOrder.orderCode} (${selectedOrderEvents.length})`
                  : 'Eventos de Rastreamento'}
              </h2>
              {selectedTrackingOrder && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenOrderPublicPage(
                      selectedTrackingOrder.publicToken || selectedTrackingOrder.id
                    )
                  }
                  className="px-3 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-bold"
                >
                  Visualizar página do cliente →
                </button>
              )}
            </div>

            {selectedOrderEvents.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-xs text-zinc-500">
                Nenhuma etapa foi lançada ainda para este pedido. Na visão pública, todas as 13
                etapas permanecem honestamente em “Aguardando” até você registrar aqui.
              </div>
            ) : (
              <div className="space-y-2.5">
                {selectedOrderEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-zinc-200 bg-white p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-0.5 text-xs">
                      <div className="font-bold text-zinc-950">
                        {String(ev.stageNumber).padStart(2, '0')}. {ev.stageLabel}
                        <span className="ml-2 text-[11px] font-semibold text-emerald-700">
                          ({ev.eventStatus === 'current' ? 'Etapa Atual' : ev.eventStatus === 'pending' ? 'Pendente' : 'Concluído'})
                        </span>
                      </div>
                      {ev.description && <div className="text-zinc-600">{ev.description}</div>}
                      <div className="text-[11px] text-zinc-500">
                        {[ev.eventDate, ev.eventTime, ev.location].filter(Boolean).join(' · ')}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEvEditingId(ev.id);
                          setEvStageNumber(ev.stageNumber);
                          setEvStageLabel(ev.stageLabel);
                          setEvDate(ev.eventDate);
                          setEvTime(ev.eventTime);
                          setEvLocation(ev.location);
                          setEvDescription(ev.description);
                          setEvStatus(ev.eventStatus);
                        }}
                        className="px-2.5 py-1 rounded border border-zinc-200 text-[11px] font-bold hover:bg-zinc-50"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteTrackingEventAdmin(ev.id);
                          onNotify('Etapa removida da linha do tempo.');
                        }}
                        aria-label="Excluir etapa"
                        className="p-1.5 rounded border border-rose-200 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* E. CONFIGURAÇÕES PÚBLICAS E PRIVACIDADE                           */}
      {/* ================================================================= */}
      {subTab === 'settings' && (
        <form
          onSubmit={handleSaveMcSettings}
          className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 space-y-5 max-w-4xl"
        >
          <h2 className="text-base sm:text-lg font-extrabold text-zinc-950">
            Textos da Central Meus Clientes e Padrões de Privacidade
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="text-xs font-bold text-zinc-700">
              Título Principal (Hero)
              <input
                type="text"
                value={settingsDraft.heroTitle}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, heroTitle: e.target.value }))
                }
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
            <label className="text-xs font-bold text-zinc-700">
              Mensagem de Confiança
              <input
                type="text"
                value={settingsDraft.trustMessage}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, trustMessage: e.target.value }))
                }
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
          </div>

          <label className="block text-xs font-bold text-zinc-700">
            Subtítulo de Apresentação
            <textarea
              rows={2}
              value={settingsDraft.heroSubtitle}
              onChange={(e) =>
                setSettingsDraft((s) => ({ ...s, heroSubtitle: e.target.value }))
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-zinc-300 text-sm"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="text-xs font-bold text-zinc-700">
              Título Galeria de Entregas
              <input
                type="text"
                value={settingsDraft.galleryTitle}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, galleryTitle: e.target.value }))
                }
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
            <label className="text-xs font-bold text-zinc-700">
              Título Avaliações
              <input
                type="text"
                value={settingsDraft.reviewsTitle}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, reviewsTitle: e.target.value }))
                }
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-zinc-300 text-sm"
              />
            </label>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 space-y-2.5 text-xs text-zinc-700">
            <div className="font-bold text-zinc-900">
              Visibilidade Padrão na Vitrine Pública
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsDraft.defaultShowCityState}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, defaultShowCityState: e.target.checked }))
                }
              />
              <span>Permitir exibição de Cidade e Estado (quando autorizado no pedido)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsDraft.defaultShowCustomerName}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, defaultShowCustomerName: e.target.checked }))
                }
              />
              <span>Permitir exibição do primeiro nome e inicial (quando autorizado)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsDraft.defaultShowOrderCode}
                onChange={(e) =>
                  setSettingsDraft((s) => ({ ...s, defaultShowOrderCode: e.target.checked }))
                }
              />
              <span>Exibir código identificador do pedido nos cartões públicos</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-6 rounded-xl bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-extrabold transition-colors"
          >
            {busy ? 'Salvando...' : 'Salvar Configurações Públicas'}
          </button>
        </form>
      )}
    </section>
  );
}
