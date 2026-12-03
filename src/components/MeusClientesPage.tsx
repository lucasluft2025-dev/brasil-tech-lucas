import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Calendar,
  Camera,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  MapPin,
  Package,
  Search,
  ShieldCheck,
  Star,
  Truck,
  X,
} from 'lucide-react';
import {
  ClientMediaItem,
  ClientOrderPublic,
  ClientReviewRecord,
  MEDIA_CATEGORIES,
  MeusClientesFilterKey,
  MeusClientesMediaCategory,
  MeusClientesSettings,
  ORDER_STATUS_FILTERS,
  ORDER_STATUS_LABELS,
  OrderTrackingEvent,
  computeMeusClientesCounters,
} from '../lib/meusClientes';
import { lookupPublicOrderAndEvents } from '../services/meusClientesStore';
import { MeusClientesTrackingTimeline } from './MeusClientesTrackingTimeline';

interface MeusClientesPageProps {
  orders: ClientOrderPublic[];
  events: OrderTrackingEvent[];
  reviews: ClientReviewRecord[];
  media: ClientMediaItem[];
  settings: MeusClientesSettings;
  selectedOrderToken: string | null;
  onSelectOrderToken: (token: string | null) => void;
  onOpenProduct: (productId: number) => void;
  onBackToStore: () => void;
  onNotify: (msg: string) => void;
}

function statusBorderColor(status: ClientOrderPublic['statusCategory']): string {
  switch (status) {
    case 'entregue':
      return 'border-emerald-300 bg-emerald-50 text-emerald-800';
    case 'em_transito':
    case 'enviado':
      return 'border-lime-400 bg-lime-50 text-zinc-950';
    case 'em_separacao':
    case 'em_preparacao':
      return 'border-zinc-300 bg-zinc-100 text-zinc-800';
    default:
      return 'border-zinc-200 bg-white text-zinc-800';
  }
}

export function MeusClientesPage({
  orders,
  events,
  reviews,
  media,
  settings,
  selectedOrderToken,
  onSelectOrderToken,
  onOpenProduct,
  onBackToStore,
  onNotify,
}: MeusClientesPageProps) {
  const [statusFilter, setStatusFilter] = useState<MeusClientesFilterKey>('all');
  const [mediaCategoryFilter, setMediaCategoryFilter] = useState<'Todos' | MeusClientesMediaCategory>(
    'Todos'
  );
  const [lookupInput, setLookupInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [directResolvedOrder, setDirectResolvedOrder] = useState<{
    order: ClientOrderPublic;
    events: OrderTrackingEvent[];
  } | null>(null);
  const [resolvingOrder, setResolvingOrder] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<ClientMediaItem | null>(null);

  // Resolve individual order from loaded list or direct token lookup
  useEffect(() => {
    if (!selectedOrderToken) {
      setDirectResolvedOrder(null);
      setResolvingOrder(false);
      return;
    }
    const existing = orders.find(
      (o) =>
        o.publicToken === selectedOrderToken ||
        o.id === selectedOrderToken ||
        o.orderCode.toLowerCase() === selectedOrderToken.toLowerCase()
    );
    if (existing) {
      setDirectResolvedOrder({
        order: existing,
        events: events.filter((e) => e.orderId === existing.id),
      });
      setResolvingOrder(false);
      return;
    }

    let active = true;
    setResolvingOrder(true);
    lookupPublicOrderAndEvents(selectedOrderToken, orders, events)
      .then((res) => {
        if (active) setDirectResolvedOrder(res);
      })
      .catch(() => {
        if (active) setDirectResolvedOrder(null);
      })
      .finally(() => {
        if (active) setResolvingOrder(false);
      });
    return () => {
      active = false;
    };
  }, [selectedOrderToken, orders, events]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxMedia) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxMedia(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxMedia]);

  const counters = useMemo(
    () => computeMeusClientesCounters(orders, reviews),
    [orders, reviews]
  );

  const visibleOrders = useMemo(() => {
    const base = orders.filter((o) => o.publicShowcase !== false);
    if (statusFilter === 'all') return base;
    return base.filter((o) => o.statusCategory === statusFilter);
  }, [orders, statusFilter]);

  const activeCategories = useMemo(
    () =>
      settings.enabledCategories?.length ? settings.enabledCategories : [...MEDIA_CATEGORIES],
    [settings.enabledCategories]
  );

  const visibleMedia = useMemo(() => {
    const published = media.filter((m) => m.published);
    if (mediaCategoryFilter === 'Todos') return published;
    return published.filter((m) => m.category === mediaCategoryFilter);
  }, [media, mediaCategoryFilter]);

  const visibleReviews = useMemo(
    () => reviews.filter((r) => r.status === 'approved' && r.published),
    [reviews]
  );

  const handleLookupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLookupError('');
    const q = lookupInput.trim();
    if (!q) {
      setLookupError('Digite o código de rastreio ou identificador do pedido.');
      return;
    }
    setLookupBusy(true);
    try {
      const found = await lookupPublicOrderAndEvents(q, orders, events);
      if (!found) {
        setLookupError(
          'Nenhum pedido encontrado com esse código. Confira se digitou exatamente como enviado pela Brasil Tech.'
        );
        return;
      }
      setDirectResolvedOrder(found);
      onSelectOrderToken(found.order.publicToken || found.order.id);
    } finally {
      setLookupBusy(false);
    }
  };

  const handleCopyTrackingUrl = (token: string) => {
    const url = `${window.location.origin}/meus-clientes/pedido/${encodeURIComponent(token)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => onNotify('Link de acompanhamento copiado!'))
        .catch(() => onNotify(`Link: ${url}`));
    }
  };

  // INDIVIDUAL ORDER TRACKING PAGE (/meus-clientes/pedido/:token)
  if (selectedOrderToken) {
    const activeOrder = directResolvedOrder?.order || null;
    const activeEvents = directResolvedOrder?.events || [];

    return (
      <section className="max-w-5xl mx-auto px-4 py-8 sm:py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectOrderToken(null)}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 transition-colors"
          >
            <ArrowLeft size={15} />
            <span>Voltar para Meus Clientes</span>
          </button>

          {activeOrder && (
            <button
              type="button"
              onClick={() => handleCopyTrackingUrl(activeOrder.publicToken || activeOrder.id)}
              className="inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-semibold text-zinc-800 transition-colors"
            >
              <Copy size={14} />
              <span>Copiar link do pedido</span>
            </button>
          )}
        </div>

        {!activeOrder && resolvingOrder ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 sm:p-12 text-center space-y-3">
            <Truck size={36} className="mx-auto text-lime-500 animate-pulse" />
            <h1 className="text-xl font-extrabold text-zinc-950">Localizando rastreamento...</h1>
            <p className="text-sm text-zinc-600 max-w-md mx-auto">
              Buscando as etapas atualizadas do seu pedido na central Brasil Tech.
            </p>
          </div>
        ) : !activeOrder ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 sm:p-12 text-center space-y-3">
            <Package size={36} className="mx-auto text-zinc-300" />
            <h1 className="text-xl font-extrabold text-zinc-950">Pedido não localizado</h1>
            <p className="text-sm text-zinc-600 max-w-md mx-auto">
              Verifique se o link ou código de rastreio está completo. Caso precise de suporte,
              chame a equipe Brasil Tech no WhatsApp.
            </p>
            <button
              type="button"
              onClick={() => onSelectOrderToken(null)}
              className="mt-2 min-h-[42px] px-5 rounded-xl bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-extrabold"
            >
              Ir para Central Meus Clientes
            </button>
          </div>
        ) : (
          <>
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl border border-zinc-200 bg-zinc-50 p-2 flex items-center justify-center shrink-0">
                  {activeOrder.productImage ? (
                    <img
                      src={activeOrder.productImage}
                      alt={activeOrder.productName}
                      className="max-w-full max-h-full object-contain"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <Package size={28} className="text-zinc-400" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-bold font-mono text-zinc-500 tabular-nums">
                      Pedido {activeOrder.orderCode}
                    </span>
                    <span className="text-zinc-300">·</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${statusBorderColor(
                        activeOrder.statusCategory
                      )}`}
                    >
                      {ORDER_STATUS_LABELS[activeOrder.statusCategory]}
                    </span>
                  </div>

                  <h1 className="text-lg sm:text-2xl font-extrabold text-zinc-950 tracking-tight leading-snug">
                    {activeOrder.productName}
                  </h1>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-zinc-600">
                    {activeOrder.showCustomerName && activeOrder.customerLabel && (
                      <span className="inline-flex items-center gap-1.5 font-medium text-zinc-800">
                        <BadgeCheck size={14} className="text-emerald-600 shrink-0" />
                        <span>Cliente: {activeOrder.customerLabel}</span>
                      </span>
                    )}
                    {activeOrder.showCityState && activeOrder.cityState && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin size={14} className="text-lime-700 shrink-0" />
                        <span>Destino: {activeOrder.cityState}</span>
                      </span>
                    )}
                    {activeOrder.purchasedAt && (
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Calendar size={14} className="text-zinc-400 shrink-0" />
                        <span>Compra: {activeOrder.purchasedAt}</span>
                      </span>
                    )}
                  </div>
                </div>

                {activeOrder.productId > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenProduct(activeOrder.productId)}
                    className="self-start sm:self-center inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl border border-zinc-200 hover:border-zinc-950 text-xs font-bold text-zinc-900 transition-colors shrink-0"
                  >
                    <span>Ver produto na loja</span>
                    <ExternalLink size={13} />
                  </button>
                )}
              </div>
            </div>

            <MeusClientesTrackingTimeline order={activeOrder} events={activeEvents} />

            <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-600 flex items-center gap-2">
              <ShieldCheck size={16} className="text-emerald-700 shrink-0" />
              <span>
                Privacidade protegida (LGPD): dados pessoais como CPF, endereço completo, e-mail e
                telefone não são exibidos nesta página pública.
              </span>
            </div>
          </>
        )}
      </section>
    );
  }

  // MAIN TRUST HUB PAGE (/meus-clientes)
  return (
    <div className="w-full bg-white">
      {/* 1. PRIMEIRA TELA: CENTRAL DE CONFIANÇA */}
      <section className="border-b border-zinc-200 bg-zinc-950 text-white">
        <div className="max-w-7xl mx-auto px-4 py-10 sm:py-14 space-y-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-3xl space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-lime-400">
                <ShieldCheck size={16} />
                <span>Central de Confiança e Transparência Brasil Tech</span>
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.08] font-[Plus_Jakarta_Sans]">
                {settings.heroTitle}
              </h1>
              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed max-w-2xl">
                {settings.heroSubtitle}
              </p>
              <p className="text-xs sm:text-sm font-semibold text-lime-400 pt-1">
                {settings.trustMessage}
              </p>
            </div>

            <div className="flex flex-wrap gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onBackToStore}
                className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white transition-colors"
              >
                Explorar Catálogo
              </button>
            </div>
          </div>

          {/* Indicadores dinâmicos EXCLUSIVAMENTE reais do banco */}
          {counters.totalOrders === 0 && counters.publishedReviews === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  Registro transparente e 100% real de pedidos e entregas
                </div>
                <p className="text-xs text-zinc-400 m-0 max-w-2xl">
                  Não utilizamos números fictícios nem avaliações simuladas. Conforme os pedidos e
                  comprovações de entrega são cadastrados no painel da loja, todos os indicadores
                  aparecem aqui automaticamente.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-lime-400 shrink-0">
                <CheckCircle2 size={15} />
                <span>Dados reais auditáveis</span>
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Pedidos cadastrados', value: counters.totalOrders },
                { label: 'Pagamentos aprovados', value: counters.paidApproved },
                { label: 'Em preparação', value: counters.preparing },
                { label: 'Pedidos enviados', value: counters.shipped },
                { label: 'Pedidos entregues', value: counters.delivered },
                { label: 'Avaliações publicadas', value: counters.publishedReviews },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-4 py-3.5"
                >
                  <div className="text-2xl sm:text-3xl font-extrabold text-lime-400 tabular-nums font-[Plus_Jakarta_Sans]">
                    {item.value}
                  </div>
                  <div className="mt-1 text-xs font-medium text-zinc-300 leading-snug">
                    {item.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 2. BUSCA RÁPIDA DE PEDIDO */}
      <section className="border-b border-zinc-200 bg-zinc-50">
        <div className="max-w-7xl mx-auto px-4 py-8">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1 max-w-xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-lime-800">
                <Truck size={15} />
                <span>Rastreamento Individual</span>
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-zinc-950 tracking-tight">
                {settings.lookupTitle}
              </h2>
              <p className="text-xs sm:text-sm text-zinc-600 m-0">{settings.lookupSubtitle}</p>
            </div>

            <form
              onSubmit={handleLookupSubmit}
              className="w-full lg:max-w-md space-y-2"
            >
              <div className="flex items-center h-12 rounded-xl border border-zinc-300 bg-zinc-50 focus-within:bg-white focus-within:border-zinc-950 overflow-hidden">
                <input
                  type="text"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="Ex: BT849201BR ou BT-1042"
                  aria-label="Código de rastreio ou pedido"
                  className="flex-1 min-w-0 h-full px-3.5 bg-transparent text-sm text-zinc-950 placeholder:text-zinc-500 outline-none"
                />
                <button
                  type="submit"
                  disabled={lookupBusy}
                  className="h-full px-5 bg-lime-400 hover:bg-lime-500 text-zinc-950 text-xs font-extrabold flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Search size={15} />
                  <span>{lookupBusy ? 'Buscando...' : 'Acompanhar'}</span>
                </button>
              </div>
              {lookupError && (
                <div className="text-xs font-medium text-rose-700">{lookupError}</div>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* 3. ACOMPANHE NOSSOS PEDIDOS */}
      <section className="max-w-7xl mx-auto px-4 py-10 sm:py-12 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-zinc-950 tracking-tight font-[Plus_Jakarta_Sans]">
              ACOMPANHE NOSSOS PEDIDOS
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 mt-1">
              Clique em qualquer pedido para visualizar a linha do tempo detalhada em 13 etapas.
            </p>
          </div>
        </div>

        {/* Filtros de status */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar pedidos por situação">
          {ORDER_STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(f.key)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  active
                    ? 'bg-zinc-950 border-zinc-950 text-lime-400'
                    : 'bg-white border-zinc-200 text-zinc-700 hover:border-zinc-400'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {visibleOrders.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-8 sm:p-12 text-center space-y-2">
            <Package size={32} className="mx-auto text-zinc-300" />
            <div className="text-sm font-bold text-zinc-800">
              {orders.length === 0
                ? 'Nenhum pedido publicado nesta vitrine até o momento.'
                : 'Nenhum pedido encontrado para este filtro de status.'}
            </div>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Assim que novos pedidos forem confirmados e liberados pela equipe Brasil Tech, eles
              aparecerão aqui com rastreamento completo.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {visibleOrders.map((ord) => (
              <article
                key={ord.id}
                className="rounded-2xl border border-zinc-200 bg-white p-5 flex flex-col justify-between gap-4 hover:border-zinc-400 transition-colors"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold font-mono text-zinc-500 tabular-nums">
                        Pedido {ord.orderCode}
                      </div>
                      {ord.showCustomerName && ord.customerLabel && (
                        <div className="text-xs font-semibold text-zinc-700 mt-0.5">
                          {ord.customerLabel}
                        </div>
                      )}
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-bold shrink-0 ${statusBorderColor(
                        ord.statusCategory
                      )}`}
                    >
                      {ORDER_STATUS_LABELS[ord.statusCategory]}
                    </span>
                  </div>

                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-16 rounded-xl border border-zinc-100 bg-zinc-50 p-1.5 flex items-center justify-center shrink-0">
                      {ord.productImage ? (
                        <img
                          src={ord.productImage}
                          alt={ord.productName}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="max-w-full max-h-full object-contain"
                        />
                      ) : (
                        <Package size={24} className="text-zinc-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-zinc-950 line-clamp-2 leading-snug">
                        {ord.productName}
                      </h3>
                      {ord.trackingCode && (
                        <div className="text-[11px] font-mono text-zinc-500 mt-1 tabular-nums">
                          Rastreio: {ord.trackingCode}
                        </div>
                      )}
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-2.5 pt-3 border-t border-zinc-100 text-xs">
                    <div>
                      <dt className="text-[11px] text-zinc-500">Data da compra</dt>
                      <dd className="font-semibold text-zinc-900 tabular-nums">
                        {ord.purchasedAt || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-zinc-500">Etapa atual</dt>
                      <dd className="font-semibold text-zinc-900 tabular-nums">
                        {ord.currentStage > 0 ? `${ord.currentStage} de 13` : 'Em registro'}
                      </dd>
                    </div>
                    {ord.showCityState && ord.cityState && (
                      <div>
                        <dt className="text-[11px] text-zinc-500">Destino</dt>
                        <dd className="font-semibold text-zinc-900 truncate">{ord.cityState}</dd>
                      </div>
                    )}
                    {(ord.deliveredAt || ord.estimatedDelivery) && (
                      <div>
                        <dt className="text-[11px] text-zinc-500">
                          {ord.deliveredAt ? 'Entregue em' : 'Previsão'}
                        </dt>
                        <dd className="font-semibold text-zinc-900 tabular-nums">
                          {ord.deliveredAt || ord.estimatedDelivery}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectOrderToken(ord.publicToken || ord.id)}
                  className="w-full min-h-[42px] rounded-xl bg-zinc-950 hover:bg-lime-400 hover:text-zinc-950 text-white text-xs font-extrabold transition-colors"
                >
                  Acompanhar rastreamento completo →
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 4. GALERIA DE ENTREGAS: OLHA SÓ QUEM JÁ RECEBEU! */}
      <section className="border-t border-zinc-200 bg-zinc-50/70">
        <div className="max-w-7xl mx-auto px-4 py-10 sm:py-12 space-y-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-lime-800">
              <Camera size={15} />
              <span>Registros Reais de Clientes</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-zinc-950 tracking-tight font-[Plus_Jakarta_Sans]">
              {settings.galleryTitle}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600">{settings.gallerySubtitle}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(['Todos', ...activeCategories] as const).map((cat) => {
              const active = mediaCategoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMediaCategoryFilter(cat)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    active
                      ? 'bg-lime-400 border-lime-500 text-zinc-950'
                      : 'bg-white border-zinc-200 text-zinc-700 hover:border-zinc-400'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {visibleMedia.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white p-8 sm:p-12 text-center space-y-2">
              <Film size={32} className="mx-auto text-zinc-300" />
              <div className="text-sm font-bold text-zinc-800">
                Nenhuma foto ou vídeo publicado nesta categoria ainda.
              </div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Todas as fotos e vídeos exibidos nesta galeria são enviados exclusivamente por
                clientes reais e moderados pela equipe Brasil Tech.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {visibleMedia.map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-zinc-200 bg-white overflow-hidden flex flex-col"
                >
                  <div className="relative bg-zinc-950 aspect-[4/3] overflow-hidden">
                    {item.mediaType === 'video' ? (
                      <video
                        src={item.mediaUrl}
                        poster={item.thumbnailUrl || undefined}
                        controls
                        preload="metadata"
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLightboxMedia(item)}
                        className="w-full h-full block group focus:outline-none"
                        aria-label={`Ampliar foto: ${item.productName}`}
                      >
                        <img
                          src={item.mediaUrl}
                          alt={item.caption || item.productName}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      </button>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-zinc-500">
                        <span className="text-lime-800 uppercase tracking-wide">{item.category}</span>
                        {item.publishedDate && (
                          <span className="tabular-nums">{item.publishedDate}</span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-zinc-950">{item.productName}</h3>
                      {item.caption && (
                        <p className="text-xs text-zinc-600 leading-relaxed m-0">
                          “{item.caption}”
                        </p>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2 text-xs text-zinc-600">
                      <span className="font-semibold text-zinc-800 truncate">
                        {item.customerLabel || 'Cliente Verificado'}
                        {item.showCityState && item.cityState ? ` · ${item.cityState}` : ''}
                      </span>
                      {item.rating > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-amber-500 shrink-0">
                          {Array.from({ length: item.rating }).map((_, idx) => (
                            <Star key={idx} size={13} fill="currentColor" />
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 5. EXPERIÊNCIA DE QUEM JÁ COMPROU (AVALIAÇÕES) */}
      <section className="border-t border-zinc-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 py-10 sm:py-12 space-y-6">
          <div className="space-y-1">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-zinc-950 tracking-tight font-[Plus_Jakarta_Sans]">
              {settings.reviewsTitle}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600">{settings.reviewsSubtitle}</p>
          </div>

          {visibleReviews.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-8 text-center text-xs sm:text-sm text-zinc-600">
              Ainda não há avaliações aprovadas para exibição pública. Assim que compradores
              enviarem suas avaliações e forem aprovadas pelo administrador, elas aparecerão aqui.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {visibleReviews.map((rev) => (
                <article
                  key={rev.id}
                  className="rounded-2xl border border-zinc-200 bg-white p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className="flex items-center gap-0.5 text-amber-500"
                        aria-label={`Nota ${rev.rating} de 5 estrelas`}
                      >
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            size={14}
                            fill={i < rev.rating ? 'currentColor' : 'none'}
                            className={i < rev.rating ? 'text-amber-500' : 'text-zinc-300'}
                          />
                        ))}
                      </div>
                      {rev.verifiedPurchase && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                          <BadgeCheck size={14} />
                          <span>Compra verificada</span>
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-zinc-800 leading-relaxed m-0">“{rev.comment}”</p>
                  </div>

                  <div className="pt-3 border-t border-zinc-100 text-xs text-zinc-500 space-y-0.5">
                    <div className="font-bold text-zinc-950">
                      {rev.showAuthor ? rev.authorLabel || 'Cliente Verificado' : 'Cliente Anônimo'}
                      {rev.showCityState && rev.cityState ? ` · ${rev.cityState}` : ''}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-zinc-600">{rev.productName}</span>
                      {rev.reviewDate && <span className="tabular-nums shrink-0">{rev.reviewDate}</span>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Lightbox Modal para Fotos */}
      {lightboxMedia && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxMedia.productName}
          className="fixed inset-0 z-50 bg-zinc-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxMedia(null);
          }}
        >
          <div className="relative w-full max-w-3xl bg-white rounded-2xl overflow-hidden shadow-2xl">
            <button
              type="button"
              onClick={() => setLightboxMedia(null)}
              aria-label="Fechar ampliação"
              className="absolute top-3 right-3 z-10 w-10 h-10 rounded-full bg-zinc-950/80 text-white hover:bg-zinc-950 flex items-center justify-center"
            >
              <X size={18} />
            </button>

            <div className="bg-zinc-950 max-h-[70vh] flex items-center justify-center">
              <img
                src={lightboxMedia.mediaUrl}
                alt={lightboxMedia.caption || lightboxMedia.productName}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>

            <div className="p-4 sm:p-5 space-y-1">
              <div className="text-xs font-bold text-lime-800 uppercase tracking-wide">
                {lightboxMedia.category}
              </div>
              <div className="text-base font-extrabold text-zinc-950">
                {lightboxMedia.productName}
              </div>
              {lightboxMedia.caption && (
                <p className="text-sm text-zinc-600 m-0">{lightboxMedia.caption}</p>
              )}
              <div className="text-xs text-zinc-500 pt-1">
                {lightboxMedia.customerLabel || 'Cliente Verificado'}
                {lightboxMedia.showCityState && lightboxMedia.cityState
                  ? ` · ${lightboxMedia.cityState}`
                  : ''}
                {lightboxMedia.publishedDate ? ` · ${lightboxMedia.publishedDate}` : ''}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
