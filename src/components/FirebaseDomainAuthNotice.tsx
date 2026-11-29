import { useState } from 'react';
import { buildFirebaseAuthorizedDomainsUrl } from '../lib/firebaseAuthHelp';

interface FirebaseDomainAuthNoticeProps {
  hostname: string;
  projectId: string;
  showAdminEmailsHint?: boolean;
  onRetryGoogleSignIn?: () => void;
  onNotify?: (msg: string) => void;
}

export function FirebaseDomainAuthNotice({
  hostname,
  projectId,
  showAdminEmailsHint = false,
  onRetryGoogleSignIn,
  onNotify,
}: FirebaseDomainAuthNoticeProps) {
  const [copied, setCopied] = useState(false);
  const consoleUrl = buildFirebaseAuthorizedDomainsUrl(projectId);

  const handleCopyDomain = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(hostname)
        .then(() => {
          setCopied(true);
          onNotify?.(`Domínio "${hostname}" copiado!`);
          window.setTimeout(() => setCopied(false), 2500);
        })
        .catch(() => {
          onNotify?.(`Copie manualmente o domínio: ${hostname}`);
        });
    } else {
      onNotify?.(`Copie manualmente o domínio: ${hostname}`);
    }
  };

  return (
    <div
      role="alert"
      className="mt-3 rounded-xl border border-rose-300 bg-rose-50/95 p-3.5 text-xs text-rose-950 space-y-2.5"
    >
      <div className="font-bold text-rose-900">
        Autorize o domínio <code className="px-1.5 py-0.5 rounded bg-white border border-rose-200">{hostname}</code> no Firebase Auth
      </div>
      <p className="text-rose-900/90 leading-relaxed m-0">
        O login Google foi bloqueado pelo Firebase porque este domínio ainda não foi incluído na lista de{' '}
        <strong>Authorized domains</strong> do projeto. Faça a liberação em 1 minuto:
      </p>
      <ol className="list-decimal pl-4 space-y-1 text-rose-950/90 m-0">
        <li>
          Copie o domínio <strong className="select-all">{hostname}</strong> no botão abaixo.
        </li>
        <li>
          Abra o Firebase Console em <strong>Authentication → Settings → Authorized domains</strong>, clique em{' '}
          <strong>Add domain</strong> e cole o domínio.
        </li>
        <li>
          Volte aqui e clique em <strong>Conectar Google Admin (Firebase)</strong>
          {showAdminEmailsHint
            ? ' usando uma conta autorizada (lucasluft2025@gmail.com, brasilgames@gmail.com ou luft446@gmail.com).'
            : ' com a sua conta Google autorizada.'}
        </li>
      </ol>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={handleCopyDomain}
          className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 hover:bg-rose-100 text-rose-950 font-semibold transition-colors"
        >
          {copied ? '✓ Domínio copiado!' : `📋 Copiar ${hostname}`}
        </button>
        <a
          href={consoleUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="px-3 py-1.5 rounded-lg bg-rose-900 hover:bg-rose-950 text-white font-semibold no-underline transition-colors"
        >
          🔗 Abrir Firebase Auth (Authorized domains)
        </a>
        {onRetryGoogleSignIn && (
          <button
            type="button"
            onClick={onRetryGoogleSignIn}
            className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-lime-500 hover:text-zinc-950 text-white font-semibold transition-colors"
          >
            🔄 Tentar conectar novamente
          </button>
        )}
      </div>
    </div>
  );
}
