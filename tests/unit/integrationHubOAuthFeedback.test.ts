import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatOAuthErrorCode,
  resolveOAuthCallbackFeedback,
} from '../../src/components/integrations/ui.tsx';

test('OAuth callback feedback reports success only when connected is explicitly 1', () => {
  const gmailOk = resolveOAuthCallbackFeedback(new URLSearchParams('oauth=connected&provider=gmail&connected=1'));
  assert.equal(gmailOk.feedback, 'Autorização concluída (Gmail). Sincronize para começar.');
  assert.equal(gmailOk.oauthError, null);
  assert.equal(gmailOk.oauthWarning, null);

  const calOk = resolveOAuthCallbackFeedback(new URLSearchParams('oauth=connected&provider=google_calendar&connected=1'));
  assert.equal(calOk.feedback, 'Autorização concluída (Google Calendar). Sincronize para começar.');
  assert.equal(calOk.oauthError, null);
  assert.equal(calOk.oauthWarning, null);
});

test('OAuth callback feedback rejects false success when connected=0 (missing refresh token)', () => {
  const incomplete = resolveOAuthCallbackFeedback(new URLSearchParams('oauth=connected&provider=gmail&connected=0'));
  assert.equal(incomplete.feedback, null);
  assert.equal(incomplete.oauthError, null);
  assert.ok(incomplete.oauthWarning?.includes('Autorização incompleta (Gmail)'));
  assert.ok(incomplete.oauthWarning?.includes('token de renovação'));
});

test('OAuth callback feedback maps all known PT-BR error codes and never echoes untrusted URL data', () => {
  const codes = [
    ['oauth_scope_missing', 'gmail.readonly'],
    ['oauth_scope_not_allowed', 'somente leitura'],
    ['oauth_denied', 'recusado'],
    ['oauth_state_invalid', 'segurança'],
    ['oauth_code_missing', 'Código de autorização ausente'],
    ['google_oauth_not_configured', 'não está configurado'],
    ['google_refresh_token_missing', 'token de renovação'],
  ] as const;

  for (const [code, snippet] of codes) {
    const res = resolveOAuthCallbackFeedback(new URLSearchParams(`oauth=error&code=${code}`));
    assert.equal(res.feedback, null);
    assert.equal(res.oauthWarning, null);
    assert.ok(res.oauthError?.includes(snippet), `Expected ${code} to include "${snippet}", got "${res.oauthError}"`);
  }

  const xssProvider = '<script>alert(1)</script>';
  const untrustedSuccess = resolveOAuthCallbackFeedback(
    new URLSearchParams(`oauth=connected&provider=${encodeURIComponent(xssProvider)}&connected=1`),
  );
  assert.equal(untrustedSuccess.feedback, 'Autorização concluída (Google). Sincronize para começar.');
  assert.ok(!JSON.stringify(untrustedSuccess).includes('script'));

  const untrustedIncomplete = resolveOAuthCallbackFeedback(
    new URLSearchParams(`oauth=connected&provider=${encodeURIComponent(xssProvider)}&connected=0`),
  );
  assert.equal(untrustedIncomplete.feedback, null);
  assert.ok(untrustedIncomplete.oauthWarning?.includes('(Google)'));
  assert.ok(!JSON.stringify(untrustedIncomplete).includes('script'));

  const leakedToken = 'ya29.fake_untrusted_code_987654';
  const untrustedCode = formatOAuthErrorCode(leakedToken);
  assert.equal(untrustedCode, 'Não foi possível concluir a autorização externa. Tente novamente em instantes.');
  assert.ok(!untrustedCode.includes(leakedToken));

  const unknownStatus = resolveOAuthCallbackFeedback(new URLSearchParams('oauth=other&provider=gmail'));
  assert.deepEqual(unknownStatus, { feedback: null, oauthError: null, oauthWarning: null });
});

test('ambiguous callback flags and inherited error keys never report success', () => {
  for (const suffix of ['', '&connected=yes', '&connected=1&connected=0']) {
    const result = resolveOAuthCallbackFeedback(new URLSearchParams('oauth=connected&provider=gmail' + suffix));
    assert.equal(result.feedback, null);
    assert.ok(result.oauthError);
  }
  for (const key of ['constructor', '__proto__']) assert.equal(typeof formatOAuthErrorCode(key), 'string');
});