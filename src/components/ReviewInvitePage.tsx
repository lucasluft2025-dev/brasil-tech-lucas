import { FormEvent, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Lock, Package, ShieldCheck, Star } from 'lucide-react';
import {
  ReviewInviteContext,
  resolveReviewTokenInvite,
  submitCustomerReviewByToken,
} from '../services/meusClientesStore';

interface ReviewInvitePageProps {
  reviewToken: string;
  onBackToClientsHub: () => void;
  onNotify: (msg: string) => void;
}

export function ReviewInvitePage({
  reviewToken,
  onBackToClientsHub,
  onNotify,
}: ReviewInvitePageProps) {
  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState<ReviewInviteContext | null>(null);
  const [authorName, setAuthorName] = useState('');
  const [showAuthor, setShowAuthor] = useState(true);
  const [cityState, setCityState] = useState('');
  const [showCityState, setShowCityState] = useState(true);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedDone, setSubmittedDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSubmittedDone(false);
    setErrorMsg('');

    resolveReviewTokenInvite(reviewToken)
      .then((res) => {
        if (!active) return;
        setInvite(res);
        if (res) {
          setAuthorName(res.customerLabel === 'Cliente Verificado' ? '' : res.customerLabel);
          setCityState(res.cityState || '');
          if (res.alreadySubmitted) setSubmittedDone(true);
        }
      })
      .catch(() => {
        if (active) setInvite(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reviewToken]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!invite) return;
    if (comment.trim().length < 5) {
      setErrorMsg('Conte em poucas palavras como foi sua experiência com o produto e entrega.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitCustomerReviewByToken({
        reviewToken,
        invite,
        authorName: authorName.trim() || invite.customerLabel || 'Cliente Verificado',
        showAuthor,
        cityState,
        showCityState,
        rating,
        comment,
      });
      setSubmittedDone(true);
      onNotify('Avaliação enviada! A equipe Brasil Tech revisará e publicará em breve.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar sua avaliação agora. Tente novamente.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-2xl mx-auto px-4 py-10 space-y-6">
      <button
        type="button"
        onClick={onBackToClientsHub}
        className="inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800"
      >
        <ArrowLeft size={14} />
        <span>Ver Central Meus Clientes</span>
      </button>

      {loading ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
          Carregando convite de avaliação...
        </div>
      ) : !invite ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center space-y-3">
          <Lock size={32} className="mx-auto text-zinc-300" />
          <h1 className="text-xl font-extrabold text-zinc-950">Link de avaliação inválido ou expirado</h1>
          <p className="text-sm text-zinc-600">
            Solicite um novo link exclusivo de avaliação pelo WhatsApp oficial da Brasil Tech.
          </p>
        </div>
      ) : submittedDone ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center space-y-3">
          <CheckCircle2 size={38} className="mx-auto text-emerald-600" />
          <h1 className="text-xl font-extrabold text-zinc-950">Avaliação recebida com sucesso!</h1>
          <p className="text-sm text-zinc-700 max-w-md mx-auto">
            Obrigado por compartilhar sua experiência sobre o pedido{' '}
            <strong className="font-mono">{invite.orderCode}</strong> ({invite.productName}). Sua
            avaliação ficará visível na página Meus Clientes assim que for aprovada pela moderação.
          </p>
          <button
            type="button"
            onClick={onBackToClientsHub}
            className="mt-2 min-h-[42px] px-5 rounded-xl bg-zinc-950 text-white text-xs font-bold hover:bg-lime-400 hover:text-zinc-950 transition-colors"
          >
            Ir para Meus Clientes
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 sm:p-8 shadow-sm space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-lime-800">
              <ShieldCheck size={15} />
              <span>Avaliação Verificada de Compra</span>
            </div>
            <h1 className="text-2xl font-extrabold text-zinc-950 tracking-tight">
              Como foi sua compra na Brasil Tech?
            </h1>
            <p className="text-xs sm:text-sm text-zinc-600 m-0">
              Seu depoimento real ajuda outros clientes a comprarem com segurança. Você escolhe se
              deseja exibir seu primeiro nome/cidade ou permanecer anônimo.
            </p>
          </div>

          <div className="flex items-center gap-3.5 p-3.5 rounded-xl border border-zinc-200 bg-zinc-50">
            <div className="w-14 h-14 rounded-lg bg-white border border-zinc-200 p-1 flex items-center justify-center shrink-0">
              {invite.productImage ? (
                <img
                  src={invite.productImage}
                  alt={invite.productName}
                  className="max-w-full max-h-full object-contain"
                />
              ) : (
                <Package size={22} className="text-zinc-400" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-mono font-bold text-zinc-500">
                Pedido {invite.orderCode}
              </div>
              <div className="text-sm font-bold text-zinc-950 truncate">{invite.productName}</div>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <div className="text-xs font-bold text-zinc-800 mb-2">Sua nota geral</div>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setRating(n)}
                    aria-label={`Dar nota ${n} estrelas`}
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-colors ${
                      n <= rating
                        ? 'border-amber-400 bg-amber-50 text-amber-500'
                        : 'border-zinc-200 bg-white text-zinc-300 hover:border-zinc-300'
                    }`}
                  >
                    <Star size={20} fill={n <= rating ? 'currentColor' : 'none'} />
                  </button>
                ))}
                <span className="ml-2 text-xs font-bold text-zinc-700 tabular-nums">
                  {rating} de 5
                </span>
              </div>
            </div>

            <label className="block text-xs font-bold text-zinc-800">
              Seu depoimento
              <textarea
                rows={4}
                required
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Conte como foi o atendimento, embalagem, funcionamento do produto e entrega..."
                className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-950 outline-none focus:border-zinc-950"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block text-xs font-bold text-zinc-800">
                Nome ou apelido de exibição
                <input
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  disabled={!showAuthor}
                  placeholder="Ex: Marcos S."
                  className="mt-1.5 w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-sm text-zinc-950 disabled:bg-zinc-100 disabled:text-zinc-400"
                />
              </label>

              <label className="block text-xs font-bold text-zinc-800">
                Cidade e Estado
                <input
                  type="text"
                  value={cityState}
                  onChange={(e) => setCityState(e.target.value)}
                  disabled={!showCityState}
                  placeholder="Ex: São Paulo - SP"
                  className="mt-1.5 w-full min-h-[42px] px-3 rounded-xl border border-zinc-300 text-sm text-zinc-950 disabled:bg-zinc-100 disabled:text-zinc-400"
                />
              </label>
            </div>

            <div className="space-y-2 text-xs text-zinc-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAuthor}
                  onChange={(e) => setShowAuthor(e.target.checked)}
                />
                <span>Autorizo exibir meu primeiro nome/iniciais na avaliação pública</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCityState}
                  onChange={(e) => setShowCityState(e.target.checked)}
                />
                <span>Autorizo exibir minha cidade e estado (nunca exibimos seu endereço)</span>
              </label>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700 font-medium">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] rounded-xl bg-lime-400 hover:bg-lime-500 text-zinc-950 text-sm font-extrabold transition-colors"
            >
              {submitting ? 'Enviando avaliação...' : 'Enviar Avaliação para Publicação'}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
