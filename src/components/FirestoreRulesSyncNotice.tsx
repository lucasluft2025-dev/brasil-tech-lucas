import { useState } from 'react';
import firestoreRulesText from '../../firestore.rules?raw';
import { buildFirestoreRulesConsoleUrl } from '../lib/firebaseAuthHelp';

interface FirestoreRulesSyncNoticeProps {
  projectId: string;
  databaseId: string;
  connectedEmail?: string | null;
  legacySavedOnly?: boolean;
  onNotify?: (msg: string) => void;
  onDismiss?: () => void;
}

export function FirestoreRulesSyncNotice({
  projectId,
  databaseId,
  connectedEmail,
  legacySavedOnly = false,
  onNotify,
  onDismiss,
}: FirestoreRulesSyncNoticeProps) {
  const [copied, setCopied] = useState(false);
  const rulesUrl = buildFirestoreRulesConsoleUrl(projectId, databaseId);

  const handleCopyRules = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(firestoreRulesText)
        .then(() => {
          setCopied(true);
          onNotify?.('Regras (firestore.rules) copiadas! Cole no Firebase Console e clique em Publicar.');
          window.setTimeout(() => setCopied(false), 3500);
        })
        .catch(() => {
          onNotify?.('Não foi possível copiar automaticamente. Verifique as permissões do navegador.');
        });
    }
  };

  return (
    <div
      role="alert"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="font-bold text-amber-950 text-sm">
          {legacySavedOnly
            ? 'Modo compatibilidade: atualize as Regras do Firestore no Firebase Console'
            : 'Permissão negada no Firebase: publique as Regras atualizadas (firestore.rules)'}
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="text-amber-900/70 hover:text-amber-950 font-semibold px-2 py-0.5 rounded"
            aria-label="Fechar aviso de regras do Firestore"
          >
            ✕
          </button>
        )}
      </div>

      <p className="m-0 leading-relaxed text-amber-950/90">
        {legacySavedOnly
          ? 'O rastreio principal foi gravado na nuvem, mas o Firebase ainda está com as regras antigas para os novos campos (rota em tempo real, NF-e privada, banners e categorias).'
          : 'Sua conta Google Admin já está conectada, porém o banco Firestore na nuvem ainda está usando as regras antigas e recusou a gravação completa.'}{' '}
        {connectedEmail ? (
          <>
            Conta conectada: <strong>{connectedEmail}</strong>.
          </>
        ) : null}
      </p>

      <ol className="list-decimal pl-4 space-y-1 m-0 text-amber-950/90">
        <li>
          Clique em <strong>Copiar Regras (firestore.rules)</strong> abaixo.
        </li>
        <li>
          Abra o link <strong>Regras no Firebase Console</strong>, selecione todo o texto atual, cole as regras novas e clique em <strong>Publicar (Publish)</strong>.
        </li>
        <li>Volte para cá e salve novamente.</li>
      </ol>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={handleCopyRules}
          className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-lime-500 hover:text-zinc-950 text-white font-semibold transition-colors"
        >
          {copied ? '✓ Regras copiadas!' : '📋 Copiar Regras (firestore.rules)'}
        </button>
        <a
          href={rulesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="px-3 py-1.5 rounded-lg bg-white border border-amber-400 hover:bg-amber-100 text-amber-950 font-semibold no-underline transition-colors"
        >
          🔗 Abrir Regras no Firebase Console
        </a>
      </div>
    </div>
  );
}
