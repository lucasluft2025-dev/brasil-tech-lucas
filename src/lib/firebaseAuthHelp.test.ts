import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFirebaseAuthorizedDomainsUrl,
  buildFirestoreRulesConsoleUrl,
  classifyFirebaseAuthError,
} from './firebaseAuthHelp';

test('classifyFirebaseAuthError detects unauthorized-domain from Firebase error code or message', () => {
  const fromCode = classifyFirebaseAuthError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    'brasilteech.netlify.app'
  );
  assert.equal(fromCode.kind, 'unauthorized-domain');
  assert.equal(fromCode.hostname, 'brasilteech.netlify.app');
  assert.match(fromCode.toastMessage, /brasilteech\.netlify\.app/);
  assert.match(fromCode.toastMessage, /Authorized domains/);

  const fromMsg = classifyFirebaseAuthError(
    new Error('Firebase: Error (auth/unauthorized-domain).'),
    'loja.exemplo.com.br'
  );
  assert.equal(fromMsg.kind, 'unauthorized-domain');
  assert.equal(fromMsg.hostname, 'loja.exemplo.com.br');
});

test('classifyFirebaseAuthError detects popup-blocked and popup-closed cleanly', () => {
  const blocked = classifyFirebaseAuthError(
    new Error('Firebase: Error (auth/popup-blocked).'),
    'brasilteech.netlify.app'
  );
  assert.equal(blocked.kind, 'popup-blocked');
  assert.match(blocked.toastMessage, /popup/i);

  const closed = classifyFirebaseAuthError(
    new Error('Firebase: Error (auth/popup-closed-by-user).'),
    'brasilteech.netlify.app'
  );
  assert.equal(closed.kind, 'popup-closed');
  assert.equal(closed.toastMessage, '');
});

test('buildFirebaseAuthorizedDomainsUrl builds direct Firebase Console Auth Settings link', () => {
  const url = buildFirebaseAuthorizedDomainsUrl('gen-lang-client-0985344295');
  assert.equal(
    url,
    'https://console.firebase.google.com/project/gen-lang-client-0985344295/authentication/settings'
  );
});

test('buildFirestoreRulesConsoleUrl builds direct Firebase Console Rules link for named database', () => {
  const url = buildFirestoreRulesConsoleUrl(
    'gen-lang-client-0985344295',
    'ai-studio-brasiltechconsol-3e82e81b-1dd9-43b2-99a0-e7b7d3b69297'
  );
  assert.equal(
    url,
    'https://console.firebase.google.com/project/gen-lang-client-0985344295/firestore/databases/ai-studio-brasiltechconsol-3e82e81b-1dd9-43b2-99a0-e7b7d3b69297/rules'
  );
  assert.equal(
    buildFirestoreRulesConsoleUrl('gen-lang-client-0985344295'),
    'https://console.firebase.google.com/project/gen-lang-client-0985344295/firestore/rules'
  );
});
