export type FirebaseAuthErrorKind =
  | 'unauthorized-domain'
  | 'popup-blocked'
  | 'popup-closed'
  | 'unknown';

export interface FirebaseAuthErrorClassification {
  kind: FirebaseAuthErrorKind;
  hostname: string;
  toastMessage: string;
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code || '');
  }
  return '';
}

export function buildFirebaseAuthorizedDomainsUrl(projectId: string): string {
  const cleanId = projectId.trim() || 'gen-lang-client-0985344295';
  return `https://console.firebase.google.com/project/${encodeURIComponent(cleanId)}/authentication/settings`;
}

export function buildFirestoreRulesConsoleUrl(projectId: string, databaseId = ''): string {
  const cleanProject = projectId.trim() || 'gen-lang-client-0985344295';
  const cleanDb = databaseId.trim();
  if (cleanDb) {
    return `https://console.firebase.google.com/project/${encodeURIComponent(cleanProject)}/firestore/databases/${encodeURIComponent(cleanDb)}/rules`;
  }
  return `https://console.firebase.google.com/project/${encodeURIComponent(cleanProject)}/firestore/rules`;
}

export function classifyFirebaseAuthError(
  err: unknown,
  hostnameInput = ''
): FirebaseAuthErrorClassification {
  const msg = extractErrorMessage(err);
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const combined = `${code} ${msg}`.toLowerCase();
  const hostname = hostnameInput.trim() || 'este domínio';

  if (combined.includes('unauthorized-domain')) {
    return {
      kind: 'unauthorized-domain',
      hostname,
      toastMessage: `Domínio (${hostname}) não autorizado no Firebase Auth. Adicione em Authentication > Settings > Authorized domains.`,
    };
  }

  if (combined.includes('popup-blocked')) {
    return {
      kind: 'popup-blocked',
      hostname,
      toastMessage:
        'O navegador bloqueou a janela de login Google. Permita popups para este site e clique novamente.',
    };
  }

  if (combined.includes('popup-closed-by-user') || combined.includes('cancelled-popup-request')) {
    return {
      kind: 'popup-closed',
      hostname,
      toastMessage: '',
    };
  }

  return {
    kind: 'unknown',
    hostname,
    toastMessage: 'Não foi possível concluir o login Google. Tente novamente.',
  };
}
