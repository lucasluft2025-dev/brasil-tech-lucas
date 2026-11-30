import {
  Box,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Home,
  Layers,
  MapPin,
  Navigation,
  Receipt,
  Repeat,
  Send,
  ShieldCheck,
  Truck,
  Warehouse,
  Wrench,
} from 'lucide-react';
import {
  ClientOrderPublic,
  OrderTrackingEvent,
  TrackingStageDefinition,
  buildRecordedTrackingTimeline,
  sanitizeExternalHttpUrl,
} from '../lib/meusClientes';

interface MeusClientesTrackingTimelineProps {
  order: ClientOrderPublic;
  events: OrderTrackingEvent[];
}

function StageIcon({
  iconKey,
  className,
}: {
  iconKey: TrackingStageDefinition['iconKey'];
  className?: string;
}) {
  const props = { size: 16, className };
  switch (iconKey) {
    case 'receipt':
      return <Receipt {...props} />;
    case 'credit-card':
      return <CreditCard {...props} />;
    case 'check':
      return <Check {...props} />;
    case 'wrench':
      return <Wrench {...props} />;
    case 'layers':
      return <Layers {...props} />;
    case 'box':
      return <Box {...props} />;
    case 'send':
      return <Send {...props} />;
    case 'building':
      return <Building2 {...props} />;
    case 'truck':
      return <Truck {...props} />;
    case 'repeat':
      return <Repeat {...props} />;
    case 'warehouse':
      return <Warehouse {...props} />;
    case 'navigation':
      return <Navigation {...props} />;
    case 'home':
      return <Home {...props} />;
  }
}

export function MeusClientesTrackingTimeline({
  order,
  events,
}: MeusClientesTrackingTimelineProps) {
  const steps = buildRecordedTrackingTimeline(events);
  const completedCount = steps.filter(
    (s) => s.state === 'completed' || s.state === 'current'
  ).length;
  const officialUrl = sanitizeExternalHttpUrl(order.officialTrackingUrl);

  return (
    <div className="space-y-6">
      {/* Resumo Logístico */}
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 flex-1">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Código de Rastreio
              </div>
              <div className="mt-0.5 text-sm font-bold text-zinc-950 font-mono tabular-nums break-all">
                {order.trackingCode || 'Em preparação'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Transportadora
              </div>
              <div className="mt-0.5 text-sm font-semibold text-zinc-900">
                {order.carrierName || 'Logística Brasil Tech'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                Data de Postagem
              </div>
              <div className="mt-0.5 text-sm font-semibold text-zinc-900 tabular-nums">
                {order.postedAt || 'Aguardando despacho'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                {order.deliveredAt ? 'Entregue em' : 'Previsão de Entrega'}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-zinc-900 tabular-nums">
                {order.deliveredAt || order.estimatedDelivery || 'Atualizada após postagem'}
              </div>
            </div>
          </div>

          {officialUrl && (
            <a
              href={officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-zinc-950 hover:bg-lime-400 hover:text-zinc-950 text-white text-xs font-bold transition-colors shrink-0"
            >
              <span>Rastrear na transportadora</span>
              <ExternalLink size={14} />
            </a>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-zinc-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600">
          <span className="font-medium tabular-nums">
            <strong className="text-zinc-950">{completedCount} de 13</strong> etapas registradas para este pedido
          </span>
          <span className="inline-flex items-center gap-1.5 text-zinc-500">
            <ShieldCheck size={14} className="text-lime-700 shrink-0" />
            <span>Apenas movimentações reais lançadas aparecem como concluídas</span>
          </span>
        </div>
      </div>

      {/* Linha do Tempo 13 Etapas */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 sm:p-6">
        <h3 className="text-base sm:text-lg font-extrabold text-zinc-950 tracking-tight mb-5">
          Linha do Tempo Completa do Pedido (13 Etapas)
        </h3>

        <ol className="relative space-y-0">
          {steps.map((step, index) => {
            const isLast = index === steps.length - 1;
            const isCompleted = step.state === 'completed';
            const isCurrent = step.state === 'current';
            const isPending = step.state === 'pending';

            const circleClass = isCompleted
              ? 'bg-emerald-600 border-emerald-600 text-white'
              : isCurrent
                ? 'bg-lime-400 border-zinc-950 text-zinc-950 ring-4 ring-lime-200/70'
                : 'bg-white border-zinc-200 text-zinc-400';

            const connectorClass = isCompleted ? 'bg-emerald-500' : 'bg-zinc-200';

            return (
              <li
                key={step.stageNumber}
                data-stage={step.stageNumber}
                data-state={step.state}
                className="relative flex gap-3.5 sm:gap-4 pb-6 last:pb-0"
              >
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className={`absolute left-[17px] top-9 bottom-0 w-0.5 ${connectorClass}`}
                  />
                )}

                <div
                  className={`relative z-10 w-9 h-9 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${circleClass}`}
                >
                  {isCompleted ? (
                    <CheckCircle2 size={17} />
                  ) : (
                    <StageIcon iconKey={step.iconKey} />
                  )}
                </div>

                <div
                  className={`flex-1 min-w-0 rounded-xl px-3.5 py-2.5 border transition-colors ${
                    isCurrent
                      ? 'border-lime-400 bg-lime-50/50'
                      : isCompleted
                        ? 'border-zinc-200 bg-white'
                        : 'border-dashed border-zinc-200 bg-zinc-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px] font-bold text-zinc-400 font-mono tabular-nums">
                        {String(step.stageNumber).padStart(2, '0')}
                      </span>
                      <span
                        className={`text-sm font-bold leading-snug ${
                          isPending ? 'text-zinc-400' : 'text-zinc-950'
                        }`}
                      >
                        {step.stageLabel}
                      </span>
                    </div>

                    <span
                      className={`text-[11px] font-bold uppercase tracking-wide ${
                        isCompleted
                          ? 'text-emerald-700'
                          : isCurrent
                            ? 'text-zinc-950'
                            : 'text-zinc-400'
                      }`}
                    >
                      {isCompleted
                        ? 'Concluído'
                        : isCurrent
                          ? 'Etapa atual'
                          : 'Aguardando'}
                    </span>
                  </div>

                  {step.recordedEvent ? (
                    <div className="mt-1.5 space-y-1 text-xs text-zinc-600">
                      {step.recordedEvent.description && (
                        <p className="text-zinc-700 leading-relaxed m-0">
                          {step.recordedEvent.description}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-500">
                        {(step.recordedEvent.eventDate || step.recordedEvent.eventTime) && (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock size={12} className="shrink-0" />
                            <span>
                              {[step.recordedEvent.eventDate, step.recordedEvent.eventTime]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                        )}
                        {step.recordedEvent.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={12} className="shrink-0" />
                            <span>{step.recordedEvent.location}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1 text-[11px] text-zinc-400 m-0">
                      Etapa ainda não registrada. Será atualizada assim que houver movimentação real.
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
